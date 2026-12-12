"""Replay a controlled source edit on four recorded QNX ventilation workers.

Only --capture connects to a guest. It sends four fixed, versioned programs.
A verifier input file is data, never an executable model or an SSH command.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import ventilation_target as vent
from pump_target import require

ARCHIVE = ROOT / "evidence/qnx-one-bit.json"
ARCHIVE_SHA = "49cfe59b1838b15dd5f3f01b9bb3375aa10653b8c45d9dc1d3b9809848b97996"
SCHEMA = "ecg-qnx-one-bit/v1"
SOURCE_SHA = "68b890eebd15641e03d44dcb880762bfb129d40642719244237e824956c91000"
TRIALS = ("baseline", "comment", "changed", "restored")
CHANGED_SHA = "cdafc6a693e2ab1aa91bf61f5b7f467f10d3866b03b7f2a91e31eda4751c0bb2"
MAX_BYTES = 128 * 1024


def programs():
    original = vent.model_bytes()
    require(sha256(original).hexdigest() == SOURCE_SHA, "Restore native/ventilation.awk before running this test.")
    comment = original.replace(b"# Two passive", b"# two passive", 1)
    changed = original.replace(b'"obstructed" ? 32 : 8', b'"obstructed" ? 12 : 8', 1)
    for variant in (comment, changed):
        require(len(original) == len(variant) and sum(bin(a ^ b).count("1") for a, b in zip(original, variant)) == 1,
                "Expected a single changed bit.")
    return dict(baseline=original, comment=comment, changed=changed, restored=original)


def acquire(ssh):
    runs = {}
    sources = programs()
    for name, source in sources.items():
        raw, _ = vent._run_model(ssh, "obstructed", source)
        runs[name] = dict(stdout=raw.decode("ascii"), stdout_sha256=sha256(raw).hexdigest())
    return dict(schema=SCHEMA, reference_source=sources["baseline"].decode("ascii"), runs=runs)


def verify(study):
    sources = programs()
    require(isinstance(study, dict) and study.keys() == {"schema", "reference_source", "runs"}
            and study["schema"] == SCHEMA and study["reference_source"] == sources["baseline"].decode("ascii")
            and isinstance(study["runs"], dict) and study["runs"].keys() == sources.keys(),
            "Expected the four-run one-bit capture and its original source.")
    reference = next(r["receipt"] for r in json.loads(vent.ARCHIVE.read_bytes())["cases"] if r["preset"] == "obstructed")
    runs, pids = {}, set()
    for name in TRIALS:
        record = study["runs"][name]
        require(isinstance(record, dict) and record.keys() == {"stdout", "stdout_sha256"}
                and isinstance(record["stdout"], str), f"Invalid {name} transcript.")
        raw = record["stdout"].encode("ascii")
        require(record["stdout_sha256"] == sha256(raw).hexdigest(), f"{name} stdout digest differs.")
        samples, receipt = vent._parse_waveform(raw, "obstructed", sources[name], 12 if name == "changed" else 32)
        require(all(receipt[key] == reference[key] for key in ("guest_system", "interpreter_sha256")),
                f"{name} platform or awk binary differs from the reference.")
        require(receipt["worker_pid"] not in pids, "Expected four different QNX worker IDs.")
        pids.add(receipt["worker_pid"])
        waveform = CHANGED_SHA if name == "changed" else reference["waveform_sha256"]
        require(receipt["waveform_sha256"] == waveform, f"{name} waveform differs from the QNX reference capture.")
        runs[name] = dict(samples=samples, pid=receipt["worker_pid"],
                          source_sha256=receipt["source_sha256"], waveform_sha256=receipt["waveform_sha256"])
    return runs


def compare(runs, case):
    baseline = runs["baseline"]["samples"]
    trial = runs[case]["samples"]
    return {field: sum(a[field] != b[field] for a, b in zip(baseline, trial)) for field in vent.FIELDS}


def peak(runs, case):
    pairs = zip(runs["baseline"]["samples"], runs[case]["samples"])
    a, b = max(pairs, key=lambda pair: abs(pair[1]["left_ml"] - pair[0]["left_ml"]))
    return a["time_ms"], b["left_ml"] - a["left_ml"]


def read_capture(path):
    with path.open("rb") as stream:
        raw = stream.read(MAX_BYTES + 1)
    require(len(raw) <= MAX_BYTES, "Choose a capture up to 128 KiB.")
    normalized = raw.replace(b"\r\n", b"\n")
    if path.resolve() == ARCHIVE.resolve():
        require(sha256(normalized).hexdigest() == ARCHIVE_SHA, "The original recording changed.")
    study = json.loads(normalized)
    require(normalized == serialize(study).encode("ascii"),
            "Use the original JSON export with two-space indentation.")
    return study


def serialize(study):
    return json.dumps(study, indent=2) + "\n"


def save_new(path, text):
    with path.open("x", encoding="utf-8", newline="\n") as stream:
        stream.write(text)


def report(runs, case=None):
    """By default check the experiment. --case instead gates one build against baseline."""
    total = failed = 0
    tests = []
    for name in ([case] if case else TRIALS[1:]):
        trial = runs[name]
        size = len(trial["samples"])
        for field, changed in compare(runs, name).items():
            expected = size if case is None and name == "changed" and field.startswith("left_") else 0
            tests.append(f'  <testcase classname="qnx.one_bit.{name}" name="{field}">')
            if changed != expected:
                tests.append(f'    <failure message="{changed}/{size} samples differ, expected {expected}"/>')
                failed += 1
            tests.append(f'    <system-out>{changed}/{size} differ. PID {runs["baseline"]["pid"]} vs {trial["pid"]}. '
                         f'Source {trial["source_sha256"]}. Waveform {trial["waveform_sha256"]}.</system-out>')
            tests.append("  </testcase>")
            total += 1
    label = case or "controls"
    header = f'<testsuite name="qnx.one_bit.{label}" tests="{total}" failures="{failed}" errors="0">'
    return failed, "\n".join(['<?xml version="1.0" encoding="UTF-8"?>', header, *tests, "</testsuite>", ""])


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--verify", type=Path, metavar="INPUT.json", default=ARCHIVE, help="Read a four-run capture.")
    group.add_argument("--capture", type=Path, metavar="NEW.json", help="Run four fixed programs on a QNX guest.")
    parser.add_argument("--qnx-ssh", metavar="ALIAS", help="Known SSH host for --capture.")
    parser.add_argument("--ssh-config", type=Path, help="OpenSSH configuration for --capture.")
    parser.add_argument("--case", choices=TRIALS[1:], help="Fail on any waveform change from baseline.")
    parser.add_argument("--junit", type=Path, metavar="NEW.xml", help="Create a new JUnit report.")
    args = parser.parse_args(argv)
    try:
        require(args.capture or (not args.qnx_ssh and not args.ssh_config), "SSH options require --capture.")
        for path in (args.capture, args.junit):
            if path is not None:
                require(not path.exists() and path.parent.is_dir(), "Choose a new file in an existing directory.")
        if args.capture is not None:
            require(not args.junit or args.capture.resolve() != args.junit.resolve(), "Choose two different outputs.")
            require(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._@-]{0,199}", args.qnx_ssh or ""),
                    "Use --capture with --qnx-ssh and a known host alias.")
            config = ["-F", str(args.ssh_config.resolve())] if args.ssh_config else []
            ssh = ["ssh", *config, "-o", "StrictHostKeyChecking=yes", "-o", "BatchMode=yes",
                   "-o", "ConnectTimeout=8", "-T", args.qnx_ssh]
            study = acquire(ssh)
        else:
            study = read_capture(args.verify)
        runs = verify(study)
        failed, xml = report(runs, args.case)
        if args.capture:
            save_new(args.capture, serialize(study))
        if args.junit:
            save_new(args.junit, xml)
    except (OSError, ValueError, RuntimeError, subprocess.TimeoutExpired) as exc:
        reason = "The guest did not respond in time." if isinstance(exc, subprocess.TimeoutExpired) else str(exc)
        parser.exit(2, f"One-bit verification failed: {reason}\n")
    print(f"QNX 8.0.0 x86pc | 4 workers | 251 samples each | baseline PID {runs['baseline']['pid']}")
    for name in ([args.case] if args.case else TRIALS[1:]):
        changes = compare(runs, name)
        bits = int(name != "restored")
        print(f"{name:8} PID {runs[name]['pid']} | {bits} source bit(s) changed | "
              f"left volume {changes['left_ml']}/251 differ | right {changes['right_ml']}/251 differ")
        if changes["left_ml"]:
            ms, delta = peak(runs, name)
            print(f"Peak left volume difference {delta:+.6f} mL at {ms} ms")
    gate = "waveform regression" if args.case else "expected edit and controls"
    print(f"{'FAIL' if failed else 'PASS'} {gate} ({failed} failed channels)")
    return int(bool(failed))


if __name__ == "__main__":
    sys.exit(main())
