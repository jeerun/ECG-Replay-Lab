"""Check a one-read timing experiment using the installed QNX message-passing queue worker."""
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
from tools import display_clock, frame_budget_target, paint_queue_target, queue_probe_target as probe

DEFAULT = ROOT / "evidence/receipt-race-target.json"
LIMIT = 96 * 1024
SCHEMA = "ecg-receipt-race-target/v1"


def fingerprint(text):
    return sha256(text.encode("ascii")).hexdigest()


def plan(clock, run_id, policy, cost_us, at_ns):
    """Select the next read in actual arrival order; preserve deadline, neighbours and sleep."""
    run = probe.selected(clock, run_id, policy, cost_us, cost_us)
    frames = run["frames"]
    origin = int(run["origin_ns"])
    tag = next(i for i, f in enumerate(frames) if f["slot"] == 30)
    index = tag + 1
    if index == len(frames):
        raise ValueError("The tagged frame was the final read; there is no subsequent receipt to move.")
    challenger = frames[index]
    observed = int(challenger["receive_ns"]) - origin
    low = max(int(challenger["deadline_ns"]), int(frames[tag]["receive_ns"])) - origin
    high = min(frame_budget_target.MAX_ELAPSED_NS, display_clock.UINT64 - origin)
    if index + 1 < len(frames):
        high = min(high, int(frames[index+1]["receive_ns"]) - origin)
    elif run_id == "reference":
        high = min(high, int(clock["runs"][1]["origin_ns"]) - origin - 1)
    if run["stall_start_ns"] is not None:
        trigger = next(i for i, f in enumerate(frames) if f["slot"] == display_clock.STALL_SLOT)
        if index == trigger:
            high = min(high, int(run["stall_start_ns"]) - origin)
        elif index == trigger + 1:
            low = max(low, int(run["stall_end_ns"]) - origin)
    if type(at_ns) is not int or not low <= at_ns <= high:
        raise ValueError(f"Choose an integer receipt time between {low} and {high} ns.")
    rows = probe.expected_rows(run, policy, cost_us)
    active = int(rows[0].split()[2])
    jobs = {int(fields[1]):fields for fields in (row.split() for row in rows if row.startswith("J "))}
    if policy == "fifo":
        promotion = int(jobs[30][2])
    elif active >= 0:
        promotion = int(jobs[active][3])
    else:
        promotion = int(frames[tag]["receive_ns"]) - origin
    times = sorted({observed, at_ns} | {t for t in (promotion-1,promotion,promotion+1) if low <= t <= high})
    return run, index, times


def trial(run, index, at_ns):
    frames = run["frames"].copy()
    frames[index] = {**frames[index], "receive_ns":str(int(run["origin_ns"]) + at_ns)}
    return {**run, "frames":frames}


def worker_input(run):
    return run["origin_ns"] + "\n" + "".join(f"{f['slot']} {f['receive_ns']}\n" for f in run["frames"])


def rebuild(stdout, clock, run_id, policy, cost_us, at_ns):
    probe.source_bytes()
    run, index, times = plan(clock, run_id, policy, cost_us, at_ns)
    if not isinstance(stdout,str) or not stdout.isascii() or len(stdout) > LIMIT:
        raise ValueError("Invalid receipt-race stdout.")
    lines = iter(stdout.split("\n"))
    def match(expected):
        if next(lines,None) != expected:
            raise ValueError("The native receipt-race selection, input digest or queue result differs from the expected replay.")
    for line in ("RECEIPTRACE1", "SYSTEM "+display_clock.SYSTEM, "SOURCE "+probe.SOURCE_SHA, "ELF "+probe.ELF_SHA,
                 "CLOCK "+clock["stdout_sha256"], f"SELECT {run_id} {policy} {cost_us} {at_ns}"):
        match(line)
    previous_return = 0
    tick = r"([1-9][0-9]{0,19})"
    for time in times:
        scenario = trial(run, index, time)
        match(f"TRIAL {time} {fingerprint(worker_input(scenario))}")
        pids = re.fullmatch(r"IPC ([1-9][0-9]{0,9}) ([1-9][0-9]{0,9})",next(lines,""))
        if not pids or pids[1] == pids[2] or max(map(int,pids.groups())) > 0x7fffffff:
            raise ValueError("Expected two distinct QNX process IDs.")
        call = re.fullmatch(f"CALL {cost_us} " + " ".join([tick]*4), next(lines,""))
        if not call:
            raise ValueError("Missing native worker timestamps.")
        sent, received, replying, returned = map(int,call.groups())
        if not previous_return <= sent <= received <= replying <= returned <= display_clock.UINT64 or returned == sent:
            raise ValueError("The QNX transaction timestamps are out of order.")
        previous_return = returned
        for row in probe.expected_rows(scenario, policy, cost_us):
            match(row)
        match("ENDCALL")
        match("END")
    if list(lines) != ["ENDRACE", ""]:
        raise ValueError("Unexpected end of the native receipt race.")
    return {"schema":SCHEMA, "guest_system":display_clock.SYSTEM, "source_sha256":probe.SOURCE_SHA,
            "guest_elf_sha256":probe.ELF_SHA, "clock_sha256":clock["stdout_sha256"], "run":run_id,
            "policy":policy, "cost_us":cost_us, "at_ns":at_ns, "stdout":stdout, "stdout_sha256":fingerprint(stdout)}


def verify(proof, clock, run_id=None, policy=None, cost_us=None, at_ns=None):
    if not isinstance(proof,dict):
        raise ValueError("Choose a receipt-race native proof.")
    keys = ("run","policy","cost_us","at_ns")
    selection = [proof.get(key) if arg is None else arg for key,arg in zip(keys,(run_id,policy,cost_us,at_ns))]
    checked = rebuild(proof.get("stdout"), frame_budget_target.verified_clock(clock), *selection)
    if not same_json(proof,checked):
        raise ValueError("Receipt-race metadata or stdout hash differs from the original transcript.")
    return checked


def capture(ssh, clock, run_id, policy, cost_us, at_ns):
    measured = frame_budget_target.verified_clock(clock)
    run, index, times = plan(measured,run_id,policy,cost_us,at_ns)
    if not ssh:
        raise RuntimeError("Connect a QNX guest to check this receipt race.")
    # The original transcript is hashed once. Each worker input has a separate
    # digest, including the run origin and all 64 slot/absolute-read pairs.
    script = f"""set -eu
export LC_ALL=C
umask 077
tmp=$(mktemp -d /tmp/ecg-race.XXXXXXXX)
trap 'cd /; rm -f "$tmp/input"; rmdir "$tmp"' EXIT
cd "$tmp"
worker={probe.EXECUTABLE}
elf=$(openssl dgst -sha256 "$worker" | awk '{{print $NF}}')
[ "$elf" = {probe.ELF_SHA} ] || {{ echo "The pinned QNX queue worker is unavailable." >&2; exit 1; }}
source_hash=$(openssl dgst -sha256 <<'RACE_SOURCE'
{probe.source_bytes().decode("ascii")}RACE_SOURCE
)
clock_hash=$(openssl dgst -sha256 <<'RACE_CLOCK'
{measured["stdout"]}RACE_CLOCK
)
printf 'RECEIPTRACE1\\nSYSTEM %s\\nSOURCE %s\\nELF %s\\nCLOCK %s\\nSELECT {run_id} {policy} {cost_us} {at_ns}\\n' "$(uname -srm)" "${{source_hash##* }}" "$elf" "${{clock_hash##* }}"
"""
    for time in times:
        contents = worker_input(trial(run,index,time))
        script += f"""cat > input <<'RACE_INPUT'
{contents}RACE_INPUT
input_hash=$(openssl dgst -sha256 input)
printf 'TRIAL {time} %s\\n' "${{input_hash##* }}"
"$worker" {policy} {cost_us} {cost_us} < input
"""
    script += "echo ENDRACE\n"
    try:
        proc = subprocess.run([*ssh,"sh","-s"], input=script.encode("ascii"),capture_output=True,timeout=22)
    except subprocess.TimeoutExpired:
        raise RuntimeError("QNX receipt-race check timed out.") from None
    if proc.returncode:
        raise RuntimeError("QNX receipt-race check failed. "+proc.stderr.decode("ascii","replace").strip()[:350])
    return rebuild(proc.stdout.decode("ascii"), measured, run_id, policy, cost_us, at_ns)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recording",type=Path,nargs="?")
    parser.add_argument("--clock",type=Path,default=display_clock.DEFAULT)
    parser.add_argument("--run",choices=("reference","stall"),default="reference")
    parser.add_argument("--policy",choices=("fifo","latest"),default="latest")
    parser.add_argument("--cost-us",type=int,default=19000)
    parser.add_argument("--at-ns",type=int,default=500959089)
    parser.add_argument("--qnx-ssh")
    parser.add_argument("--ssh-config",type=Path)
    parser.add_argument("--out",type=Path)
    args = parser.parse_args()
    try:
        clock = paint_queue_target.read_json(args.clock,display_clock.LIMIT)
        selection = args.run,args.policy,args.cost_us,args.at_ns
        if args.qnx_ssh:
            if args.recording or not args.out or args.out.exists() or not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*",args.qnx_ssh):
                parser.error("Live check needs a target and a new output path.")
            ssh = ["ssh","-T","-o","BatchMode=yes","-o","ConnectTimeout=5"]
            if args.ssh_config: ssh += ["-F", str(args.ssh_config)]
            proof = capture([*ssh,args.qnx_ssh], clock, *selection)
            with args.out.open("x",encoding="ascii",newline="\n") as file:
                json.dump(proof,file,indent=2); file.write("\n")
        else:
            if args.out or args.ssh_config: parser.error("--out and --ssh-config require --qnx-ssh.")
            proof = verify(paint_queue_target.read_json(args.recording or DEFAULT, LIMIT),clock,*selection)
        print(f"PASS {proof['stdout'].count('TRIAL ')} verified native trials; QNX receipt {proof['stdout_sha256']}.")
    except (OSError,ValueError,RuntimeError) as exc:
        parser.exit(2,str(exc)+"\n")


if __name__=="__main__":
    main()
