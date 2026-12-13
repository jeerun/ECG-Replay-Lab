"""Capture 64 paired QNX requests using only the fixed repository probe."""
import argparse
from hashlib import sha256
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
if __package__ in ("", None):
    sys.path.insert(0, str(ROOT))

from tools.capture_renderers import on_guest
from tools.guest_probe import COMMAND, ssh_command


def capture(alias, config):
    ssh = ssh_command(alias, config)
    build = ROOT / "build"
    build.mkdir(exist_ok=True)
    code = (ROOT / "native/watchdog.c").read_bytes().replace(b"\r\n", b"\n")
    with TemporaryDirectory(prefix="capture-watch-", dir=build) as temp:
        work = Path(temp).relative_to(ROOT)
        source = work / "watchdog.c"
        (ROOT / source).write_bytes(code)
        binary, raw = on_guest(ssh, work, source, work / "watchdog", COMMAND)
        prefix = ("SYSTEM QNX 8.0.0 x86pc\nELF " + sha256(binary).hexdigest() + "\nWATCH1 ").encode("ascii")
        if not raw.startswith(prefix) or b"\r" in raw or not raw.endswith(b"\n"):
            raise ValueError("Unexpected QNX identity, binary digest or record framing.")
        transcript = work / "run.txt"
        (ROOT / transcript).write_bytes(raw)
        # Capture unsuccessful policies too. Only malformed data aborts the export.
        check = subprocess.run(["node", "tools/check_watchdog.mjs", "--input", transcript,
                                "--lane", "separate", "--deadline", "36"],
                               capture_output=True, cwd=ROOT, timeout=15, encoding="utf-8")
        if check.returncode not in (0, 1):
            raise ValueError("WATCH1 failed validation. " + check.stderr[:300])
        print(check.stdout.strip().splitlines()[-1])
    return raw


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qnx-ssh", metavar="ALIAS", required=True)
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--out", required=True, type=Path)
    options = parser.parse_args(argv)
    if options.out.exists() or options.out.is_symlink() or not options.out.parent.is_dir():
        parser.error("Choose a new file in an existing directory.")
    try:
        data = capture(options.qnx_ssh, options.ssh_config)
        with options.out.open("xb") as out:
            out.write(data)
        print(f"64 requests, 1024 pulse deliveries | SHA-256 {sha256(data).hexdigest()}")
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
