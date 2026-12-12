"""Rebuild an observed timing profile from the original QNX workloads and its native receipts."""
import argparse
import copy
import json
from pathlib import Path
import sys
import zlib

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from receipt_json import same_json
from tools import cerebral_audit, loadstep_audit
from tools.circulation_audit import ARMS, CLOCKS, check_link
from tools.qnx_compare import MAX_SAFE_NS, read, save, snapshot
from tools.qnx_timing_audit import require

PROFILE_SCHEMA = "ecg-qnx-timing-profile/v1"
REPORT_SCHEMA = "ecg-qnx-timing-profile-report/v1"


def baselines(step):
    archives = []
    for audit in (loadstep_audit, cerebral_audit):
        archive = audit.reconstruct(audit.TRANSCRIPT.read_bytes())
        require(same_json(archive, json.loads(audit.ARCHIVE.read_bytes())), "Archive differs from original transcripts.")
        archives.append(archive)
    cardiac, cerebral = archives
    heart = next(r for r in cardiac["cases"] if r["step_pct"] == step)
    low, high = (next(r for r in cerebral["cases"] if r["step_pct"] == step and r["compliance_milli"] == c)
                 for c in (80, 320))
    for arm in (low, high):
        check_link(heart, arm)
    return {"heart": (heart, cardiac, loadstep_audit), "low": (low, cerebral, cerebral_audit),
            "high": (high, cerebral, cerebral_audit)}, [r["receipt"] for a in archives for r in a["cases"]]


def twice_median(values):
    ordered = sorted(values)
    n = len(ordered)
    return ordered[(n-1)//2] + ordered[n//2]


def half_ns(twice):
    if twice % 2 == 0:
        return twice // 2
    if twice > MAX_SAFE_NS:
        return f"{twice//2}.5"
    return twice / 2


def summarize(values):
    durations = [v["roundtrip_ns"] for v in values]
    center = twice_median(durations)
    deviations = [abs(2*d-center) for d in durations]
    first_max = max(values, key=lambda row: row["roundtrip_ns"])
    lo, hi = min(durations), first_max["roundtrip_ns"]
    return {"min_ns": lo, "median_ns": half_ns(center), "mad_ns": half_ns(twice_median(deviations)//2),
            "max_ns": hi, "range_ns": hi-lo, "max_run": first_max["run"], "values": values}


def analyze_profile(profile, max_roundtrip_us=None):
    require(max_roundtrip_us is None or (type(max_roundtrip_us) in (int, float) and
            0 <= max_roundtrip_us <= MAX_SAFE_NS and int(max_roundtrip_us) == max_roundtrip_us),
            "The optional maximum must be a nonnegative whole number of microseconds.")
    limit = None if max_roundtrip_us is None else int(max_roundtrip_us)
    require(isinstance(profile, dict) and set(profile) == {"schema", "step_pct", "target_runs", "runs"} and
            profile["schema"] == PROFILE_SCHEMA and type(profile["step_pct"]) is int and
            profile["step_pct"] in (75, 145) and same_json(profile["target_runs"], 12) and
            isinstance(profile["runs"], list) and 1 <= len(profile["runs"]) <= 12, "Invalid profile header or run count.")
    refs, archived = baselines(profile["step_pct"])
    identities = {(r["caller_pid"], r["send_ns"]) for r in archived}
    clocks = {tuple(r[key] for key in CLOCKS) for r in archived}
    arms = {key: [] for key in ARMS}
    previous = None
    maximum = None
    above = 0
    for i, run in enumerate(profile["runs"], 1):
        require(isinstance(run, dict) and set(run) == set(ARMS), f"Run {i} needs all three native receipts.")
        for arm in ARMS:
            case, archive, audit = refs[arm]
            r = run[arm]
            verified = audit.audit_export({**case, "receipt": r, "mode": "live"}, archive)
            row = snapshot(verified)
            key = (r["caller_pid"], r["send_ns"])
            stamps = tuple(r[k] for k in CLOCKS)
            require(key not in identities and stamps not in clocks, f"Run {i} / {arm} reuses an earlier transaction.")
            start, end = int(r["send_ns"]), int(r["reply_ns"])
            require(previous is None or previous <= start, f"Out-of-order transaction in run {i} / {arm}.")
            identities.add(key)
            clocks.add(stamps)
            previous = end
            elapsed = row["roundtrip_ns"]
            arms[arm].append({"run": i, **{k: row[k] for k in
                ("dispatch_ns", "compute_ns", "return_ns", "roundtrip_ns", "caller_pid", "worker_pid")}})
            if maximum is None or elapsed > maximum["roundtrip_ns"]:
                maximum = {"arm": arm, "run": i, "roundtrip_ns": elapsed}
            if limit is not None and elapsed > limit * 1000:
                above += 1
        require(previous - int(run["heart"]["send_ns"]) <= MAX_SAFE_NS, f"Unsafe monotonic span in run {i}.")
    return {"schema": REPORT_SCHEMA, "profile": copy.deepcopy(profile), "run_count": len(profile["runs"]),
            "call_count": 3*len(profile["runs"]), "max": maximum, "arms": {k: summarize(v) for k, v in arms.items()},
            "max_roundtrip_us": limit, "over_count": above, "verdict": "VERIFIED" if limit is None else
            "OVER" if above else "WITHIN"}


def main(argv=None, *, prog=None):
    parser = argparse.ArgumentParser(prog=prog, description=__doc__)
    parser.add_argument("profile", type=Path, help="Compact QNX timing profile JSON, 1–12 complete acquisitions")
    parser.add_argument("--max-roundtrip-us", type=int, help="Optional maximum observed round trip, whole microseconds")
    parser.add_argument("--out", type=Path, help="Write the independently recomputed report JSON")
    parser.add_argument("--report", type=Path, help="Reproduce an existing report, including its limit")
    parser.add_argument("--stdout", type=Path, help="Verify the captured native standard output against every receipt")
    args = parser.parse_args(argv)
    try:
        if args.out:
            path = args.out.resolve()
            for source in (args.profile, args.report, args.stdout):
                if source is not None:
                    require(path != source.resolve() and not (path.exists() and source.exists() and path.samefile(source)),
                            "Choose a separate report output path.")
        saved = read(args.report, 1024*1024) if args.report else None
        limit = args.max_roundtrip_us
        if args.report:
            require(isinstance(saved, dict) and saved.get("schema") == REPORT_SCHEMA, "Unknown profile report.")
            if limit is None:
                limit = saved["max_roundtrip_us"]
            require(same_json(limit, saved["max_roundtrip_us"]), "Requested maximum differs from the saved report.")
        profile = read(args.profile, 1024*1024)
        result = analyze_profile(profile, limit)
        if args.stdout:
            from tools.qnx_profile_capture import verify_stdout
            verify_stdout(args.stdout, profile)
        if args.report:
            require(same_json(saved, result), "Saved profile report differs from its receipts or recomputed statistics.")
        if args.out:
            save(args.out, json.dumps(result, indent=2, allow_nan=False)+"\n")
        print(f"{result['verdict']} {result['run_count']} observed runs, {result['call_count']} QNX calls.")
        for arm, stats in result["arms"].items():
            print(f"  {arm}: median {stats['median_ns']} ns, MAD {stats['mad_ns']} ns, "
                  f"max {stats['max_ns']} ns at run {stats['max_run']}.")
        if limit is not None:
            print(f"{result['over_count']}/{result['call_count']} round trips exceeded {limit} us.")
        return int(result["verdict"] == "OVER")
    except (OSError, EOFError, zlib.error, UnicodeError, ValueError, KeyError, TypeError, StopIteration, OverflowError, RecursionError) as error:
        parser.exit(2, f"Invalid timing profile: {error}\n")


if __name__ == "__main__":
    sys.exit(main())
