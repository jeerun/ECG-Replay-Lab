"""Capture or inspect the standalone QNX packet freshness experiment.

py tools/challenge_audit.py capture --qnx-ssh ecg-bench --ssh-config build/target/ssh_config
py tools/challenge_audit.py verify [exported-challenge.json]
"""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from challenge_target import ARCHIVE, DEFAULT_GUEST, FreshnessTarget, inspect_export, require
from tools.pump_audit import verify as verify_pump


def verify(path, monitor_elf=None):
    verify_pump()
    exported = json.loads(path.read_bytes())
    expected = (sha256(monitor_elf.read_bytes()).hexdigest() if monitor_elf else
                json.loads(ARCHIVE.read_bytes())["receipt"]["monitor_sha256"])
    return inspect_export(exported, expected)


def capture(args):
    require(args.qnx_ssh and re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.@:-]*", args.qnx_ssh),
            "Supply a QNX SSH destination.")
    verify_pump()
    ssh = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5"]
    if args.ssh_config:
        ssh += ["-F", str(args.ssh_config.resolve())]
    ssh.append(args.qnx_ssh)
    digest = sha256((args.monitor_elf or ROOT / "build/ecg-qnx").read_bytes()).hexdigest()
    trial = FreshnessTarget(ssh, args.guest_path).capture(digest, "recorded")
    output = args.path or ROOT / "build/qnx-freshness.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as folder:
        pending = Path(folder) / "capture.json"
        pending.write_text(json.dumps(trial, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8")
        pending.replace(output)
    return trial


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("capture", "verify"))
    parser.add_argument("path", nargs="?", type=Path, help="Capture destination or export to verify.")
    parser.add_argument("--qnx-ssh")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--guest-path", default=DEFAULT_GUEST)
    parser.add_argument("--monitor-elf", type=Path, help="Exact QNX monitor binary for fingerprint checking.")
    args = parser.parse_args()
    try:
        trial = capture(args) if args.mode == "capture" else verify(args.path or ARCHIVE, args.monitor_elf)
    except (KeyError, ValueError, IndexError, TypeError, OSError, RuntimeError) as error:
        parser.exit(1, f"Freshness verification failed: {error}\n")
    print(f"PASS {len(trial['rows'])} source slots, {trial['metrics']['delivered_packets']} packets, "
          f"{trial['metrics']['silent_slots']} silent slots, native receiver PID {trial['receipt']['monitor_pid']}.")
    for e in trial["events"]:
        print(f"{e['t_ms']:10.4f} ms  {e['state']}  slot {e['slot']}  sequence {e['trigger_seq']}")
    print("Recorded native request/reply digest", trial["receipt"]["transcript_sha256"])
