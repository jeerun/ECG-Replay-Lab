"""Run the four C examples or the one-paint comparison on QNX.

This tool only compiles built-in templates for the two checked-in recordings.
It never receives code, a binary, or a command from an imported recording.
"""
import argparse
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
if __package__ in ("", None):
    sys.path.insert(0, str(ROOT))

from native.build import qnx_environment
from tools.build_qnx_kit import require_qnx_program
from tools.guest_probe import COMMAND, ssh_command


POLICIES = ("arrival", "panel", "batch", "versioned")
GUEST = """set -eu
export LC_ALL=C
umask 077
work=$(mktemp -d /tmp/ecg-display.XXXXXXXX)
trap 'rm -f "$work/check" "$work/frames.json"; rmdir "$work"' EXIT
cat > "$work/check"
hash=$(openssl dgst -sha256 "$work/check" | awk '{print $NF}')
[ "$hash" = "EXPECTED_DIGEST" ]
chmod 700 "$work/check"
echo SYSTEM $(uname -srm)
echo ELF "$hash"
status=0
"$work/check" --save "$work/frames.json" || status=$?
echo EXIT "$status"
cat "$work/frames.json"
"""
SYSTEM = "QNX 8.0.0 x86pc"


def digest(data):
    return sha256(data).hexdigest()


def check_run(raw, program, source, expected, policy):
    """Keep the native screen sequence and bind it back to the complete JSON."""
    elf = digest(program)
    status = int(policy != "versioned")
    head = f"SYSTEM {SYSTEM}\nELF {elf}\n".encode("ascii")
    delimiter = f"EXIT {status}\n".encode("ascii")
    if not raw.startswith(head) or raw.count(delimiter) != 1:
        raise ValueError("Unexpected QNX system, executable or return code.")
    summary, body = raw[len(head):].split(delimiter)
    if body != expected:
        raise ValueError("The native frames differ from the checked replay.")
    record = json.loads(body)
    return {
        "capture_sha256": record["capture_sha256"], "policy": policy,
        "source_sha256": digest(source), "cross_built_elf_sha256": elf,
        "guest_elf_sha256": raw.splitlines()[1][4:].decode("ascii"),
        "exit": status, "stdout": summary.decode("ascii"),
        "frames_sha256": digest(body),
        "screens": "".join("".join(item["frames"]) for item in record["trials"]),
    }


def compile_qnx(folder, source, exe):
    """Cross-build one trusted, self-contained renderer in an isolated directory."""
    env = qnx_environment()
    qcc = Path(env["QNX_HOST"]) / "usr/bin" / ("qcc.exe" if os.name == "nt" else "qcc")
    child_env = env.copy()
    if os.name == "nt":
        # The Windows qcc driver needs project-relative paths when the checkout has spaces.
        keys = ("TMP", "TEMP", "TMPDIR")
        child_env = {k: v for k, v in env.items() if k.upper() not in keys}
        child_env.update(dict.fromkeys(keys, folder.as_posix()))
    subprocess.run([qcc, "-Vgcc_ntox86_64", "-std=c11", "-Wall", "-Wextra", "-Werror",
                    "-O2", source.as_posix(), "-o", exe.as_posix()],
                   cwd=ROOT, check=True, env=child_env, timeout=60)
    binary = (ROOT / exe).read_bytes()
    require_qnx_program("renderer", binary)
    return binary


def on_guest(ssh, folder, source, exe, command):
    binary = compile_qnx(folder, source, exe)
    return binary, run_binary(ssh, binary, command)


def run_binary(ssh, binary, command):
    """Run the exact compiled bytes again without reopening the source files."""
    script = command.replace("EXPECTED_DIGEST", digest(binary))
    raw = subprocess.run([*ssh, script], input=binary, capture_output=True,
                         check=True, cwd=ROOT, timeout=30).stdout
    return raw


def collect(ssh):
    # Verify both bundled recordings as a pair before exporting an individual run.
    subprocess.run(["node", "tools/check_order.mjs", "--policy", "versioned"],
                   cwd=ROOT, check=True, capture_output=True, timeout=30)
    build = ROOT / "build"
    build.mkdir(exist_ok=True)
    records = []
    for basename in ("qnx-order.json", "qnx-order-repeat.json"):
        for policy in POLICIES:
            with tempfile.TemporaryDirectory(dir=build, prefix="native-replay-") as scratch:
                folder = Path(scratch).relative_to(ROOT)
                source, output, exe = (folder / n for n in ("renderer.c", "frames.json", "check"))
                result = subprocess.run([
                    "node", "tools/check_order.mjs", "--receipt", "evidence/" + basename,
                    "--policy", policy, "--c-test", source, "--save", output,
                ], cwd=ROOT, capture_output=True, timeout=30)
                if result.returncode != int(policy != "versioned"):
                    raise ValueError("Could not export the verified renderer.")
                binary, raw = on_guest(ssh, folder, source, exe, GUEST)
                row = check_run(raw, binary, (ROOT / source).read_bytes(), (ROOT / output).read_bytes(), policy)
                print(basename, policy, row["stdout"].splitlines()[-1], flush=True)
                records.append(row)
    return {"schema": "ecg-qnx-renderers/v1", "system": SYSTEM, "runs": records}


PREFIX_ARGS = ("--until 4", "", "--reference")
PREFIX_GUEST = COMMAND[:COMMAND.rindex('"$dir/test"')] + "".join(
    'status=0\n"$dir/test" ' + args + ' || status=$?\necho EXIT "$status"\n'
    for args in PREFIX_ARGS
)


def check_prefix(raw, program, source):
    elf = digest(program)
    head = f"SYSTEM {SYSTEM}\nELF {elf}\n".encode("ascii")
    if not raw.startswith(head) or len(raw) > 4096:
        raise ValueError("Unexpected platform, digest or transcript length.")
    body = raw[len(head):]
    checks = []
    for args, code in zip(PREFIX_ARGS, (0, 1, 0)):
        out, sep, body = body.partition(f"EXIT {code}\n".encode("ascii"))
        if not sep or b"EXIT " in out or out.count(b"\n") != (5 if args == "--until 4" else 6):
            raise ValueError("Unexpected prefix status or output.")
        checks.append({"args": args, "exit": code, "stdout": out.decode("ascii")})
    if body:
        raise ValueError("Trailing data after prefix test.")
    return {"source_sha256": digest(source), "cross_built_elf_sha256": elf,
            "guest_elf_sha256": raw.splitlines()[1][4:].decode("ascii"), "checks": checks}


def collect_prefixes(ssh):
    """Compile only the bounded one-paint example from each bundled capture."""
    build = ROOT / "build"
    build.mkdir(exist_ok=True)
    runs = []
    for run in ("1", "2"):
        with tempfile.TemporaryDirectory(dir=build, prefix="prefix-") as scratch:
            folder = Path(scratch).relative_to(ROOT)
            source, exe = folder / "frame-repro.c", folder / "replay"
            export = subprocess.run([
                "node", "tools/check_order.mjs", "--scenario", "hold", "--run", run, "--repro", source
            ], cwd=ROOT, capture_output=True, timeout=30)
            if export.returncode != 1 or b"1/4320 screens differ" not in export.stdout:
                raise ValueError("Expected exactly one delayed host screen.")
            binary, raw = on_guest(ssh, folder, source, exe, PREFIX_GUEST)
            row = check_prefix(raw, binary, (ROOT / source).read_bytes())
            print("Run", run, row["checks"][1]["stdout"].splitlines()[-1], flush=True)
            runs.append(row)
    proof = {"schema": "ecg-qnx-frame-diff/v1", "system": SYSTEM, "runs": runs}
    # The CLI reconstructs every line from the input rows and native references.
    with tempfile.TemporaryDirectory(dir=build, prefix="verify-prefix-") as scratch:
        record = Path(scratch) / "prefix.json"
        record.write_text(json.dumps(proof), encoding="utf-8")
        subprocess.run(["node", "tools/check_order.mjs", "--list", "--frame-proof", record],
                       cwd=ROOT, check=True, capture_output=True, timeout=30)
    return proof


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qnx-ssh", required=True, metavar="ALIAS")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--frame-diff", action="store_true", help="Capture the two one-paint C replays")
    parser.add_argument("--out", type=Path, required=True, metavar="NEW.json")
    args = parser.parse_args()
    if args.out.exists() or not args.out.parent.is_dir() or args.out.suffix != ".json":
        parser.error("Choose a new JSON file in an existing folder.")
    try:
        record = collect_prefixes if args.frame_diff else collect
        proof = record(ssh_command(args.qnx_ssh, args.ssh_config))
        text = json.dumps(proof, indent=2) + "\n"
        with args.out.open("x", encoding="utf-8", newline="\n") as out:
            out.write(text)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(2, f"Native capture failed: {error}\n")
    print("SHA-256", digest(text.encode("utf-8")))


if __name__ == "__main__":
    main()
