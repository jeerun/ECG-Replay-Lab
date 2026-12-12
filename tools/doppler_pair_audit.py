"""Audit the aligned QNX control and paired reacquisitions from Blind comparison."""
import argparse
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from doppler_target import CLOCKS, require, verify_case
from receipt_json import same_json
from tools.doppler_audit import verify as verify_archive

CONTROL = ROOT / "evidence/qnx-doppler-control.json"


def setting(case):
    return case["angle_deg"], case["prf_hz"]


def comparison_kind(a, b):
    angle = a["angle_deg"] != b["angle_deg"]
    rate = a["prf_hz"] != b["prf_hz"]
    if angle and rate:
        return "both"
    if angle:
        return "angle"
    return "rate" if rate else "repeat"


def require_distinct(case, others):
    """PIDs can recur after a reboot. Match each guest request to its clock record."""
    r = case["receipt"]
    for other in others:
        s = other["receipt"]
        same_request = (r["caller_pid"], r["worker_pid"], r["send_ns"]) == (
            s["caller_pid"], s["worker_pid"], s["send_ns"])
        require(not same_request and any(r[k] != s[k] for k in CLOCKS),
                "The same guest execution appears in more than one capture.")


def check_reacquisition(reference, actual, elf):
    restored = verify_case(actual, elf)
    require(restored["mode"] == "live", "Expected a fresh QNX acquisition.")
    require(setting(restored) == setting(reference), "Acquired settings differ from the reference.")
    require(restored["source_waveform_sha256"] == reference["source_waveform_sha256"],
            "The two measurements use different source beats.")
    r, s = restored["receipt"], reference["receipt"]
    require(r["waveform_sha256"] == s["waveform_sha256"] and r["iq_sha256"] == s["iq_sha256"]
            and restored["iq_b64"] == reference["iq_b64"], "The acquired waveform differs from the reference.")
    return restored


def verify_control(archive, control):
    baseline, = (c for c in archive["cases"] if setting(c) == (0, 8000))
    repeat = check_reacquisition(baseline, control, archive["guest_elf_sha256"])
    require_distinct(repeat, archive["cases"])
    return repeat


def verify_pair(proof, archive, control):
    """Verify both sides against the exact references offered in the instrument."""
    require(isinstance(proof, dict) and proof.get("schema") == "ecg-doppler-pair/v1",
            "Expected an ECG Replay Lab Doppler pair.")
    for key in ("reference", "acquired"):
        require(isinstance(proof.get(key), list) and len(proof[key]) == 2,
                "A pair must contain two references and two acquired cases.")
    known = [*archive["cases"], verify_control(archive, control)]
    references = []
    for submitted in proof["reference"]:
        reference = next((case for case in known if same_json(submitted, case)), None)
        require(reference is not None, "Reference does not match a bundled QNX capture.")
        references.append(reference)
    a, b = references
    require_distinct(b, [a])
    require(any(c["mode"] == "recorded" and setting(c) == (0, 8000) for c in references),
            "Expected the aligned archival reference in the pair.")
    require(proof.get("kind") == comparison_kind(a, b), "Comparison label differs from the capture settings.")
    require(a["source_waveform_sha256"] == b["source_waveform_sha256"], "Reference source beats differ.")

    acquired = []
    for reference, new_case in zip(references, proof["acquired"]):
        measured = check_reacquisition(reference, new_case, archive["guest_elf_sha256"])
        require_distinct(measured, known + acquired)
        acquired.append(measured)
    require(int(acquired[0]["receipt"]["reply_ns"]) <= int(acquired[1]["receipt"]["send_ns"]),
            "The second live request must follow the first reply on the guest clock.")
    return acquired


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("export", nargs="?", type=Path, help="A JSON pair exported after reacquiring both sides on QNX")
    args = parser.parse_args()
    try:
        archive = verify_archive()
        control = json.loads(CONTROL.read_bytes())
        if args.export:
            captures = verify_pair(json.loads(args.export.read_bytes()), archive, control)
            print("PASS both references, two distinct sequential QNX acquisitions and reconstructed waveforms.")
        else:
            captures = [verify_control(archive, control)]
            print("PASS independent aligned control matched the archived native waveform and I/Q bytes.")
        for case in captures:
            r = case["receipt"]
            print(f"{case['angle_deg']} deg, {case['prf_hz']} Hz, {case['iq_count']} samples, "
                  f"QNX {r['caller_pid']} -> {r['worker_pid']}, {r['roundtrip_ns']/1e6:.3f} ms")
    except (TypeError, KeyError, IndexError, ValueError, OverflowError, OSError, RecursionError) as error:
        parser.exit(1, f"Doppler pair verification failed: {error}\n")
