"""Decode recorded v1 bench evidence for read-only review. All clocks are receiver clocks."""
from hashlib import sha256
import re
import struct


LIMIT = 3200
U64 = 2**64 - 1
COLUMNS = ["stage", "input", "source_seq", "arrival_ns", "sample_sha256_64"]
METRICS = ("replay_ms", "loss_ms", "recovery_ms")
STATES = ("WAITING", "LIVE", "STALE DATA", "SIGNAL LOST")


def _object(x, label):
    if not isinstance(x, dict):
        raise ValueError(f"{label} must be an object.")
    return x


def _list(x, label, limit=LIMIT):
    if not isinstance(x, list) or len(x) > limit:
        raise ValueError(f"{label} must be a list with at most {limit} items.")
    return x


def _int(x, label, minimum=0, maximum=U64):
    if type(x) is not int or not minimum <= x <= maximum:
        raise ValueError(f"{label} must be an integer between {minimum} and {maximum}.")
    return x


def _number(x, label):
    if x is not None and (type(x) not in (int, float) or not 0 <= x <= U64):
        raise ValueError(f"{label} must be a finite nonnegative number or null.")
    return x


def _text(x, label, limit=128):
    if not isinstance(x, str) or not x.strip() or len(x) > limit:
        raise ValueError(f"{label} must be nonempty text of at most {limit} characters.")
    return x


def _choice(x, allowed, label):
    if x not in allowed:
        raise ValueError(f"Unsupported {label}.")
    return x


def _stage(x):
    return None if x is None else _int(x, "stage", 0, 15)


def _offset(ns, start):
    if ns < start:
        raise ValueError("Receiver timestamp precedes the start of this run.")
    # Subtract integers before converting to milliseconds. Absolute UTC or host
    # timestamps have no role in this calculation.
    return (ns - start) / 1_000_000


def _samples(values):
    values = _list(values, "sample block", 10)
    if len(values) != 10:
        raise ValueError("Each sample block must contain exactly ten signed 16-bit samples.")
    for value in values:
        _int(value, "sample", -32768, 32767)
    return list(values)


def _digest(values):
    return sha256(struct.pack("<10h", *values)).hexdigest()[:16]


def _blocks(r, rows):
    if "sample_blocks" not in r and "sample_block_indices" not in r:
        return [], None
    blocks = [_samples(v) for v in _list(r.get("sample_blocks"), "sample_blocks")]
    if len({tuple(block) for block in blocks}) != len(blocks):
        raise ValueError("Sample block table must contain unique blocks.")
    indices = _list(r.get("sample_block_indices"), "sample_block_indices")
    if len(indices) != len(rows):
        raise ValueError("Sample block indices must align with every retained packet.")
    for index in indices:
        _int(index, "sample block index", 0, len(blocks) - 1)
    return blocks, indices


def _coverage(r, packets):
    declared = r.get("ledger_complete")
    if "ledger_complete" in r and type(declared) is not bool:
        raise ValueError("ledger_complete must be true or false.")
    count = None
    if r.get("diagnostics") is not None:
        count = _object(r["diagnostics"], "diagnostics").get("packet_count")
    if count is not None:
        _int(count, "receiver packet count", len(packets))
    if r.get("deliveries_total") is not None:
        total = _int(r["deliveries_total"], "total deliveries", len(packets))
        if count is not None and count != total:
            raise ValueError("Receiver packet count and total delivery count disagree.")
        count = total
    capacity = r.get("ledger_capacity")
    if capacity is not None:
        _int(capacity, "ledger capacity", max(1, len(packets)), LIMIT)
    last = r.get("last_arrival_ns")
    if last is not None:
        _int(last, "last arrival")
    if declared is False or count is not None and count != len(packets):
        return False
    if last is not None and (not packets or str(last) != packets[-1]["arrival_ns"]):
        return False
    if declared is True or count is not None:
        return True
    # Legacy bench runs start with source sequence 1. A trimmed prefix can
    # contain replay deliveries for original acquisitions absent from the file.
    if packets and (packets[0]["seq"] != "1" or packets[0]["mode"] != "LIVE"):
        return False
    # Legacy v1 exports describe their bounded ring and last receipt. A full
    # ring with no lifetime packet count cannot establish complete retention.
    return (capacity is not None and len(packets) < capacity and "last_arrival_ns" in r
            and (last is not None or not packets))


def _packet_rows(receipt, start):
    rows = _list(receipt.get("ledger"), "ledger")
    columns = _list(receipt.get("ledger_columns", COLUMNS), "ledger_columns", len(COLUMNS))
    if len(columns) != len(COLUMNS) or not all(c in columns for c in COLUMNS):
        raise ValueError("Ledger columns must identify stage, input, source sequence, arrival and digest.")
    positions = [columns.index(c) for c in COLUMNS]
    blocks, indices = _blocks(receipt, rows)
    block_hashes = [_digest(block) for block in blocks]
    packets, originals, deliveries = [], {}, {}
    previous = None
    high = None
    first_replay = None
    for i, row in enumerate(rows):
        if not isinstance(row, list) or len(row) != len(columns):
            raise ValueError(f"Ledger row {i + 1} must contain five fields.")
        stage, mode, seq, arrival, digest = (row[p] for p in positions)
        stage = _stage(stage)
        _choice(mode, ("LIVE", "REPLAY"), "packet input")
        _int(seq, "source sequence")
        _int(arrival, "packet arrival")
        if previous is not None and arrival < previous:
            raise ValueError("Packet arrivals must be ordered by receiver time.")
        if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-fA-F]{16}", digest):
            raise ValueError(f"Ledger row {i + 1} has an invalid 64-bit sample digest.")
        digest = digest.lower()
        block_index = indices[i] if indices is not None else None
        if block_index is not None and digest != block_hashes[block_index]:
            raise ValueError(f"Sample block digest does not match ledger row {i + 1}.")
        original = originals.get(seq)
        if original is not None:
            if digest == packets[original]["hash"]:
                identity = "repeat"
            else:
                identity, original = "conflict", None
        elif mode == "LIVE" and (high is None or seq > high):
            identity, original = "original", i
            originals[seq] = i
        else:
            identity = "unmatched"
        if high is None or seq > high:
            high = seq
        if mode == "REPLAY" and first_replay is None:
            first_replay = i
        packets.append({
            "at_ms": _offset(arrival, start), "arrival_ns": str(arrival), "seq": str(seq),
            "mode": mode, "stage": stage, "hash": digest, "original_index": original,
            "identity": identity, "high_water_before": None,
            "gap_ms": None if previous is None else (arrival - previous) / 1_000_000,
            "block_index": block_index,
        })
        key = (arrival, seq)
        # Events can share a clock tick. A nonunique time-and-sequence key is ambiguous.
        deliveries[key] = None if key in deliveries else i
        previous = arrival
    return packets, deliveries, blocks, indices is not None and bool(rows), first_replay


def _events(receipt, start, deliveries):
    results = []
    previous = None
    for event in _list(receipt.get("transitions", []), "transitions"):
        _object(event, "transition")
        state = _choice(event.get("state"), STATES, "transition state")
        ns = _int(event.get("at_ns"), "transition time")
        if previous is not None and ns < previous:
            raise ValueError("Transitions must be ordered by receiver time.")
        seq, arrival = event.get("trigger_seq"), event.get("trigger_arrival_ns")
        if seq is not None:
            _int(seq, "trigger sequence")
        if arrival is not None:
            _int(arrival, "trigger arrival", start, ns)
        index = None
        if state in ("LIVE", "STALE DATA") and seq is not None and arrival is not None:
            index = deliveries.get((arrival, seq))
        results.append({"at_ms": _offset(ns, start), "at_ns": str(ns), "state": state,
                        "packet_index": index})
        previous = ns
    return results


def _representatives(receipt, deliveries, packets):
    examples = _object(receipt.get("examples", {}), "examples")
    result = []
    for role in ("replay", "recovery"):
        source = examples.get(role)
        if source is None:
            continue
        _object(source, "packet example")
        if "samples" not in source:
            continue
        samples = _samples(source["samples"])
        arrival, seq = source.get("arrival_ns"), source.get("seq")
        index = deliveries.get((_int(arrival, "example arrival"), _int(seq, "example sequence")))
        if index is not None and packets[index]["hash"] == _digest(samples):
            if source.get("high_water_before") is not None:
                packets[index]["high_water_before"] = str(_int(source["high_water_before"], "example high water"))
            result.append({"role": role, "packet_index": index, "samples": samples})
    return result


def _checks(receipt):
    result = []
    for entry in _list(receipt.get("checks", []), "checks", 128):
        _object(entry, "check")
        name = _text(entry.get("check"), "check name", 256)
        if type(entry.get("passed")) is not bool:
            raise ValueError("Each check must have a boolean outcome.")
        result.append({"check": name, "passed": entry["passed"]})
    return result


def _cadence(receipt):
    result = []
    for entry in _list(receipt.get("cadence", []), "cadence", 16):
        _object(entry, "stage cadence")
        row = {"stage": _stage(entry.get("stage")), "intervals": _int(entry.get("intervals"), "interval count", 0, LIMIT)}
        row.update({key: _number(entry.get(key), key) for key in ("mean_ms", "min_ms", "max_ms")})
        result.append(row)
    return result


def _metrics(receipt, start):
    metrics = _object(receipt.get("metrics", {}), "metrics")
    samples = _object(receipt.get("metric_samples", {}), "metric_samples")
    result = {}
    for key in METRICS:
        value = _number(metrics.get(key), key)
        if key in samples:
            value = None
            for interval in _list(samples[key], key):
                _object(interval, "metric interval")
                first = _int(interval.get("from_ns"), "interval start", start)
                last = _int(interval.get("to_ns"), "interval end", first)
                value = (last - first) / 1_000_000
        result[key] = value
    return result


def _receiver(r):
    diag = r.get("diagnostics") or {}
    _object(diag, "diagnostics")
    info = {}
    for key in ("platform", "arch"):
        value = r.get(key)
        info[key] = None if value is None or value == "" else _text(value, key, 64)
    pid = r.get("monitor_pid")
    info["monitor_pid"] = None if pid is None else _int(pid, "monitor PID", 1)
    for key in ("packet_count", "timer_count", "timer_period_ms", "max_tick_gap_ns"):
        value = diag.get(key)
        if value is not None:
            value = _int(value, key, 1 if key == "timer_period_ms" else 0)
            if key == "max_tick_gap_ns":
                value = str(value)
        info[key] = value
    return info


def build_recording(receipt):
    """Return a bounded, JSON-serializable review of an existing bench export."""
    r = _object(receipt, "recording")
    version = r.get("format_version")
    if type(version) is not int or version != 1:
        raise ValueError("Choose an ECG evidence export with format_version 1.")
    start = _int(r.get("start_ns"), "receiver start time")
    packets, deliveries, blocks, waveform, first_replay = _packet_rows(r, start)
    complete = _coverage(r, packets)
    if complete:
        high = None
        for packet in packets:
            packet["high_water_before"] = None if high is None else str(high)
            seq = int(packet["seq"])
            high = seq if high is None else max(high, seq)
    # With incomplete history only an explicit recorded example establishes an
    # exact previous high-water mark. The first retained row is not a reset.
    representatives = _representatives(r, deliveries, packets)
    transitions = _events(r, start, deliveries)
    elapsed = _number(r.get("elapsed_ms"), "elapsed time")
    bounds = [value for value in (elapsed, packets[-1]["at_ms"] if packets else None,
              transitions[-1]["at_ms"] if transitions else None) if value is not None]
    linked = next((i for i, event in enumerate(transitions) if first_replay is not None and
                   event["state"] == "STALE DATA" and event["packet_index"] == first_replay), None)
    resolution = r.get("clock_resolution_ns")
    rate = r.get("sample_rate_hz")
    return {
        "run_id": _text(r.get("run_id"), "run ID"), "backend": _text(r.get("backend"), "backend"),
        "verdict": _choice(r.get("verdict"), ("PASS", "FAIL", "MANUAL", "RUNNING"), "verdict"),
        "start_ns": str(start), "duration_ms": max(bounds) if bounds else None,
        "duration_basis": ("recorded elapsed" if elapsed is not None else
                           "last retained observation" if bounds else "unavailable"),
        "timeout_ms": None if r.get("timeout_ms") is None else _int(r["timeout_ms"], "silence timeout", 1, 60_000),
        "clock_resolution_ns": None if resolution is None else _int(resolution, "clock resolution", 1),
        "timing_allowance_ms": _number(r.get("timing_allowance_ms"), "timing allowance"),
        "packets": packets, "transitions": transitions, "checks": _checks(r),
        "cadence": _cadence(r), "metrics": _metrics(r, start),
        "first_replay_index": first_replay, "first_replay_transition_index": linked,
        "ledger_complete": complete, "sample_blocks": blocks, "receiver": _receiver(r),
        "sample_rate_hz": None if rate is None else _int(rate, "sample rate", 1, 1_000_000),
        "waveform_available": waveform, "representative_samples": representatives,
    }
