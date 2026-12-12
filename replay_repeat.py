"""Compare independently verified QNX omission transcripts on the shared replay clock."""
import json

from origin_target import FIELDS
from pump_target import require
from window_target import CHANGE, PRESETS


AMOUNTS = tuple(group + "_" + field for group in ("retained", "effect") for field in FIELDS)
INPUT_IDENTITY = ("guest_system", "source_sha256", "interpreter_sha256",
                  "ventilation_stdout_sha256", "transit_stdout_sha256")
RANGE_IDENTITY = ("start_index", "end_index", "side", "sample_ms", "duration_ms")


def _compare_rows(reference, candidate, choice, preset, sample_ms, count):
    """Read the eight native decimals directly, including each compartment's omitted amount."""
    reference_rows = reference["stdout"].splitlines()[6:]
    candidate_rows = candidate["stdout"].splitlines()[6:]
    require(len(reference_rows) == len(candidate_rows) == count, "Incompatible capture row counts.")
    first = None
    differing_samples = differing_values = 0
    for index, (old, new) in enumerate(zip(reference_rows, candidate_rows)):
        # Framing and grid were already checked on import. Most reruns have byte-identical rows.
        if old == new:
            continue
        a, b = old.split(), new.split()
        require(len(a) == len(b) == 9 and a[0] == b[0] == str(index * sample_ms),
                "Incompatible capture time grid or columns.")
        row_differences = 0
        for column, field in enumerate(AMOUNTS, start=2):
            before, after = a[column - 1], b[column - 1]
            # Parse fixed-point values as integer ticks. Treat signed zero as one value.
            if before == after or int(before.replace(".", "")) == int(after.replace(".", "")):
                continue
            row_differences += 1
            if first is None:
                first = {"input": choice, "preset": preset, "readout_ms": index * sample_ms, "field": field,
                         "column": column, "reference_value": before, "candidate_value": after,
                         "reference_line": index + 7, "candidate_line": index + 7}
        differing_values += row_differences
        differing_samples += int(row_differences > 0)
    return differing_samples, differing_values, first


def compare_captures(reference, candidate):
    """Compare two verified CHANGE documents. An empty previous omission shares the original baseline."""
    require(reference.get("schema") == candidate.get("schema") == CHANGE,
            "Capture comparison requires two verified tolerance-change cases.")
    require(reference["side"] == candidate["side"] and reference["view"] == candidate["view"],
            "Incompatible capture settings: side, selected airway, target, budget and band must match.")
    sample_ms = reference["next"]["sample_ms"]
    samples = reference["next"]["duration_ms"] // sample_ms + 1
    streams = []
    first_difference = None
    for choice in ("previous", "next"):
        old, new = reference[choice], candidate[choice]
        require((old is None) == (new is None), f"Incompatible {choice} omission versus shared baseline.")
        if old is None:
            continue
        require(all(old[k] == new[k] for k in RANGE_IDENTITY), f"Incompatible {choice} omission or capture grid.")
        for preset in PRESETS:
            a = next(case for case in old["cases"] if case["preset"] == preset)
            b = next(case for case in new["cases"] if case["preset"] == preset)
            ar, br = a["receipt"], b["receipt"]
            require(all(ar[k] == br[k] for k in INPUT_IDENTITY),
                    f"Incompatible {choice} {preset} capture: QNX system, worker source, interpreter or upstream input.")
            rows, values, first = _compare_rows(a, b, choice, preset, sample_ms, samples)
            if first is not None and (first_difference is None or first["readout_ms"] < first_difference["readout_ms"]):
                first_difference = first
            streams.append({
                "input": choice, "preset": preset, "start_ms": old["start_index"] * sample_ms,
                "end_ms": old["end_index"] * sample_ms, "reference_pid": ar["worker_pid"], "candidate_pid": br["worker_pid"],
                "reference_sha256": ar["stdout_sha256"], "candidate_sha256": br["stdout_sha256"],
                "reference_waveform_sha256": ar["waveform_sha256"], "candidate_waveform_sha256": br["waveform_sha256"],
                "differing_samples": rows, "differing_values": values,
            })
    previous_hashes = {s["reference_sha256"] for s in streams}
    candidate_hashes = {s["candidate_sha256"] for s in streams}
    require(len(previous_hashes) == len(candidate_hashes) == len(streams), "A capture repeats a worker across roles.")
    for stream in streams:
        stream["reused"] = stream["candidate_sha256"] in previous_hashes
    distinct_count = len(candidate_hashes - previous_hashes)
    receipts = "distinct" if distinct_count == len(streams) else "reused" if distinct_count == 0 else "partial"
    return {
        "schema": "ecg-replay-repeat/v1",
        "view": {key: reference["view"][key] for key in ("preset", "at_ms", "budget_ticks", "margin_ms")},
        "side": reference["side"], "sample_ms": sample_ms, "samples_per_stream": samples, "stream_count": len(streams),
        "compared_values": samples * len(streams) * len(AMOUNTS),
        "differing_values": sum(s["differing_values"] for s in streams),
        "differing_samples": sum(s["differing_samples"] for s in streams),
        "receipts": receipts, "distinct_count": distinct_count, "identical": first_difference is None,
        "passed": first_difference is None and receipts == "distinct", "shared_baseline": reference["previous"] is None,
        "first_difference": first_difference, "streams": streams,
    }


def report_bytes(report):
    return (json.dumps(report, indent=2, ensure_ascii=False, allow_nan=False) + "\n").encode("utf-8")


def print_report(report):
    print(f"Repeat comparison: {report['compared_values']} reported values, {report['differing_values']} differences.")
    print(f"Worker receipts: {report['receipts']} ({report['distinct_count']}/{report['stream_count']} distinct from reference).")
    if report["shared_baseline"]:
        print("The original baseline is shared; only nonempty omission workers count toward the repeat gate.")
    for stream in report["streams"]:
        print(f"  {stream['input']} {stream['preset']}: QNX PID {stream['reference_pid']} -> "
              f"{stream['candidate_pid']}, {stream['differing_values']} differing values")
    first = report["first_difference"]
    if first:
        print(f"First difference at {first['readout_ms']} ms: {first['input']} {first['preset']} "
              f"{first['field']} {first['reference_value']} -> {first['candidate_value']} U, "
              f"stdout line {first['reference_line']}, column {first['column']}.")
    print(f"Independent repeat: {'PASS' if report['passed'] else 'FAIL'}")
