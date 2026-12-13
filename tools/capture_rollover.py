"""Verify the ten fixed counter replays with a local compiler or QNX 8."""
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
from tools.verify_patch import compile_local, execute

FLAGS = ((), ("--case", "255", "36"), ("--pair", "0", "128"))


def guest_command():
    script = COMMAND[:COMMAND.rindex('"$dir/test"')]
    for flags in FLAGS:
        script += 'status=0\n"$dir/test" ' + " ".join(flags) + ' || status=$?\necho EXIT "$status"\n'
    return script + '"$dir/test" --dump\n'


def run_case(ssh, folder, sample):
    source = folder / "counter.c"
    source.write_bytes(sample["source"].encode("ascii"))
    outputs = [sample[key].encode("ascii") for key in ("summary", "example", "probe")]
    codes = [int(b"FAIL" in output) for output in outputs]
    expected = b"".join(out + f"EXIT {code}\n".encode("ascii") for out, code in zip(outputs, codes))
    if ssh:
        path = folder.relative_to(ROOT)
        binary, raw = on_guest(ssh, path, path / source.name, path / "counter", guest_command())
        head = f"SYSTEM {SYSTEM}\nELF {digest(binary)}\n".encode("ascii")
        if not raw.startswith(head):
            raise ValueError("Unexpected QNX system or executable.")
        raw = raw[len(head):]
    else:
        exe = compile_local(folder, source)
        binary = exe.read_bytes()
        raw = b"".join(execute([exe, *opts], folder, code) + f"EXIT {code}\n".encode("ascii")
                       for opts, code in zip(FLAGS, codes))
        raw += execute([exe, "--dump"], folder)
    if not raw.startswith(expected):
        raise ValueError("The guard summary, probe or six-step example disagrees with the host.")
    data = raw[len(expected):]
    if digest(data) != sample["dump_sha256"]:
        raise ValueError("Counter decisions or screen trace differ from the replay.")
    # Keep the original native screen rows losslessly. Several start IDs
    # produce the same 720 six-bit masks. The dump hash covers all bytes,
    # including the complete 65,536-bit decision table and the capture ID.
    header, table, *rows = data.decode("ascii").splitlines()
    if (header != "ecg-counter-v1 " + sample["capture_sha256"] or len(table) != 16384
            or len(rows) != 256 or any(len(row) != 720 for row in rows)):
        raise ValueError("Invalid native counter dump.")
    unique = list(dict.fromkeys(rows))
    return {
        "capture_sha256": sample["capture_sha256"], "rule": sample["rule"],
        "source_sha256": digest(source.read_bytes()), "executable_sha256": digest(binary),
        "dump_sha256": digest(data), "summary": sample["summary"], "exit": codes[0],
        "example": sample["example"], "probe": sample["probe"],
        "screens": unique, "starts": "".join(str(unique.index(row)) for row in rows),
    }


def collect(ssh):
    fixtures = json.loads(execute(["node", "tools/rollover_fixtures.mjs"], ROOT))
    if len(fixtures) != 10:
        raise ValueError("Expected five built-in conditions and two QNX recordings.")
    base = ROOT / "build"
    base.mkdir(exist_ok=True)
    records = []
    for i, sample in enumerate(fixtures):
        with tempfile.TemporaryDirectory(dir=base, prefix="wrap-") as scratch:
            record = run_case(ssh, Path(scratch), sample)
            print(f"Run {i % 2 + 1} {record['rule']:<9} {record['summary'].strip()}", flush=True)
            records.append(record)
    return {"schema": "ecg-counter-receipt/v1", "system": SYSTEM if ssh else "host", "records": records}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--qnx-ssh", metavar="ALIAS", help="use qcc and execute on this known SSH host")
    ap.add_argument("--ssh-config", type=Path)
    ap.add_argument("--out", type=Path, help="optional new receipt path")
    args = ap.parse_args()
    if args.ssh_config and not args.qnx_ssh:
        ap.error("--ssh-config needs --qnx-ssh")
    if args.out and (args.out.exists() or not args.out.parent.is_dir()):
        ap.error("choose a new receipt path")
    try:
        data = collect(ssh_command(args.qnx_ssh, args.ssh_config) if args.qnx_ssh else None)
        if args.out:
            with args.out.open("x", encoding="ascii", newline="\n") as f:
                json.dump(data, f, indent=2)
                f.write("\n")
        print("All ten C replays matched every guard bit and screen.")
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        ap.exit(2, f"Counter verification failed. {exc}\n")


if __name__ == "__main__":
    main()
