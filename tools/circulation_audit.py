"""Verify a synchronized heart–brain export against the original native QNX transcripts."""
import argparse
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from pump_target import require
from receipt_json import same_json
from tools import cerebral_audit, loadstep_audit, paired_study_audit

ARMS = ("heart", "low", "high")
CLOCKS = ("send_ns", "receive_ns", "done_ns", "reply_ns")


def check_link(heart, brain):
    require(heart["step_pct"] == brain["step_pct"] and
            heart["receipt"]["waveform_sha256"] == brain["source_waveform_sha256"],
            "Cardiac experiment fingerprint differs from the cerebral source.")
    require(heart["period_ms"] == brain["period_ms"] and len(heart["beats"]) == len(brain["beats"]),
            "Cardiac and cerebral protocol durations differ.")
    for cardiac, cerebral in zip(heart["beats"], brain["beats"]):
        require(all(cardiac[k] == cerebral[k] for k in ("index", "phase", "resistance_pct")),
                "Mismatched beat or resistance schedule.")
        a, b = cardiac["samples"], cerebral["samples"]
        require(len(a) == len(b) and all((x["time_ms"], x["ao_mmhg"]) == (y["time_ms"], y["ao_mmhg"])
                for x, y in zip(a, b)), "An aortic input sample or sample time differs.")


def check(study):
    require(isinstance(study, dict) and study.keys() == {"schema", *ARMS, "position"} and
            study["schema"] == "ecg-circulation-study/v1", "Expected a complete heart–brain study.")
    cardiac_archive = loadstep_audit.reconstruct(loadstep_audit.TRANSCRIPT.read_bytes())
    require(same_json(cardiac_archive, json.loads(loadstep_audit.ARCHIVE.read_bytes())),
            "The cardiac archive differs from its transcripts.")
    heart = loadstep_audit.audit_export(study["heart"], cardiac_archive)
    low, high = paired_study_audit.check({"schema": "ecg-cerebral-pair/v1", "low": study["low"],
                                         "high": study["high"], "position": study["position"]})
    require(heart["mode"] == low["mode"], "The cardiac and cerebral runs use different acquisition modes.")
    check_link(heart, low)
    check_link(heart, high)
    if heart["mode"] == "live":
        require(int(heart["receipt"]["reply_ns"]) <= int(low["receipt"]["send_ns"]),
                "The first cerebral request predates the cardiac reply.")
        # The paired audit has already reconstructed and verified the cerebral archive.
        cerebral_archive = json.loads(cerebral_audit.ARCHIVE.read_bytes())
        known = [r["receipt"] for r in cardiac_archive["cases"] + cerebral_archive["cases"]]
        for run in (heart, low, high):
            receipt = run["receipt"]
            for reference in known:
                require(any(receipt[key] != reference[key] for key in CLOCKS) and
                        (receipt["send_ns"], receipt["caller_pid"]) != (reference["send_ns"], reference["caller_pid"]),
                        "A previous QNX transaction was reused.")
            known.append(receipt)
    return heart, low, high


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("study", type=Path, nargs="?", default=ROOT / "evidence/qnx-circulation-live.json")
    args = parser.parse_args()
    try:
        study = json.loads(args.study.read_bytes())
        heart, low, high = check(study)
        for label, run in zip(("Cardiac", "Cerebral 0.08", "Cerebral 0.32"), (heart, low, high)):
            r = run["receipt"]
            print(f"PASS {label} / {run['mode']} / {r['caller_pid']} -> {r['worker_pid']} / "
                  f"{r['sample_count']} samples / {r['roundtrip_ns']/1e6:.3f} ms IPC")
        cursor = study["position"]
        index = cursor["beat"] - 1
        ao_time = max(heart["beats"][index]["samples"], key=lambda row: row["ao_mmhg"])["time_ms"]
        offsets = [max(run["beats"][index]["samples"], key=lambda row: row["bed_mmhg"])["time_ms"] - ao_time
                   for run in (low, high)]
        print(f"PASS matched aortic pressure and time in all {heart['receipt']['sample_count']} rows / "
              f"saved beat {index+1}, {cursor['time_ms']} ms, C={cursor['compliance_milli']/1000:g} mL/mmHg")
        print(f"Within-beat sampled peak offsets from aortic pressure: {offsets[0]} and {offsets[1]} ms")
    except (OSError, ValueError, KeyError, TypeError, StopIteration) as error:
        parser.exit(1, f"Circulation audit failed: {error}\n")


if __name__ == "__main__":
    main()
