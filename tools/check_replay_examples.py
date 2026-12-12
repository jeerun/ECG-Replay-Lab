"""Reproduce the two recorded QNX replay examples with the public CLI."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZipFile


ROOT = Path(__file__).resolve().parents[1]


def check_study(out, study, start, end, failures, *extra):
    command = [sys.executable, "app.py", "--run-replay-ci", f"evidence/{study}.replay.zip",
               *extra, "--out-dir", str(out)]
    result = subprocess.run(command, cwd=ROOT, stdout=subprocess.DEVNULL)
    expected_exit = int(bool(failures))
    if result.returncode != expected_exit:
        raise ValueError(f"{study} exited with {result.returncode}, expected {expected_exit}")

    suite = ET.parse(out / "junit.xml").getroot()
    names = [f"{gate}@{ms}ms" for ms in range(start, end + 1, 20) for gate in ("budget", "no_worse")]
    counts = {"tests": len(names), "failures": len(failures), "errors": 0, "skipped": 0}
    if suite.tag != "testsuite" or any(suite.get(k) != str(v) for k, v in counts.items()):
        raise ValueError(f"{study} has unexpected JUnit totals {suite.attrib}")
    cases = suite.findall("testcase")
    if [case.get("name") for case in cases] != names:
        raise ValueError(f"{study} has an unexpected JUnit sample grid or assertion name")
    for name, case in zip(names, cases):
        expected = [("failure", "no_worse")] if name in failures else [("system-out", None)]
        if case.get("classname") != "qnx.paired_replay" or [(c.tag, c.get("type")) for c in case] != expected:
            raise ValueError(f"{study} has an unexpected JUnit result for {name}")

    selected = failures[0] if failures else names[0]
    with ZipFile(out / "selected.replay.zip") as bundle:
        if bundle.read("report.junit.xml") != (out / "junit.xml").read_bytes():
            raise ValueError(f"{study} includes a different JUnit report in its replay bundle")
        if json.loads(bundle.read("manifest.json"))["check"] != selected:
            raise ValueError(f"{study} should open at {selected}")
    for report in ("review.html", "summary.md"):
        if not (out / report).stat().st_size:
            raise ValueError(f"{study} produced an empty {report}")


def check_examples(out):
    regression = out / "regression"
    failures = [f"no_worse@{ms}ms" for ms in range(5840, 6301, 20)]
    check_study(regression, "no-worse-5840", 5500, 6300, failures,
                "--compare-capture", "evidence/qnx-repeat-candidate.json")
    if (regression / "junit.xml").read_bytes() != (ROOT / "evidence" / "paired-ci.junit.xml").read_bytes():
        raise ValueError("The README chart source differs from the regenerated regression report")
    print("- Regression reproduced (exit 1). Exactly 24 of 82 checks failed, starting at no_worse@5840ms.")

    repeat = json.loads((regression / "repeat.json").read_bytes())
    if (repeat["passed"] is not True or repeat["compared_values"] != 32032 or repeat["differing_values"] != 0
            or repeat["distinct_count"] != 4 or repeat["stream_count"] != 4 or repeat["receipts"] != "distinct"):
        raise ValueError("Expected 32,032 matching measurements from four independent workers")
    print("- Independent repeat matched all 32,032 measurements with four distinct worker receipts.")

    check_study(out / "control", "budget-2480", 2480, 2680, [])
    print("- Control passed all 22 checks (exit 0).")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, help="keep reports in new regression/ and control/ directories")
    args = parser.parse_args()
    if args.out_dir:
        check_examples(args.out_dir.resolve())
    else:
        (ROOT / "build").mkdir(exist_ok=True)
        with TemporaryDirectory(dir=ROOT / "build") as temp:
            check_examples(Path(temp))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, BadZipFile, ET.ParseError) as exc:
        sys.exit(f"Replay example check failed: {exc}")
