"""Run the pinned display checks with real QNX message passing. No kernel logger."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

from tools.capture_continuity import COMMAND, digest, on_guest, ssh_command
from tools.capture_renderers import compile_qnx


def compare(ssh, program, folder):
    reference = (ROOT / "evidence/qnx-wrist-trial.json").read_bytes().replace(b"\r\n", b"\n")
    old = b"if (captured_ok == 1 && tag == captured_id) result |= LINKED;"
    if program.count(old) != 1 or digest(program) != json.loads(reference)["program_sha256"]:
        raise ValueError("Unexpected source guard.")
    change = program.replace(old, b"if (tag == captured_id) result |= LINKED;")
    pair = dict(schema="ecg-wrist-patch/v1", reference_sha256=digest(reference))
    for side, content, expected in (("before", change, 1), ("after", program, 0)):
        source = folder / (side + ".c")
        (ROOT / source).write_bytes(content)
        program_bytes = compile_qnx(folder, source, folder / side)
        command = COMMAND.replace("EXPECTED_DIGEST", digest(program_bytes)).rstrip() + " linked\n"
        result = subprocess.run([*ssh, command], cwd=ROOT, input=program_bytes, capture_output=True, timeout=30)
        if result.returncode != expected or not result.stdout.endswith(b"END\n") or len(result.stdout) > 1500:
            raise ValueError("The native negative control or the corrected binary returned an unexpected result.")
        pair[side] = dict(program_sha256=digest(content), elf_sha256=digest(program_bytes),
                          stdout=result.stdout.decode("ascii"), stdout_sha256=digest(result.stdout),
                          exit=result.returncode)
    return (json.dumps(pair, indent=2) + "\n").encode("ascii")


def capture(ssh, patch=False):
    work = ROOT / "build"
    work.mkdir(exist_ok=True)
    template = (ROOT / "native/wrist_trial.c").read_bytes().replace(b"\r\n", b"\n")
    reference = (ROOT / "evidence/qnx-signal-links.json").read_bytes().replace(b"\r\n", b"\n")
    cli = ["node", "tools/check_wrist_trial.mjs"]
    program = subprocess.run([*cli, "--source"], cwd=ROOT, capture_output=True,
                             check=True, timeout=30).stdout
    if not 16000 < len(program) < 90000 or not program.startswith(template.split(b'#include "signal_monitor.h"')[0]):
        raise ValueError("Unexpected C source.")
    with tempfile.TemporaryDirectory(dir=work, prefix="wrist-trial-") as scratch:
        folder = Path(scratch).relative_to(ROOT)
        if patch:
            payload = compare(ssh, program, folder)
            tmp = folder / "patch.json"
            (ROOT / tmp).write_bytes(payload)
            subprocess.run([*cli, "--patch", tmp], cwd=ROOT, check=True, timeout=30)
            return payload
        name = folder / "wrist.c"
        (ROOT / name).write_bytes(program)
        binary, raw = on_guest(ssh, folder, name, folder / "wrist", COMMAND)
        if not raw.startswith(f"SYSTEM QNX 8.0.0 x86pc\nELF {digest(binary)}\n".encode("ascii")) or len(raw) > 7000:
            raise ValueError("Unexpected QNX version, binary or receipt.")
        record = dict(schema="ecg-wrist-trial/v1", reference_sha256=digest(reference),
                      source=template.decode("ascii"), source_sha256=digest(template),
                      program_sha256=digest(program), elf_sha256=digest(binary),
                      stdout=raw.decode("ascii"), stdout_sha256=digest(raw))
        payload = (json.dumps(record, indent=2) + "\n").encode("ascii")
        tmp = folder / "trial.json"
        (ROOT / tmp).write_bytes(payload)
        subprocess.run([*cli, "--receipt", tmp], cwd=ROOT, check=True, timeout=30)
        return payload


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qnx-ssh", required=True, metavar="ALIAS")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--out", type=Path, required=True, metavar="NEW.json")
    parser.add_argument("--patch", action="store_true", help="build and run the two variants of the source check")
    args = parser.parse_args()
    if args.out.exists() or not args.out.parent.is_dir():
        parser.error("Choose a new capture filename in an existing directory.")
    try:
        result = capture(ssh_command(args.qnx_ssh, args.ssh_config), args.patch)
        with args.out.open("xb") as f:
            f.write(result)
        print(f"Saved verified QNX comparison to {args.out}")
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        parser.exit(2, f"Wrist capture failed ({type(exc).__name__}). Check the SDK, guest and pinned sources.\n")


if __name__ == "__main__":
    main()
