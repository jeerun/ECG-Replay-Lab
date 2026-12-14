"""Cross-build the delivery check and score a fresh QNX 8.0 x86-64 run."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))
from tools.guest_probe import ssh_command
from delivery_target import native_result
from tools.capture_renderers import compile_qnx

CHECK = ["node", "tools/check_delivery.mjs"]


def score(*args, quiet=False):
    result = subprocess.run([*CHECK, *args], cwd=ROOT, timeout=45,
                            stdout=subprocess.DEVNULL if quiet else None)
    if result.returncode not in (0, 1):
        raise ValueError("The delivery check rejected the input or the native result.")
    return result.returncode


def capture(ssh, out, source_csv=None, *, budget=100000, gate="transport"):
    if not isinstance(budget, int) or not 1 <= budget <= 60000000 or gate not in ("transport", "display"):
        raise ValueError("Invalid delivery settings.")
    if out.exists() or not out.parent.is_dir():
        raise ValueError("Choose a new result filename in an existing folder.")
    ms = f"{budget // 1000}.{budget % 1000:03d}"
    options = ["--budget-ms", ms, "--check", gate]
    work = ROOT / "build"
    work.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=work, prefix="delivery-") as tmp:
        folder = Path(tmp).relative_to(ROOT)
        local = folder / "packets.csv"
        data = b""
        if source_csv is not None:
            if not source_csv.is_file() or source_csv.stat().st_size > 3 * 1024 * 1024:
                raise ValueError("Choose one CSV under 3 MiB.")
            data = source_csv.read_bytes()
            if not data.startswith(b"sequence,sent_us,received_us"):
                raise ValueError("Use a CSV beginning with sequence,sent_us,received_us.")
            (ROOT / local).write_bytes(data)
            expected = score("--input", local, *options, quiet=True)
        else:
            if gate == "display":
                raise ValueError("Display checks need an observed CSV.")
            expected = None
        code = (ROOT / "native/delivery.c").read_bytes().replace(b"\r\n", b"\n")
        record = json.loads((ROOT / "evidence/qnx-delivery.json").read_bytes())
        if sha256(code).hexdigest() != record["source_sha256"]:
            raise ValueError("Use the C source that produced the bundled run.")
        (ROOT / folder / "delivery.c").write_bytes(code)
        program = folder / "delivery"
        compile_qnx(folder, folder / "delivery.c", program)
        exit_code, output = native_result(ROOT / program, ssh, data, budget, gate)
        receipt = folder / "output.txt"
        (ROOT / receipt).write_bytes(output)
        if data:
            verdict = score("--input", local, "--result", receipt, *options)
        else:
            if f" {budget} transport demo\n".encode("ascii") not in output:
                raise ValueError("Unexpected native demo settings.")
            verdict = score("--input", receipt)
        if verdict != exit_code or (expected is not None and verdict != expected):
            raise ValueError("Target and host returned different verdicts.")
        with out.open("xb") as stream:
            stream.write(output)
        print(f"Saved {out}. Open this text file in Run live test to inspect the exchange.")
        return verdict


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qnx-ssh", required=True, metavar="ALIAS")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--input", type=Path, help="single-stream CSV, otherwise run the native timing example")
    parser.add_argument("--budget-us", type=int, default=100000)
    parser.add_argument("--check", choices=("transport", "display"), default="transport")
    parser.add_argument("--out", type=Path, required=True, metavar="NEW.txt")
    args = parser.parse_args()
    try:
        return capture(ssh_command(args.qnx_ssh, args.ssh_config), args.out, args.input,
                       budget=args.budget_us, gate=args.check)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(2, f"Delivery capture failed. {error if isinstance(error, ValueError) else type(error).__name__}\n")


if __name__ == "__main__":
    sys.exit(main())
