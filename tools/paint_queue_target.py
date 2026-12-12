"""Replay a verified pair of tagged receive clocks through two renderer policies on QNX."""
import argparse
from bisect import bisect_left
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from receipt_json import same_json
from tools import display_clock

DEFAULT = ROOT / "evidence/paint-queue-target.json"
AUDITOR = ROOT / "native/paint_queue.awk"
AUDITOR_SHA = "e45eebc2ce3d863c05de507d5d57ec4befab727aaff370acdad368609284a7c2"
SCHEMA = "ecg-paint-queue-target/v1"
COSTS = (4, 8, 12, 16)
POLICIES = ("fifo", "latest")
LIMIT = 128 * 1024
# POSIX awk uses a double. Reserve room for draining the full 64-job queue.
MAX_ELAPSED_NS = (1 << 53) - 1 - display_clock.SLOTS * max(COSTS) * 1_000_000


def require(condition, message):
    if not condition:
        raise ValueError(message)


def auditor_bytes():
    body = AUDITOR.read_bytes().replace(b"\r\n", b"\n")
    require(sha256(body).hexdigest() == AUDITOR_SHA, "Renderer auditor source differs from its known fingerprint.")
    return body


def verified_clock(saved):
    clock = display_clock.verify(saved)
    for run in clock["runs"]:
        last = int(run["frames"][-1]["receive_ns"]) - int(run["origin_ns"])
        require(last <= MAX_ELAPSED_NS, "Elapsed clock exceeds exact renderer arithmetic.")
    return clock


def policy_rows(run, policy, cost):
    """Select the last arrival before each finish for a single pending slot."""
    origin = int(run["origin_ns"])
    frames = run["frames"]
    times = [int(row["receive_ns"]) - origin for row in frames]
    tags = [row["slot"] for row in frames]
    rows = [None] * len(times)
    i, available = 0, 0
    while i < len(times):
        start = max(available, times[i])
        available = start + cost * 1_000_000
        rows[i] = f"J {tags[i]} {start} {available} - -"
        i += 1
        if policy == "latest":
            # If several jobs arrived during service, each except the last
            # was replaced at its successor's receipt. Equality belongs to
            # the next interval: an existing pending job starts at completion.
            stop = bisect_left(times, available, i)
            while i + 1 < stop:
                rows[i] = f"J {tags[i]} - - {times[i+1]} {tags[i+1]}"
                i += 1
    return rows


def rebuild(stdout, clock):
    require(isinstance(stdout, str) and stdout.isascii() and len(stdout) <= LIMIT, "Invalid renderer queue stdout.")
    auditor_bytes()
    lines = stdout.split("\n")
    expected = ["PAINTQUEUE1", "SYSTEM " + display_clock.SYSTEM, "AUDITOR " + AUDITOR_SHA,
                "CLOCK " + clock["stdout_sha256"]]
    require(len(lines) >= 5 and lines[:4] == expected, "Renderer platform, clock or auditor fingerprint differs.")
    pid_match = re.fullmatch(r"PID ([1-9][0-9]{0,9})", lines[4])
    require(pid_match and int(pid_match[1]) <= 0x7fffffff, "Invalid QNX queue auditor PID.")
    pid = int(pid_match[1])
    expected.append(lines[4])
    for name, run in zip(("reference", "stall"), clock["runs"]):
        expected.append(f"RUN {name} {run['pid']} {run['origin_ns']}")
        for cost in COSTS:
            for policy in POLICIES:
                expected.append(f"POLICY {policy} {cost}")
                expected.extend(policy_rows(run, policy, cost))
                expected.append("ENDPOLICY")
        expected.append("ENDRUN")
    expected.extend(("END", ""))
    require(lines == expected, "Renderer job records differ from the independently replayed clock.")
    return {"schema":SCHEMA, "guest_system":display_clock.SYSTEM, "auditor_sha256":AUDITOR_SHA,
            "clock_sha256":clock["stdout_sha256"], "pid":pid, "stdout":stdout,
            "stdout_sha256":sha256(stdout.encode("ascii")).hexdigest()}


def verify(saved, clock):
    require(isinstance(saved, dict), "Choose a renderer queue audit.")
    checked = rebuild(saved.get("stdout"), verified_clock(clock))
    require(same_json(saved, checked), "Renderer metadata or stdout fingerprint differs from its job ledger.")
    return checked


def capture(ssh, clock):
    """Send only a verified clock transcript and fixed auditor to the configured guest."""
    if not ssh:
        raise RuntimeError("Connect a QNX guest to audit the renderer queues.")
    checked = verified_clock(clock)
    # Quoted here-documents carry the fixed source and strictly parsed ASCII
    # capture as data. No caller-supplied path, source code or shell word is used.
    script = """set -eu
export LC_ALL=C
umask 077
tmp=$(mktemp -d /tmp/ecg-paint.XXXXXXXX)
trap 'cd /; rm -f "$tmp/audit.awk" "$tmp/clock"; rmdir "$tmp"' EXIT
cd "$tmp"
cat > audit.awk <<'PAINT_AUDITOR_SOURCE'
""" + auditor_bytes().decode("ascii") + """PAINT_AUDITOR_SOURCE
cat > clock <<'PAINT_RECEIVER_INPUT'
""" + checked["stdout"] + """PAINT_RECEIVER_INPUT
file_digest() { openssl dgst -sha256 "$1" | awk '{print $NF}'; }
system_name=$(uname -srm)
auditor_hash=$(file_digest audit.awk)
clock_hash=$(file_digest clock)
sh -c 'exec awk -v system_name="$1" -v auditor_hash="$2" -v clock_hash="$3" -v worker_pid="$$" -f audit.awk clock' paint "$system_name" "$auditor_hash" "$clock_hash"
"""
    try:
        proc = subprocess.run([*ssh, "sh", "-s"], input=script.encode("ascii"), capture_output=True, timeout=18)
    except subprocess.TimeoutExpired:
        raise RuntimeError("QNX renderer queue audit timed out.") from None
    if proc.returncode:
        detail = proc.stderr.decode("ascii", "replace").strip()[:350]
        raise RuntimeError("QNX renderer queue audit failed" + (": " + detail if detail else "."))
    return rebuild(proc.stdout.decode("ascii"), checked)


def read_json(path, limit):
    require(path.is_file() and path.stat().st_size <= limit, f"Choose an input file of at most {limit // 1024} KiB.")
    return json.loads(path.read_bytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recording", type=Path, nargs="?", help="Verify this existing renderer audit.")
    parser.add_argument("--clock", type=Path, default=display_clock.DEFAULT, help="Matching display-clock capture.")
    parser.add_argument("--qnx-ssh", metavar="HOST", help="Run the queue audit on the guest.")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--out", type=Path, help="Create a new renderer audit file.")
    args = parser.parse_args()
    if args.qnx_ssh:
        if args.recording or not args.out or not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*", args.qnx_ssh):
            parser.error("Guest audit requires a target alias and --out NEW.json.")
        if args.out.exists():
            parser.error("Choose an unused output filename.")
    elif args.out or args.ssh_config:
        parser.error("--out and --ssh-config apply to guest audits.")
    try:
        clock = read_json(args.clock, display_clock.LIMIT)
        if args.qnx_ssh:
            ssh = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5"]
            if args.ssh_config:
                ssh += ["-F", str(args.ssh_config)]
            checked = capture([*ssh, args.qnx_ssh], clock)
            with args.out.open("x", encoding="ascii", newline="\n") as out:
                json.dump(checked, out, separators=(",", ":"))
                out.write("\n")
        else:
            checked = verify(read_json(args.recording or DEFAULT, LIMIT), clock)
        print(f"Verified 16 queue schedules and 1,024 jobs. QNX audit PID {checked['pid']}.")
        print("Guest stdout SHA-256", checked["stdout_sha256"])
    except (OSError, ValueError, RuntimeError) as error:
        parser.exit(2, f"Renderer queue audit failed: {error}\n")


if __name__ == "__main__":
    main()
