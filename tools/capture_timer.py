"""Compile the checked-in one-shot timer twice, then record actual field offsets.

No uploaded code is used. Linux mode runs locally on x86-64. QNX mode builds
for SDP 8 and uses the existing verified guest transport.
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import platform
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
if __package__ in ("", None):
    sys.path.insert(0, str(ROOT))


def digest(data):
    return sha256(data).hexdigest()


def native_linux(folder, src, program):
    if platform.system() != "Linux" or platform.machine() != "x86_64":
        raise ValueError("Use Linux x86-64 for --linux, or supply a QNX SSH alias.")
    subprocess.run(["cc", "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2",
                    src, "-lrt", "-o", program], cwd=ROOT, check=True, timeout=30)
    binary = (ROOT / program).read_bytes()
    ran = subprocess.run([ROOT / program], cwd=ROOT, capture_output=True, timeout=6)
    if ran.returncode not in (0, 1) or ran.stderr:
        raise ValueError("Linux timer probe failed.")
    raw = (f"SYSTEM Linux x86_64\nELF {digest(binary)}\n".encode("ascii")
           + ran.stdout + f"EXIT {ran.returncode}\n".encode("ascii"))
    return binary, raw


def qnx_target(alias, config):
    from tools.capture_renderers import on_guest
    from tools.guest_probe import COMMAND, ssh_command
    ssh = ssh_command(alias, config)
    command = COMMAND[:COMMAND.rindex('"$dir/test"')] + (
        'status=0\n"$dir/test" || status=$?\necho EXIT "$status"\n')

    def run(folder, source, exe):
        return on_guest(ssh, folder, source, exe, command)
    return run


def parse_probe(os_name, binary, raw, fixed):
    system = "Linux x86_64" if os_name == "Linux" else "QNX 8.0.0 x86pc"
    lines = raw.decode("ascii").splitlines()
    if (len(lines) != 4 or lines[:2] != ["SYSTEM " + system, "ELF " + digest(binary)]
            or raw != ("\n".join(lines) + "\n").encode("ascii")):
        raise ValueError("Wrong system, executable digest or unexpected output.")
    values = lines[2].split(" ")
    if len(values) != 10 or values[:2] != ["TIMER1", os_name] or not all(
            v.isdigit() and str(int(v)) == v for v in values[2:]):
        raise ValueError("Malformed timer output.")
    stamp, pair, first, repeat, value, interval, rc, remaining = map(int, values[2:])
    armed = os_name == "Linux" or fixed
    offsets = (16, 0) if os_name == "Linux" else (0, 16)
    if (stamp != 16 or pair != 32 or (first, repeat) != offsets or rc != 0
            or (value, interval) != ((2000000000, 0) if armed else (0, 2000000000))
            or not 0 <= remaining <= 2000000000 or bool(remaining) != armed
            or lines[3] != ("EXIT 0" if armed else "EXIT 1")):
        raise ValueError("The timer layout or arm state differs from this x86-64 fixture.")
    return armed


def capture(os_name, run):
    src = (ROOT / "native/timer_layout.c").read_bytes().replace(b"\r\n", b"\n")
    work = ROOT / "build"
    work.mkdir(exist_ok=True)
    cases = []
    with tempfile.TemporaryDirectory(dir=work, prefix="timer-") as temp:
        folder = Path(temp).relative_to(ROOT)
        original, fixed = folder / "positional.c", folder / "named.c"
        (ROOT / original).write_bytes(src)
        lint = subprocess.run(["node", "tools/check_timer.mjs", "--file", original,
                               "--from", "linux", "--fixed", fixed],
                              cwd=ROOT, timeout=15, capture_output=True)
        fixed_code = (ROOT / fixed).read_bytes()
        expected = src.replace(b"{{0, 0}, delay}", b"{.it_interval = {0, 0}, .it_value = delay}")
        if lint.returncode != 1 or src == expected or fixed_code != expected:
            raise ValueError("Unexpected rewrite. Check the built-in timer example.")
        for code, source, named in [(src, original, False), (fixed_code, fixed, True)]:
            binary, raw = run(folder, source, source.with_suffix(""))
            armed = parse_probe(os_name, binary, raw, named)
            print(os_name, source.name, "armed" if armed else "disarmed", flush=True)
            cases.append({"source_sha256": digest(code), "stdout": raw.decode("ascii"),
                          "stdout_sha256": digest(raw)})
    return {"schema": "ecg-timer-layout/v1", "runs": cases}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__)
    group = ap.add_mutually_exclusive_group(required=True)
    group.add_argument("--linux", action="store_true")
    group.add_argument("--qnx-ssh", metavar="ALIAS")
    ap.add_argument("--ssh-config", type=Path)
    ap.add_argument("--out", required=True, type=Path)
    args = ap.parse_args(argv)
    if args.out.exists() or args.out.is_symlink() or not args.out.parent.is_dir():
        ap.error("Choose a new file in an existing directory.")
    if args.linux and args.ssh_config:
        ap.error("--ssh-config requires --qnx-ssh.")
    try:
        doc = capture("Linux", native_linux) if args.linux else capture(
            "QNX", qnx_target(args.qnx_ssh, args.ssh_config))
        with args.out.open("x", encoding="ascii", newline="\n") as output:
            output.write(json.dumps(doc, indent=2) + "\n")
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        ap.error(str(error))


if __name__ == "__main__":
    main()
