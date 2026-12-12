"""Exercise an isolated native freshness receiver with archived left-heart pressures.

The source script operates on a nominal 40 ms packet clock. Receiver results and
observed transitions have their own monotonic clock; no host times enter them.
"""
from __future__ import annotations

from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
from threading import Lock
import time

from bench import Bridge
from receipt_json import same_json

ROOT = Path(__file__).resolve().parent
ARCHIVE = ROOT / "evidence/qnx-freshness.json"
PUMP = ROOT / "evidence/qnx-pump.json"
SCHEMA = "ecg-freshness/v1"
SLOT_MS = 40
TIMEOUT_MS = 500
SAMPLE_MS = 4
BEAT_MS = 840
SLOTS_PER_BEAT = BEAT_MS // SLOT_MS
SLOT_COUNT = 5 * SLOTS_PER_BEAT
DEFAULT_GUEST = "/tmp/ecg-qnx"


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def wire(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def waveform_source():
    data = json.loads(PUMP.read_bytes())
    beats = {}
    fingerprints = {}
    for case in data["cases"]:
        pct = case["resistance_pct"]
        if pct not in (100, 145):
            continue
        rows = case["samples"]
        require(case["mode"] == "recorded" and case["backend"] == "qnx"
                and [s["time_ms"] for s in rows] == list(range(0, BEAT_MS + 1, SAMPLE_MS)),
                "Pressure source must be one complete recorded QNX beat.")
        samples = [round(s["lv_mmhg"] * 10) for s in rows[:-1]]
        require(all(-32768 <= s <= 32767 for s in samples), "Pressure exceeds the transport range.")
        beats[pct] = [samples[i:i + 10] for i in range(0, len(samples), 10)]
        fingerprints[str(pct)] = case["receipt"]["waveform_sha256"]
    require(beats.keys() == {100, 145}, "Missing reference or raised-resistance pressure beat.")
    return beats, fingerprints


def stimulus(beats):
    rows = []
    for slot in range(SLOT_COUNT):
        beat, phase = divmod(slot, SLOTS_PER_BEAT)
        stage = ("baseline", "baseline", "replay", "silence", "recovery")[beat]
        resistance = 100 if stage == "baseline" else 145
        source = beats[resistance][phase]
        seq = slot + 1
        if stage == "silence":
            received_seq = received = None
        elif stage == "replay":
            original = rows[slot - SLOTS_PER_BEAT]
            received_seq, received = original["source_seq"], original["source"]
        else:
            received_seq, received = seq, source
        rows.append({"slot": slot, "stage": stage, "source_ms": slot * SLOT_MS,
                     "source_phase_ms": phase * SLOT_MS, "source_resistance_pct": resistance,
                     "source_seq": seq, "source": source, "received_seq": received_seq, "received": received})
    return rows


def command_for(row):
    if row["received_seq"] is None:
        return "Q"
    return " ".join(map(str, ["P", row["received_seq"], *row["received"]]))


def valid_path(path):
    return isinstance(path, str) and bool(re.fullmatch(r"/[a-zA-Z0-9_./-]+", path))


def render(transcript, mode, expected_elf):
    """Rebuild all display values and check the recorded request/response sequence."""
    require(mode in ("recorded", "live"), "Invalid capture mode.")
    require(isinstance(expected_elf, str) and re.fullmatch("[0-9a-f]{64}", expected_elf)
            and transcript["monitor_sha256"] == expected_elf, "Unexpected native receiver fingerprint.")
    require(valid_path(transcript["guest_path"]), "Invalid native executable path.")
    source, fingerprints = waveform_source()
    rows = stimulus(source)
    reset = json.loads(transcript["reset_reply"])
    require(reset["platform"] == "QNX" and reset["release"].split(".")[0] == "8"
            and reset["monitor_pid"] > 0 and reset["clock_resolution_ns"] > 0, "Expected a QNX 8 receiver.")
    require(reset["state"] == "WAITING" and not reset["events"] and reset["high_water"] is None
            and reset["last_advance_ns"] is None and reset["last_arrival_ns"] is None
            and reset["diagnostics"]["packet_count"] == reset["diagnostics"]["timer_count"] == 0,
            "Native reset did not produce a fresh monitor.")
    start = reset["now_ns"]
    require(type(start) is int and start > 0, "Invalid initial QNX clock.")
    def since_start(ns):
        return (ns - start) / 1e6

    previous = reset
    high = None
    arrival = advance = None
    packet_count = 0
    events = []
    metrics = {"replayed_packets": 0, "silent_slots": 0, "delivered_packets": 0}
    exchanges = transcript["exchanges"]
    require(len(exchanges) == len(rows), "Incomplete challenge transcript.")
    for row, exchange in zip(rows, exchanges):
        require(exchange["request"] == command_for(row), "Pressure payload or source sequence differs.")
        reply = json.loads(exchange["reply"])
        for key in ("platform", "release", "arch", "clock_resolution_ns", "monitor_pid"):
            require(reset[key] == reply[key], "Native process identity changed during the run.")
        now = reply["now_ns"]
        require(type(now) is int and previous["now_ns"] < now, "Non-increasing guest observation clock.")
        diag = reply["diagnostics"]
        timer_count = diag["timer_count"]
        require(diag["timer_period_ms"] == 10 and type(timer_count) is int
                and timer_count >= previous["diagnostics"]["timer_count"], "Inconsistent native pulse counters.")
        tick = diag["last_tick_ns"]
        previous_tick = previous["diagnostics"]["last_tick_ns"]
        if timer_count:
            require(type(tick) is int and start <= tick <= now, "Invalid last timer pulse.")
        else:
            require(tick is None, "Unexpected tick before the first timer pulse.")
        if timer_count == previous["diagnostics"]["timer_count"]:
            require(tick == previous_tick, "Timer timestamp changed without a pulse.")
        else:
            require(tick > previous["now_ns"], "New timer pulse predates the preceding observation.")
        seq = row["received_seq"]
        expected_state = previous["state"]
        if seq is None:
            metrics["silent_slots"] += 1
            if tick is not None and tick - arrival >= TIMEOUT_MS * 1000000:
                expected_state = "SIGNAL LOST"
        else:
            packet_count += 1
            arrival = reply["last_arrival_ns"]
            require(type(arrival) is int and previous["now_ns"] < arrival <= now, "Invalid packet arrival clock.")
            if high is None or seq > high:
                high = seq
                advance = arrival
                expected_state = "LIVE"
            else:
                expected_state = "STALE DATA"
                metrics["replayed_packets"] += 1
        require(diag["packet_count"] == packet_count and reply["high_water"] == high
                and reply["last_advance_ns"] == advance and reply["last_arrival_ns"] == arrival
                and reply["state"] == expected_state, "Receiver counters or decision disagree with the stimulus.")
        # The fixed experiment is observable only if the receiver stays active during
        # baseline/replay, makes a timer decision during silence and recovers on a new ID.
        expected_events = [] if previous["state"] == expected_state else [expected_state]
        require([e["state"] for e in reply["events"]] == expected_events, "Unexpected native state transition.")
        for event in reply["events"]:
            at = event["at_ns"]
            require(type(at) is int and previous["now_ns"] < at <= now,
                    "Decision timestamp is outside its captured native interval.")
            if expected_state == "SIGNAL LOST":
                require(tick is not None and arrival + TIMEOUT_MS * 1000000 <= at <= tick,
                        "Loss decision is not supported by the timer.")
                metrics["loss_ms"] = (at - arrival) / 1e6
            else:
                require(seq is not None and arrival <= at, "Decision predates the triggering packet.")
                if expected_state == "STALE DATA":
                    metrics["replay_ms"] = (at - arrival) / 1e6
                elif row["stage"] == "recovery":
                    metrics["recovery_ms"] = (at - arrival) / 1e6
            events.append({"state": expected_state, "t_ms": since_start(at), "slot": row["slot"],
                           "trigger_seq": seq if expected_state != "SIGNAL LOST" else None})
        row.update(t_ms=since_start(now), accepted_seq=high, state=reply["state"])
        previous = reply
    require([e["state"] for e in events] == ["LIVE", "STALE DATA", "SIGNAL LOST", "LIVE"]
            and [rows[e["slot"]]["stage"] for e in events] == ["baseline", "replay", "silence", "recovery"],
            "The four expected native decisions were not observed in this run.")
    metrics["delivered_packets"] = packet_count
    digest = sha256(wire(transcript).encode("ascii")).hexdigest()
    receipt = {key: reset[key] for key in ("monitor_pid", "platform", "release", "arch", "clock_resolution_ns")}
    receipt.update({key: previous["diagnostics"][key] for key in ("timer_period_ms", "timer_count", "packet_count")})
    receipt.update(monitor_sha256=expected_elf, start_ns=str(start), end_ns=str(previous["now_ns"]),
                   guest_path=transcript["guest_path"], transcript_sha256=digest)
    return {"schema": SCHEMA, "backend": "qnx", "mode": mode, "period_ms": BEAT_MS,
            "slot_ms": SLOT_MS, "sample_ms": SAMPLE_MS, "timeout_ms": TIMEOUT_MS,
            "rows": rows, "events": events, "metrics": metrics, "receipt": receipt,
            "source_waveforms": fingerprints, "transcript": transcript}


def inspect_export(exported, expected_elf=None):
    """Reconstruct the receipt locally from the saved native exchanges; never invoke the guest."""
    require(isinstance(exported, dict) and exported.get("schema") == SCHEMA,
            "Choose an ECG Replay Lab pressure freshness JSON capture.")
    expected_elf = expected_elf or json.loads(ARCHIVE.read_bytes())["receipt"]["monitor_sha256"]
    try:
        rebuilt = render(exported["transcript"], exported["mode"], expected_elf)
        require(same_json(exported, rebuilt), "Saved values differ from the native exchanges.")
    except (KeyError, IndexError, TypeError, AttributeError, OverflowError, RecursionError) as exc:
        raise ValueError("The saved capture contains an incomplete or invalid native exchange.") from exc
    return rebuilt


class FreshnessTarget:
    def __init__(self, ssh, guest_path=DEFAULT_GUEST):
        if not valid_path(guest_path):
            raise ValueError("Expected an absolute QNX monitor path.")
        self.ssh = tuple(ssh or ())
        self.guest_path = guest_path
        self.busy = Lock()

    def execute(self):
        if not self.ssh:
            raise RuntimeError("Connect a QNX target to run a new freshness challenge.")
        reference = json.loads(ARCHIVE.read_bytes())["receipt"]["monitor_sha256"]
        return self.capture(reference, "live")

    def capture(self, expected_elf, mode):
        if not self.ssh:
            raise RuntimeError("No QNX target configured.")
        if not self.busy.acquire(blocking=False):
            raise RuntimeError("A QNX freshness challenge is already running.")
        try:
            result = subprocess.run([*self.ssh, "openssl", "dgst", "-sha256", self.guest_path],
                                    input=b"", capture_output=True, timeout=9)
            words = result.stdout.decode("ascii", errors="replace").split()
            if result.returncode or not words or words[-1].lower() != expected_elf:
                raise RuntimeError("Install the fingerprint-matched QNX receiver from the target kit.")
            source, _ = waveform_source()
            rows = stimulus(source)
            exchanges = []
            # Each invocation starts and stops its own guest bridge and receiver.
            bridge = Bridge(TIMEOUT_MS, ssh=self.ssh, guest_path=self.guest_path)
            try:
                reset = wire(bridge.request("R"))
                deadline = time.monotonic()
                expires = deadline + 15
                for row in rows:
                    if time.monotonic() > expires:
                        raise RuntimeError("The target did not complete the fixed freshness trial in time.")
                    time.sleep(max(0.0, deadline - time.monotonic()))
                    request = command_for(row)
                    reply = bridge.request(request)
                    exchanges.append({"request": request, "reply": wire(reply)})
                    # Keep the nominal slot cadence while avoiding bursts after an overrun.
                    deadline = max(deadline + SLOT_MS / 1000, time.monotonic())
            finally:
                bridge.close()
            transcript = {"guest_path": self.guest_path, "monitor_sha256": expected_elf,
                          "reset_reply": reset, "exchanges": exchanges}
            return render(transcript, mode, expected_elf)
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError("The QNX target timed out during the freshness challenge.") from exc
        finally:
            self.busy.release()
