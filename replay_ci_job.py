"""Produce one verified QNX CI review and publish its artifacts together."""
import argparse
import json
import stat
import sys
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import paired_ci_bundle
import replay_repeat
import window_target as window
from replay_ci_review import render_review


def _summary(saved, comparison, junit, selected, repeat):
    suite = ET.fromstring(junit)
    tests = int(suite.attrib["tests"])
    failures = int(suite.attrib["failures"])
    counts = {"budget": [0, 0], "no_worse": [0, 0]}
    worst = None
    for assertion in suite.iter("testcase"):
        name = assertion.attrib["name"]
        gate, stamp = name.split("@")
        failed = assertion.find("failure") is not None
        counts[gate][int(failed)] += 1
        if failed:
            ms = int(stamp.removesuffix("ms"))
            sample = comparison["samples"][ms // comparison["sample_ms"]]
            limit = saved["view"]["budget_ticks"] if gate == "budget" else abs(sample.previous)
            excess = abs(sample.following) - limit
            if worst is None or excess > worst[0]:
                worst = (excess, name)

    failed = failures > 0 or (repeat is not None and not repeat["passed"])
    status = "FAIL" if failed else "PASS"
    view = saved["view"]
    lines = [f"# QNX replay CI · {status}", "",
             f"Across the required band of {view['at_ms'] - view['margin_ms']}–{view['at_ms'] + view['margin_ms']} ms, "
             f"{tests - failures} of {tests} assertions passed.", "",
             "| Assertion | Passed | Failed |", "| --- | ---: | ---: |",
             f"| Budget | {counts['budget'][0]} | {counts['budget'][1]} |",
             f"| No worse | {counts['no_worse'][0]} | {counts['no_worse'][1]} |", ""]
    if worst:
        lines.extend([f"The first failed assertion is `{selected}`.",
                      f"The largest excess is {window.decimal_units(worst[0])} U at `{worst[1]}`."])
    else:
        lines.append(f"All in-band assertions passed. The replay opens at `{selected}`.")
    if repeat is not None:
        verdict = "PASS" if repeat["passed"] else "FAIL"
        matched = repeat["compared_values"] - repeat["differing_values"]
        lines.extend(["", f"**Independent capture — {verdict}**. {matched:,} of "
                      f"{repeat['compared_values']:,} measured values match. "
                      f"{repeat['distinct_count']} of {repeat['stream_count']} receipts are distinct from the reference."])
    lines.extend(["", "Download the job artifacts and open `review.html` to inspect the results offline. "
                  "Open `selected.replay.zip` in **Replay CI inspector → Open case…** to see the selected QNX sample."])
    return int(failed), ("\n".join(lines) + "\n").encode("utf-8")


def _require_change(case):
    if not isinstance(case, dict) or case.get("schema") != window.CHANGE:
        raise ValueError("Replay CI needs a paired tolerance-change case or replay bundle.")


def _build_verified_review(saved, candidate):
    _require_change(saved)
    repeat = None
    if candidate is not None:
        _require_change(candidate)
        repeat = replay_repeat.compare_captures(saved, candidate)

    # The handoff builder selects the first failing assertion, or the first budget
    # check if all pass. Use its canonical report and pin for every artifact.
    bundle = paired_ci_bundle.make_bundle(saved)
    with ZipFile(BytesIO(bundle)) as archive:
        junit = archive.read("report.junit.xml")
        selected = json.loads(archive.read("manifest.json"))["check"]

    comparison = window.comparison_for_change(saved)
    exit_code, summary = _summary(saved, comparison, junit, selected, repeat)
    files = {"junit.xml": junit, "selected.replay.zip": bundle, "summary.md": summary,
             "review.html": render_review(saved, comparison, junit, selected, bundle, repeat)}
    if repeat is not None:
        files["repeat.json"] = replay_repeat.report_bytes(repeat)
    return exit_code, files


def build_review(case, candidate=None):
    """Verify raw change documents and return (0 or 1, artifact name to bytes)."""
    _require_change(case)
    saved = window.verify_document(case)
    if candidate is not None:
        _require_change(candidate)
        candidate = window.verify_document(candidate)
    return _build_verified_review(saved, candidate)


def _empty_destination(destination):
    try:
        info = destination.lstat()
    except FileNotFoundError:
        return False
    if (not stat.S_ISDIR(info.st_mode)
            or getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
            or any(destination.iterdir())):
        raise ValueError("Choose a new or empty directory for this CI job.")
    return True


def _publish(destination, files):
    # Stage beside the requested directory so the final rename is on one
    # filesystem. A concurrent writer with a completed result keeps the directory.
    destination = destination.absolute()
    destination.parent.mkdir(parents=True, exist_ok=True)
    _empty_destination(destination)
    with TemporaryDirectory(prefix=".replay-ci-", dir=destination.parent) as temp:
        staged = Path(temp) / "artifacts"
        staged.mkdir()
        for name, data in files.items():
            (staged / name).write_bytes(data)
        replacing_empty = _empty_destination(destination)
        if replacing_empty:
            destination.rmdir()
        try:
            staged.rename(destination)
        except OSError:
            if replacing_empty:
                destination.mkdir(exist_ok=True)
            raise


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("case", type=Path, help="saved QNX tolerance-change JSON or verified replay ZIP")
    parser.add_argument("--out-dir", type=Path, required=True, help="new or empty directory for this job's artifacts")
    parser.add_argument("--compare-capture", type=Path, help="also enforce an independent repeat against this second case")
    args = parser.parse_args(argv)
    try:
        saved = window.load_capture(args.case)[0]
        candidate = window.load_capture(args.compare_capture)[0] if args.compare_capture is not None else None
        exit_code, files = _build_verified_review(saved, candidate)
        _publish(args.out_dir, files)
    except (ValueError, OSError, RecursionError) as exc:
        print(f"Replay CI error: {exc}", file=sys.stderr)
        return 2
    verdict = "FAIL" if exit_code else "PASS"
    print(f"QNX replay CI {verdict}. Artifacts written to {args.out_dir}")
    return exit_code
