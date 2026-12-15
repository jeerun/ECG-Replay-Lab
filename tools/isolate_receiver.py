"""Isolate a display failure by compiling and replaying a trusted receiver.

The test starts with empty receiver state on each process launch. Search for
the same first error at the same original arrival. With --qnx-ssh the host
must also pass on each matching input. When comparing a replacement, test
it on both the reduced input and the entire original capture. Only run
headers you trust.
"""
import argparse
from contextlib import redirect_stdout
from dataclasses import dataclass
import io
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

from tools.check_receiver import HEADER, check, checked_file, digest, freeze_receiver
from tools.guest_probe import ssh_command
from tools.isolation_report import handoff


@dataclass(frozen=True)
class Failure:
    line: int
    sequence: int
    expected: int | None
    displayed: int | None


def failure(first, indices):
    if first is None:
        return None
    return Failure(indices[first["csv_line"] - 2] + 2, first["sequence"],
                   first["expected_sequence"], first["displayed_sequence"])


class _ProbeLimit(Exception):
    pass


def line_ranges(ids):
    """Compact inclusive CSV line ranges in original arrival order."""
    ranges = []
    for row in ids:
        if ranges and ranges[-1][1] + 1 == row + 2:
            ranges[-1][1] += 1
        else:
            ranges.append([row + 2, row + 2])
    return ranges


def minimize(count, line, reproduces, trials=32):
    """Return original row indices, a single-deletion guarantee and probe count.

    Never rely on monotonicity. A parser or callback may have arbitrary state.
    The last necessary row is known from the first failure, but removing any
    following rows must still be tested. Keep the whole run as the fallback.
    """
    if not (1 <= count <= 20000 and 2 <= line <= count + 1 and 1 <= trials <= 256):
        raise ValueError("Invalid packet count, error line or number of trials.")
    anchor = line - 2
    best = tuple(range(count))
    cache = {best: True}

    def matches(rows):
        if rows not in cache:
            if len(cache) > trials:
                raise _ProbeLimit
            cache[rows] = reproduces(rows)
        return cache[rows]

    try:
        # Cheap candidates for local state, then remove larger chunks even if
        # the cause is thousands of rows before the observation.
        width = 1
        while width <= anchor + 1:
            candidate = tuple(range(anchor + 1 - width, anchor + 1))
            if matches(candidate):
                best = candidate
                break
            if width == anchor + 1:
                break
            width = min(width + 1 if width < 4 else width * 2, anchor + 1)

        groups = 2
        while len(best) > 1:
            others = [i for i in best if i != anchor]
            groups = min(groups, len(others))
            for n in range(groups):
                lo, hi = n * len(others) // groups, (n + 1) * len(others) // groups
                remove = set(others[lo:hi])
                candidate = tuple(i for i in best if i not in remove)
                if matches(candidate):
                    best = candidate
                    groups = max(2, groups - 1)
                    break
            else:
                if groups == len(others):
                    break
                groups = min(2 * groups, len(others))
    except _ProbeLimit:
        return best, False, len(cache) - 1
    return best, True, len(cache) - 1


def dump(path, record):
    path.write_text(json.dumps(record, indent=2) + "\n", encoding="ascii", newline="\n")


def report(folder, expected):
    result = subprocess.run([
        "node", ROOT / "tools/review_build.mjs", "--receiver", "receiver.json",
        "--input", "packets.csv", "--html", "review.html", "--markdown", "review.md"
    ], cwd=folder, timeout=60, capture_output=True)
    if result.returncode != expected:
        raise ValueError("The independent build review did not agree with the replay.")


def isolate(source, receiver, out, *, ssh=None, budget=100000, trials=32,
            corrected=None, reference=False, subsets=False, example=False, trial_fix=False):
    if out.exists() or out.is_symlink() or not out.parent.is_dir():
        raise ValueError("Choose a new output folder in an existing directory.")
    if not 1 <= trials <= 256 or not 1 <= budget <= 60000000:
        raise ValueError("Use 1 to 256 search trials and a budget from 1 to 60000000 µs.")
    demo = ROOT / "examples/packet-timing"
    if trial_fix:
        if not example or corrected is not None or reference:
            raise ValueError("Use --trial-fix only with --example and no other control.")
        corrected = demo / "slot-zero.h"
    if example:
        if source is not None or receiver is not None:
            raise ValueError("Use --example on its own or supply --input and --receiver.")
        receiver = demo / ("stuck-on-target.h" if ssh else "stuck-on-host.h")
        reference = corrected is None
    elif source is None or receiver is None:
        raise ValueError("Choose --example or supply both --input and --receiver.")
    if reference and corrected is not None:
        raise ValueError("Choose one control header or the reference implementation.")
    compare = reference or corrected is not None
    base = ROOT / "build"
    base.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=base, prefix="isolate-") as temp:
        d = Path(temp)
        package = d / "result"
        package.mkdir()
        # Snapshot everything before the first compile. Never accept paths,
        # flags or executable code from a capture or from a receipt.
        if example:
            print("20,000 synthetic arrivals. Deliberate error in the " +
                  ("QNX application only." if ssh else "host example. No QNX target connected."))
            source = d / "example.csv"
            subprocess.run([sys.executable, "-B", demo / "make_limit.py", source],
                           check=True, timeout=30, capture_output=True)
        full = checked_file(source, 3 * 1024 * 1024).replace(b"\r\n", b"\n")
        folder = d / "inputs"
        folder.mkdir()
        (d / "original.csv").write_bytes(full)
        fixture = freeze_receiver(folder, d / "original.csv", budget)
        headers = {}
        for name, path in [("original", receiver), ("control", corrected)]:
            headers[name] = None
            if path is not None:
                snap = d / (name + ".h")
                contents = checked_file(path, 1024 * 1024).replace(b"\r\n", b"\n")
                if trial_fix and name == "control" and not ssh:
                    contents = b"#define ECG_SLOT_DEMO 1\n" + contents
                snap.write_bytes(contents)
                headers[name] = snap
        rows = fixture.arrivals
        indices = tuple(range(len(rows)))
        platform = "qnx" if ssh else "host"
        tests = []
        receipt_sources = {}
        observations = {}

        def execute(ids, stage, *, full_input=False, version="original", keep=None):
            run_input = fixture.canonical if full_input else b"\n".join([HEADER, *(rows[i] for i in ids), b""])
            with tempfile.TemporaryDirectory(dir=d) as tmp:
                run = Path(tmp)
                csv, dest = run / "packets.csv", run / "tested"
                csv.write_bytes(run_input)
                with redirect_stdout(io.StringIO()):
                    status = check(csv, dest, headers[version], ssh, budget)
                record = json.loads((dest / "receiver.json").read_bytes())
                if record["input_sha256"] != digest(run_input):
                    raise ValueError("Input changed during isolation.")
                same = (record["sources"]["delivery.c"], record["sources"]["receiver.h"])
                if headers[version] and same[1] != digest(headers[version].read_bytes()):
                    raise ValueError("The tested header differs from the snapshot.")
                if receipt_sources.setdefault(version, same) != same:
                    raise ValueError("Source changed during isolation.")
                if record["sources"]["delivery.c"] != digest(fixture.sources["delivery.c"]):
                    raise ValueError("The guard source changed during isolation.")
                answer = failure(json.loads((dest / (platform + ".json")).read_bytes())["first"], ids)
                builds = ["host", "qnx"] if ssh else ["host"]
                outputs = {name: (dest / (name + ".csv")).read_text(encoding="ascii") for name in builds}
                key = (version, ids)
                signature = tuple(record[name]["csv_sha256"] for name in builds)
                if observations.setdefault(key, signature) != signature:
                    raise ValueError("Repeated inputs produced different displays. Check receiver determinism.")
                tests.append({"stage": stage, "version": version, "packets": len(ids),
                              "line_ranges": line_ranges(ids), "input_sha256": record["input_sha256"],
                              "host_pass": record["host"]["pass"],
                              "first": vars(answer) if answer else None})
                print(f"  {stage:<9} {version:<8} {len(ids):>6,} " + ("arrival   " if len(ids) == 1 else "arrivals  "),
                      f"{platform.upper()} error at original line {answer.line}" if answer
                      else "host mismatch" if status else "pass", flush=True)
                if keep:
                    (dest / "packets.csv").write_bytes(run_input)
                    report(dest, status)
                    shutil.copytree(dest, package / keep)
                return answer, {"receipt": record, **outputs}

        initial, baseline = execute(indices, "capture", full_input=True)
        if ssh and not baseline["receipt"]["host"]["pass"]:
            raise ValueError("The host also failed. Omit --qnx-ssh to isolate the host error first.")
        if not initial:
            raise ValueError("This receiver passed. Choose a header and input that reproduce a display error.")

        def reproduces(ids):
            answer, run = execute(ids, "search")
            return answer == initial and (not ssh or run["receipt"]["host"]["pass"])

        best, minimal, probes = minimize(len(rows), initial.line, reproduces, trials)
        final, reduced = execute(best, "confirm", keep="reduced")
        if final != initial or ssh and not reduced["receipt"]["host"]["pass"]:
            raise ValueError("The reduced run did not reproduce the original failure.")
        if compare:
            _, control = execute(best, "confirm", version="control", keep="control")
            _, full_control = execute(indices, "full", full_input=True, version="control", keep="full-control")
        original_lines = [i + 2 for i in best]
        summary = {
            "schema": "ecg-receiver-isolation/v1", "platform": platform,
            "source": baseline["receipt"], "first": vars(initial),
            "original_lines": original_lines, "search_trials": probes, "single_deletion_checked": minimal,
            "reduced_sha256": reduced["receipt"]["input_sha256"], "control": compare,
            "control_pass": control["receipt"]["pass"] if compare else None,
        }
        if subsets and len(best) > 4:
            print("Skipped subset enumeration. More than four rows remain. The reduced report is still available.")
        elif subsets:
            # Every non-empty ordered subsequence runs as an independent
            # executable. The last entry is the already-confirmed full subset.
            cases = []
            for mask in range(1, 1 << len(best)):
                chosen = tuple(row for bit, row in enumerate(best) if mask & (1 << bit))
                sample = {"mask": mask}
                if chosen == best:
                    sample["original"] = reduced
                    if compare:
                        sample["control"] = control
                else:
                    answer, run = execute(chosen, "subset")
                    if minimal and answer == initial and (not ssh or run["receipt"]["host"]["pass"]):
                        if len(chosen) + 1 == len(best):
                            raise ValueError("The single-deletion check changed on replay.")
                    sample["original"] = run
                    if compare:
                        _, sample["control"] = execute(chosen, "subset", version="control")
                cases.append(sample)
            dump(package / "subsets.json", {**summary, "search": [t for t in tests if t["stage"] == "search"],
                                            "cases": cases})
        if compare:
            # Keep full input and logs out of the smaller regression handoff.
            # A fresh Node process reconstructs both C fixtures and scores
            # all displays independently before we accept the combined result.
            data = {
                "schema": "ecg-fix-validation/v1", "original_lines": original_lines,
                "full": {"input": fixture.canonical.decode("ascii"), "original": baseline,
                         "candidate": full_control},
                "reduced": {"input": (package / "reduced/packets.csv").read_text("ascii"),
                            "original": reduced, "candidate": control},
            }
            (package / "validation.json").write_text(json.dumps(data, separators=(",", ":")) + "\n",
                                                      encoding="ascii", newline="\n")
            summary["full_pass"] = full_control["receipt"]["pass"]
            summary["validation_pass"] = summary["control_pass"] and summary["full_pass"]
            verdict = subprocess.run([
                "node", ROOT / "tools/check_fix.mjs", "--input", "validation.json",
                "--html", "validation.html", "--junit", "validation.xml", "--report", "validation-summary.json",
                "--changes", "validation.csv", "--markdown", "validation.md"
            ], cwd=package, timeout=90, capture_output=True)
            if verdict.returncode != int(not summary["validation_pass"]):
                raise ValueError("The independent check of the reduced and full results failed.")
        journal = {**summary, "example": example, "runs": tests}
        dump(package / "isolation.json", journal)
        handoff(package, journal, fixture.ms)
        out.mkdir()
        shutil.copytree(package, out, dirs_exist_ok=True)
        print(f"Reproduced {len(rows):,} to {len(best):,} arrivals. First mismatch at original line {initial.line}.")
        print("Every single deletion would lose this first mismatch." if minimal else
              "Trial limit reached. A smaller case may exist.")
        if compare and not summary["control_pass"]:
            print("The control also failed on the reduced input. See", out / "control/review.html")
        if compare:
            print("Replacement on full capture", "PASS" if summary["full_pass"] else "FAIL")
            print("Both tests passed." if summary["validation_pass"] else "Replacement rejected.",
                  "See", out / "validation.html")
            print("Keep validation.json private. It contains the full input and display logs.")
        print("Open", out / "isolation.html")
        return summary


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--example", action="store_true", help="generate 20,000 arrivals and run a deliberate application fault")
    p.add_argument("--input", type=Path, help="CSV with sequence and microsecond timestamps")
    p.add_argument("--receiver", type=Path, help="trusted self-contained C header to compile and run")
    p.add_argument("--out", type=Path, required=True, help="new report directory")
    p.add_argument("--budget-us", type=int, default=100000)
    p.add_argument("--trials", type=int, default=32, help="search probes, excluding capture, confirmation and subsets")
    p.add_argument("--subsets", action="store_true", help="also run every nonempty subset of up to four retained rows")
    c = p.add_mutually_exclusive_group()
    c.add_argument("--corrected", type=Path, help="test a trusted replacement on the reduced and full inputs")
    c.add_argument("--compare-guard", action="store_true", help="test the built-in guard on both inputs")
    c.add_argument("--trial-fix", action="store_true", help="use with --example to demonstrate a failing replacement")
    p.add_argument("--qnx-ssh", metavar="ALIAS", help="isolate a QNX 8.0 x86-64 error while the host passes")
    p.add_argument("--ssh-config", type=Path)
    args = p.parse_args()
    if args.ssh_config and not args.qnx_ssh:
        p.error("--ssh-config requires --qnx-ssh.")
    try:
        ssh = ssh_command(args.qnx_ssh, args.ssh_config) if args.qnx_ssh else None
        result = isolate(args.input, args.receiver, args.out, ssh=ssh, budget=args.budget_us,
                         trials=args.trials, corrected=args.corrected, reference=args.compare_guard,
                         subsets=args.subsets, example=args.example, trial_fix=args.trial_fix)
    except (OSError, ValueError, subprocess.SubprocessError, SystemExit) as error:
        message = str(error) if isinstance(error, (ValueError, SystemExit)) else type(error).__name__
        p.exit(2, f"Cannot isolate the failure. {message}\n")
    return int(result.get("validation_pass") is False)


if __name__ == "__main__":
    sys.exit(main())
