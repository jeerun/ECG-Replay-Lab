"""Capture two profiles on an idle, disposable, single-vCPU QNX 8 guest.

tracelogger runs system-wide. Export only the clocks and message events of
these three lab processes. No arbitrary binary or shell command is accepted.
"""
import argparse
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

from native.build import qnx_environment
from tools.capture_continuity import SOURCES, digest, on_guest, ssh_command
from tools.capture_kernel import COMM, CONTROL, HEAD, THREAD, traced_command


def excerpt(folder, raw, binary, profile):
    console, end, kev = raw.partition(b"\nEND\n")
    out = console + end
    head = f"SYSTEM QNX 8.0.0 x86pc\nELF {digest(binary)}\nLINKS 1 {profile} ".encode("ascii")
    if not end or not out.startswith(head) or len(out) >= 710000 or not 1024 <= len(kev) < 32 * 1024**2:
        raise ValueError("Invalid sender or transcript")
    pids = {out.decode("ascii").splitlines()[2].split()[i] for i in (3, 4, 6)}
    if len(pids) != 3 or not all(s.isdecimal() for s in pids):
        raise ValueError("Unexpected signal processes")
    env = qnx_environment()
    printer = Path(env["QNX_HOST"]) / "usr/bin" / ("traceprinter.exe" if sys.platform == "win32" else "traceprinter")
    trace, listing = folder / (profile + ".kev"), folder / (profile + ".txt")
    (ROOT / trace).write_bytes(kev)
    subprocess.run([printer, "-f", trace, "-o", listing], capture_output=True, env=env,
                   check=True, timeout=45, cwd=ROOT)
    decoded = (ROOT / listing).read_bytes()
    if not 1024 <= len(decoded) < 80 * 1024**2:
        raise ValueError("Unexpected trace size")
    # Exclude startup and teardown replies (e.g. libc/loader). Keep a
    # sender's subsequent reply only after the target send and its first
    # blocking transition. The JS reader checks every target and order.
    server = out.decode("ascii").splitlines()[2].split()[3]
    clients = pids - {server}
    lines, active, need_wait = [], set(), False
    for n, row in enumerate(decoded.decode("ascii", errors="replace").splitlines(), 1):
        if len(row) > 180:
            continue
        c, t = COMM.fullmatch(row), THREAD.fullmatch(row)
        if c and c[1] == server and ":SND_MESSAGE " in row:
            if need_wait:
                raise ValueError("Missing blocking state")
            need_wait = True
        elif need_wait and t and t[1] in clients and (":THSEND " in row or ":THREPLY " in row):
            if t[1] in active:
                raise ValueError("Duplicate blocking state")
            active.add(t[1])
            need_wait = False
        elif c and c[1] in active and ":REPLY_MESSAGE " in row:
            active.remove(c[1])
        elif not (HEAD.fullmatch(row) or CONTROL.fullmatch(row) or
                  c and c[1] == server and ":REC_MESSAGE " in row):
            continue
        lines.append(f"{n} {row}\n")
    text = "".join(lines)
    if need_wait or active or "TRACE_CPU_NUM:: 1\n" not in text or len(text) > 1200000 or text.count(":SND_MESSAGE ") != 2200:
        raise ValueError("Incomplete trace")
    kernel = dict(kev_sha256=digest(kev), decoded_sha256=digest(decoded), events_sha256=digest(text.encode("ascii")),
                  events=text)
    return dict(stdout=out.decode("ascii"), sha256=digest(out), kernel=kernel)


def collect(ssh):
    scratch = ROOT / "build"
    scratch.mkdir(exist_ok=True)
    source = (ROOT / "native/signal_links.c").read_bytes().replace(b"\r\n", b"\n")
    code = subprocess.run(["node", "tools/check_signal_links.mjs", "--source"], cwd=ROOT,
                          capture_output=True, check=True, timeout=30).stdout
    runs = []
    with tempfile.TemporaryDirectory(dir=scratch, prefix="signal-links-") as name:
        folder = Path(name).relative_to(ROOT)
        (ROOT / folder / "links.c").write_bytes(code)
        trace = traced_command(False).replace("-s 11 ", "-s 4 ")
        command = trace.replace('"$dir/test"\nif ! wait', '"$dir/test" faults\nif ! wait')
        binary, faults = on_guest(ssh, folder, folder / "links.c", folder / "links", command)
        command = command.replace("EXPECTED_DIGEST", digest(binary)).replace('test" faults', 'test" clean')
        clean = subprocess.run([*ssh, command], cwd=ROOT, input=binary, capture_output=True,
                               check=True, timeout=30).stdout
        for raw, profile in ((faults, "faults"), (clean, "clean")):
            runs.append(excerpt(folder, raw, binary, profile))
        data = dict(schema="ecg-signal-links/v1", inputs=SOURCES, source=source.decode("ascii"),
                    source_sha256=digest(source), program_sha256=digest(code), elf_sha256=digest(binary), runs=runs)
        payload = (json.dumps(data, indent=2) + "\n").encode("ascii")
        p = ROOT / folder / "capture.json"
        p.write_bytes(payload)
        subprocess.run(["node", "tools/check_signal_links.mjs", "--input", p], check=True,
                       cwd=ROOT, timeout=40, stdout=subprocess.DEVNULL)
    return payload


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--qnx-ssh", required=True, metavar="ISOLATED_VM")
    p.add_argument("--ssh-config", type=Path)
    p.add_argument("--out", required=True, type=Path, metavar="NEW.json")
    args = p.parse_args()
    if args.out.exists() or not args.out.parent.is_dir():
        p.error("Choose a new output file in an existing directory.")
    try:
        payload = collect(ssh_command(args.qnx_ssh, args.ssh_config))
        with args.out.open("xb") as dest:
            dest.write(payload)
    except (subprocess.SubprocessError, OSError, ValueError):
        p.exit(2, "Check the QNX 8 SDP, isolated guest and transcript verifier.\n")
    print(f"Verified 4,200 signal frames and 200 optical publications. SHA-256 {digest(payload)}")


if __name__ == "__main__":
    main()
