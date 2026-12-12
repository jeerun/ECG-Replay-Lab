"""Acquire or verify a pair of QNX monotonic timer-pulse receiver captures."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from receipt_json import same_json

DEFAULT = ROOT / "evidence/display-clock.json"
SOURCE = ROOT / "native/display_clock.c"
ELF_SHA = "f8c054a89ccf8aec0f711d6fb6342a7f4dd85728e82fcffb129a53d2f3b795ae"
SOURCE_SHA = "10c7cc66fe23aee5705a74d731a9da50f25027069cdd46069939666df44e40f4"
EXECUTABLE = "/tmp/ecg-display-clock-" + ELF_SHA[:16]
SCHEMA = "ecg-display-clock/v1"
SYSTEM = "QNX 8.0.0 x86pc"
SLOTS = 64
PERIOD_MS = 16
PHASE_MS = 4
STALL_SLOT = 28
STALL_NS = 48_000_000
LIMIT = 64 * 1024
UINT64 = (1 << 64) - 1
UINT = r"(?:0|[1-9][0-9]{0,19})"


def require(test, why):
    if not test:
        raise ValueError(why)


def source_bytes():
    body = SOURCE.read_bytes().replace(b"\r\n", b"\n")
    require(sha256(body).hexdigest() == SOURCE_SHA, "The probe source differs from the known build.")
    return body


def fields(pattern, line, label):
    match = re.fullmatch(pattern, line, flags=re.ASCII)
    require(match, f"Invalid {label} in the pulse transcript.")
    return match.groups()


def rebuild(stdout):
    """Reconstruct JSON from original guest stdout and independently check the schedule."""
    require(isinstance(stdout, str) and stdout.isascii() and len(stdout) <= LIMIT, "Invalid pulse transcript.")
    lines = stdout.split("\n")
    require(len(lines) == 4 + 2 * (SLOTS + 3) + 1 and lines[-1] == "", "Incomplete pulse transcript.")
    require(lines[:4] == ["DISPLAYCLOCK1", "SYSTEM " + SYSTEM, "ELF " + ELF_SHA, "SOURCE " + SOURCE_SHA],
            "Guest system, executable or source fingerprint differs.")
    source_bytes()
    runs = []
    for index, mode in enumerate(("normal", "stalled")):
        start = 4 + index * (SLOTS + 3)
        pid, origin = fields(rf"RUN {mode} ({UINT}) ({UINT})", lines[start], "run header")
        pid_num, origin_num = int(pid), int(origin)
        require(0 < pid_num <= 0x7fffffff and 0 < origin_num < UINT64,
                "Invalid guest process ID or time origin.")
        if runs:
            previous = runs[-1]
            require(pid_num != previous["pid"] and origin_num > int(previous["frames"][-1]["receive_ns"]),
                    "Guest processes coincide or their runs overlap.")
        frames, seen = [], set()
        previous_receive = origin_num
        for row in lines[start + 1:start + 1 + SLOTS]:
            slot, deadline, receive = fields(rf"FRAME ({UINT}) ({UINT}) ({UINT})", row, "pulse row")
            slot_num, due, received = int(slot), int(deadline), int(receive)
            require(slot_num < SLOTS and slot_num not in seen, "Missing or duplicate timer tag.")
            seen.add(slot_num)
            expected = origin_num + (PHASE_MS + PERIOD_MS * slot_num) * 1_000_000
            require(due == expected and due <= received <= UINT64 and previous_receive <= received,
                    "Invalid absolute deadline or receiver timestamp.")
            previous_receive = received
            frames.append({"slot":slot_num, "deadline_ns":deadline, "receive_ns":receive})

        begin, end = fields(rf"STALL ({UINT}) ({UINT})", lines[start + 1 + SLOTS], "stall record")
        require(lines[start + 2 + SLOTS] == "END", "Missing end of pulse capture.")
        if mode == "normal":
            require((begin, end) == ("0", "0"), "Unexpected stall in the normal run.")
        else:
            trigger = next(i for i, row in enumerate(frames) if row["slot"] == STALL_SLOT)
            require(int(frames[trigger]["receive_ns"]) <= int(begin) and int(begin) + STALL_NS <= int(end) <= UINT64,
                    "Stall began before its trigger or ended early.")
            require(trigger + 1 == SLOTS or int(end) <= int(frames[trigger + 1]["receive_ns"]),
                    "Pulse received while the receiver was asleep.")
        runs.append({"mode":mode, "pid":pid_num, "origin_ns":origin, "frames":frames,
                     "stall_start_ns":begin if mode == "stalled" else None,
                     "stall_end_ns":end if mode == "stalled" else None})
    return {"schema":SCHEMA, "guest_system":SYSTEM, "guest_elf_sha256":ELF_SHA, "source_sha256":SOURCE_SHA,
            "period_ms":PERIOD_MS, "phase_ms":PHASE_MS, "slots":SLOTS, "runs":runs,
            "stdout":stdout, "stdout_sha256":sha256(stdout.encode("ascii")).hexdigest()}


def verify(saved):
    require(isinstance(saved, dict), "Choose a pulse receiver capture.")
    checked = rebuild(saved.get("stdout"))
    require(same_json(saved, checked), "The decoded fields or stdout hash differ from the pulse transcript.")
    return checked


def capture(ssh):
    """Run the installed, fingerprinted probe twice. No model bytes pass through the guest clock."""
    if not ssh:
        raise RuntimeError("Connect a QNX guest to acquire a pulse receiver capture.")
    # The here-document binds the source bytes supplied by the host. The other digest is
    # measured on the installed executable, then compared before either timed run starts.
    script = f"""set -eu
export LC_ALL=C
worker={EXECUTABLE}
elf=$(openssl dgst -sha256 "$worker" | awk '{{print $NF}}')
[ "$elf" = {ELF_SHA} ] || {{ echo "QNX clock worker fingerprint differs or the worker is missing" >&2; exit 1; }}
source=$(openssl dgst -sha256 <<'DISPLAY_CLOCK_C'
{source_bytes().decode("ascii")}DISPLAY_CLOCK_C
)
printf 'DISPLAYCLOCK1\\nSYSTEM %s\\nELF %s\\nSOURCE %s\\n' "$(uname -srm)" "$elf" "${{source##* }}"
"$worker" normal
"$worker" stalled
"""
    try:
        proc = subprocess.run([*ssh, "sh", "-s"], input=script.encode("ascii"), capture_output=True, timeout=18)
    except subprocess.TimeoutExpired:
        raise RuntimeError("QNX pulse acquisition timed out.") from None
    if proc.returncode:
        detail = proc.stderr.decode("ascii", "replace").strip()[:350]
        raise RuntimeError("QNX pulse acquisition failed" + (": " + detail if detail else "."))
    return rebuild(proc.stdout.decode("ascii"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recording", type=Path, nargs="?", help="Check a saved pair of receiver captures offline.")
    parser.add_argument("--qnx-ssh", metavar="HOST", help="Repeat the two runs on this QNX guest.")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--out", type=Path, help="Create this new capture file.")
    args = parser.parse_args()
    if args.qnx_ssh:
        if args.recording or not args.out or not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*", args.qnx_ssh):
            parser.error("Live capture requires a target and --out NEW.json.")
        if args.out.exists():
            parser.error("Choose a new output file for this capture.")
    elif args.out or args.ssh_config:
        parser.error("--out and --ssh-config require --qnx-ssh.")
    try:
        if args.qnx_ssh:
            ssh = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5"]
            if args.ssh_config:
                ssh += ["-F", str(args.ssh_config)]
            checked = capture([*ssh, args.qnx_ssh])
            with args.out.open("x", encoding="ascii", newline="\n") as out:
                json.dump(checked, out, separators=(",", ":"))
                out.write("\n")
        else:
            path = args.recording or DEFAULT
            require(path.stat().st_size <= LIMIT, "Choose a capture of at most 64 KiB.")
            checked = verify(json.loads(path.read_bytes()))
        for run in checked["runs"]:
            lag = max(int(row["receive_ns"]) - int(row["deadline_ns"]) for row in run["frames"])
            print(f"{run['mode']}: {SLOTS} unique timer pulses, PID {run['pid']}, maximum lateness {lag/1e6:.3f} ms")
        print("Guest stdout SHA-256", checked["stdout_sha256"])
    except (OSError, RuntimeError, ValueError) as error:
        parser.exit(2, f"Pulse capture failed: {error}\n")


if __name__ == "__main__":
    main()
