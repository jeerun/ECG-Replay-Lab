"""Compare the same generated lung-pair C test on the host and a QNX 8 guest."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
if __package__ in ("", None):
    sys.path.insert(0, str(ROOT))

from native.build import host_compiler
from tools.capture_renderers import SYSTEM, digest, on_guest
from tools.guest_probe import COMMAND, ssh_command

RULES = ("total", "channels", "rows", "exact")
RUNS = (*RULES, "all")
# This fixed program is generated from the pinned repository inputs.
# An imported report never supplies source code, paths or command arguments.
GUEST = COMMAND.removesuffix('"$dir/test"\n') + """
for rule in total channels rows exact all; do
    status=0
    "$dir/test" "$rule" || status=$?
    echo EXIT "$status"
done
"""


def collect(ssh):
    fixture = json.loads(subprocess.check_output(
        ["node", "tools/check_pair_rules.mjs", "--fixture"], cwd=ROOT, timeout=60))
    work = ROOT / "build"
    work.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="pair-test-", dir=work) as project:
        folder = Path(project).relative_to(ROOT)
        source = folder / "lung-pairs.c"
        code = fixture["source"].encode("ascii")
        (ROOT / source).write_bytes(code)
        host = Path(project) / ("pairs.exe" if sys.platform == "win32" else "pairs")
        subprocess.run([host_compiler(), "-std=c11", "-O2", "-Wall", "-Wextra", "-Werror",
                        "lung-pairs.c", "-o", host.name], cwd=project, check=True, timeout=60)
        output = []
        for rule in RUNS:
            result = subprocess.run([host, rule], cwd=project, capture_output=True, timeout=10)
            lines = result.stdout.decode("ascii").splitlines()
            expected = fixture["lines"] if rule == "all" else [fixture["lines"][RULES.index(rule)]]
            if lines != expected or result.returncode != int(rule not in ("all", "exact")) or result.stderr:
                raise ValueError(f"Unexpected host result for {rule}.")
            output.extend([*lines, f"EXIT {result.returncode}"])
        binary, raw = on_guest(ssh, folder, source, folder / "pairs-qnx", GUEST)
        expected = ["SYSTEM " + SYSTEM, "ELF " + digest(binary), *output]
        guest = raw.decode("ascii").splitlines()
        if guest != expected:
            raise ValueError("QNX run does not match the host and replay results.")
        return {"schema": "ecg-lung-pairs/v1", "capture_sha256": fixture["capture"],
                "source_sha256": digest(code), "host": output, "qnx": guest}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qnx-ssh", required=True, metavar="ALIAS")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.out.exists() or not args.out.parent.is_dir() or args.out.suffix != ".json":
        parser.error("Choose a new JSON file in an existing folder.")
    try:
        result = collect(ssh_command(args.qnx_ssh, args.ssh_config))
        text = json.dumps(result, indent=2) + "\n"
        with args.out.open("x", encoding="utf-8", newline="\n") as out:
            out.write(text)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        parser.exit(2, f"Pair test capture failed: {exc}\n")
    print("\n".join(result["qnx"]))
    print("SHA-256", digest(text.encode("utf-8")))


if __name__ == "__main__":
    main()
