"""Compare native round-trip durations from two verified QNX heart–brain acquisitions."""
import argparse
import json
import os
from pathlib import Path
import sys
from tempfile import NamedTemporaryFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from receipt_json import same_json
from tools.circulation_audit import ARMS, CLOCKS, check as audit_study
from tools.qnx_timing_audit import require
from tools.qnx_compare_figure import render

SCHEMA = "ecg-qnx-timing-compare/v1"
DEFAULT_BUDGET_US = 250
DURATIONS = ("dispatch_ns", "compute_ns", "return_ns", "roundtrip_ns")
IDENTITY = ("caller_pid", "worker_pid", *CLOCKS, "guest_elf_sha256", "waveform_sha256")
MAX_SAFE_NS = 2**53 - 1


def snapshot(run):
    receipt = run["receipt"]
    send, receive, done, reply = (int(receipt[key]) for key in CLOCKS)
    require(reply <= 2**64 - 1 and reply-send <= MAX_SAFE_NS and
            max(receipt["caller_pid"], receipt["worker_pid"]) <= 2**31 - 1,
            "Native timestamp, interval or process ID exceeds its supported range.")
    return {**{key: receipt[key] for key in IDENTITY},
            "dispatch_ns": receive - send, "compute_ns": done - receive,
            "return_ns": reply - done, "roundtrip_ns": reply - send}


def reused(a, b):
    return ((a["caller_pid"], a["send_ns"]) == (b["caller_pid"], b["send_ns"]) or
            all(a[key] == b[key] for key in CLOCKS))


def compare_timing(reference, candidate, budget_us=DEFAULT_BUDGET_US):
    require(type(budget_us) in (int, float) and 0 <= budget_us <= 1000000 and int(budget_us) == budget_us,
            "Budget must be a whole number of microseconds from 0 to 1000000.")
    budget_us = int(budget_us)
    # Each audit independently reconstructs the bundled native protocols and checks
    # every sample, model parameter, ELF and receipt before either input is trusted.
    captures = []
    for study in (reference, candidate):
        calls = [snapshot(run) for run in audit_study(study)]
        if study["heart"]["mode"] == "live":
            require(int(calls[-1]["reply_ns"]) - int(calls[0]["send_ns"]) <= MAX_SAFE_NS,
                    "The capture exceeds its supported monotonic span.")
        captures.append(calls)
    first, second = captures
    step = reference["heart"]["step_pct"]
    require(step == candidate["heart"]["step_pct"], "Resistance setting differs between captures.")
    rows = []
    for arm, a, b in zip(ARMS, first, second):
        require(all(a[key] == b[key] for key in ("guest_elf_sha256", "waveform_sha256")),
                f"Waveform or executable fingerprint differs for {arm}.")
        require(not any(reused(prev, b) for prev in first), f"The {arm} acquisition reuses a reference transaction.")
        # All four fields are durations within a single transaction, even if
        # the two experiments ran on unrelated guest monotonic clocks.
        delta = {key: b[key] - a[key] for key in DURATIONS}
        verdict = "OVER" if delta["roundtrip_ns"] > budget_us * 1000 else "WITHIN"
        rows.append({"arm": arm, "reference": a, "candidate": b, "delta": delta, "verdict": verdict})
    count = sum(row["verdict"] == "OVER" for row in rows)
    return {"schema": SCHEMA, "step_pct": step, "budget_us": budget_us,
            "reference_mode": reference["heart"]["mode"], "candidate_mode": candidate["heart"]["mode"],
            "verdict": "OVER" if count else "WITHIN", "over_count": count, "rows": rows}


def read(path, limit):
    require(path.stat().st_size <= limit, f"{path.name} exceeds the input size limit.")
    return json.loads(path.read_bytes())


def save(path, data):
    # Leave any prior report intact if rendering or writing the replacement fails.
    temp = None
    try:
        with NamedTemporaryFile(dir=path.parent, delete=False, mode="w", encoding="utf-8") as stream:
            temp = Path(stream.name)
            stream.write(data)
        os.replace(temp, path)
    finally:
        if temp is not None:
            temp.unlink(missing_ok=True)


def main(argv=None, *, prog=None):
    parser = argparse.ArgumentParser(prog=prog, description=__doc__)
    parser.add_argument("reference", type=Path, help="Original verified full circulation study JSON")
    parser.add_argument("candidate", type=Path, help="A distinct full study with matching native conditions")
    parser.add_argument("--budget-us", type=int, help="Allowed per-call growth in whole microseconds (default 250)")
    parser.add_argument("--report", type=Path, help="Reproduce a saved comparison, including its budget")
    parser.add_argument("--out", type=Path, help="Write the recomputed comparison JSON")
    parser.add_argument("--svg", type=Path, help="Write a shareable chart comparing the three transactions")
    args = parser.parse_args(argv)
    try:
        sources = [path.resolve() for path in (args.reference, args.candidate, args.report) if path]
        for output in (args.out, args.svg):
            if output is None:
                continue
            dest = output.resolve()
            require(all(dest != source and not (dest.exists() and source.exists() and dest.samefile(source))
                        for source in sources), "Choose separate paths for each input and output.")
            sources.append(dest)
        saved = read(args.report, 128*1024) if args.report else None
        budget = args.budget_us
        if args.report:
            require(isinstance(saved, dict) and saved.get("schema") == SCHEMA, "Unknown timing comparison report.")
            if budget is None:
                budget = saved["budget_us"]
            require(same_json(budget, saved["budget_us"]), "Requested budget differs from the saved report.")
        report = compare_timing(read(args.reference, 4*1024*1024), read(args.candidate, 4*1024*1024),
                                DEFAULT_BUDGET_US if budget is None else budget)
        if args.report:
            require(same_json(saved, report), "The saved comparison differs from the native clocks or recomputed result.")
        chart = render(report) if args.svg else None
        if args.out:
            save(args.out, json.dumps(report, indent=2, allow_nan=False) + "\n")
        if args.svg:
            save(args.svg, chart)
        print(f"{report['verdict']} {report['over_count']}/3 native round trips above {report['budget_us']} us growth.")
        for row in report["rows"]:
            print(f"  {row['arm']}: {row['delta']['roundtrip_ns']:+d} ns ({row['verdict']})")
        return int(report["verdict"] == "OVER")
    except (OSError, UnicodeError, ValueError, KeyError, TypeError, StopIteration, OverflowError, RecursionError) as error:
        parser.exit(2, f"Invalid comparison: {error}\n")


if __name__ == "__main__":
    sys.exit(main())
