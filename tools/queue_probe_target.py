"""Run the QNX IPC queue probe or verify its recorded messages against a receiver capture."""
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
from tools import display_clock, frame_budget_target, paint_queue_target

DEFAULT = ROOT / "evidence/queue-probe-target.json"
SOURCE = ROOT / "native/queue_probe.c"
SOURCE_SHA = "37a4cf4b459b4ccb1a22182f9ea112f20148375dd5dc0417bfa5fc1863355765"
ELF_SHA = "5cd083e01df859c1c2c7b4ead6a777ebfc3feb191f19934d442b333ce4750f94"
EXECUTABLE = "/tmp/ecg-queue-probe-" + ELF_SHA[:16]
SCHEMA = "ecg-queue-probe-target/v1"
LIMIT = 64 * 1024


def source_bytes():
    body = SOURCE.read_bytes().replace(b"\r\n", b"\n")
    if sha256(body).hexdigest() != SOURCE_SHA:
        raise ValueError("The native queue probe source differs from its fingerprint.")
    return body


def selected(clock, run_id, policy, lower_us, upper_us):
    if run_id not in ("reference", "stall") or policy not in ("fifo", "latest"):
        raise ValueError("Choose a recorded receiver and a supported queue policy.")
    if (type(lower_us) is not int or type(upper_us) is not int or lower_us not in frame_budget_target.COSTS_US
            or upper_us not in frame_budget_target.COSTS_US or upper_us - lower_us not in (0, 250)):
        raise ValueError("Choose two adjacent paint costs in steps of 250 us or a single sampled cost.")
    return clock["runs"][0 if run_id == "reference" else 1]


def expected_rows(run, policy, cost):
    """Derive pre-read state from independently reconstructed job lifetimes."""
    raw = paint_queue_target.policy_rows(run, policy, Fraction(cost, 1000))
    jobs = [tuple(-1 if token == "-" else int(token) for token in line.split()[1:]) for line in raw]
    origin = int(run["origin_ns"])
    sequence = {row[0]:i for i, row in enumerate(jobs)}
    i0 = sequence[30]
    result = []
    for i in range(i0, min(i0+2, len(jobs))):
        slot = jobs[i][0]
        now = int(run["frames"][i]["receive_ns"]) - origin
        previous = jobs[:i]
        active = next((s for s, start, finish, _, _ in previous if start >= 0 and start <= now < finish), -1)
        pending = [s for s, start, _, loss, by in previous
                   if start > now or loss > now or (loss == now and sequence[by] >= i)]
        pending_after = pending + [slot] if active >= 0 and policy == "fifo" else [slot] if active >= 0 else []
        def slots(values):
            return ",".join(map(str, values)) or "-"
        result.append(f"S {slot} {active} {slots(pending)} {active if active >= 0 else slot} {slots(pending_after)}")
    result.extend("J " + " ".join(map(str, job)) for job in jobs)
    return result


def rebuild(stdout, clock, run_id, policy, lower_us, upper_us):
    source_bytes()
    run = selected(clock, run_id, policy, lower_us, upper_us)
    if not isinstance(stdout, str) or not stdout.isascii() or len(stdout) > LIMIT:
        raise ValueError("Invalid queue probe stdout.")
    lines = iter(stdout.split("\n"))
    def take():
        return next(lines, None)
    def match(pattern):
        found = re.fullmatch(pattern, take() or "", flags=re.ASCII)
        if not found:
            raise ValueError("Invalid queue probe message header or timestamp.")
        return found.groups()
    expected = ["QUEUEPROBE1", "SYSTEM " + display_clock.SYSTEM, "SOURCE " + SOURCE_SHA, "ELF " + ELF_SHA,
                "CLOCK " + clock["stdout_sha256"], f"SELECT {run_id} {policy} {lower_us} {upper_us}"]
    if any(take() != row for row in expected):
        raise ValueError("The native queue probe is bound to a different target, program, clock or selection.")
    caller, worker = map(int, match(r"IPC ([1-9][0-9]{0,9}) ([1-9][0-9]{0,9})"))
    if caller == worker or max(caller, worker) > 0x7fffffff:
        raise ValueError("Expected two distinct QNX processes.")
    tick = r"([1-9][0-9]{0,19})"
    last = 0
    for cost in dict.fromkeys((lower_us, upper_us)):
        clocks = list(map(int, match("CALL " + str(cost) + " " + " ".join([tick]*4))))
        sent, received, replying, returned = clocks
        if not last <= sent <= received <= replying <= returned <= display_clock.UINT64 or returned == sent:
            raise ValueError("The measured IPC timestamps are out of order.")
        last = returned
        if any(take() != expected for expected in expected_rows(run, policy, cost)) or take() != "ENDCALL":
            raise ValueError("The native queue snapshots or job ledger differ from the receiver clock replay.")
    if list(lines) != ["END", ""]:
        raise ValueError("Unexpected trailing native queue output.")
    return {"schema":SCHEMA, "guest_system":display_clock.SYSTEM, "source_sha256":SOURCE_SHA,
            "guest_elf_sha256":ELF_SHA, "clock_sha256":clock["stdout_sha256"], "run":run_id,
            "policy":policy, "lower_us":lower_us, "upper_us":upper_us, "caller_pid":caller, "worker_pid":worker,
            "stdout":stdout, "stdout_sha256":sha256(stdout.encode("ascii")).hexdigest()}


def verify(proof, clock, run_id=None, policy=None, lower_us=None, upper_us=None):
    if not isinstance(proof, dict):
        raise ValueError("Choose a native queue probe receipt.")
    expected = (proof.get("run") if run_id is None else run_id, proof.get("policy") if policy is None else policy,
                proof.get("lower_us") if lower_us is None else lower_us, proof.get("upper_us") if upper_us is None else upper_us)
    checked = rebuild(proof.get("stdout"), frame_budget_target.verified_clock(clock), *expected)
    if not same_json(proof, checked):
        raise ValueError("The queue probe metadata or stdout digest differs from the original guest reply.")
    return checked


def capture(ssh, clock, run_id, policy, lower_us, upper_us):
    checked = frame_budget_target.verified_clock(clock)
    run = selected(checked, run_id, policy, lower_us, upper_us)
    if not ssh:
        raise RuntimeError("Connect a QNX guest to run the native queue probe.")
    # The receiver grammar, option enums and source digest have been validated before interpolation.
    script = f"""set -eu
export LC_ALL=C
umask 077
tmp=$(mktemp -d /tmp/ecg-qprobe.XXXXXXXX)
trap 'cd /; rm -f "$tmp/clock" "$tmp/input"; rmdir "$tmp"' EXIT
cd "$tmp"
worker={EXECUTABLE}
elf=$(openssl dgst -sha256 "$worker" | awk '{{print $NF}}')
[ "$elf" = {ELF_SHA} ] || {{ echo "Queue probe missing or ELF fingerprint differs" >&2; exit 1; }}
source_hash=$(openssl dgst -sha256 <<'ECG_PROBE_SOURCE'
{source_bytes().decode("ascii")}ECG_PROBE_SOURCE
)
cat > clock <<'ECG_PROBE_CLOCK'
{checked["stdout"]}ECG_PROBE_CLOCK
clock_hash=$(openssl dgst -sha256 clock | awk '{{print $NF}}')
awk -v want={run["mode"]} '$1=="RUN"{{chosen=($2==want);if(chosen)printf "%s\\n",$4}} $1=="FRAME"&&chosen{{printf "%s %s\\n",$2,$4}}' clock > input
printf 'QUEUEPROBE1\\nSYSTEM %s\\nSOURCE %s\\nELF %s\\nCLOCK %s\\nSELECT {run_id} {policy} {lower_us} {upper_us}\\n' "$(uname -srm)" "${{source_hash##* }}" "$elf" "$clock_hash"
"$worker" {policy} {lower_us} {upper_us} < input
"""
    try:
        proc = subprocess.run([*ssh, "sh", "-s"], input=script.encode("ascii"), capture_output=True, timeout=15)
    except subprocess.TimeoutExpired:
        raise RuntimeError("The QNX queue probe timed out.") from None
    if proc.returncode:
        raise RuntimeError("QNX queue probe failed. " + proc.stderr.decode("ascii", "replace").strip()[:350])
    return rebuild(proc.stdout.decode("ascii"), checked, run_id, policy, lower_us, upper_us)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recording", type=Path, nargs="?")
    parser.add_argument("--clock", type=Path, default=display_clock.DEFAULT)
    parser.add_argument("--run", choices=("reference", "stall"), default="reference")
    parser.add_argument("--policy", choices=("fifo","latest"), default="latest")
    parser.add_argument("--lower-us", type=int, default=18750)
    parser.add_argument("--upper-us", type=int, default=19000)
    parser.add_argument("--qnx-ssh")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    try:
        clock = paint_queue_target.read_json(args.clock, display_clock.LIMIT)
        selection = args.run, args.policy, args.lower_us, args.upper_us
        if args.qnx_ssh:
            if args.recording or not args.out or args.out.exists() or not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*", args.qnx_ssh):
                parser.error("Live capture needs a host and a new --out path.")
            ssh = ["ssh","-T","-o","BatchMode=yes","-o","ConnectTimeout=5"]
            if args.ssh_config:
                ssh += ["-F", str(args.ssh_config)]
            proof = capture([*ssh, args.qnx_ssh], clock, *selection)
            with args.out.open("x", encoding="ascii", newline="\n") as f:
                json.dump(proof,f,indent=2); f.write("\n")
        else:
            if args.out or args.ssh_config:
                parser.error("--out and --ssh-config require --qnx-ssh.")
            proof = verify(paint_queue_target.read_json(args.recording or DEFAULT, LIMIT),clock,*selection)
        print(f"PASS QNX native queue IPC {proof['caller_pid']} -> {proof['worker_pid']}, "
              f"{len(set(selection[2:]))} calls, {clock['stdout_sha256']}.")
    except (OSError, ValueError, RuntimeError) as exc:
        parser.exit(2, str(exc)+"\n")


if __name__ == "__main__":
    main()
