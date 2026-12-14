"""Correlate QNX thread and communication events with the unchanged continuity probe.

Use a dedicated, idle, one-CPU test guest. tracelogger is system-wide. Raw KEV
is decoded locally in a temporary directory. Only allowlisted numeric records
for these four PIDs and clock/buffer metadata leave that directory.
"""
import argparse
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

from native.build import qnx_environment
from tools.capture_continuity import COMMAND, SOURCES, digest, input_table, on_guest, ssh_command


# Keep the collector's system/ELF prefix, transport checks and private directory.
# Write the trace only after stdout END. Never target an existing trace file.
def traced_command(late):
    base = COMMAND.replace('rm -f "$dir/test"', 'rm -f "$dir/test" "$dir/k.kev" "$dir/status"')
    prefix, sep, tail = base.rpartition('"$dir/test"\n')
    if not sep or tail:
        raise ValueError("Unexpected transport script")
    return prefix + '''tracelogger -c -s 11 -k 64 -F1 -F2 -F3 -F7 -w -S 32M -f "$dir/k.kev" >"$dir/status" 2>&1 &
logger=$!
sleep 1
"$dir/test"''' + (" late" if late else "") + '''
if ! wait "$logger"; then cat "$dir/status" >&2; exit 2; fi
cat "$dir/k.kev"
'''


HEAD = re.compile(r" *TRACE_(?:CPU_NUM|CYCLES_PER_SEC):: [0-9]+")
CONTROL = re.compile(r"t:0x[0-9a-f]{8} CPU:00 CONTROL +:(?:TIME +msb:0x[0-9a-f]{8} lsb\(offset\):0x[0-9a-f]{8}"
                     r"|BUFFER +sequence = [0-9]+, num_events = [0-9]+)")
THREAD = re.compile(r"t:0x[0-9a-f]{8} CPU:00 THREAD +:TH(?:CREATE|READY|RUNNING|REPLY|RECEIVE|NANOSLEEP|SEND|DESTROY|DEAD)"
                    r" +pid:([0-9]+) tid:1(?: priority:[0-9]+ policy:[0-9]+)?")
COMM = re.compile(r"t:0x[0-9a-f]{8} CPU:00 COMM +:(?:SND_MESSAGE|REC_MESSAGE|REPLY_MESSAGE|SND_PULSE_DEA|SND_PULSE_EXE|REC_PULSE)"
                  r" +(?:tid:1|(?:scoid|rcvid):0x[0-9a-f]{8}) pid:([0-9]+)")


def excerpt(stdout, kev, decoded):
    """Retain original traceprinter line numbers. Do not export paths or message bodies."""
    if not 20000 <= len(stdout) <= 160000 or not stdout.endswith(b"\nEND\n"):
        raise ValueError("Incomplete application transcript")
    if not 1024 <= len(kev) < 32 * 1024**2 or not 1024 <= len(decoded) < 80 * 1024**2:
        raise ValueError("Unexpected trace size")
    pids = {s.split()[2] for s in stdout.decode("ascii").splitlines()[2:6]}
    if len(pids) != 4 or not all(pid.isdecimal() for pid in pids):
        raise ValueError("Unknown probe processes")
    rows = []
    for index, line in enumerate(decoded.decode("ascii", errors="replace").splitlines(), 1):
        if len(line) > 180:
            continue
        if not (HEAD.fullmatch(line) or CONTROL.fullmatch(line)):
            row = THREAD.fullmatch(line) or COMM.fullmatch(line)
            if not row or row[1] not in pids:
                continue
        rows.append(f"{index} {line}\n")
    data = "".join(rows)
    if "TRACE_CPU_NUM:: 1\n" not in data or data.count(":SND_PULSE_DEA ") != 3 or len(data) > 1100000:
        raise ValueError("Need a complete one-CPU trace")
    return dict(stdout_sha256=digest(stdout), kev_sha256=digest(kev), decoded_sha256=digest(decoded),
                events_sha256=digest(data.encode("ascii")), events=data)


def encode(raw):
    return (json.dumps(raw, indent=2) + "\n").encode("ascii")


def probe_source(offset=False):
    source = (ROOT / "native/continuity.c").read_bytes().replace(b"\r\n", b"\n")
    if offset:
        token = b"stamp(epoch + SECOND)"
        if source.count(token) != 1:
            raise ValueError("Unexpected timer expression")
        return source.replace(token, b"stamp(epoch + SECOND + PERIOD / 2)")
    return source


def combine(elf, pairs, offset=False):
    source = probe_source(offset)
    head = f"SYSTEM QNX 8.0.0 x86pc\nELF {digest(elf)}\nCONTINUITY 1 ".encode()
    if len(pairs) != 2 or not all(lines.startswith(head) for lines, _, _ in pairs):
        raise ValueError("ELF or platform mismatch")
    runs = [dict(stdout=lines.decode("ascii"), sha256=digest(lines)) for lines, _, _ in pairs]
    study = encode(dict(schema="ecg-continuity/v1", source=source.decode("ascii"),
                        source_sha256=digest(source), inputs=SOURCES, table_sha256=digest(input_table()),
                        elf_sha256=digest(elf), runs=runs))
    events = encode(dict(schema="ecg-kernel/v1", capture_sha256=digest(study),
                         runs=[excerpt(*parts) for parts in pairs]))
    return study, events


def collect(ssh, dest, offset=False):
    env = qnx_environment()
    printer = Path(env["QNX_HOST"]) / "usr/bin" / ("traceprinter.exe" if sys.platform == "win32" else "traceprinter")
    if not printer.is_file():
        raise ValueError("Missing QNX traceprinter")
    scratch = ROOT / "build"
    scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch, prefix="trace-") as name:
        folder = Path(name).relative_to(ROOT)
        source = folder / "continuity.c"
        source.write_bytes(probe_source(offset))
        (folder / "continuity_rows.h").write_bytes(input_table())
        program, first = on_guest(ssh, folder, source, folder / "continuity", traced_command(False))
        cmd = traced_command(True).replace("EXPECTED_DIGEST", digest(program))
        second = subprocess.run([*ssh, cmd], input=program, capture_output=True, check=True,
                                timeout=35, cwd=ROOT).stdout
        pairs = []
        for i, raw in enumerate((first, second)):
            console, end, kev = raw.partition(b"\nEND\n")
            if not end or not 1024 <= len(kev) < 32 * 1024**2:
                raise ValueError("Truncated guest output")
            binary, listing = folder / f"{i}.kev", folder / f"{i}.txt"
            binary.write_bytes(kev)
            subprocess.run([printer, "-f", binary, "-o", listing], capture_output=True, env=env, check=True,
                           timeout=45, cwd=ROOT)
            pairs.append((console + end, kev, listing.read_bytes()))
        study, events = combine(program, pairs, offset)
        app, trace = folder / "capture.json", folder / "kernel.json"
        app.write_bytes(study)
        trace.write_bytes(events)
        subprocess.run(["node", "tools/check_continuity.mjs", "--input", app, "--kernel", trace,
                        "--max-missed", "419", "--max-delay-ms", "off"], check=True, cwd=ROOT,
                       timeout=35, stdout=subprocess.DEVNULL)
        dest.mkdir()
        for filename, data in (("capture.json", study), ("kernel.json", events)):
            with (dest / filename).open("xb") as out:
                out.write(data)
        print(f"Verified two QNX traces. Kernel excerpt SHA-256 {digest(events)}")


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--qnx-ssh", required=True, metavar="ISOLATED_VM")
    p.add_argument("--ssh-config", type=Path)
    p.add_argument("--offset-poll", action="store_true", help="Move the first 1 Hz tick 10 ms later.")
    p.add_argument("--out-dir", required=True, type=Path)
    args = p.parse_args(argv)
    if args.out_dir.exists() or not args.out_dir.parent.is_dir():
        p.error("Choose a new directory under an existing parent.")
    try:
        collect(ssh_command(args.qnx_ssh, args.ssh_config), args.out_dir, args.offset_poll)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        p.exit(2, str(exc) + "\n" if isinstance(exc, ValueError) else
               "Trace collection failed. Check the guest, tracing permissions and local QNX SDP.\n")


if __name__ == "__main__":
    main()
