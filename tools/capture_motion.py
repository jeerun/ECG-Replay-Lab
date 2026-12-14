"""Capture the isolated QNX organ router, including one deliberate misroute.

Run on a disposable, idle one-CPU guest. tracelogger is system-wide. Retain
only clock/buffer metadata, IPC and a small set of thread states associated
with the five test processes. Never export raw KEV, system logs or SSH keys.
"""
import argparse
import json
from math import floor
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

from native.build import qnx_environment
from tools.capture_continuity import SOURCES, digest, on_guest, ssh_command
from tools.capture_kernel import COMM, CONTROL, HEAD, THREAD, encode, traced_command


def motion_table():
    inputs = []
    for name, expected in SOURCES.items():
        data = (ROOT / "evidence" / name).read_bytes().replace(b"\r\n", b"\n")
        if digest(data) != expected:
            raise ValueError("Unexpected motion input")
        inputs.append(json.loads(data))
    pulse, breath = inputs
    heart, brain = (pulse[name]["beats"][7]["samples"] for name in ("heart", "high"))
    lung = next(b["samples"] for b in breath["cases"] if b["preset"] == "obstructed")
    rows = []
    for i in range(420):
        h, b, l = heart[i * 5 % 210], brain[i * 5 % 210], lung[i % 250]
        values = h["ao_mmhg"], b["bed_mmhg"], l["left_ml"], l["right_ml"], h["lv_ml"], \
            h["aortic_ml_s"], h["mitral_ml_s"], b["inflow_ml_s"], l["left_ml_s"], l["right_ml_s"]
        rows.append("{" + ",".join(str(floor(x * 100 + .5)) for x in values) + "},\n")
    return "".join(rows).encode("ascii")


def excerpt(stdout, kev, listing):
    head = stdout.decode("ascii").splitlines()[:7]
    pids = {x.split()[2] for x in head[2:] if x.startswith(("MOTION ", "WORKER "))}
    if len(pids) != 5 or not all(x.isdecimal() for x in pids):
        raise ValueError("Unknown motion processes")
    router = head[2].split()[2]
    lines = []
    for number, row in enumerate(listing.decode("ascii", errors="replace").splitlines(), 1):
        if len(row) > 180:
            continue
        if not (HEAD.fullmatch(row) or CONTROL.fullmatch(row)):
            t = THREAD.fullmatch(row)
            c = COMM.fullmatch(row)
            if t and t[1] in pids:
                if not (t[1] == router and (":THREPLY " in row or ":THSEND " in row) or
                        t[1] != router and ":THRUNNING " in row):
                    continue
            elif not (c and c[1] in pids and "_MESSAGE " in row):
                continue
        lines.append(f"{number} {row}\n")
    data = "".join(lines)
    if "TRACE_CPU_NUM:: 1\n" not in data or data.count(":SND_MESSAGE ") != 1681 or len(data) > 1800000:
        raise ValueError("Need a complete single-CPU motion trace")
    return dict(kev_sha256=digest(kev), decoded_sha256=digest(listing),
                events_sha256=digest(data.encode("ascii")), events=data)


def collect(ssh):
    env = qnx_environment()
    printer = Path(env["QNX_HOST"]) / "usr/bin" / ("traceprinter.exe" if sys.platform == "win32" else "traceprinter")
    if not printer.is_file():
        raise ValueError("Missing QNX traceprinter")
    scratch = ROOT / "build"
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch, prefix="motion-") as name:
        folder = Path(name).relative_to(ROOT)
        source = folder / "motion.c"
        template = (ROOT / "native/motion.c").read_bytes().replace(b"\r\n", b"\n")
        table = motion_table()
        (ROOT / source).write_bytes(template)
        (ROOT / folder / "motion_rows.h").write_bytes(table)
        command = traced_command(False).replace("-s 11 ", "-s 5 ")
        binary, raw = on_guest(ssh, folder, source, folder / "motion", command)
        console, end, kev = raw.partition(b"\nEND\n")
        stdout = console + end
        head = f"SYSTEM QNX 8.0.0 x86pc\nELF {digest(binary)}\nMOTION 1 ".encode()
        if not stdout.startswith(head) or stdout.count(b"\nTX ") != 1681 or not end or \
                len(stdout) > 350000 or not 1024 <= len(kev) < 32 * 1024**2:
            raise ValueError("Unexpected guest output")
        trace, listing = folder / "run.kev", folder / "run.txt"
        (ROOT / trace).write_bytes(kev)
        subprocess.run([printer, "-f", trace, "-o", listing], capture_output=True, env=env,
                       check=True, timeout=45, cwd=ROOT)
        decoded = (ROOT / listing).read_bytes()
        if not 1024 <= len(decoded) < 80 * 1024**2:
            raise ValueError("Unexpected trace size")
        return encode(dict(schema="ecg-motion/v1", source=template.decode("ascii"),
                           source_sha256=digest(template), inputs=SOURCES, table_sha256=digest(table),
                           elf_sha256=digest(binary), stdout=stdout.decode("ascii"), stdout_sha256=digest(stdout),
                           kernel=excerpt(stdout, kev, decoded)))


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--qnx-ssh", required=True, metavar="ISOLATED_VM")
    p.add_argument("--ssh-config", type=Path)
    p.add_argument("--out", required=True, type=Path, metavar="NEW.json")
    args = p.parse_args()
    if args.out.exists() or not args.out.parent.is_dir():
        p.error("Choose a new output file in an existing directory.")
    try:
        raw = collect(ssh_command(args.qnx_ssh, args.ssh_config))
        with tempfile.TemporaryDirectory(dir=ROOT / "build", prefix="check-motion-") as scratch:
            path = Path(scratch) / "motion.json"
            path.write_bytes(raw)
            subprocess.run(["node", "tools/check_motion.mjs", "--input", path], check=True, cwd=ROOT,
                           timeout=35, stdout=subprocess.DEVNULL)
        with args.out.open("xb") as dest:
            dest.write(raw)
    except (subprocess.SubprocessError, OSError, ValueError):
        p.exit(2, "Capture failed. Check the QNX 8 SDP, isolated guest and evidence verifier.\n")
    print(f"Verified 1,681 QNX transactions. SHA-256 {digest(raw)}")


if __name__ == "__main__":
    main()
