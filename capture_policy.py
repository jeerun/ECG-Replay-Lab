"""Capture one bounded policy probe using a dedicated QNX trace executable."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import struct
import subprocess
import time

from bench import Bench, Bridge, ROOT
from plans import validate_plan


def require(condition, message):
    if not condition:
        raise ValueError(message)


def parse_ns(value):
    require(isinstance(value, str) and re.fullmatch(r"0|[1-9][0-9]{0,19}", value),
            "Expected an exact, unsigned decimal string from the guest")
    result = int(value)
    require(result < 1 << 64, "Guest value exceeds uint64")
    return result


def audit(receipt, wire, end_ns):
    """Check packet, clock, timer and state evidence against the ordinary QNX receipt."""
    require(receipt["platform"] == "QNX" and receipt["ledger_complete"],
            "A complete QNX packet ledger is required")
    require(wire["overflow"] is False, "The receiver overflowed its trace buffer")
    start = parse_ns(wire["start_ns"])
    require(start == receipt["start_ns"] and parse_ns(wire["end_ns"]) == end_ns,
            "Trace reset or final-query timestamps differ from the run")
    rows, ledger = wire["events"], receipt["ledger"]
    n_packets, n_ticks = wire["packet_count"], wire["timer_count"]
    diag = receipt["diagnostics"]
    require(len(rows) == n_packets + n_ticks <= wire["capacity"],
            "Receiver observation count differs from the captured prefix")
    require(n_packets == len(ledger) == diag["packet_count"] == receipt["deliveries_total"]
            and n_ticks == diag["timer_count"], "Receiver diagnostic counters differ")
    require(len(receipt["sample_block_indices"]) == n_packets,
            "Receipt lacks a source block for one or more packets")
    sample_hashes = [hashlib.sha256(struct.pack("<10h", *block)).hexdigest()[:16]
                     for block in receipt["sample_blocks"]]
    previous = start
    packets = ticks = 0
    last_tick = max_tick_gap = None
    for row in rows:
        when = parse_ns(row[1])
        require(previous <= when <= end_ns, "Receiver observations are out of clock order")
        previous = when
        if row[0] == "T" and len(row) == 2:
            ticks += 1
            if last_tick is not None:
                max_tick_gap = max(max_tick_gap or 0, when - last_tick)
            last_tick = when
        else:
            require(row[0] == "P" and len(row) == 4 and packets < len(ledger),
                    "Unrecognized or extra receiver observation")
            _, _, seq, arrival, digest = ledger[packets]
            require(parse_ns(row[2]) == seq and when == arrival,
                    "Packet arrival or source sequence differs from the ledger")
            block = receipt["sample_block_indices"][packets]
            require(sample_hashes[block] == digest, "Packet sample digest differs from the ledger")
            previous = parse_ns(row[3])
            require(when <= previous <= end_ns, "Packet decision outside its receiver bounds")
            packets += 1
    require((ticks, packets) == (n_ticks, n_packets), "Receiver observation kinds differ from counters")
    require((last_tick, max_tick_gap) == (diag["last_tick_ns"], diag["max_tick_gap_ns"]),
            "Observed timer times differ from native diagnostics")

    # Locate each recorded transition's triggering observation in dequeue order.
    cursor, result = 0, []
    for transition in receipt["transitions"]:
        state, at = transition["state"], str(transition["at_ns"])
        for index in range(cursor, len(rows)):
            row = rows[index]
            if state == "SIGNAL LOST":
                matched = row == ["T", at] and transition["trigger_seq"] is None
            else:
                matched = row == ["P", str(transition["trigger_arrival_ns"]),
                                  str(transition["trigger_seq"]), at]
            if matched:
                result.append({"state": state, "at_ns": at, "event_index": index})
                cursor = index + 1
                break
        else:
            raise ValueError(f"No captured receiver observation for {state} at {at}")
    return result


def bytes_json(document):
    return (json.dumps(document, indent=2, allow_nan=False) + "\n").encode("utf-8")


def target_identity(args):
    require(re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*", args.qnx_ssh)
            and re.fullmatch(r"/tmp/ecg-policy-[a-zA-Z0-9_.-]+", args.guest_path),
            "Use an SSH destination and a dedicated /tmp/ecg-policy-... trace executable")
    ssh = ["ssh", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5"]
    if args.ssh_config:
        ssh += ["-F", str(args.ssh_config)]
    if args.ssh_port:
        ssh += ["-p", str(args.ssh_port)]
    def query(*command):
        return subprocess.check_output([*ssh, args.qnx_ssh, *command],
                                       encoding="utf-8", timeout=12).strip()
    local = hashlib.sha256(args.binary.read_bytes()).hexdigest()
    remote = query("openssl", "dgst", "-sha256", args.guest_path).split()[-1].lower()
    require(remote == local, "The dedicated guest and local trace executable hashes differ")
    return {"local_binary_sha256": local, "guest_binary_sha256": remote,
            "uname": query("uname", "-a"), "binary": args.binary.name}


def acquire(args):
    out = args.output_dir
    receipt_path, trace_path = out / "qnx-policy-receipt.json", out / "qnx-policy-trace.json"
    require(not receipt_path.exists() and not trace_path.exists(),
            "Choose a fresh output directory to preserve the existing run")
    plan = validate_plan(json.loads(args.plan.read_text(encoding="utf-8")))
    target = target_identity(args)
    bridge = Bridge(args.timeout_ms, args.qnx_ssh, args.guest_path,
                    port=args.ssh_port, ssh_config=args.ssh_config)
    bench = None
    try:
        bench = Bench(bridge, args.timeout_ms)
        bench.run_plan(plan, "Saved JSON")
        deadline = time.monotonic() + 20 + sum(s["duration_ms"] for s in plan["steps"]) / 500
        bench.start()
        while True:
            with bench.lock:
                if bench.finished:
                    require(not bench.error, bench.error or "Receiver error")
                    receipt = bench.view(export=True)
                    end_ns = bench.reply["now_ns"]
                    wire = bridge.request("D")
                    break
            require(time.monotonic() < deadline, "The capture exceeded its host watchdog")
            time.sleep(.02)
    finally:
        if bench is not None:
            bench.close()
        else:
            bridge.close()

    transitions = audit(receipt, wire, end_ns)
    receipt_bytes = bytes_json(receipt)
    trace = {"schema": "ecg-replay-lab/qnx-policy-trace/v1", "run_id": receipt["run_id"],
             "complete": True, "receipt_sha256": hashlib.sha256(receipt_bytes).hexdigest(),
             **target, **{k: receipt[k] for k in
                         ("platform", "release", "arch", "monitor_pid", "clock_resolution_ns")},
             "timer_period_ms": receipt["diagnostics"]["timer_period_ms"],
             "clock": "QNX CLOCK_MONOTONIC",
             "capture_method": "Single receiver dequeue order between reset and final query, "
                               "copied from a fixed buffer after acquisition.",
             "packet_decision": "Packet-triggered transition stamp if the baseline changed state; "
                                "otherwise the receiver's reply completion stamp.",
             "transition_audit": transitions, **wire}
    trace_bytes = bytes_json(trace)
    out.mkdir(parents=True, exist_ok=True)
    # Create exclusively, even if another process finished the same destination.
    with receipt_path.open("xb") as f:
        f.write(receipt_bytes)
    with trace_path.open("xb") as f:
        f.write(trace_bytes)
    print(f'{receipt["verdict"]} run {receipt["run_id"]} on {receipt["backend"]}: '
          f'{wire["packet_count"]} packets, {wire["timer_count"]} native timer callbacks, '
          f'{len(transitions)} matched transitions.')
    print(receipt_path)
    print(trace_path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qnx-ssh", required=True, help="SSH host or config alias")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--ssh-port", type=int)
    parser.add_argument("--guest-path", required=True, help="Deployed /tmp/ecg-policy-... trace ELF")
    parser.add_argument("--binary", type=Path, default=ROOT / "build/ecg-qnx-trace")
    parser.add_argument("--plan", type=Path, default=ROOT / "scenarios/policy-probe.json")
    parser.add_argument("--timeout-ms", type=int, default=500)
    parser.add_argument("--output-dir", type=Path, default=ROOT / "evidence")
    args = parser.parse_args()
    try:
        acquire(args)
    except (OSError, RuntimeError, ValueError, subprocess.SubprocessError) as exc:
        parser.exit(1, f"Policy capture failed: {exc}\n")


if __name__ == "__main__":
    main()
