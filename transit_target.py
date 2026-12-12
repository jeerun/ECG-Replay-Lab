"""Run and independently replay a ventilation-driven QNX first-pass tracer phantom."""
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
import ventilation_target as lung

ROOT = Path(__file__).resolve().parent
MODEL = ROOT / "native/transit.awk"
ARCHIVE = ROOT / "evidence/qnx-transit.json"
PRESETS = lung.PRESETS
SAMPLE_MS, PULSE_MS, DURATION_MS = 20, 1800, 20000
FIELDS = ("left_u", "right_u", "arterial_u", "brain_u", "exhaled_u", "drained_u", "input_u")
SETTINGS = {"mixing_ml_per_side":1200, "input_u_per_ml":0.1, "pulmonary_tau_s":2.8,
            "arterial_tau_s":1.5, "brain_tau_s":2.0, "brain_fraction":0.15}


def model_bytes():
    return MODEL.read_bytes().replace(b"\r\n", b"\n")


def lung_input(preset):
    """Recover the exact numeric bytes computed by the upstream QNX process."""
    runs = json.loads(lung.ARCHIVE.read_bytes())["cases"]
    matches = [run for run in runs if run["preset"] == preset]
    require(len(matches) == 1, "Missing upstream ventilation protocol.")
    run = lung.verify(matches[0])
    rows = run["stdout"].split("\n", 4)[4].encode("ascii")
    require(sha256(rows).hexdigest() == run["receipt"]["waveform_sha256"],
            "Ventilation driver differs from its QNX waveform.")
    return run, rows


def mass_history(samples):
    """Independent survival-fraction recurrence over the measured regional displacements."""
    dt = SAMPLE_MS / 1000
    retain_lung, retain_artery, retain_brain = (
        math.exp(-dt / SETTINGS[key]) for key in ("pulmonary_tau_s", "arterial_tau_s", "brain_tau_s"))
    left = right = artery = brain = expired = drained = introduced = 0.0
    yield (left, right, artery, brain, expired, drained, introduced)
    for tick in range(DURATION_MS // SAMPLE_MS):
        i = tick % (len(samples) - 1)
        retained = []
        pulmonary_out = 0.0
        for key, amount in (("left_ml", left), ("right_ml", right)):
            before, after = samples[i][key], samples[i+1][key]
            air_in = max(after-before, 0) if tick*SAMPLE_MS < PULSE_MS else 0
            # The expired volume removes its alveolar mixed fraction. Fresh
            # inspirate contributes tracer only in the first marked breath.
            air_out = max(before-after, 0)
            removed = amount * air_out / (SETTINGS["mixing_ml_per_side"] + before)
            tagged = air_in * SETTINGS["input_u_per_ml"]
            pool = amount + tagged - removed
            remaining = retain_lung * pool
            retained.append(remaining)
            pulmonary_out += pool - remaining
            introduced += tagged
            expired += removed
        left, right = retained
        brain_stay, artery_stay = brain * retain_brain, artery * retain_artery
        leaving_artery = artery - artery_stay
        to_brain = SETTINGS["brain_fraction"] * leaving_artery
        drained += (brain-brain_stay) + (leaving_artery-to_brain)
        artery, brain = artery_stay + pulmonary_out, brain_stay + to_brain
        yield (left, right, artery, brain, expired, drained, introduced)


def decode(raw, preset, elapsed_ns, mode, upstream=None):
    require(preset in PRESETS and mode in ("live", "recorded") and
            type(elapsed_ns) is int and 0 < elapsed_ns < 2**53, "Invalid transit acquisition metadata.")
    require(len(raw) < 180000 and raw.endswith(b"\n") and b"\r" not in raw, "Invalid transit output framing.")
    if upstream is None:
        upstream, _ = lung_input(preset)
    header = raw.decode("ascii").splitlines()
    count = DURATION_MS // SAMPLE_MS + 1
    require(len(header) == 5+count, "Missing sample on the 20 ms transport clock.")
    ident = re.fullmatch(r"TRANSIT1 (symmetric|obstructed) ([1-9][0-9]{0,9})", header[0])
    source_hash = sha256(model_bytes()).hexdigest()
    driver = upstream["receipt"]
    require(ident and ident[1] == preset and int(ident[2]) < 2**31 and
            header[1:5] == ["SYSTEM "+driver["guest_system"], "SOURCE "+source_hash,
                            "INPUT "+" ".join((driver["waveform_sha256"], driver["stdout_sha256"], str(driver["worker_pid"]))),
                            "INTERPRETER "+driver["interpreter_sha256"]],
            "Guest identity, transit source, interpreter or upstream lung waveform differs.")
    samples = []
    for i, (line, expected) in enumerate(zip(header[5:], mass_history(upstream["samples"]))):
        t = i*SAMPLE_MS
        fields = line.split(" ")
        require(len(fields) == len(FIELDS)+1 and fields[0] == str(t) and
                all(re.fullmatch(r"[0-9]{1,3}\.[0-9]{8}", v) for v in fields[1:]),
                "Invalid transit sample time, units, or precision.")
        actual = tuple(map(float, fields[1:]))
        require(abs(sum(actual[:-1]) - actual[-1]) <= 4e-8,
                f"Tracer mass balance fails at {t} ms.")
        require(all(abs(observed-reference) <= 5.01e-9 for observed,reference in zip(actual, expected)),
                f"Transfer differs from replay of upstream lung samples at {t} ms.")
        samples.append({"time_ms":t, **dict(zip(FIELDS, actual))})
    waveform = ("\n".join(header[5:]) + "\n").encode("ascii")
    return {"schema":"ecg-transit/v1", "backend":"qnx", "mode":mode, "preset":preset,
            "duration_ms":DURATION_MS, "sample_ms":SAMPLE_MS, "pulse_ms":PULSE_MS,
            "settings":dict(SETTINGS), "upstream_receipt":dict(driver), "upstream_stdout":upstream["stdout"],
            "samples":samples, "stdout":raw.decode("ascii"),
            "receipt":{"guest_system":driver["guest_system"], "worker_pid":int(ident[2]),
                       "source_sha256":source_hash, "input_sha256":driver["waveform_sha256"],
                       "interpreter_sha256":driver["interpreter_sha256"], "waveform_sha256":sha256(waveform).hexdigest(),
                       "stdout_sha256":sha256(raw).hexdigest(), "host_elapsed_ns":elapsed_ns, "sample_count":count}}


# Split the fixed solver source and verified waveform into distinct guest files.
# awk receives the waveform as its data file. The guest hashes the bytes it read.
_DELIMITER = b"%%VENTILATION_ROWS%%\n"
_RUN = """set -eu
export LC_ALL=C
umask 077
dir=$(mktemp -d /tmp/ecg-transit.XXXXXXXX)
trap 'rm -f "$dir/model.awk" "$dir/lung.txt" "$dir/upstream.txt"; rmdir "$dir"' EXIT
cd "$dir"
awk '$0=="%%VENTILATION_ROWS%%" { waveform=1; next } waveform { print > "upstream.txt"; next } { print > "model.awk" }'
sed '1,4d' upstream.txt > lung.txt
upstream_pid=$(awk 'NR==1 {print $3; exit}' upstream.txt)
upstream_hash=$(openssl dgst -sha256 upstream.txt | awk '{ print $NF }')
exe=$(command -v awk)
model_hash=$(openssl dgst -sha256 model.awk | awk '{ print $NF }')
input_hash=$(openssl dgst -sha256 lung.txt | awk '{ print $NF }')
exe_hash=$(openssl dgst -sha256 "$exe" | awk '{ print $NF }')
system_name=$(uname -srm)
sh -c 'exec "$1" -v preset="$2" -v worker_pid="$$" -v system_name="$3" -v model_hash="$4" -v input_hash="$5" -v interpreter_hash="$6" -v upstream_stdout_hash="$7" -v upstream_pid="$8" -f model.awk lung.txt' run "$exe" PRESET "$system_name" "$model_hash" "$input_hash" "$exe_hash" "$upstream_hash" "$upstream_pid"
"""


def acquire(ssh, preset, mode):
    require(preset in PRESETS and mode in ("live", "recorded"), "Unknown tracer protocol.")
    if mode == "live":
        upstream = lung.VentilationTarget(ssh).execute({"preset":preset})
    else:
        upstream, _ = lung_input(preset)
    payload = model_bytes() + _DELIMITER + upstream["stdout"].encode("ascii")
    start = perf_counter_ns()
    try:
        reply = subprocess.run([*ssh, _RUN.replace("PRESET", preset)], input=payload, capture_output=True, timeout=15)
    except subprocess.TimeoutExpired:
        raise RuntimeError("The QNX tracer worker timed out.") from None
    elapsed = perf_counter_ns() - start
    if reply.returncode:
        raise RuntimeError("The QNX tracer worker failed. Check the guest connection and awk installation.")
    try:
        return decode(reply.stdout, preset, elapsed, mode, upstream)
    except ValueError as error:
        raise RuntimeError("The QNX tracer reply failed verification.") from error


def check_reference(run):
    archive = json.loads(ARCHIVE.read_bytes())
    matches = [r for r in archive["cases"] if r["preset"] == run["preset"]]
    require(len(matches) == 1, "Missing recorded tracer reference.")
    reference = matches[0]
    if run["mode"] == "recorded":
        require(same_json(run, reference), "Recorded tracer study differs from the original capture.")
    else:
        require(all(run["receipt"][k] == reference["receipt"][k] for k in
                    ("guest_system", "source_sha256", "interpreter_sha256", "input_sha256", "waveform_sha256")),
                "The new acquisition differs from the reference protocol.")
        require(run["stdout"] != reference["stdout"], "The original recording cannot be relabeled live.")
    return run


class TransitTarget:
    def __init__(self, ssh):
        self.ssh = tuple(ssh or ())
        self.busy = Lock()

    def execute(self, request):
        preset = lung.preset_for(request)
        if not self.ssh:
            raise RuntimeError("Connect a QNX guest to acquire a new tracer study.")
        if not self.busy.acquire(blocking=False):
            raise RuntimeError("The QNX tracer worker is busy.")
        try:
            return check_reference(acquire(self.ssh, preset, "live"))
        finally:
            self.busy.release()


def verify(saved):
    require(isinstance(saved, dict) and isinstance(saved.get("receipt"), dict) and
            isinstance(saved.get("stdout"), str), "Choose an exported tracer study with its guest transcript.")
    require(isinstance(saved.get("upstream_stdout"), str) and isinstance(saved.get("upstream_receipt"), dict),
            "The original QNX ventilation transaction is missing.")
    upstream = lung.check_reference(lung.decode(saved["upstream_stdout"].encode("ascii"), saved.get("preset"),
                                   saved["upstream_receipt"].get("host_elapsed_ns"), saved.get("mode")))
    require(same_json(saved["upstream_receipt"], upstream["receipt"]), "Incorrect upstream worker receipt.")
    checked = decode(saved["stdout"].encode("ascii"), saved.get("preset"),
                     saved["receipt"].get("host_elapsed_ns"), saved.get("mode"), upstream)
    require(same_json(saved, checked), "Exported tracer measurements or receipt differ from guest stdout.")
    return check_reference(checked)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Verify the QNX tracer transcript, upstream lung input and per-sample mass balance.")
    parser.add_argument("--verify", required=True, type=Path, metavar="STUDY.json")
    parser.add_argument("--at-ms", type=int, help="inspect the native 0..20000 ms tracer sample on the 20 ms grid")
    args = parser.parse_args(argv)
    path = args.verify
    try:
        with path.open("rb") as stream:
            data = stream.read(1024*1024+1)
        require(len(data) <= 1024*1024, "Choose a tracer recording under 1 MiB.")
        run = verify(json.loads(data))
        if args.at_ms is not None:
            require(0 <= args.at_ms <= DURATION_MS and args.at_ms % SAMPLE_MS == 0,
                    "Choose a native cursor on the 20 ms grid from 0 to 20000 ms.")
            index = args.at_ms // SAMPLE_MS
            peer = next(case for case in json.loads(ARCHIVE.read_bytes())["cases"]
                        if case["preset"] != run["preset"])
            peer_sample = verify(peer)["samples"][index]
    except (ValueError, OSError, RecursionError) as exc:
        parser.exit(2, f"Transit verification failed: {exc}\n")
    r = run["receipt"]
    print(f"PASS {run['mode']} {run['preset']}: {r['sample_count']} QNX samples from worker {r['worker_pid']}")
    print(f"Upstream lung worker {run['upstream_receipt']['worker_pid']}; guest stdout SHA-256 {run['upstream_receipt']['stdout_sha256']}")
    print("Upstream lung SHA-256", r["input_sha256"])
    print("Transit waveform SHA-256", r["waveform_sha256"])
    print("Original guest stdout SHA-256", r["stdout_sha256"])
    print(f"Transit host transport time (reported): {r['host_elapsed_ns']/1e6:.3f} ms")
    if args.at_ms is not None:
        s = run["samples"][index]
        print(f"At {args.at_ms} ms: " + "  ".join(f"{name}={s[name]:.8f}" for name in FIELDS))
        delta = s["brain_u"] - peer_sample["brain_u"]
        residual = sum(s[name] for name in FIELDS[:-1])-s["input_u"]
        print(f"Brain difference ({run['preset']} minus {peer['preset']}): {delta:+.8f} U")
        print(f"Mass residual (pools + exits - input): {residual:+.8f} U")


if __name__ == "__main__":
    main()
