"""Recalculate a stage difference from the original receiver ledgers using only Python."""
from math import isclose

from recorder import build_recording


def _match(expected, actual, path):
    """Compare integer clocks and IDs exactly, allowing rounding only in derived floats."""
    if isinstance(expected, dict) and isinstance(actual, dict):
        for key, value in expected.items():
            if key not in actual:
                raise ValueError(f"Missing {path}.{key}")
            _match(value, actual[key], f"{path}.{key}")
        return
    if isinstance(expected, list) and isinstance(actual, list) and len(expected) == len(actual):
        for index, (left, right) in enumerate(zip(expected, actual)):
            _match(left, right, f"{path}[{index}]")
        return
    if isinstance(expected, float) and type(actual) in (int, float):
        if abs(actual) <= 2**64 and isclose(expected, actual, rel_tol=1e-13, abs_tol=1e-9):
            return
    elif type(expected) is type(actual) and expected == actual:
        return
    raise ValueError(f"Evidence mismatch at {path}")


def _from_ledger(receipt, stage):
    run = build_recording(receipt)
    if not run["ledger_complete"]:
        raise ValueError("A full packet ledger is required to verify a stage difference.")
    rows = [(i, p) for i, p in enumerate(run["packets"]) if p["stage"] == stage]
    modes = {p["mode"] for _, p in rows}
    if len(rows) < 2 or len(modes) != 1 or rows[-1][0] - rows[0][0] + 1 != len(rows):
        raise ValueError("The selected stage needs consecutive packets in one input mode.")
    highest = -1
    for packet in run["packets"]:
        seen = packet["stage"]
        if seen is None:
            continue
        if seen < highest and stage in (seen, highest):
            raise ValueError("The selected stage appears out of order.")
        highest = max(highest, seen)

    gaps = []
    intervals = []
    for (before_i, before), (after_i, after) in zip(rows, rows[1:]):
        gap = int(after["arrival_ns"]) - int(before["arrival_ns"])
        gaps.append(gap)
        intervals.append({
            "ordinal": len(intervals) + 1, "from_packet_index": before_i, "to_packet_index": after_i,
            "from_seq": before["seq"], "to_seq": after["seq"],
            "from_ns": before["arrival_ns"], "to_ns": after["arrival_ns"], "gap_ns": str(gap),
        })
    count = len(gaps)
    longest = max(gaps)
    summary = {
        "mean": sum(gaps) / count / 1_000_000,
        "p95": sorted(gaps)[(95 * count + 99) // 100 - 1] / 1_000_000,
        "max": longest / 1_000_000,
    }
    check_name = f"Stage {stage + 1} received data at the planned cadence"
    checks = [c["passed"] for c in run["checks"] if c["check"] == check_name]
    check = ("PASS" if checks[0] else "FAIL") if len(checks) == 1 else None
    return {
        "run_id": run["run_id"], "backend": run["backend"], "recorded_verdict": run["verdict"],
        "ledger_complete": True, "clock_resolution_ns": run["clock_resolution_ns"],
        "stage_evidence": {
            "mode": rows[0][1]["mode"], "coverage_note": None, "packet_count": len(rows),
            "interval_count": count, "summary_ms": summary, "recorded_cadence_check": check,
            "mean_acceptance_band_ms": [34, 46] if check else None,
            "longest_interval_limit_ms": run["timing_allowance_ms"] if check else None,
            "longest": intervals[gaps.index(longest)], "intervals": intervals,
        },
    }


def verify_stage_difference(report, subject, reference):
    """Verify the numbers and both sets of endpoints in a complete two-run comparison."""
    if not isinstance(report, dict) or report.get("schema") != "ecg-replay-lab/cadence-comparison/v1":
        raise ValueError("Expected an exported ECG Replay Lab stage comparison.")
    number = report.get("stage_number")
    if type(number) is not int or not 1 <= number <= 16:
        raise ValueError("The report must select a numbered stage.")
    if report.get("comparable") is not True:
        raise ValueError("This report contains no comparable stage difference.")
    a, b = (_from_ledger(receipt, number - 1) for receipt in (subject, reference))
    first, second = a["stage_evidence"], b["stage_evidence"]
    if a["run_id"] == b["run_id"] or first["mode"] != second["mode"]:
        raise ValueError("A stage difference requires distinct runs with matching input modes.")
    delta = {key: second["summary_ms"][key] - value for key, value in first["summary_ms"].items()}
    _match({"reason": None, "subject": a, "reference": b, "delta_reference_minus_subject_ms": delta},
           report, "report")
    return number, first["interval_count"], second["interval_count"]
