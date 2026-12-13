"""Check a QNX IPC monitor on two replays and six single-field mutation sweeps."""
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

MODES = ("faults", "clean", "loss", "channel", "pid", "sequence", "row", "payload")
SCRIPT = COMMAND[:COMMAND.rindex('"$dir/test"')] + '"$dir/test" --record\n"$dir/test" --clean --record\n'
SCRIPT += "".join(f'"$dir/test" --mutate {name} --record\n' for name in MODES[2:])


def fixture(mode):
    if mode in MODES[2:]:
        flag = 1 << MODES[2:].index(mode)
        return "".join(f"{t}" + f" {flag}" * 6 + "\n" for t in range(0, 105000, 4)).encode("ascii")
    return subprocess.run(["node", "tools/sensor_fixtures.mjs", "--" + mode], cwd=ROOT,
                          check=True, timeout=30, stdout=subprocess.PIPE).stdout.replace(b"\r\n", b"\n")


def without_sequence(data):
    # Keep timestamps and clear only the SEQUENCE bit of each channel mask.
    rows = (row.split() for row in data.splitlines())
    return b"".join(ms + b"".join(b" %d" % (int(value) & ~8) for value in masks) + b"\n"
                    for ms, *masks in rows)


def receipt(raw, binary, code, reference):
    elf = digest(binary)
    head = f"SYSTEM {SYSTEM}\nELF {elf}\n".encode("ascii")
    if not raw.startswith(head):
        raise ValueError("Unexpected QNX system or executable.")
    data = raw[len(head):]
    records, pids, last = [], set(), 0
    for mode in MODES:
        expect = reference[mode]
        header, sep, data = data.partition(b"\n")
        tokens = header.decode("ascii").split(" ")
        if (not sep or len(tokens) != 8 or tokens[:2] != ["GUARD1", mode]
                or not all(t.isdigit() and str(int(t)) == t for t in tokens[2:])):
            raise ValueError("Invalid QNX sensor header.")
        server, client, channel, messages, start, end = map(int, tokens[2:])
        pids.update((server, client))
        if (min(server, client) < 1 or channel < 0 or messages != 26250
                or not last < start < end < 2**63 or end - start >= 20000000000
                or not data.startswith(expect) or expect.count(b"\n") != messages):
            raise ValueError("QNX detector differs from the host reference.")
        last = end
        records.append({"header": header.decode("ascii"), "rows_sha256": digest(data[:len(expect)])})
        data = data[len(expect):]
        print(f"{mode}: {messages:,} messages, {messages * 6:,} matched decisions, {(end-start)/1e6:.3f} ms guest loop")
    if data or len(pids) != 2 * len(MODES):
        raise ValueError("Expected independent QNX processes and no trailing output.")
    return {"schema": "ecg-sensor-guard/v2", "system": SYSTEM, "source_sha256": digest(code),
            "executable_sha256": elf, "runs": records, "stdout_sha256": digest(raw)}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--qnx-ssh", required=True, metavar="ALIAS")
    ap.add_argument("--ssh-config", type=Path)
    ap.add_argument("--omit-sequence", action="store_true", help="run the deliberate one-line monitor regression")
    ap.add_argument("--out", required=True, type=Path)
    args = ap.parse_args()
    if args.out.exists() or not args.out.parent.is_dir():
        ap.error("Choose a new output in an existing directory.")
    base = ROOT / "build"
    base.mkdir(exist_ok=True)
    try:
        ssh = ssh_command(args.qnx_ssh, args.ssh_config)
        code = fixture("omit-sequence" if args.omit_sequence else "code")
        reference = {mode: fixture(mode) for mode in MODES}
        if args.omit_sequence:
            reference = {mode: without_sequence(data) for mode, data in reference.items()}
        with tempfile.TemporaryDirectory(dir=base, prefix="guard-") as scratch:
            folder = Path(scratch).relative_to(ROOT)
            source = folder / "sensor_guard.c"
            (ROOT / source).write_bytes(code)
            binary, raw = on_guest(ssh, folder, source, folder / "guard", SCRIPT)
            doc = receipt(raw, binary, code, reference)
        with args.out.open("x", encoding="ascii", newline="\n") as dest:
            json.dump(doc, dest, indent=2)
            dest.write("\n")
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        ap.exit(2, f"Capture failed. {exc}\n")


if __name__ == "__main__":
    main()
