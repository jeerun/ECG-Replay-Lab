"""Verify a source attribution by omitting one 20 ms input on a QNX guest."""
import argparse
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import subprocess
from threading import Lock
from time import perf_counter_ns

from pump_target import require
from receipt_json import same_json
import transit_target as transit

ROOT = Path(__file__).resolve().parent
ARCHIVE = ROOT / "evidence/qnx-origin.json"
OPPOSING = ROOT / "evidence/qnx-origin-opposing.json"
MODEL = ROOT / "native/origin.awk"
SCHEMA = "ecg-tracer-origin/v1"
POINT = "ecg-tracer-origin-point/v1"
FIELDS = ("left_u", "right_u", "arterial_u", "brain_u")
SOURCE_COUNT = transit.PULSE_MS // transit.SAMPLE_MS
COUNT = transit.DURATION_MS // transit.SAMPLE_MS + 1
MAX_DOCUMENT = 2 * 1024 * 1024


def model_bytes():
    return MODEL.read_bytes().replace(b"\r\n", b"\n")


def selection(payload):
    require(isinstance(payload, dict) and payload.keys() == {"source_index", "side"} and
            type(payload["source_index"]) is int and 0 <= payload["source_index"] < SOURCE_COUNT and
            payload["side"] in ("left", "right", "both"), "Choose a tagged interval and a source lung.")
    return payload["source_index"], payload["side"]


def recorded_inputs():
    originals = json.loads(transit.ARCHIVE.read_bytes())["cases"]
    require([r["preset"] for r in originals] == list(transit.PRESETS), "Missing paired QNX tracer inputs.")
    return [transit.verify(r) for r in originals]


def single_interval(inputs, source_index, side):
    """Propagate only the tagged mass introduced on the selected interval."""
    settings = transit.SETTINGS
    dt = transit.SAMPLE_MS / 1000
    pg, pa, pb = [math.exp(-dt / settings[name]) for name in
                  ("pulmonary_tau_s", "arterial_tau_s", "brain_tau_s")]
    aliquot = [max(0, inputs[source_index+1][name] - inputs[source_index][name]) * settings["input_u_per_ml"]
               if side in (target, "both") else 0.0 for name, target in (("left_ml", "left"), ("right_ml", "right"))]
    gases = [0.0, 0.0]
    artery = brain = 0.0
    yield (0., 0., 0., 0.)
    for i in range(COUNT-1):
        j = i % (len(inputs)-1)
        returned = 0.0
        for s, name in enumerate(("left_ml", "right_ml")):
            v = inputs[j][name]
            loss = max(0., v - inputs[j+1][name]) / (settings["mixing_ml_per_side"] + v)
            mixed = gases[s] * (1-loss) + (aliquot[s] if i == source_index else 0.)
            gases[s] = mixed * pg
            returned += mixed - gases[s]
        brain = brain * pb + (1-pa) * artery * settings["brain_fraction"]
        artery = artery * pa + returned
        yield (*gases, artery, brain)


def decode(raw, source_index, side, full, elapsed_ns):
    require(isinstance(raw, bytes) and raw.endswith(b"\n") and b"\r" not in raw and len(raw) < 200000,
            "Invalid origin stdout framing.")
    require(type(elapsed_ns) is int and 0 < elapsed_ns < 2**53, "Invalid reported host transport time.")
    lines = raw.decode("ascii").splitlines()
    require(len(lines) == COUNT + 6, "Missing origin worker rows.")
    preset = full["preset"]
    base = full["receipt"]
    vent = full["upstream_receipt"]
    ident = re.fullmatch(r"ORIGIN1 (symmetric|obstructed) ([0-9]+) (left|right|both) ([1-9][0-9]{0,9})", lines[0])
    model_hash = sha256(model_bytes()).hexdigest()
    require(ident and ident.groups()[:3] == (preset, str(source_index), side) and int(ident[4]) < 2**31 and
            lines[1:6] == ["SYSTEM " + base["guest_system"], "SOURCE " + model_hash,
                           "VENTILATION " + vent["stdout_sha256"], "TRANSIT " + base["stdout_sha256"],
                           "INTERPRETER " + base["interpreter_sha256"]],
            "Source selection, worker identity or QNX input transcript differs.")
    upstream_rows = transit.lung.decode(full["upstream_stdout"].encode("ascii"), preset, vent["host_elapsed_ns"], "recorded")["samples"]
    samples = []
    for i, (line, contribution) in enumerate(zip(lines[6:], single_interval(upstream_rows, source_index, side))):
        parts = line.split(" ")
        require(len(parts) == 9 and parts[0] == str(i * transit.SAMPLE_MS) and
                all(re.fullmatch(r"-?[0-9]{1,3}\.[0-9]{8}", part) for part in parts[1:]),
                "Invalid origin worker time or numeric format.")
        muted = tuple(map(float, parts[1:5]))
        difference = tuple(map(float, parts[5:]))
        baseline = full["samples"][i]
        require(all(m >= 0 and abs(baseline[name] - m - d) < 1e-10 and abs(d - expected) <= 1.001e-8
                    for name, m, d, expected in zip(FIELDS, muted, difference, contribution)),
                f"Full-minus-muted result differs from the isolated input at {i*transit.SAMPLE_MS} ms.")
        samples.append({"time_ms":i*transit.SAMPLE_MS, **dict(zip(FIELDS, difference))})
    waveform = ("\n".join(lines[6:]) + "\n").encode("ascii")
    return {"preset":preset, "samples":samples, "stdout":raw.decode("ascii"),
            "receipt":{"guest_system":base["guest_system"], "worker_pid":int(ident[4]),
                       "source_sha256":model_hash, "interpreter_sha256":base["interpreter_sha256"],
                       "ventilation_stdout_sha256":vent["stdout_sha256"], "transit_stdout_sha256":base["stdout_sha256"],
                       "stdout_sha256":sha256(raw).hexdigest(), "waveform_sha256":sha256(waveform).hexdigest(),
                       "sample_count":COUNT, "host_elapsed_ns":elapsed_ns}}


# Input is restricted to the two already verified captured runs and the bundled AWK source.
_RUN = """set -eu
export LC_ALL=C
umask 077
dir=$(mktemp -d /tmp/ecg-origin.XXXXXXXX)
trap 'rm -f "$dir/model.awk" "$dir/ventilation.txt" "$dir/transit.txt"; rmdir "$dir"' EXIT
cd "$dir"
awk 'BEGIN {f="model.awk"} $0=="%%VENTILATION%%" {f="ventilation.txt";next} $0=="%%TRANSIT%%" {f="transit.txt";next} {print > f}'
digest() { openssl dgst -sha256 "$1" | awk '{print $NF}'; }
exe=$(command -v awk)
sh -c 'exec "$1" -v worker_pid="$$" -v preset="$2" -v source_index="$3" -v side="$4" -v system_name="$5" -v model_hash="$6" -v vent_hash="$7" -v transit_hash="$8" -v interpreter_hash="$9" -f model.awk ventilation.txt transit.txt' run "$exe" PRESET PICK SIDE "$(uname -srm)" "$(digest model.awk)" "$(digest ventilation.txt)" "$(digest transit.txt)" "$(digest "$exe")"
"""


def record_case(ssh, full, source_index, side):
    script = _RUN.replace("PRESET", full["preset"]).replace("PICK", str(source_index)).replace("SIDE", side)
    data = (model_bytes() + b"%%VENTILATION%%\n" + full["upstream_stdout"].encode("ascii") +
            b"%%TRANSIT%%\n" + full["stdout"].encode("ascii"))
    started = perf_counter_ns()
    try:
        result = subprocess.run([*ssh, script], input=data, capture_output=True, timeout=15)
    except subprocess.TimeoutExpired:
        raise RuntimeError("The QNX omission worker timed out.") from None
    elapsed = perf_counter_ns() - started
    if result.returncode:
        raise RuntimeError("The QNX omission worker failed. Check the guest connection and interpreter.")
    try:
        return decode(result.stdout, source_index, side, full, elapsed)
    except ValueError as error:
        raise RuntimeError("The QNX omission reply failed verification.") from error


def assemble(mode, source_index, side, cases):
    return {"schema":SCHEMA, "mode":mode, "source_index":source_index, "side":side,
            "sample_ms":transit.SAMPLE_MS, "duration_ms":transit.DURATION_MS, "cases":cases}


def acquire(ssh, payload, mode):
    source_index, side = selection(payload)
    require(mode in ("live", "recorded"), "Unknown capture mode.")
    cases = [record_case(ssh, full, source_index, side) for full in recorded_inputs()]
    return assemble(mode, source_index, side, cases)


class OriginTarget:
    def __init__(self, ssh):
        self.ssh = tuple(ssh or ())
        self.busy = Lock()

    def execute(self, payload):
        selection(payload)
        if not self.ssh:
            raise RuntimeError("Connect a QNX guest to run a new source omission.")
        if not self.busy.acquire(blocking=False):
            raise RuntimeError("The QNX omission worker is busy.")
        try:
            return acquire(self.ssh, payload, "live")
        finally:
            self.busy.release()


def verify(proof):
    require(isinstance(proof, dict) and proof.get("schema") == SCHEMA and proof.get("mode") in ("recorded", "live"),
            "Choose an exported QNX origin verification.")
    source_index, side = selection({key:proof.get(key) for key in ("source_index", "side")})
    cases = proof.get("cases")
    require(isinstance(cases, list) and len(cases) == 2, "Expected both QNX omission runs.")
    checked = []
    for case, full in zip(cases, recorded_inputs()):
        require(isinstance(case, dict) and isinstance(case.get("stdout"), str) and isinstance(case.get("receipt"), dict),
                "Missing QNX omission stdout or receipt.")
        checked.append(decode(case["stdout"].encode("ascii"), source_index, side, full, case["receipt"].get("host_elapsed_ns")))
    result = assemble(proof["mode"], source_index, side, checked)
    require(same_json(proof, result), "Exported origin samples or receipt differ from original QNX stdout.")
    archives = [json.loads(path.read_bytes()) for path in (ARCHIVE, OPPOSING)]
    if result["mode"] == "recorded":
        require(any(same_json(result, archive) for archive in archives),
                "Recorded origin verification differs from its original captures.")
    else:
        saved_hashes = {case["receipt"]["stdout_sha256"] for archive in archives for case in archive["cases"]}
        require(all(case["receipt"]["stdout_sha256"] not in saved_hashes for case in checked),
                "A recorded omission worker cannot be relabeled live.")
    return result


def valid_time(ms):
    return type(ms) is int and 0 <= ms <= transit.DURATION_MS and ms % transit.SAMPLE_MS == 0


def verify_document(payload):
    if isinstance(payload, dict) and payload.get("schema") == POINT:
        view = payload.get("view")
        require(payload.keys() == {"schema", "view", "proof"} and isinstance(view, dict) and
                view.keys() == {"at_ms", "preset", "mode"} and view["preset"] in transit.PRESETS and
                view["mode"] in ("amount", "difference") and valid_time(view["at_ms"]), "Invalid origin point or time cursor.")
        return {"schema":POINT, "view":view, "proof":verify(payload["proof"])}
    return verify(payload)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Verify two QNX omission runs and reproduce their source contribution.")
    parser.add_argument("--verify", required=True, type=Path, metavar="PROOF.json")
    parser.add_argument("--at-ms", type=int, help="native readout time on the 0..20000 ms grid")
    args = parser.parse_args(argv)
    try:
        with args.verify.open("rb") as f:
            data = f.read(MAX_DOCUMENT+1)
        require(len(data) <= MAX_DOCUMENT, "Choose an origin recording under 2 MiB.")
        saved = verify_document(json.loads(data))
        view = saved.get("view", {})
        run = saved["proof"] if saved["schema"] == POINT else saved
        ms = args.at_ms if args.at_ms is not None else view.get("at_ms", 2580)
        require(valid_time(ms), "Select a readout time on the native 20 ms grid.")
    except (ValueError, OSError, RecursionError) as error:
        parser.exit(2, f"Origin verification failed: {error}\n")
    start = run["source_index"] * transit.SAMPLE_MS
    end = start + transit.SAMPLE_MS
    print(f"PASS {run['mode']} {run['side']} source [{start}, {end}) ms; readout {ms} ms")
    brain = {}
    for case in run["cases"]:
        row = case["samples"][ms // transit.SAMPLE_MS]
        brain[case["preset"]] = row["brain_u"]
        print(f"{case['preset']} QNX PID {case['receipt']['worker_pid']}: " +
              "  ".join(f"{name}={row[name]:.8f}" for name in FIELDS))
        print("Original QNX stdout SHA-256", case["receipt"]["stdout_sha256"])
    preset = view.get("preset", "obstructed")
    other = "symmetric" if preset == "obstructed" else "obstructed"
    print(f"Cerebral source difference ({preset} minus {other}): {brain[preset]-brain[other]:+.8f} U")
    return 0


if __name__ == "__main__":
    main()
