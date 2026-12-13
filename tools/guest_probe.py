"""Transport for the fixed QNX probes. Captures never provide code or SSH options."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

from tools.build_qnx_kit import require_qnx_program

ROOT = Path(__file__).resolve().parents[1]
MODEL = ("loadstep_model.c", "loadstep.h", "pump_model.h", "pump_model.c")
COMMAND = """set -eu
export LC_ALL=C
umask 077
dir=$(mktemp -d /tmp/ecg-probe.XXXXXXXX)
trap 'rm -f "$dir/test"; rmdir "$dir"' EXIT
cat > "$dir/test"
sha=$(openssl dgst -sha256 "$dir/test" | awk '{print $NF}')
[ "$sha" = "EXPECTED_DIGEST" ]
chmod 700 "$dir/test"
echo SYSTEM $(uname -srm)
echo ELF "$sha"
"$dir/test"
"""


def fingerprints(names):
    return {name: sha256((ROOT / "native" / name).read_bytes().replace(b"\r\n", b"\n")).hexdigest()
            for name in names}


def build(kind):
    if kind not in ("recovery", "priority", "cache", "keylab", "order"):
        raise ValueError("Unknown guest probe.")
    work = ROOT / "build"
    work.mkdir(exist_ok=True)
    name = f"ecg-{kind}-qnx"
    with tempfile.TemporaryDirectory(prefix=kind+"-", dir=work) as out:
        subprocess.run([sys.executable, "native/build.py", kind+"-qnx", "--variant", "gcc_ntox86_64",
                        "--output-dir", out], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
        data = (Path(out) / name).read_bytes()
        require_qnx_program(name, data)
        return data


def collect(ssh, count, *, kind, sources, compile_probe, validate):
    before = sources()
    program = compile_probe()
    digest = sha256(program).hexdigest()
    if sources() != before:
        raise ValueError("Sources changed during the build.")
    expected = f"SYSTEM QNX 8.0.0 x86pc\nELF {digest}\n".encode("ascii")
    runs = []
    for i in range(count):
        command = COMMAND.replace("EXPECTED_DIGEST", digest)
        if kind == "priority":
            command = command.rstrip() + f" {i % 4}\n"
        result = subprocess.run([*ssh, command], input=program, capture_output=True, timeout=25)
        raw = result.stdout
        if (result.returncode or not raw.startswith(expected) or not raw.endswith(b"\n")
                or len(raw) > 4096 or not validate(raw[len(expected):], i)):
            raise ValueError(f"Run {i+1} failed its QNX self-test, guest platform or ELF check.")
        runs.append(dict(stdout=raw.decode("ascii"), stdout_sha256=sha256(raw).hexdigest()))
        print(f"Recorded {i+1}/{count}", flush=True)
    return dict(schema=f"ecg-qnx-{kind}/v1", source_sha256=before,
                cross_built_elf_sha256=digest, guest_elf_sha256=digest, runs=runs)


def ssh_command(alias, config):
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._@-]{0,199}", alias):
        raise ValueError("Choose a known SSH host alias.")
    flags = ["-F", str(config.resolve())] if config else []
    return ["ssh", *flags, "-o", "StrictHostKeyChecking=yes", "-o", "BatchMode=yes",
            "-o", "ConnectTimeout=8", "-T", alias]


def main(argv, description, collect_probe, *, kind, default_runs, group=1):
    ap = argparse.ArgumentParser(description=description)
    ap.add_argument("--qnx-ssh", required=True, metavar="ALIAS")
    ap.add_argument("--ssh-config", type=Path)
    ap.add_argument("--runs", type=int, default=default_runs,
                    help=f"{group} to 60 independent invocations, in groups of {group}")
    ap.add_argument("--out", type=Path, required=True, metavar="NEW.json")
    args = ap.parse_args(argv)
    if not group <= args.runs <= 60 or args.runs % group:
        ap.error(f"Choose {group} to 60 runs in groups of {group}.")
    if args.out.exists() or not args.out.parent.is_dir():
        ap.error("Choose a new output file in an existing directory.")
    try:
        study = collect_probe(ssh_command(args.qnx_ssh, args.ssh_config), args.runs)
        with args.out.open("x", encoding="utf-8", newline="\n") as stream:
            json.dump(study, stream, indent=2)
            stream.write("\n")
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        ap.exit(2, f"Capture failed: {error}\n")
    except subprocess.TimeoutExpired:
        ap.exit(2, "Capture timed out.\n")
    print(f"QNX probe SHA-256 {study['guest_elf_sha256']}")
    print(f"Open the capture in Organ replay or run node tools/check_{kind}.mjs --verify with this file.")
