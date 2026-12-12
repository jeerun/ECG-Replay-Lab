"""Capture the QNX two-compartment ventilator phantom and independently check its RC solution."""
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

ROOT = Path(__file__).resolve().parent
ARCHIVE = ROOT / "evidence/qnx-ventilation.json"
MODEL = ROOT / "native/ventilation.awk"
PRESETS = ("symmetric", "obstructed")
PERIOD_MS, INSPIRATION_MS, SAMPLE_MS = 5000, 1800, 20
PEEP, DRIVE, COMPLIANCE = 5, 10, .035
FIELDS = ("airway_cmh2o", "left_ml", "right_ml", "left_ml_s", "right_ml_s")


def preset_for(request):
    require(isinstance(request, dict) and request.keys() == {"preset"} and request["preset"] in PRESETS,
            "Choose the symmetric or obstructed ventilation preset.")
    return request["preset"]


def model_bytes():
    return MODEL.read_bytes().replace(b"\r\n", b"\n")


def expected_compartment(time_ms, resistance):
    """Solve both pressure plateaux analytically at the periodic fixed point."""
    tau_ms = 1000 * resistance * COMPLIANCE
    rise = math.exp(-INSPIRATION_MS / tau_ms)
    fall = math.exp(-(PERIOD_MS - INSPIRATION_MS) / tau_ms)
    maximum = DRIVE * COMPLIANCE * (1 - rise) / (1 - rise * fall)
    phase = time_ms % PERIOD_MS
    if phase < INSPIRATION_MS:
        pressure = DRIVE
        volume = DRIVE * COMPLIANCE + (maximum * fall - DRIVE * COMPLIANCE) * math.exp(-phase / tau_ms)
    else:
        pressure = 0
        volume = maximum * math.exp(-(phase - INSPIRATION_MS) / tau_ms)
    return volume * 1000, (pressure - volume / COMPLIANCE) / resistance * 1000


def decode(raw, preset, elapsed_ns, mode):
    require(preset in PRESETS and mode in ("recorded", "live") and type(elapsed_ns) is int and 0 < elapsed_ns < 2**53,
            "Invalid ventilation acquisition metadata.")
    left_r = 32 if preset == "obstructed" else 8
    samples, receipt = _parse_waveform(raw, preset, model_bytes(), left_r)
    receipt["host_elapsed_ns"] = elapsed_ns
    return {"schema":"ecg-ventilation/v1", "mode":mode, "backend":"qnx", "preset":preset,
            "sample_ms":SAMPLE_MS, "period_ms":PERIOD_MS, "inspiration_ms":INSPIRATION_MS,
            "settings":{"peep_cmh2o":PEEP, "drive_cmh2o":DRIVE,
                        "left_compliance_l_cmh2o":COMPLIANCE, "right_compliance_l_cmh2o":COMPLIANCE,
                        "left_resistance_cmh2o_s_l":left_r, "right_resistance_cmh2o_s_l":8},
            "samples":samples, "stdout":raw.decode("ascii"), "receipt":receipt}


def _parse_waveform(raw, preset, source, left_r):
    """Check guest output against a fixed model without inventing transport metadata."""
    require(len(raw) < 40_000 and raw.endswith(b"\n") and b"\r" not in raw, "Invalid ventilation output framing.")
    lines = raw.decode("ascii").splitlines()
    count = PERIOD_MS // SAMPLE_MS + 1
    require(len(lines) == 4 + count, "Incomplete ventilation breath.")
    identity = re.fullmatch(r"VENTILATION1 (symmetric|obstructed) ([1-9][0-9]{0,9})", lines[0])
    system = re.fullmatch(r"SYSTEM (QNX 8\.0\.0 [a-zA-Z0-9_-]{1,32})", lines[1])
    model_hash = sha256(source).hexdigest()
    interpreter = re.fullmatch(r"INTERPRETER ([0-9a-f]{64})", lines[3])
    require(identity and identity[1] == preset and int(identity[2]) < 2**31 and system and
            lines[2] == "SOURCE " + model_hash and interpreter,
            "Guest identity, model source, or ventilation protocol differs.")
    samples = []
    for i, line in enumerate(lines[4:]):
        t = i * SAMPLE_MS
        fields = line.split(" ")
        require(len(fields) == 6 and fields[0] == str(t) and all(re.fullmatch(r"-?\d{1,4}\.\d{6}", f) for f in fields[1:]),
                "Invalid ventilation sample grid or precision.")
        values = tuple(map(float, fields[1:]))
        lv, lq = expected_compartment(t, left_r)
        rv, rq = expected_compartment(t, 8)
        pressure = PEEP + (DRIVE if t % PERIOD_MS < INSPIRATION_MS else 0)
        require(all(abs(a - b) <= .00000051 for a, b in zip(values, (pressure, lv, rv, lq, rq))),
                "Guest sample differs from the independent two-compartment RC solution.")
        samples.append({"time_ms":t, **dict(zip(FIELDS, values))})
    waveform = ("\n".join(lines[4:]) + "\n").encode("ascii")
    return samples, {"guest_system":system[1], "worker_pid":int(identity[2]), "source_sha256":model_hash,
                     "interpreter_sha256":interpreter[1], "sample_count":count,
                     "waveform_sha256":sha256(waveform).hexdigest(), "stdout_sha256":sha256(raw).hexdigest()}


# stdin is the fixed model source. All command text is constant except an allowlisted preset.
_RUN = """set -eu
export LC_ALL=C
umask 077
dir=$(mktemp -d /tmp/ecg-lung.XXXXXXXX)
trap 'rm -f "$dir/model.awk"; rmdir "$dir"' EXIT
cat > "$dir/model.awk"
exe=$(command -v awk)
model_hash=$(openssl dgst -sha256 "$dir/model.awk" | awk '{print $NF}')
exe_hash=$(openssl dgst -sha256 "$exe" | awk '{print $NF}')
system_name=$(uname -srm)
sh -c 'exec "$1" -v preset="$2" -v worker_pid="$$" -v system_name="$3" -v model_hash="$4" -v interpreter_hash="$5" -f "$6"' run "$exe" PRESET "$system_name" "$model_hash" "$exe_hash" "$dir/model.awk"
"""


def _run_model(ssh, preset, source):
    """Internal transport for fixed model programs. Never pass user-supplied code."""
    require(preset in PRESETS, "Unsupported ventilation preset.")
    started = perf_counter_ns()
    result = subprocess.run([*ssh, _RUN.replace("PRESET", preset)], input=source,
                            capture_output=True, timeout=12)
    elapsed = perf_counter_ns() - started
    if result.returncode:
        raise RuntimeError("The QNX ventilation runner failed. Check the guest connection and awk installation.")
    return result.stdout, elapsed


class VentilationTarget:
    def __init__(self, ssh):
        self.ssh = tuple(ssh or ())
        self.busy = Lock()

    def execute(self, request):
        preset = preset_for(request)
        if not self.ssh:
            raise RuntimeError("Connect a QNX guest to acquire a new ventilation cycle.")
        if not self.busy.acquire(blocking=False):
            raise RuntimeError("The QNX ventilation runner is busy.")
        try:
            stdout, elapsed = _run_model(self.ssh, preset, model_bytes())
            try:
                return check_reference(decode(stdout, preset, elapsed, "live"))
            except ValueError as error:
                raise RuntimeError("The QNX ventilation reply failed verification.") from error
        except subprocess.TimeoutExpired:
            raise RuntimeError("The QNX ventilation runner timed out.") from None
        finally:
            self.busy.release()


def check_reference(checked):
    archive = json.loads(ARCHIVE.read_bytes())
    matches = [r for r in archive["cases"] if r["preset"] == checked["preset"]]
    require(len(matches) == 1, "Missing reference capture for this ventilation preset.")
    reference = matches[0]
    require(all(checked["receipt"][key] == reference["receipt"][key] for key in
                ("guest_system", "source_sha256", "interpreter_sha256", "waveform_sha256")),
            "The guest platform, interpreter, source, or waveform differs from the recorded QNX preset.")
    if checked["mode"] == "recorded":
        require(same_json(checked, reference), "Recorded study differs from the original acquisition.")
    else:
        require(all(checked["stdout"] != r["stdout"] for r in archive["cases"]),
                "A reference capture cannot be relabeled as a live acquisition.")
    return checked


def verify(saved):
    """Replay the exported guest transcript. Host elapsed time is transport metadata."""
    require(isinstance(saved, dict) and isinstance(saved.get("stdout"), str) and
            isinstance(saved.get("receipt"), dict), "Choose a ventilation study with guest stdout and a receipt.")
    checked = decode(saved["stdout"].encode("ascii"), saved.get("preset"),
                     saved["receipt"].get("host_elapsed_ns"), saved.get("mode"))
    require(same_json(saved, checked), "Exported measurements or receipt differ from guest stdout.")
    return check_reference(checked)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Verify a simulated ventilation study against its QNX transcript and the analytic RC model.")
    parser.add_argument("--verify", required=True, type=Path, metavar="STUDY.json")
    path = parser.parse_args(argv).verify
    try:
        with path.open("rb") as stream:
            raw = stream.read(1024 * 1024 + 1)
        require(len(raw) <= 1024 * 1024, "Choose a ventilation study under 1 MiB.")
        run = verify(json.loads(raw))
    except (OSError, ValueError, RecursionError) as error:
        parser.exit(2, f"Ventilation verification failed: {error}\n")
    receipt = run["receipt"]
    print(f"PASS {run['mode']} {run['preset']}: {receipt['sample_count']} QNX samples, "
          f"{receipt['guest_system']}, awk PID {receipt['worker_pid']}")
    print("Waveform SHA-256", receipt["waveform_sha256"])
    print("Guest stdout SHA-256", receipt["stdout_sha256"])
    print(f"Host transport time (reported): {receipt['host_elapsed_ns'] / 1e6:.3f} ms")


if __name__ == "__main__":
    main()
