"""Capture an ordered rule sweep from the installed, fingerprint-checked QNX scanner."""
import argparse
import json
from pathlib import Path
import re
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from breakpoint_target import BreakpointTarget, read_archive, require_new_identity, verify_proof
from pump_target import require


def capture_sweep(ssh, direction):
    target = BreakpointTarget(ssh)
    archive = read_archive()
    proofs = []
    for threshold in range(2, 11):
        rule = {"direction": direction, "thresholdMmhg": threshold, "holdMs": 0}
        for step in (75, 145):
            result = target.execute({"step_pct": step, "rule": rule})
            proof = verify_proof(result, archive)
            require(proof["step_pct"] == step and proof["rule"] == rule and proof["mode"] == "live",
                    "The scanner did not return the requested live experiment.")
            require_new_identity(proof, proofs)
            receipt = proof["receipt"]
            if proofs:
                require(int(proofs[-1]["receipt"]["reply_ns"]) <= int(receipt["send_ns"]),
                        "The guest clock changed or the transactions arrived out of order.")
            proofs.append(proof)
            print(f"{len(proofs):2d}/18  {threshold:2d} mmHg  {step:3d}%  "
                  f"{len(proof['hits']):3d} intervals  worker {receipt['worker_pid']}  "
                  f"{receipt['roundtrip_ns'] / 1e6:.6f} ms", flush=True)
    return {"schema": "ecg-rule-sweep/v1", "direction": direction, "proofs": proofs}


def publish(output, sweep):
    output.parent.mkdir(parents=True, exist_ok=True)
    staging = None
    try:
        with tempfile.NamedTemporaryFile("w", encoding="utf-8", newline="\n", dir=output.parent,
                                         prefix=".rule-sweep-", suffix=".json", delete=False) as file:
            staging = Path(file.name)
            json.dump(sweep, file, indent=2, allow_nan=False)
            file.write("\n")
        staging.replace(output)
    finally:
        if staging is not None:
            staging.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qnx-ssh", required=True, metavar="USER@HOST", help="SSH host or configured alias")
    parser.add_argument("--ssh-config", type=Path, help="OpenSSH client configuration file")
    parser.add_argument("--direction", choices=["absolute", "above", "below"], default="absolute")
    parser.add_argument("--out", type=Path, help="Destination (default: build/rule-sweep-<direction>.json)")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.@:-]*", args.qnx_ssh):
        parser.error("Choose an SSH hostname, user@host or configured alias.")
    ssh = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5"]
    if args.ssh_config:
        ssh.extend(["-F", str(args.ssh_config.resolve())])
    ssh.append(args.qnx_ssh)
    output = args.out or ROOT / "build" / f"rule-sweep-{args.direction}.json"
    try:
        sweep = capture_sweep(ssh, args.direction)
        publish(output, sweep)
    except (OSError, ValueError, RuntimeError) as exc:
        print(f"Rule sweep failed. {exc}", file=sys.stderr)
        return 2
    print(f"Saved {len(sweep['proofs'])} verified native replies to {output}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
