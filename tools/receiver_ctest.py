"""CMake bridge. Only the local build supplies code, paths and the optional guest."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from tools import check_receiver as receiver
from tools.build_qnx_kit import require_qnx_program
from tools.guest_probe import ssh_command


def process(args, folder):
    fixture = receiver.freeze_receiver(folder, args.input, args.budget_us)
    test = fixture.sources["test_receiver.c"]
    if args.emit:
        sys.stdout.buffer.write(test)
        return 0
    if receiver.digest(test) != args.fixture:
        raise ValueError("The capture or reference changed. Build the project before running CTest.")
    program = args.program.resolve(strict=True)
    binary = receiver.checked_file(program, 128 * 1024 * 1024)
    ssh = None
    if args.qnx_ssh:
        require_qnx_program("CTest receiver", binary)
        ssh = ssh_command(args.qnx_ssh, args.ssh_config)
    execution = receiver.execute_receiver(program, binary, ssh)
    system = receiver.SYSTEM[7:].decode("ascii") if ssh else None
    (folder / "reports").mkdir()
    name = "qnx" if ssh else "host"
    result, data = receiver.score_receiver(folder, name, fixture, execution)
    if ssh:
        print(f"Verified {system} ELF SHA-256 {result['program_sha256']}")
    receipt = {
        "schema": "ecg-ctest/v1", "qnx_system": system, "packets": len(fixture.arrivals),
        "budget_us": args.budget_us, "input_sha256": receiver.digest(fixture.canonical),
        "fixture_sha256": args.fixture, **result,
    }
    # CMake gives each case and configuration a dedicated build directory.
    # Publish only complete, independently verified observations, including failures.
    args.output.mkdir(parents=True, exist_ok=True)
    csv = args.output / f"{name}.csv"
    with tempfile.TemporaryDirectory(dir=args.output) as staging:
        log = Path(staging) / csv.name
        record = log.with_suffix(".json")
        log.write_bytes(data)
        record.write_bytes((json.dumps(receipt, indent=2) + "\n").encode("ascii"))
        log.replace(csv)
        record.replace(csv.with_suffix(".json"))
    print(f"Display log: {csv}")
    return int(not result["pass"])


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--budget-us", type=int, required=True)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--emit", action="store_true", help="Write the generated C test to stdout")
    mode.add_argument("--program", type=Path, help="Run a trusted local build of the test")
    parser.add_argument("--fixture")
    parser.add_argument("--output", type=Path, help="CMake directory for the latest validated CSV and receipt")
    parser.add_argument("--qnx-ssh")
    parser.add_argument("--ssh-config", type=Path)
    args = parser.parse_args(argv)
    if args.emit and (args.fixture or args.output or args.qnx_ssh or args.ssh_config):
        parser.error("Run options cannot be used with --emit.")
    if args.program and not (args.fixture and args.output):
        parser.error("A test run needs the configured --fixture digest and --output directory.")
    if args.ssh_config and not args.qnx_ssh:
        parser.error("--ssh-config requires --qnx-ssh.")
    try:
        with tempfile.TemporaryDirectory(prefix="ecg-ctest-") as work:
            return process(args, Path(work))
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        reason = str(error) if isinstance(error, ValueError) else type(error).__name__
        parser.exit(2, f"CTest receiver could not run. {reason}\n")


if __name__ == "__main__":
    sys.exit(main())
