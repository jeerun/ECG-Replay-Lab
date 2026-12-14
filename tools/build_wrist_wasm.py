"""Reproduce the embedded decision code from the checked-in C with Zig 0.14.1."""
import argparse
import base64
from hashlib import sha256
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zig", default="zig", help="path to the Zig 0.14.1 compiler")
    args = parser.parse_args()
    if subprocess.check_output([args.zig, "version"], cwd=ROOT, timeout=20).strip() != b"0.14.1":
        parser.error("Use Zig 0.14.1 to compare exact bytes.")
    build = ROOT / "build"
    build.mkdir(exist_ok=True)
    checks = (("wrist_trial.c", "wrist-trial.js", "wrist_tick"),
              ("delivery.c", "delivery-data.js", "delivery_flags"))
    for source_name, script_name, symbol in checks:
        script = (ROOT / "web" / script_name).read_text(encoding="utf-8")
        encoded, = re.findall(r'^export const wasm="([^"]+)";$', script, re.MULTILINE)
        expected = base64.b64decode(encoded, validate=True)
        with tempfile.TemporaryDirectory(dir=build, prefix="guard-wasm-") as scratch:
            path = Path(scratch) / "check.wasm"
            subprocess.run([args.zig, "cc", "-target", "wasm32-freestanding", "-std=c11", "-Oz",
                            "-Wall", "-Wextra", "-Werror", "-fno-stack-protector", "-nostdlib",
                            "-Wl,--no-entry", "-Wl,--strip-all", "native/" + source_name, "-o",
                            path.relative_to(ROOT)], cwd=ROOT, check=True, timeout=90)
            raw = path.read_bytes()
            if expected != raw:
                parser.exit(1, f"The regenerated {symbol} decision code differs from the embedded bytes.\n")
        print(f"PASS {symbol} · {len(raw)} bytes · {sha256(raw).hexdigest()}")


if __name__ == "__main__":
    main()
