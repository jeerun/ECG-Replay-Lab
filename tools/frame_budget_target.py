"""Run or independently verify the QNX renderer service-time sweep for a receiver capture."""
import argparse
from fractions import Fraction
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from receipt_json import same_json
from tools import display_clock, paint_queue_target

DEFAULT = ROOT / "evidence/frame-budget-target.json"
AUDITOR = ROOT / "native/frame_budget.awk"
AUDITOR_SHA = "a2621ff6c5a98924e1102067369b41c180c3921bf7684ab7ceb2c497e8b5970d"
SCHEMA = "ecg-frame-budget-target/v1"
COSTS_US = range(250, 40_001, 250)
BEAT_NS = 840_000_000
# The guest uses POSIX awk numbers. Allow for draining every job after the last arrival.
MAX_ELAPSED_NS = (1 << 53) - 1 - display_clock.SLOTS * COSTS_US[-1] * 1_000
LIMIT = 128 * 1024


def auditor_bytes():
    body = AUDITOR.read_bytes().replace(b"\r\n", b"\n")
    if sha256(body).hexdigest() != AUDITOR_SHA:
        raise ValueError("The frame-budget auditor source differs from its fingerprint.")
    return body


def verified_clock(saved):
    clock = display_clock.verify(saved)
    for run in clock["runs"]:
        elapsed = int(run["frames"][-1]["receive_ns"]) - int(run["origin_ns"])
        if elapsed > MAX_ELAPSED_NS:
            raise ValueError("The receiver interval exceeds exact frame-budget arithmetic.")
    return clock


def cell(run, policy, cost_us):
    # The renderer replay takes milliseconds. Fraction retains integer nanosecond comparisons.
    rows = paint_queue_target.policy_rows(run, policy, Fraction(cost_us, 1000))
    presented = replaced = 0
    for row in rows:
        _, slot, _, end, loss, successor = row.split()
        if end != "-":
            presented += int(end) <= BEAT_NS
        else:
            replaced += int(loss) <= BEAT_NS
        if slot == "30":
            tag = f"{end} {loss} {successor}"
    return f"C {cost_us} {policy} {tag} {presented} {replaced}"


def rebuild(stdout, clock):
    if not isinstance(stdout, str) or not stdout.isascii() or len(stdout) > LIMIT:
        raise ValueError("Invalid frame-budget auditor stdout.")
    auditor_bytes()
    lines = stdout.split("\n")
    expected = ["FRAMEBUDGET1", "SYSTEM " + display_clock.SYSTEM, "AUDITOR " + AUDITOR_SHA,
                "CLOCK " + clock["stdout_sha256"]]
    if len(lines) < 5 or lines[:4] != expected:
        raise ValueError("Frame-budget platform, receiver clock or auditor fingerprint differs.")
    pid_match = re.fullmatch(r"PID ([1-9][0-9]{0,9})", lines[4])
    if not pid_match or int(pid_match[1]) > 0x7fffffff:
        raise ValueError("Invalid frame-budget auditor PID.")
    pid = int(pid_match[1])
    expected.append(lines[4])
    for name, run in zip(("reference", "stall"), clock["runs"]):
        expected.append(f"RUN {name} {run['pid']} {run['origin_ns']}")
        for cost_us in COSTS_US:
            for policy in paint_queue_target.POLICIES:
                expected.append(cell(run, policy, cost_us))
        expected.append("ENDRUN")
    expected.extend(("END", ""))
    if lines != expected:
        raise ValueError("Frame-budget cells differ from the independent receiver replay.")
    return {"schema":SCHEMA, "guest_system":display_clock.SYSTEM, "auditor_sha256":AUDITOR_SHA,
            "clock_sha256":clock["stdout_sha256"], "pid":pid, "stdout":stdout,
            "stdout_sha256":sha256(stdout.encode("ascii")).hexdigest()}


def verify(saved, clock):
    if not isinstance(saved, dict):
        raise ValueError("Choose a frame-budget audit.")
    checked = rebuild(saved.get("stdout"), verified_clock(clock))
    if not same_json(saved, checked):
        raise ValueError("Frame-budget metadata or stdout fingerprint differs from the guest ledger.")
    return checked


def capture(ssh, clock):
    if not ssh:
        raise RuntimeError("Connect a QNX guest to run the frame-budget audit.")
    checked = verified_clock(clock)
    # Both here-documents contain only the pinned auditor and a fully parsed receiver grammar.
    script = """set -eu
export LC_ALL=C
umask 077
tmp=$(mktemp -d /tmp/ecg-budget.XXXXXXXX)
trap 'cd /; rm -f "$tmp/audit.awk" "$tmp/clock"; rmdir "$tmp"' EXIT
cd "$tmp"
cat > audit.awk <<'FRAME_BUDGET_AUDITOR'
""" + auditor_bytes().decode("ascii") + """FRAME_BUDGET_AUDITOR
cat > clock <<'FRAME_BUDGET_CLOCK'
""" + checked["stdout"] + """FRAME_BUDGET_CLOCK
file_digest() { openssl dgst -sha256 "$1" | awk '{print $NF}'; }
system_name=$(uname -srm)
auditor_hash=$(file_digest audit.awk)
clock_hash=$(file_digest clock)
sh -c 'exec awk -v system_name="$1" -v auditor_hash="$2" -v clock_hash="$3" -v worker_pid="$$" -f audit.awk clock' budget "$system_name" "$auditor_hash" "$clock_hash"
"""
    try:
        proc = subprocess.run([*ssh, "sh", "-s"], input=script.encode("ascii"), capture_output=True, timeout=18)
    except subprocess.TimeoutExpired:
        raise RuntimeError("QNX frame-budget audit timed out.") from None
    if proc.returncode:
        detail = proc.stderr.decode("ascii", "replace").strip()[:350]
        raise RuntimeError("QNX frame-budget audit failed" + (": " + detail if detail else "."))
    return rebuild(proc.stdout.decode("ascii"), checked)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recording", type=Path, nargs="?", help="Verify an existing frame-budget audit.")
    parser.add_argument("--clock", type=Path, default=display_clock.DEFAULT, help="Matching receiver capture.")
    parser.add_argument("--qnx-ssh", metavar="HOST", help="Run the service-time sweep on a QNX guest.")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--out", type=Path, help="Write the audit to a new file.")
    args = parser.parse_args()
    if args.qnx_ssh:
        if args.recording or not args.out or not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*", args.qnx_ssh):
            parser.error("Guest audit requires a target alias and --out NEW.json.")
        if args.out.exists():
            parser.error("Choose an unused output filename.")
    elif args.out or args.ssh_config:
        parser.error("--out and --ssh-config require --qnx-ssh.")
    try:
        clock = paint_queue_target.read_json(args.clock, display_clock.LIMIT)
        if args.qnx_ssh:
            ssh = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5"]
            if args.ssh_config:
                ssh.extend(["-F", str(args.ssh_config)])
            checked = capture([*ssh, args.qnx_ssh], clock)
            with args.out.open("x", encoding="ascii", newline="\n") as out:
                json.dump(checked, out, separators=(",", ":"))
                out.write("\n")
        else:
            checked = verify(paint_queue_target.read_json(args.recording or DEFAULT, LIMIT), clock)
        print(f"Verified 640 service-time settings and 40,960 modeled jobs. QNX audit PID {checked['pid']}.")
        print("Guest stdout SHA-256", checked["stdout_sha256"])
    except (OSError, ValueError, RuntimeError) as error:
        parser.exit(2, f"Frame-budget audit failed: {error}\n")


if __name__ == "__main__":
    main()
