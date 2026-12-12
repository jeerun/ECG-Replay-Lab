"""Rebuild the timeout atlas using the production C monitor and a recorded QNX event tape."""
import argparse
from dataclasses import dataclass
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from tempfile import NamedTemporaryFile

from plans import PACKET_MS, validate_plan
from recorder import STATES, U64, build_recording


ROOT = Path(__file__).resolve().parent
EVIDENCE = ROOT / "evidence"
BINARY = ROOT / "build" / ("ecg-policy-replay.exe" if os.name == "nt" else "ecg-policy-replay")
LOW, HIGH = 80, 1600
TRACE_SCHEMA = "ecg-replay-lab/qnx-policy-trace/v1"
ATLAS_SCHEMA = "ecg-replay-lab/policy-atlas/v1"
MAX_EVENTS = 65536


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique_keys(pairs):
    obj = {}
    for key, value in pairs:
        require(key not in obj, f"Duplicate JSON key {key}.")
        obj[key] = value
    return obj


def read_source(path):
    with Path(path).open("rb") as stream:
        data = stream.read(16 * 1024 * 1024 + 1)
    require(len(data) <= 16 * 1024 * 1024, "Evidence exceeds the 16 MiB limit.")
    value = json.loads(data, object_pairs_hook=unique_keys, parse_constant=bad_number)
    require(isinstance(value, dict), "Evidence must be a JSON object.")
    return value, sha256(data).hexdigest()


def bad_number(value):
    raise ValueError(f"Invalid JSON number {value}.")


def decimal(value):
    require(isinstance(value, str) and re.fullmatch(r"0|[1-9][0-9]{0,19}", value),
            "Trace timestamps and sequences must be canonical unsigned decimal strings.")
    n = int(value)
    require(n <= U64, "Trace integer exceeds uint64.")
    return n


def count(value, label, minimum=1):
    require(type(value) is int and minimum <= value <= MAX_EVENTS, f"Invalid {label}.")
    return value


@dataclass
class Inputs:
    receipt: dict
    recording: dict
    trace: dict
    sources: dict
    native_input: bytes
    packet_indices: list
    event_for_packet: list
    stages: list
    windows: list
    native_args = (str(LOW), str(HIGH))


def input_stages(receipt, recording, event_for_packet, end):
    start = receipt["start_ns"]
    plan = validate_plan(receipt.get("plan"))["steps"]
    stimuli = receipt.get("stimuli")
    require(isinstance(stimuli, list) and len(stimuli) == len(plan), "Incomplete stage markers.")
    starts = []
    for index, (step, marker) in enumerate(zip(plan, stimuli)):
        require(isinstance(marker, dict) and type(marker.get("stage")) is int and
                marker["stage"] == index and marker.get("mode") == step["mode"] and
                marker.get("replay_window_ms") == step["replay_window_ms"], "Stage marker differs from plan.")
        at = marker.get("after_monitor_ns")
        require(type(at) is int and (starts[-1] if starts else start) <= at <= end,
                "Stage marker outside recording or out of order.")
        starts.append(at)
    packets = recording["packets"]
    ends = starts[1:] + [end]
    stages, windows = [], []
    cursor = 0
    for i, step in enumerate(plan):
        mode, duration = step["mode"], step["duration_ms"]
        stages.append({"stage": i, "mode": mode, "planned_duration_ms": duration,
                       "start_ms": (starts[i] - start) / 1e6, "end_ms": (ends[i] - start) / 1e6})
        if mode == "DISCONNECT":
            require(0 < cursor < len(packets) and 0 < i < len(plan) - 1 and
                    packets[cursor - 1]["stage"] == i - 1 and packets[cursor]["stage"] == i + 1,
                    "A silence window needs immediately adjacent data stages and both packet endpoints.")
            left, right = packets[cursor - 1], packets[cursor]
            windows.append({"stage": i, "planned_duration_ms": duration,
                            "last_packet_index": cursor - 1, "next_packet_index": cursor,
                            "last_event_index": event_for_packet[cursor - 1], "next_event_index": event_for_packet[cursor],
                            "last_arrival_ns": left["arrival_ns"], "next_arrival_ns": right["arrival_ns"],
                            "start_ms": left["at_ms"], "end_ms": right["at_ms"],
                            "gap_ms": (int(right["arrival_ns"]) - int(left["arrival_ns"])) / 1e6})
        else:
            deliveries = duration // PACKET_MS
            chunk = packets[cursor:cursor + deliveries]
            require(len(chunk) == deliveries and all(p["mode"] == mode and p["stage"] == i and
                    starts[i] <= int(p["arrival_ns"]) <= ends[i] for p in chunk),
                    "Packet coverage or stage identity differs from the completed plan.")
            cursor += deliveries
    require(cursor == len(packets), "Unassigned ledger packets.")
    require(len(windows) == 2 and windows[0]["planned_duration_ms"] < windows[1]["planned_duration_ms"],
            "Policy Lab needs a short silence followed by a longer silence.")
    for window, name in zip(windows, ("short", "long")):
        window.update(id=name, label=name.capitalize() + " silence")
    return stages, windows


def load_inputs(receipt_path, trace_path):
    receipt, receipt_hash = read_source(receipt_path)
    trace, trace_hash = read_source(trace_path)
    require(trace.get("schema") == TRACE_SCHEMA and trace.get("complete") is True and
            trace.get("overflow") is False, "Incomplete, overflowed, or unsupported trace.")
    require(trace.get("receipt_sha256") == receipt_hash, "Trace and receipt SHA-256 do not match.")
    recording = build_recording(receipt)
    require(receipt.get("platform") == "QNX" and recording["backend"].startswith("QNX ") and
            trace.get("run_id") == recording["run_id"], "A paired QNX trace and receipt are required.")
    require(receipt.get("running") is False and recording["verdict"] in ("PASS", "FAIL") and
            receipt.get("ledger_complete") is True and recording["ledger_complete"] and
            recording["waveform_available"], "Need a completed receipt with all packets and samples.")
    require(recording["timeout_ms"] is not None and LOW <= recording["timeout_ms"] <= HIGH,
            "Observed timeout outside sweep.")
    require(recording["clock_resolution_ns"] is not None and recording["receiver"]["timer_period_ms"],
            "Receiver resolution and timer period are required.")
    for key in ("platform", "release", "arch", "monitor_pid", "clock_resolution_ns"):
        expected = receipt.get(key)
        require(expected is not None and type(trace.get(key)) is type(expected) and trace[key] == expected,
                f"Receiver provenance differs for {key}.")
    binary_hash = trace.get("local_binary_sha256")
    require(isinstance(binary_hash, str) and re.fullmatch("[0-9a-f]{64}", binary_hash) and
            binary_hash == trace.get("guest_binary_sha256"), "Trace binary provenance hashes differ or are missing.")
    require(type(trace.get("timer_period_ms")) is int and trace["timer_period_ms"] == recording["receiver"]["timer_period_ms"],
            "Trace timer period differs from the receipt.")
    start, end = decimal(trace.get("start_ns")), decimal(trace.get("end_ns"))
    require(start == receipt["start_ns"] and start < end, "Trace and receipt clock bounds disagree.")
    require(receipt.get("elapsed_ms") == round((end - start) / 1e6, 3),
            "Trace final query time differs from receiver elapsed time.")
    packets, blocks = recording["packets"], recording["sample_blocks"]
    pcount = count(trace.get("packet_count"), "packet count")
    tcount = count(trace.get("timer_count"), "timer count")
    diagnostics = receipt["diagnostics"]
    require(pcount == len(packets) == diagnostics.get("packet_count") and tcount == diagnostics.get("timer_count"),
            "Tape counts differ from native receiver diagnostics.")
    events = trace.get("events")
    require(isinstance(events, list) and len(events) == pcount + tcount <= MAX_EVENTS,
            "Tape length differs from packet and timer counts or exceeds limit.")
    require(count(trace.get("capacity"), "tape capacity") >= len(events), "Tape exceeds declared capacity.")
    lines, packet_indices, event_for_packet, ticks = [], [], [], []
    previous = start
    for i, row in enumerate(events):
        require(isinstance(row, list) and row and ((row[0] == "T" and len(row) == 2) or
                (row[0] == "P" and len(row) == 4)), f"Invalid receiver event {i}.")
        at = decimal(row[1])
        require(previous <= at <= end, f"Receiver event {i} is out of order or outside the capture.")
        previous = at
        if row[0] == "T":
            lines.append(f"T {at}")
            packet_indices.append(None)
            ticks.append(at)
        else:
            seq, decision = decimal(row[2]), decimal(row[3])
            k = len(event_for_packet)
            require(k < len(packets) and packets[k]["arrival_ns"] == str(at) and packets[k]["seq"] == str(seq),
                    f"Tape packet {k} differs from the receipt ledger.")
            require(at <= decision <= end, f"Packet {k} decision outside arrival/capture bounds.")
            sample_text = " ".join(map(str, blocks[packets[k]["block_index"]]))
            lines.append(f"P {at} {decision} {seq} {sample_text}")
            previous = decision
            event_for_packet.append(i)
            packet_indices.append(k)
    require(len(event_for_packet) == pcount and len(ticks) == tcount, "Event kind counts differ.")
    max_gap = max((b - a for a, b in zip(ticks, ticks[1:])), default=0)
    require(type(diagnostics.get("last_tick_ns")) is int and diagnostics["last_tick_ns"] == ticks[-1] and
            diagnostics.get("max_tick_gap_ns") == max_gap, "Timer tape differs from native clock diagnostics.")
    stages, windows = input_stages(receipt, recording, event_for_packet, end)
    return Inputs(receipt, recording, trace, {"receipt_sha256": receipt_hash, "trace_sha256": trace_hash},
                  ("\n".join(lines) + "\n").encode("ascii"), packet_indices, event_for_packet, stages, windows)


def compile_replay(output_dir=None):
    directory = Path(output_dir).resolve() if output_dir is not None else BINARY.parent
    subprocess.run([sys.executable, str(ROOT / "native/build.py"), "policy-replay", "--output-dir", str(directory)],
                   cwd=ROOT, check=True)
    return directory / BINARY.name


def generate_atlas(inputs, binary):
    output = subprocess.run([str(binary), *inputs.native_args], input=inputs.native_input,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=90)
    require(output.returncode == 0, "Native replay failed: " + output.stderr.decode(errors="replace").strip())
    return atlas_from_output(inputs, output.stdout)


def atlas_from_output(inputs, output):
    trace, recording = inputs.trace, inputs.recording
    packet_count, tick_count, start = trace["packet_count"], trace["timer_count"], int(trace["start_ns"])
    vectors = {ms: [] for ms in range(LOW, HIGH + 1)}
    completed, dictionary, transitions = set(), {}, []
    for line in output.decode("ascii").splitlines():
        fields = line.split()
        require(len(fields) in (4, 5), "Malformed native replay output.")
        kind, ms = fields[0], int(fields[1])
        require(ms in vectors and ms not in completed, "Unexpected or duplicate native timeout result.")
        if kind == "C":
            require(len(fields) == 4 and list(map(int, fields[2:])) == [packet_count, tick_count],
                    "Native replay did not consume the entire tape.")
            completed.add(ms)
        else:
            require(kind == "E" and len(fields) == 5, "Unexpected native output record.")
            i, state, at = map(int, fields[2:])
            require(0 <= i < len(inputs.packet_indices) and 0 < state < len(STATES), "Invalid native transition.")
            packet_index = inputs.packet_indices[i]
            row = trace["events"][i]
            require((packet_index is None) == (STATES[state] == "SIGNAL LOST") and
                    at == int(row[1] if packet_index is None else row[3]), "Transition clock differs from event.")
            v = vectors[ms]
            require(not v or i > transitions[v[-1]]["event_index"], "Out-of-order native transition.")
            key = i, state, at
            if key not in dictionary:
                dictionary[key] = len(transitions)
                transitions.append({"state": STATES[state], "at_ns": str(at), "at_ms": (at - start) / 1e6,
                                    "event_index": i, "packet_index": packet_index})
            v.append(dictionary[key])
    require(len(completed) == HIGH - LOW + 1, "Native replay omitted a timeout.")
    baseline = recording["timeout_ms"]
    observed = vectors[baseline]
    keys = ("state", "at_ns", "packet_index")
    expected = [tuple(t[k] for k in keys) for t in recording["transitions"]]
    actual = [tuple(transitions[j][k] for k in keys) for j in observed]
    require(expected and expected == actual and inputs.receipt.get("state") == actual[-1][0],
            "Baseline replay disagrees with observed QNX transitions, timestamps, triggers, or final state.")
    audit = [{k: transitions[j][k] for k in ("state", "at_ns", "event_index")} for j in observed]
    require(canonical(trace.get("transition_audit")) == canonical(audit),
            "Native baseline disagrees with the capture's indexed transition audit.")
    ranges = []
    for ms, vector in vectors.items():
        if ranges and ranges[-1]["vector"] == vector:
            ranges[-1]["max_ms"] = ms
        else:
            ranges.append({"min_ms": ms, "max_ms": ms, "vector": vector})
    return {"schema": ATLAS_SCHEMA, "run_id": recording["run_id"], "backend": recording["backend"],
            "platform": inputs.receipt["platform"], "clock_resolution_ns": str(recording["clock_resolution_ns"]),
            "timer_period_ms": recording["receiver"]["timer_period_ms"],
            "start_ns": trace["start_ns"], "end_ns": trace["end_ns"],
            "baseline_timeout_ms": baseline, "min_timeout_ms": LOW, "max_timeout_ms": HIGH,
            "packet_count": packet_count, "timer_count": tick_count, "baseline_verified": True,
            "sources": inputs.sources, "inputs": inputs.stages, "windows": inputs.windows,
            "transitions": transitions, "observed": observed, "ranges": ranges}


def canonical(obj):
    return json.dumps(obj, allow_nan=False, ensure_ascii=True, sort_keys=True, separators=(",", ":"))


def verify_atlas(path, regenerated):
    saved, _ = read_source(path)
    require(canonical(saved) == canonical(regenerated), "Atlas differs from the complete native regeneration.")


def save_atlas(path, atlas):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp_path = None
    try:
        with NamedTemporaryFile(dir=path.parent, delete=False) as temp:
            temp_path = Path(temp.name)
            temp.write((canonical(atlas) + "\n").encode("ascii"))
        os.replace(temp_path, path)
    finally:
        if temp_path:
            temp_path.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("compile", help="Build the native replay executable with the host C11 compiler.")
    for action in ("generate", "verify"):
        command = commands.add_parser(action)
        for key in ("receipt", "trace", "atlas"):
            command.add_argument("--" + key, type=Path, default=EVIDENCE / f"qnx-policy-{key}.json")
    args = parser.parse_args()
    if args.command == "compile":
        compile_replay()
        return
    require(args.atlas.resolve() not in {args.receipt.resolve(), args.trace.resolve()},
            "The output atlas must be separate from its two source recordings.")
    inputs = load_inputs(args.receipt, args.trace)
    atlas = generate_atlas(inputs, compile_replay())
    if args.command == "verify":
        verify_atlas(args.atlas, atlas)
    else:
        save_atlas(args.atlas, atlas)
    print(f"{args.command}: {atlas['run_id']}, {atlas['packet_count']} packets, {atlas['timer_count']} ticks; "
          f"exact baseline and {HIGH - LOW + 1} native timeouts in {len(atlas['ranges'])} ranges.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.SubprocessError, RecursionError) as error:
        sys.exit(str(error))
