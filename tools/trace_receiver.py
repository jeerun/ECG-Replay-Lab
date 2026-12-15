"""Trace a trusted C receiver in a second QNX 8.0 x86-64 process.

The sender submits only sequence and clock metadata. No prior display,
expected answers, executable paths or source text come from the CSV.
"""
import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

from tools.check_receiver import HEADER, SYSTEM, checked_file, digest, freeze_receiver
from tools.capture_renderers import on_guest
from tools.guest_probe import COMMAND, ssh_command


def input_header(arrivals, budget):
    rows = [f"static const uint64_t age_limit = UINT64_C({budget});",
            "static const struct replay_request requests[] = {"]
    for i, arrival in enumerate(arrivals, 1):
        seq, sent, received = map(int, arrival.split(b","))
        rows.append(f"    {{{i}, UINT32_C({seq}), UINT64_C({sent}), UINT64_C({received})}},")
    return ("\n".join(rows) + "\n};\n").encode("ascii")


def capture(folder, source, receiver, budget, ssh):
    """Compile the same callback against a numeric input and record the raw reply log."""
    fixture = freeze_receiver(folder, source, budget)
    files = {
        "receiver_ipc.c": (ROOT / "native/receiver_ipc.c").read_bytes().replace(b"\r\n", b"\n"),
        "delivery.c": fixture.sources["delivery.c"],
        "receiver.h": (checked_file(receiver, 1024 * 1024).replace(b"\r\n", b"\n") if receiver
                       else fixture.sources["receiver.h"]),
        "arrivals.h": input_header(fixture.arrivals, budget),
    }
    for name, contents in files.items():
        (folder / name).write_bytes(contents)
    rel = folder.relative_to(ROOT)
    binary, raw = on_guest(ssh, rel, rel / "receiver_ipc.c", rel / "probe", COMMAND)
    raw = raw.replace(b"\r\n", b"\n")
    if not raw.startswith(SYSTEM + b"\nELF " + digest(binary).encode("ascii") + b"\nIPC 1 "):
        raise ValueError("The QNX platform or executable checksum was not confirmed.")
    lines = raw.splitlines()
    if len(lines) != len(fixture.arrivals) + 3:
        raise ValueError("Incomplete IPC recording.")
    for i, expected in enumerate(fixture.arrivals):
        if b",".join(lines[i + 3].split(b" ")[1:4]) != expected:
            raise ValueError("The returned arrival differs from the sent request.")
    return {
        "schema": "ecg-receiver-ipc/v1", "program_sha256": digest(binary),
        "input_sha256": digest(b"\n".join([HEADER, *fixture.arrivals, b""])),
        "sources": {name: digest(contents) for name, contents in files.items()},
        "log_sha256": digest(raw), "log": raw.decode("ascii"),
    }


def trace(source, receiver, budget, ssh, out):
    if out.exists() or out.is_symlink() or not out.parent.is_dir():
        raise ValueError("Choose a new result folder in an existing directory.")
    base = ROOT / "build"
    base.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=base, prefix="receiver-ipc-") as tmp:
        folder = Path(tmp)
        record = capture(folder, source, receiver, budget, ssh)
        result = folder / "result"
        result.mkdir()
        (result / "trace.json").write_text(json.dumps(record, separators=(",", ":")) + "\n",
                                           encoding="ascii", newline="\n")
        checked = subprocess.run([
            "node", ROOT / "tools/check_receiver_ipc.mjs", "--input", "trace.json",
            "--perfetto", "trace.perfetto.json", "--csv", "display.csv", "--report", "summary.json",
            "--html", "trace.html",
        ], cwd=result, timeout=90)
        if checked.returncode not in (0, 1):
            raise ValueError("Cannot independently verify the IPC recording.")
        shutil.copytree(result, out)
        print("Open", out / "trace.html")
        return checked.returncode


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--input", required=True, type=Path)
    p.add_argument("--receiver", type=Path, help="trusted C header, defaults to the built-in guard")
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--budget-us", type=int, default=100000)
    p.add_argument("--qnx-ssh", required=True, metavar="ALIAS")
    p.add_argument("--ssh-config", type=Path)
    args = p.parse_args()
    try:
        ssh = ssh_command(args.qnx_ssh, args.ssh_config)
        sys.exit(trace(args.input, args.receiver, args.budget_us, ssh, args.out))
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        p.exit(2, f"Cannot capture the receiver trace. {error}\n")
