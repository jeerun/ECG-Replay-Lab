"""Replay a host display candidate against a verified QNX heart–brain study."""
import argparse
import json
import math
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from receipt_json import same_json
from tools.circulation_audit import check as audit_study
from tools.circulation_figure import render as render_figure


def require(value, reason):
    if not value:
        raise ValueError(reason)


def number(x):
    return type(x) in (int, float) and math.isfinite(x)


def integer(x):
    return number(x) and int(x) == x


def substitutions(candidate, study):
    require(isinstance(candidate, dict) and set(candidate) == {"schema", "source_waveform_sha256", "samples"} and
            candidate["schema"] == "ecg-circulation-candidate/v1" and
            isinstance(candidate["source_waveform_sha256"], str) and
            re.fullmatch("[0-9a-f]{64}", candidate["source_waveform_sha256"]) and
            isinstance(candidate["samples"], list) and len(candidate["samples"]) <= 2 * study["heart"]["receipt"]["sample_count"],
            "Invalid candidate header or sample count.")
    edits = {}
    period = study["heart"]["period_ms"]
    for row in candidate["samples"]:
        require(isinstance(row, dict) and set(row) ==
                {"compliance_milli", "beat", "time_ms", "source_beat", "source_time_ms", "channel", "ao_mmhg"},
                "Unexpected host observation schema.")
        require(row["compliance_milli"] in (80, 320) and
                all(integer(row[k]) and 1 <= row[k] <= len(study["heart"]["beats"]) for k in ("beat", "source_beat")) and
                all(number(row[k]) and 0 <= row[k] <= period for k in ("time_ms", "source_time_ms")) and
                row["time_ms"] % study["low"]["receipt"]["cerebral_step_ms"] == 0 and number(row["ao_mmhg"]) and
                isinstance(row["channel"], str) and re.fullmatch("[a-z][a-z0-9_]{0,47}", row["channel"]),
                "Invalid candidate coordinate, channel or pressure.")
        key = (row["compliance_milli"], row["beat"], row["time_ms"])
        require(key not in edits, "Duplicate destination sample in candidate.")
        edits[key] = row
    return edits


def injected(study):
    source = study["low"]["beats"][7]["samples"][79]
    return {"schema": "ecg-circulation-candidate/v1", "source_waveform_sha256": study["heart"]["receipt"]["waveform_sha256"],
            "samples": [{"compliance_milli": 80, "beat": 8, "time_ms": 320, "source_beat": 8,
                         "source_time_ms": source["time_ms"], "channel": "ao_mmhg", "ao_mmhg": source["ao_mmhg"]}]}


def compare(study, candidate, origin):
    require(origin in ("native", "injected", "file") and (origin == "native") == (candidate is None),
            "Invalid candidate origin.")
    if origin == "injected":
        require(same_json(candidate, injected(study)), "Injected example differs from the native previous sample.")
    edits = substitutions(candidate, study) if candidate is not None else {}
    native = {}
    for arm in ("heart", "low", "high"):
        record = study[arm]
        native[arm] = {"mode": record["mode"], **{key: record["receipt"][key] for key in
            ("worker_pid", "send_ns", "reply_ns", "waveform_sha256", "guest_elf_sha256")}}
    heart = study["heart"]
    wave = native["heart"]["waveform_sha256"]
    first, mismatches = None, 0
    if candidate is not None and candidate["source_waveform_sha256"] != wave:
        first = {"reason": "source-digest", "expected": wave, "actual": candidate["source_waveform_sha256"]}
    for beat, cardiac in enumerate(heart["beats"], 1):
        for i, expected in enumerate(cardiac["samples"]):
            for arm in ("low", "high"):
                run = study[arm]
                base = run["beats"][beat-1]["samples"][i]
                compliance = run["compliance_milli"]
                t = expected["time_ms"]
                entry = edits.get((compliance, beat, t), {})
                stamp = entry.get("source_time_ms", base["time_ms"])
                source_beat = entry.get("source_beat", beat)
                channel = entry.get("channel", "ao_mmhg")
                actual = entry.get("ao_mmhg", base["ao_mmhg"])
                reason = None
                if run["source_waveform_sha256"] != wave:
                    reason = "source-digest"
                elif channel != "ao_mmhg":
                    reason = "channel"
                elif source_beat != beat or stamp != t:
                    reason = "timestamp"
                elif actual != expected["ao_mmhg"]:
                    reason = "pressure"
                if reason is not None:
                    mismatches += 1
                    if first is None:
                        first = {"reason": reason, "compliance_milli": compliance, "beat": beat, "time_ms": t,
                                 "source_beat": source_beat, "source_time_ms": stamp, "age_ms": (beat-source_beat)*heart["period_ms"]+t-stamp,
                                 "channel": channel, "expected_mmhg": expected["ao_mmhg"], "actual_mmhg": actual}
    return {"schema": "ecg-circulation-diff/v1", "origin": origin, "step_pct": heart["step_pct"], "native": native,
            "candidate": candidate, "result": {"verdict": "FAIL" if first else "PASS",
                "compared_rows": 2 * heart["receipt"]["sample_count"], "candidate_rows": len(edits),
                "mismatched_rows": mismatches, "first": first}}


def read(path, limit):
    require(path.stat().st_size <= limit, f"{path.name} is too large.")
    return json.loads(path.read_bytes())


def main(argv=None, *, prog=None):
    parser = argparse.ArgumentParser(description=__doc__, prog=prog)
    parser.add_argument("study", type=Path, help="Verified saved ecg-circulation-study/v1 JSON")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--candidate", type=Path, help="Sparse host observations JSON")
    group.add_argument("--report", type=Path, help="Recompute and compare the complete saved browser report")
    parser.add_argument("--out", type=Path, help="Write the recomputed JSON report")
    parser.add_argument("--svg", type=Path, help="Write an offline beat plot and sample-level pressure comparison")
    args = parser.parse_args(argv)
    try:
        sources = {src.resolve() for src in (args.study, args.candidate, args.report) if src}
        outputs = [dst.resolve() for dst in (args.out, args.svg) if dst]
        require(len(outputs) == len(set(outputs)) and not set(outputs) & sources,
                "Choose separate paths for each input and output file.")
        study = read(args.study, 8*1024*1024)
        audit_study(study)
        saved = read(args.report, 3*1024*1024) if args.report else None
        if args.report:
            require(isinstance(saved, dict) and saved.get("schema") == "ecg-circulation-diff/v1", "Invalid report schema.")
            report = compare(study, saved["candidate"], saved["origin"])
            require(same_json(report, saved), "Saved result or native receipts differ from the replay.")
        elif args.candidate:
            report = compare(study, read(args.candidate, 2*1024*1024), "file")
        else:
            report = compare(study, None, "native")
        if args.svg:
            args.svg.write_text(render_figure(study, report), encoding="utf-8")
        if args.out:
            args.out.write_text(json.dumps(report, indent=2, allow_nan=False)+"\n", encoding="utf-8")
        result = report["result"]
        print(f"{result['verdict']} {result['compared_rows']} inlet rows, {result['mismatched_rows']} differing rows"
              f", {result['candidate_rows']} supplied by {report['origin']}.")
        if result["first"]:
            print(json.dumps(result["first"], allow_nan=False))
            return 1
        return 0
    except (OSError, UnicodeError, ValueError, TypeError, KeyError, OverflowError, RecursionError) as exc:
        parser.exit(2, f"Invalid study, candidate or report: {exc}\n")


if __name__ == "__main__":
    sys.exit(main())

