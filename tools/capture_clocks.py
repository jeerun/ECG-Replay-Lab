"""Check the two-clock compositor on QNX 8 against every replay timestamp."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
if __package__ in ("", None):
    sys.path.insert(0, str(ROOT))

from tools.capture_renderers import SYSTEM, digest, on_guest
from tools.guest_probe import COMMAND, ssh_command

SOURCE = Path("native/clock_replay.c")
SCRIPT = COMMAND[:COMMAND.rindex('"$dir/test"')] + '"$dir/test" --record\n"$dir/test" --record\n'


def reference():
    return b"".join(
        f"{ms} {ms % 840 // 4} {ms % 5000 // 20} {min(ms % 5040 // 20,249)} {ms % 5000 // 20}\n".encode("ascii")
        for ms in range(0, 105000, 4)
    )


def receipt(raw, binary):
    elf = digest(binary)
    head = f"SYSTEM {SYSTEM}\nELF {elf}\n".encode("ascii")
    if not raw.startswith(head):
        raise ValueError("Unexpected QNX system or executable.")
    data, expected = raw[len(head):], reference()
    records, seen, last = [], set(), 0
    for _ in range(2):
        header, sep, data = data.partition(b"\n")
        parts = header.decode("ascii").split(" ")
        if not sep or len(parts) != 9 or parts[0] != "CLOCK1" or not all(p.isdigit() and str(int(p)) == p for p in parts[1:]):
            raise ValueError("Invalid QNX clock header.")
        parent, pulse, breath, channel, a, b, start, end = map(int, parts[1:])
        seen.update((parent, pulse, breath))
        if (min(parent, pulse, breath) < 1 or channel < 0 or a != 26250 or b != 5250
                or not last < start < end < 2**63 or end - start >= 25000000000
                or not data.startswith(expected)):
            raise ValueError("QNX clock ticks differ from the two recorded grids.")
        last = end
        records.append({"header": header.decode("ascii"), "rows_sha256": digest(data[:len(expected)])})
        data = data[len(expected):]
        print(f"26,250 frames matched, {a+b:,} messages, {(end-start)/1e6:.3f} ms of guest time")
    if data or len(seen) != 6:
        raise ValueError("Expected two independent QNX process sets and no trailing data.")
    return {"schema": "ecg-clock-replay/v1", "system": SYSTEM,
            "source_sha256": digest((ROOT / SOURCE).read_bytes().replace(b"\r\n", b"\n")),
            "executable_sha256": elf, "runs": records, "stdout_sha256": digest(raw)}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--qnx-ssh", required=True, metavar="ALIAS")
    ap.add_argument("--ssh-config", type=Path)
    ap.add_argument("--out", required=True, type=Path)
    args = ap.parse_args()
    if args.out.exists() or not args.out.parent.is_dir():
        ap.error("Choose a new file in an existing directory.")
    base = ROOT / "build"
    base.mkdir(exist_ok=True)
    try:
        ssh = ssh_command(args.qnx_ssh, args.ssh_config)
        with tempfile.TemporaryDirectory(dir=base, prefix="clock-") as scratch:
            folder = Path(scratch).relative_to(ROOT)
            binary, raw = on_guest(ssh, folder, SOURCE, folder / "clocks", SCRIPT)
            doc = receipt(raw, binary)
        with args.out.open("x", encoding="ascii", newline="\n") as dest:
            json.dump(doc, dest, indent=2)
            dest.write("\n")
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        ap.exit(2, f"Capture failed. {exc}\n")


if __name__ == "__main__":
    main()
