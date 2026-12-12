"""Cross-build and capture the isolated QNX heart worker recovery test.

Only a locally compiled probe is sent to the named development guest.
Requires QNX SDP 8, OpenSSH and a known x86_64 QNX 8 guest with openssl.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from tools.build_qnx_kit import require_qnx_program

SOURCES = ("recovery_target.c", "loadstep_model.c", "loadstep.h", "pump_model.h", "pump_model.c")
COMMAND = """set -eu
export LC_ALL=C
umask 077
dir=$(mktemp -d /tmp/ecg-recovery.XXXXXXXX)
trap 'rm -f "$dir/test"; rmdir "$dir"' EXIT
cat > "$dir/test"
sha=$(openssl dgst -sha256 "$dir/test" | awk '{print $NF}')
[ "$sha" = "EXPECTED_DIGEST" ]
chmod 700 "$dir/test"
echo SYSTEM $(uname -srm)
echo ELF "$sha"
"$dir/test"
"""


def fingerprints():
    return {name: sha256((ROOT / "native" / name).read_bytes().replace(b"\r\n", b"\n")).hexdigest()
            for name in SOURCES}


def build():
    work = ROOT / "build"
    work.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="recovery-", dir=work) as out:
        subprocess.run([sys.executable, "native/build.py", "recovery-qnx", "--variant", "gcc_ntox86_64",
                        "--output-dir", out], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
        data = (Path(out) / "ecg-recovery-qnx").read_bytes()
        require_qnx_program("ecg-recovery-qnx", data)
        return data


def collect(ssh, count):
    sources = fingerprints()
    program = build()
    digest = sha256(program).hexdigest()
    if fingerprints() != sources:
        raise ValueError("Sources changed during the build.")
    expected = f"SYSTEM QNX 8.0.0 x86pc\nELF {digest}\nRECOVERY1 qnx ".encode("ascii")
    runs = []
    for i in range(count):
        result = subprocess.run([*ssh, COMMAND.replace("EXPECTED_DIGEST", digest)], input=program,
                                capture_output=True, timeout=25)
        raw = result.stdout
        if (result.returncode or not raw.startswith(expected) or not raw.endswith(b"\n")
                or len(raw) > 4096 or raw.count(b"\nIPC ") != 8 or raw.count(b"\nREAP ") != 4):
            raise ValueError(f"Run {i+1} failed its QNX self-test, guest platform or ELF check.")
        runs.append(dict(stdout=raw.decode("ascii"), stdout_sha256=sha256(raw).hexdigest()))
        print(f"Recorded {i+1}/{count}", flush=True)
    return dict(schema="ecg-qnx-recovery/v1", source_sha256=sources,
                cross_built_elf_sha256=digest, guest_elf_sha256=digest, runs=runs)


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--qnx-ssh", required=True, metavar="ALIAS")
    ap.add_argument("--ssh-config", type=Path)
    ap.add_argument("--runs", type=int, default=10, help="1 to 60 independent invocations")
    ap.add_argument("--out", type=Path, required=True, metavar="NEW.json")
    args = ap.parse_args(argv)
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._@-]{0,199}", args.qnx_ssh) or not 1 <= args.runs <= 60:
        ap.error("Choose a known SSH host and 1 to 60 runs.")
    if args.out.exists() or not args.out.parent.is_dir():
        ap.error("Choose a new output file in an existing directory.")
    config = ["-F", str(args.ssh_config.resolve())] if args.ssh_config else []
    ssh = ["ssh", *config, "-o", "StrictHostKeyChecking=yes", "-o", "BatchMode=yes",
           "-o", "ConnectTimeout=8", "-T", args.qnx_ssh]
    try:
        study = collect(ssh, args.runs)
        with args.out.open("x", encoding="utf-8", newline="\n") as stream:
            json.dump(study, stream, indent=2)
            stream.write("\n")
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        ap.exit(2, f"Capture failed: {error}\n")
    except subprocess.TimeoutExpired:
        ap.exit(2, "Capture timed out.\n")
    print(f"QNX probe SHA-256 {study['guest_elf_sha256']}")
    print("Open the capture in QNX recovery or run node tools/check_recovery.mjs --verify with this file.")


if __name__ == "__main__":
    main()
