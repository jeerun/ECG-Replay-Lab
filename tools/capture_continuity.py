"""Build a fixed QNX probe and record two exits against the same waveform inputs."""
from hashlib import sha256
import json
from math import floor
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

from tools.capture_renderers import on_guest
from tools.guest_probe import COMMAND, ssh_command

SOURCES = {
    "qnx-circulation-live.json": "21254e1e30dbc40ad67eed231a87a4fab8f1123f42e6f27ca415fb94b55a818b",
    "qnx-ventilation.json": "786bfcb0ef8ee5fb0898d01ce9fa67d880c629a7639bb7ff8b1a2d46b877543c",
}


def digest(raw):
    return sha256(raw).hexdigest()


def input_table():
    parts = []
    for name, expected in SOURCES.items():
        data = (ROOT / "evidence" / name).read_bytes().replace(b"\r\n", b"\n")
        if digest(data) != expected:
            raise ValueError("Unexpected QNX source: " + name)
        parts.append(json.loads(data))
    pulse, breath = parts
    heart, brain = (pulse[name]["beats"][7]["samples"] for name in ("heart", "high"))
    lung = next(b["samples"] for b in breath["cases"] if b["preset"] == "obstructed")
    output = []
    for i in range(420):
        beat = (5 * i) % 210
        air = lung[i % 250]
        values = heart[beat]["ao_mmhg"], brain[beat]["bed_mmhg"], air["left_ml"], air["right_ml"]
        output.append("{%d,%d,%d,%d},\n" % tuple(floor(v * 100 + .5) for v in values))
    return "".join(output).encode("ascii")


def collect(ssh):
    base = ROOT / "build"
    base.mkdir(exist_ok=True)
    template = (ROOT / "native/continuity.c").read_bytes().replace(b"\r\n", b"\n")
    table = input_table()
    with tempfile.TemporaryDirectory(dir=base, prefix="continuity-") as scratch:
        folder = Path(scratch).relative_to(ROOT)
        source = folder / "continuity.c"
        (ROOT / source).write_bytes(template)
        (ROOT / folder / "continuity_rows.h").write_bytes(table)
        program, early = on_guest(ssh, folder, source, folder / "continuity", COMMAND)
        command = COMMAND.rstrip() + " late\n"
        late = subprocess.run([*ssh, command.replace("EXPECTED_DIGEST", digest(program))],
                              input=program, check=True, cwd=ROOT, capture_output=True, timeout=30).stdout
        head = f"SYSTEM QNX 8.0.0 x86pc\nELF {digest(program)}\nCONTINUITY 1 ".encode("ascii")
        for raw in (early, late):
            if len(raw) > 160000 or not raw.startswith(head) or not raw.endswith(b"\nEND\n"):
                raise ValueError("Guest, executable or transcript check failed.")
        return dict(schema="ecg-continuity/v1", source=template.decode("ascii"),
                    source_sha256=digest(template), inputs=SOURCES, table_sha256=digest(table),
                    elf_sha256=digest(program),
                    runs=[dict(stdout=r.decode("ascii"), sha256=digest(r)) for r in (early, late)])


def main(argv=None):
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qnx-ssh", required=True, metavar="ALIAS")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--out", required=True, type=Path, metavar="NEW.json")
    args = parser.parse_args(argv)
    if args.out.exists() or not args.out.parent.is_dir():
        parser.error("Choose a new output file in an existing directory.")
    try:
        ssh = ssh_command(args.qnx_ssh, args.ssh_config)
        study = collect(ssh)
        raw = (json.dumps(study, indent=2) + "\n").encode("ascii")
        # Data validation is separate from the developer's pass/fail budget.
        with tempfile.TemporaryDirectory(dir=ROOT / "build", prefix="check-continuity-") as scratch:
            path = Path(scratch) / "captured.json"
            path.write_bytes(raw)
            subprocess.run(["node", "tools/check_continuity.mjs", "--input", str(path),
                            "--max-missed", "419", "--max-delay-ms", "off"], check=True, cwd=ROOT, timeout=30, stdout=subprocess.DEVNULL)
        with args.out.open("xb") as target:
            target.write(raw)
    except subprocess.TimeoutExpired:
        parser.exit(2, "Capture timed out.\n")
    except (subprocess.CalledProcessError, OSError, ValueError):
        parser.exit(2, "Build, SSH or QNX transcript validation failed. Check the SDP, target and host tools.\n")
    print(f"Validated two QNX runs. SHA-256 {digest(raw)}")


if __name__ == "__main__":
    main()
