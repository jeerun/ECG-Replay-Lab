"""Verify ordered flat packets and an autonomous no-traffic timeout on a real bridge."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import time

PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT))
from bench import Bridge


def check_waveform(bridge):
    """Known source-clock intervals delivered through the actual receiver boundary."""
    empty = {"count": 0, "rr_ms": None, "peak_to_peak": None}
    assert bridge.request("R")["waveform"] == empty
    for packet in range(50):
        values = [700 if packet * 10 + i in (10, 210, 420) else -100 for i in range(10)]
        reply = bridge.request(f"P {packet + 1} " + " ".join(map(str, values)))
        if packet == 24:
            assert reply["waveform"] == {"count": 2, "rr_ms": 800, "peak_to_peak": 800}
    features = reply["waveform"]
    assert features == {"count": 3, "rr_ms": 840, "peak_to_peak": 800}
    edge = " 0 700" + " 0" * 8
    assert bridge.request("P 49" + edge)["waveform"] == empty
    restart = {"count": 1, "rr_ms": None, "peak_to_peak": None}
    assert bridge.request("P 51" + edge)["waveform"] == restart
    assert bridge.request("P 54" + edge)["waveform"] == restart
    time.sleep(0.8)
    lost = bridge.request("Q")
    assert lost["state"] == "SIGNAL LOST" and lost["waveform"] == empty
    return features


def check(args):
    timeout_ms = 500
    b = Bridge(timeout_ms, host=args.qnx_ssh, ssh_config=args.ssh_config,
               guest_path=args.guest_path)
    try:
        reset = b.request("R")
        assert reset["state"] == "WAITING" and reset["last_arrival_ns"] is None
        expected_platform = "QNX" if args.qnx_ssh else "host"
        assert reset["platform"] == expected_platform
        flat = " 0" * 10
        first = b.request("P 1" + flat)
        assert [e["state"] for e in first["events"]] == ["LIVE"]
        second = b.request("P 2" + flat)
        assert second["state"] == "LIVE" and not second["events"]
        repeated = b.request("P 1" + flat)
        assert repeated["state"] == "STALE DATA" and repeated["high_water"] == 2
        assert [e["state"] for e in repeated["events"]] == ["STALE DATA"]
        assert repeated["last_advance_ns"] == second["last_arrival_ns"]
        # No poll, packet or timer command crosses the bridge during this pause.
        time.sleep(0.8)
        lost = b.request("Q")
        assert [e["state"] for e in lost["events"]] == ["SIGNAL LOST"]
        assert lost["last_arrival_ns"] == repeated["last_arrival_ns"]
        counters = lost["diagnostics"]
        assert counters["packet_count"] == repeated["diagnostics"]["packet_count"] == 3
        assert counters["timer_count"] > repeated["diagnostics"]["timer_count"]
        assert counters["max_tick_gap_ns"] > 0
        lost_at = lost["events"][0]["at_ns"]
        loss_ns = lost_at - repeated["last_arrival_ns"]
        assert loss_ns >= timeout_ms * 1_000_000
        assert lost["now_ns"] - lost_at > 20_000_000, "Loss must predate the next query"
        recovered = b.request("P 3" + flat)
        assert [e["state"] for e in recovered["events"]] == ["LIVE"]
        reset_again = b.request("R")
        assert reset_again["state"] == "WAITING" and reset_again["high_water"] is None
        restarted = b.request("P 1" + flat)
        assert restarted["state"] == "LIVE" and restarted["high_water"] == 1
        binary = PROJECT / "build" / (
            "ecg-qnx" if args.qnx_ssh else "ecg-host.exe" if sys.platform == "win32" else "ecg-host")
        return {
            "result": "PASS", "trials": 1, "platform": expected_platform,
            "release": reset["release"], "arch": reset["arch"],
            "monitor_pid": reset["monitor_pid"],
            "idle_timer_events": counters["timer_count"] - repeated["diagnostics"]["timer_count"],
            "receiver_diagnostics": counters,
            "local_binary_sha256": hashlib.sha256(binary.read_bytes()).hexdigest(),
            "waveform_fixture": check_waveform(b),
            "clock_resolution_ns": reset["clock_resolution_ns"], "timeout_ms": timeout_ms,
            "receiver_last_arrival_ns": repeated["last_arrival_ns"],
            "receiver_loss_transition_ns": lost_at, "receiver_next_query_ns": lost["now_ns"],
            "arrival_to_loss_ms": round(loss_ns / 1e6, 3),
            "loss_before_poll_ms": round((lost["now_ns"] - lost_at) / 1e6, 3),
            "observations": [r["state"] for r in
                             (reset, first, second, repeated, lost, recovered, reset_again, restarted)],
        }
    finally:
        b.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qnx-ssh")
    parser.add_argument("--ssh-config")
    parser.add_argument("--guest-path", default="/tmp/ecg-qnx")
    print(json.dumps(check(parser.parse_args()), indent=2))
