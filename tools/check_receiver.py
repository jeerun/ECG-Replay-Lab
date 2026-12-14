"""Run a trusted C receiver on the host and optionally on QNX 8.0 x86-64.

Each build runs one frozen test. Compare every observation to the independent
host reference and to the other build. No uploaded source is accepted by the
web service. This developer command compiles and executes local code.
"""
import argparse
from dataclasses import dataclass
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

from native.build import host_compiler
from tools.capture_renderers import compile_qnx
from tools.guest_probe import COMMAND, ssh_command

SOURCES = ("test_receiver.c", "delivery.c", "receiver.h")
HEADER = b"sequence,sent_us,received_us"
DISPLAY = HEADER + b",displayed_sequence"
SYSTEM = b"SYSTEM QNX 8.0.0 x86pc"


@dataclass(frozen=True)
class Fixture:
    sources: dict[str, bytes]
    canonical: bytes
    arrivals: list[bytes]
    observed: bool
    ms: str


def digest(raw):
    return sha256(raw).hexdigest()


def checked_file(path, limit):
    if not path.is_file() or path.stat().st_size > limit:
        raise ValueError(f"Choose a file up to {limit} bytes.")
    value = path.read_bytes()
    if not 0 < len(value) <= limit:
        raise ValueError("Input is empty or too large.")
    return value


def score(folder, *args):
    return subprocess.run(["node", ROOT / "tools/check_delivery.mjs", *args],
                          timeout=60, cwd=folder, capture_output=True)


def validate_output(data, arrivals):
    """Bind an observation to the exact capture before computing its verdict."""
    data = data.replace(b"\r\n", b"\n")
    lines = data.split(b"\n")
    if (lines[0] != DISPLAY or lines[-1] != b"" or len(lines) != len(arrivals) + 2
            or any(row.rsplit(b",", 1)[0] != orig for row, orig in zip(lines[1:-1], arrivals))):
        raise ValueError("The receiver changed the packet order, timestamps or row count.")
    return data


def run_program(folder, ssh):
    program = folder / ("target" if ssh else "host-test.exe")
    if ssh:
        rel = folder.relative_to(ROOT)
        binary = compile_qnx(rel, rel / "test_receiver.c", rel / "target")
    else:
        subprocess.run([host_compiler(), "-O2", "-std=c11", "test_receiver.c", "-o", program.name],
                       cwd=folder, check=True, timeout=60)
        binary = program.read_bytes()
    return execute_receiver(program, binary, ssh)


def execute_receiver(program, binary, ssh):
    """Run a trusted receiver test built by the CLI or a consumer's CMake project."""
    if ssh:
        # Fixed command. The only substitution is the hex digest of our new ELF.
        command = COMMAND.replace("EXPECTED_DIGEST", digest(binary)).rstrip() + " --csv\n"
        result = subprocess.run([*ssh, command], input=binary, capture_output=True, timeout=60)
        prefix = SYSTEM + b"\nELF " + digest(binary).encode("ascii") + b"\n"
        if not result.stdout.startswith(prefix):
            raise ValueError("QNX platform or ELF digest did not match.")
        data = result.stdout[len(prefix):]
    else:
        result = subprocess.run([program, "--csv"], cwd=program.parent, stdin=subprocess.DEVNULL,
                                capture_output=True, timeout=60)
        data = result.stdout
    if result.returncode not in (0, 1) or not data or len(data) > 3 * 1024 * 1024:
        raise ValueError("The application callback, test process or target connection failed.")
    return result.returncode, data, digest(binary)


def score_receiver(folder, name, fixture, execution, html=False):
    status, data, program = execution
    data = validate_output(data, fixture.arrivals)
    output = folder / "reports"
    (output / f"{name}.csv").write_bytes(data)
    args = ["--input", f"{name}.csv", "--check", "display", "--budget-ms", fixture.ms,
            "--json", f"{name}.json", "--junit", f"{name}.xml"]
    if fixture.observed:
        args.extend(["--before", "../input.csv", "--changes", f"{name}-changes.csv"])
    if html:
        args.extend(["--html", f"{name}.html"])
    run = score(output, *args)
    if run.returncode != status:
        raise ValueError("The frozen test and the independent display check did not agree.")
    report = json.loads((output / f"{name}.json").read_bytes())
    failures, total = report["display_mismatches"], report["packets"]
    issue = "mismatch" if failures == 1 else "mismatches"
    count = "arrival" if total == 1 else "arrivals"
    print(f"{name.upper()}   {failures:,} display {issue} in {total:,} {count}")
    first = report["first"]
    if first:
        expected = first["expected_sequence"]
        actual = first["displayed_sequence"]
        print(f"  CSV line {first['csv_line']}, packet {first['sequence']}, "
              f"expected {expected if expected is not None else 'blank'}, "
              f"displayed {actual if actual is not None else 'blank'}")
        new = report.get("comparison", {}).get("first_new")
        if new and new["csv_line"] != first["csv_line"]:
            print(f"  First new mismatch at CSV line {new['csv_line']}, packet {new['sequence']}")
    return {"program_sha256": program, "csv_sha256": digest(data), "pass": not status,
            "display_mismatches": report["display_mismatches"]}, data


def first_difference(host, target):
    for line, (a, b) in enumerate(zip(host.splitlines()[1:], target.splitlines()[1:], strict=True), 2):
        if a != b:
            return {"csv_line": line, "sequence": int(a.split(b",")[0]),
                    "host": a.split(b",")[-1].decode("ascii"), "qnx": b.split(b",")[-1].decode("ascii")}
    return None


def freeze_receiver(folder, source, budget):
    """Generate the same C fixture as the browser from numeric arrivals alone."""
    if not 1 <= budget <= 60000000:
        raise ValueError("Use a limit from 1 to 60000000 microseconds.")
    data = checked_file(source, 3 * 1024 * 1024).replace(b"\r\n", b"\n")
    if data.partition(b"\n")[0] not in (HEADER, DISPLAY):
        raise ValueError("Use a CSV starting with sequence,sent_us,received_us.")
    observed = data.startswith(DISPLAY)
    ms = f"{budget // 1000}.{budget % 1000:03d}"
    (folder / "input.csv").write_bytes(data)
    kit = score(folder, "--input", "input.csv", "--budget-ms", ms, "--kit", "fixture.zip")
    if kit.returncode not in (0, 1):
        raise ValueError("Cannot build the receiver test. Check input.csv with tools/check_delivery.mjs.")
    # Only the checkout's generator supplies C files. The optional developer
    # header is a separate, explicit local input. No path comes from a CSV.
    with ZipFile(folder / "fixture.zip") as z:
        sources = {name: z.read(name) for name in SOURCES}
        canonical = z.read("packets.csv")
    arrivals = [b",".join(row.split(b",")[:3]) for row in canonical.splitlines()[1:]]
    return Fixture(sources, canonical, arrivals, observed, ms)


def check(source, out, receiver=None, ssh=None, budget=100000, html=False):
    if out.exists() or out.is_symlink() or not out.parent.is_dir():
        raise ValueError("Choose a new output folder in an existing directory.")
    if html and not (ROOT / "build/ECG-Organ-Replay.html").is_file():
        raise ValueError("Build the portable viewer first with python tools/build_organ_offline.py.")
    base = ROOT / "build"
    base.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=base, prefix="receiver-") as temp:
        folder = Path(temp)
        reports = folder / "reports"
        reports.mkdir()
        fixture = freeze_receiver(folder, source, budget)
        sources = fixture.sources.copy()
        if receiver is not None:
            sources["receiver.h"] = checked_file(receiver, 1024 * 1024).replace(b"\r\n", b"\n")
        for name, contents in sources.items():
            (folder / name).write_bytes(contents)
        host, reference = score_receiver(folder, "host", fixture, run_program(folder, None), html)
        packets = len(fixture.arrivals)
        receipt = {
            "schema": "ecg-receiver-run/v1", "packets": packets, "budget_us": budget,
            "input_sha256": digest(fixture.canonical), "previous_display": fixture.observed,
            "sources": {name: digest(contents) for name, contents in sources.items()},
            "host": host, "qnx": None, "same_display": None, "first_difference": None,
            "pass": host["pass"],
        }
        if ssh:
            target, actual = score_receiver(folder, "qnx", fixture, run_program(folder, ssh), html)
            compare = ["--before", "host.csv", "--input", "qnx.csv", "--budget-ms", fixture.ms,
                       "--platform", "--changes", "platform-changes.csv"]
            if html:
                compare.extend(["--html", "platform.html"])
            if score(reports, *compare).returncode != int(not target["pass"]):
                raise ValueError("Cannot compare the host build and QNX build.")
            target["system"] = SYSTEM[7:].decode("ascii")
            receipt["qnx"] = target
            receipt["same_display"] = actual == reference
            receipt["first_difference"] = first_difference(reference, actual)
            receipt["pass"] = host["pass"] and target["pass"] and receipt["same_display"]
            if receipt["same_display"]:
                print(f"Host and QNX agree on {packets:,} of {packets:,} display decisions.")
                if not receipt["pass"]:
                    print("Both builds fail the display check.")
            else:
                diff = receipt["first_difference"]
                print(f"Host and QNX first differ at CSV line {diff['csv_line']}, "
                      f"host {diff['host']}, QNX {diff['qnx']}")
        (reports / "receiver.json").write_text(json.dumps(receipt, indent=2) + "\n", encoding="ascii")
        out.mkdir()
        for file in reports.iterdir():
            with (out / file.name).open("xb") as dest:
                dest.write(file.read_bytes())
        print("PASS" if receipt["pass"] else "FAIL", "  See", out / "receiver.json")
        return int(not receipt["pass"])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True, help="single-stream CSV, optional prior display column")
    parser.add_argument("--out", type=Path, required=True, help="new report directory")
    parser.add_argument("--receiver", type=Path, help="compile and run this trusted self-contained header in place of receiver.h")
    parser.add_argument("--budget-us", type=int, default=100000)
    parser.add_argument("--html", action="store_true", help="add a portable replay for each tested platform")
    parser.add_argument("--qnx-ssh", metavar="ALIAS", help="also build and run on your configured QNX test guest")
    parser.add_argument("--ssh-config", type=Path)
    args = parser.parse_args()
    if args.ssh_config and not args.qnx_ssh:
        parser.error("--ssh-config requires --qnx-ssh.")
    try:
        ssh = ssh_command(args.qnx_ssh, args.ssh_config) if args.qnx_ssh else None
        return check(args.input, args.out, args.receiver, ssh, args.budget_us, args.html)
    except (OSError, ValueError, subprocess.SubprocessError, SystemExit) as error:
        message = str(error) if isinstance(error, (ValueError, SystemExit)) else type(error).__name__
        parser.exit(2, f"Receiver test could not run. {message}\n")


if __name__ == "__main__":
    sys.exit(main())
