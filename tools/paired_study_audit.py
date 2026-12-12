"""Check an exported cerebral or valve comparison against the native QNX transcripts."""
import argparse
import json
import math
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from pump_target import require
from receipt_json import same_json
from tools import cerebral_audit, loadstep_audit


def check(pair):
    require(isinstance(pair, dict) and pair.keys() == {"schema", "low", "high", "position"},
            "Expected a complete paired study.")
    brain = pair["schema"] == "ecg-cerebral-pair/v1"
    require(brain or pair["schema"] == "ecg-valve-pair/v1", "Unknown study type.")
    audit = cerebral_audit if brain else loadstep_audit
    archive = audit.reconstruct(audit.TRANSCRIPT.read_bytes())
    require(same_json(archive, json.loads(audit.ARCHIVE.read_bytes())), "Bundled archive differs from transcripts.")
    low, high = (audit.audit_export(pair[arm], archive) for arm in ("low", "high"))
    first, second = low["receipt"], high["receipt"]
    require(low["mode"] == high["mode"] and first["guest_elf_sha256"] == second["guest_elf_sha256"] and
            int(first["reply_ns"]) <= int(second["send_ns"]) and first["send_ns"] != second["send_ns"],
            "Inconsistent target mode, executable or transaction order.")
    if low["mode"] == "live":
        clocks = ("send_ns", "receive_ns", "done_ns", "reply_ns")
        for receipt in (first, second):
            for case in archive["cases"]:
                recorded = case["receipt"]
                require(any(receipt[k] != recorded[k] for k in clocks) and
                        (receipt["send_ns"], receipt["caller_pid"]) != (recorded["send_ns"], recorded["caller_pid"]),
                        "A captured QNX transaction was reused.")
    if brain:
        require((low["compliance_milli"], high["compliance_milli"]) == (80, 320) and
                low["step_pct"] == high["step_pct"] and low["source_waveform_sha256"] == high["source_waveform_sha256"],
                "The cerebral arms need matching cardiac input and ordered compliances.")
    else:
        require((low["step_pct"], high["step_pct"]) == (75, 145), "Incorrect valve pair order.")
    pos = pair["position"]
    keys = {"beat", "time_ms", "compliance_milli"} if brain else {"beat", "time_ms"}
    require(isinstance(pos, dict) and pos.keys() == keys and type(pos["beat"]) is int and
            1 <= pos["beat"] <= len(low["beats"]) and type(pos["time_ms"]) in (int, float) and
            math.isfinite(pos["time_ms"]) and 0 <= pos["time_ms"] <= low["period_ms"], "Invalid review cursor.")
    if brain:
        require(pos["time_ms"] % low["receipt"]["cerebral_step_ms"] == 0, "Cursor lies between native samples.")
        require(type(pos["compliance_milli"]) is int and pos["compliance_milli"] in (80, 320), "Invalid selected arm.")
    else:
        require(float(pos["time_ms"] * 4).is_integer(), "Valve cursor must fall on a 0.25 ms tick.")
    return low, high


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("study", type=Path)
    args = parser.parse_args()
    try:
        pair = json.loads(args.study.read_bytes())
        runs = check(pair)
        for arm, run in zip(("low", "high"), runs):
            receipt = run["receipt"]
            print(f"PASS {arm} / {run['mode']} / caller {receipt['caller_pid']} -> worker {receipt['worker_pid']} / "
                  f"{receipt['sample_count']} samples / {receipt['roundtrip_ns']/1e6:.3f} ms IPC")
        print("Restored cursor", pair["position"])
    except (OSError, KeyError, TypeError, ValueError, StopIteration) as error:
        parser.exit(1, f"Paired study audit failed: {error}\n")


if __name__ == "__main__":
    main()
