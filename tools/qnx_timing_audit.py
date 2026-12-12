"""Check a Perfetto timing export against the native QNX study it represents."""
import argparse
from decimal import Decimal
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools.circulation_audit import ARMS, CLOCKS, check as check_study
from receipt_json import same_json


STAGES = ("send → receive", "receive → done", "done → reply")
TRACKS = ("Cardiac afterload", "Cerebral C 0.08", "Cerebral C 0.32")


def require(value, message):
    if not value:
        raise ValueError(message)


def matches_us(value, ns):
    """Trace Event JSON stores microseconds. Compare to the original integer nanoseconds."""
    return type(value) in (int, Decimal) and value == Decimal(ns) / 1000


def check_trace(study, trace):
    mode = study["heart"]["mode"]
    common_origin = study["heart"]["receipt"]["send_ns"] if mode == "live" else None
    scope = "shared-monotonic" if common_origin is not None else "per-call-relative"
    require(isinstance(trace, dict) and trace.get("displayTimeUnit") == "ns", "Expected a QNX workbench timing export.")
    header = trace["otherData"]
    expected = {"source": "ECG Replay Lab", "clock": "CLOCK_MONOTONIC", "mode": mode, "scope": scope,
                "shared_origin_ns": common_origin, "step_pct": study["heart"]["step_pct"]}
    require(isinstance(header, dict) and all(k in header and same_json(header[k], v) for k, v in expected.items()),
            "The trace and study use different origins or study settings.")
    events = trace["traceEvents"]
    require(isinstance(events, list) and all(isinstance(e, dict) for e in events), "Expected a list of trace events.")
    slices = {}
    names = {}
    for e in events:
        tid = e.get("tid")
        require(type(tid) is int and same_json(e.get("pid"), 1), "Unexpected timing track.")
        if e.get("ph") == "M":
            name = e.get("name")
            require(name in ("process_name", "thread_name") and (name, tid) not in names, "Invalid or duplicate track name.")
            names[name, tid] = e["args"]["name"]
            continue
        name = e.get("name")
        key = (tid, name)
        require(e.get("ph") == "X" and e.get("cat") == "qnx.ipc" and name in STAGES
                and key not in slices, "Invalid or duplicate QNX interval.")
        slices[key] = e
    require(len(slices) == 9 and len(names) == 4, "Expected three named calls and nine intervals.")
    process = "QNX sequential acquisition" if common_origin is not None else "QNX archived calls · independent time origins"
    require(names.get(("process_name", 0)) == process, "Timing track group does not match the capture mode.")
    for tid, (arm, title) in enumerate(zip(ARMS, TRACKS), 1):
        r = study[arm]["receipt"]
        origin = common_origin or r["send_ns"]
        require(names.get(("thread_name", tid)) == f"{title} · QNX worker {r['worker_pid']}", f"Incorrect {arm} track label.")
        for stage, start_key, end_key in zip(STAGES, CLOCKS, CLOCKS[1:]):
            label = f"{arm} / {stage}"
            event = slices.get((tid, stage))
            require(event is not None, f"Missing {label}.")
            start, end = r[start_key], r[end_key]
            require(matches_us(event.get("ts"), int(start) - int(origin)) and
                    matches_us(event.get("dur"), int(end) - int(start)), f"Timestamp or duration differs for {label}.")
            expected = {k: r[k] for k in ("caller_pid", "worker_pid", "compute_ns", "roundtrip_ns",
                                          "guest_elf_sha256", "waveform_sha256")}
            expected.update(arm=arm, scope=scope, mode=mode, origin_ns=origin, start_ns=start, end_ns=end)
            args = event.get("args")
            require(isinstance(args, dict) and all(same_json(args.get(k), v) for k, v in expected.items()),
                    f"Native identity or clock metadata differs for {label}.")


def main(argv=None, *, prog=None):
    parser = argparse.ArgumentParser(description=__doc__, prog=prog)
    parser.add_argument("study", type=Path)
    parser.add_argument("trace", type=Path)
    args = parser.parse_args(argv)
    try:
        require(args.study.stat().st_size <= 8 * 1024**2 and args.trace.stat().st_size <= 1024**2,
                "Study or timing trace exceeds its size limit.")
        study = json.loads(args.study.read_bytes())
        check_study(study)
        trace = json.loads(args.trace.read_bytes(), parse_float=Decimal)
        check_trace(study, trace)
        print("PASS 3 QNX calls, 9 intervals and all native clock coordinates and fingerprints.")
    except (ValueError, TypeError, KeyError, OSError, RecursionError, ArithmeticError) as exc:
        parser.exit(2, f"Invalid timing evidence: {exc}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
