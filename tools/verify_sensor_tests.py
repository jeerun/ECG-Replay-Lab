"""Run generated packet tests locally or on a QNX 8 x86-64 guest."""
import argparse
import json
import platform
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

OPTIONS = ("--case", "", "--strict")


def script():
    text = COMMAND[:COMMAND.rindex('"$dir/test"')]
    for option in OPTIONS:
        text += f'status=0\n"$dir/test" {option} || status=$?\necho EXIT "$status"\n'
    return text


def run(ssh, folder, item):
    source = folder / "packet.c"
    source.write_bytes(item["source"].encode("ascii"))
    expected = [item[key].encode("ascii") for key in ("one", "normal", "strict")]
    codes = [int(b"FAIL" in output) for output in expected]
    body = b"".join(out + f"EXIT {code}\n".encode("ascii") for out, code in zip(expected, codes))
    if ssh:
        path = folder.relative_to(ROOT)
        binary, raw = on_guest(ssh, path, path / "packet.c", path / "packet", script())
        head = f"SYSTEM {SYSTEM}\nELF {digest(binary)}\n".encode("ascii")
    else:
        exe = compile_local(folder, source)
        binary = exe.read_bytes()
        head = b""
        raw = b"".join(execute([exe, *option.split()], folder, code) + f"EXIT {code}\n".encode("ascii")
                       for option, code in zip(OPTIONS, codes))
    if raw != head + body:
        raise ValueError("Generated packet program disagrees with the host verdict or exit code.")
    return {"ms": item["ms"], "slot": item["slot"], "bits": item["bits"],
            "source_sha256": digest(source.read_bytes()), "executable_sha256": digest(binary),
            "stdout_sha256": digest(raw), "exit": codes}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    cases = ap.add_mutually_exclusive_group()
    cases.add_argument("--wrist", action="store_true", help="verify all eight wrist guards for two beats in both streams, sharing identical source")
    cases.add_argument("--unit", type=Path, help="one exported C test with editable CHECK_ flags")
    ap.add_argument("--clean", action="store_true", help="validate --unit against the clean control")
    ap.add_argument("--qnx-ssh", metavar="ALIAS")
    ap.add_argument("--ssh-config", type=Path)
    ap.add_argument("--out", type=Path, help="save a new target receipt or a wrist run on either platform")
    args = ap.parse_args()
    if args.clean and not args.unit:
        ap.error("--clean requires --unit")
    if (args.ssh_config or (args.out and not args.wrist)) and not args.qnx_ssh:
        ap.error("--ssh-config and non-wrist --out require --qnx-ssh")
    if args.out and (args.out.exists() or not args.out.parent.is_dir()):
        ap.error("choose a new receipt path")
    base = ROOT / "build"
    base.mkdir(exist_ok=True)
    try:
        ssh = ssh_command(args.qnx_ssh, args.ssh_config) if args.qnx_ssh else None
        if args.unit:
            options = ["--control-unit" if args.clean else "--unit", str(args.unit.absolute())]
        else:
            options = ["--wrist" if args.wrist else "--tests"]
        # The generator validates the template and reconstructs it using only five switches.
        items = json.loads(execute(["node", "tools/sensor_fixtures.mjs", *options], ROOT))
        if len(items) != (1 if args.unit else 1680 if args.wrist else 21):
            raise ValueError("Unexpected packet test count.")
        runs = []
        for item in items:
            with tempfile.TemporaryDirectory(dir=base, prefix="packet-") as folder:
                result = run(ssh, Path(folder), item)
                if args.wrist or args.clean:
                    result["mode"] = item["mode"] if args.wrist else "clean"
                runs.append(result)
            if args.wrist and len(runs) % 40 == 0:
                print(f"Verified {len(runs)} of {len(items)} wrist programs.", flush=True)
        total = len(items)
        print(f"{total} program{'s' if total != 1 else ''}, {total * 3} invocations, "
              f"{total * 17} packet verdicts verified on {SYSTEM if ssh else 'the host'}.")
        if args.unit:
            print(f"Selected, full and strict exit codes {runs[0]['exit']}. Verification checks agreement.")
        if args.out:
            with args.out.open("x", encoding="ascii", newline="\n") as out:
                schema = "ecg-wrist-tests/v1" if args.wrist else "ecg-packet-tests/v1"
                json.dump({"schema": schema, "system": SYSTEM if ssh else platform.system(), "runs": runs}, out, indent=2)
                out.write("\n")
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        ap.exit(2, f"Packet verification failed. {exc}\n")


if __name__ == "__main__":
    main()
