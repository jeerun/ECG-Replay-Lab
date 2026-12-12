"""Signal source, native transport, and run evidence for ECG Replay Lab."""
from __future__ import annotations

import hashlib
import json
import math
import os
import queue
import re
import struct
import subprocess
import threading
import time
import uuid
from collections import deque
from dataclasses import dataclass
from pathlib import Path

from plans import validate_plan

ROOT = Path(__file__).resolve().parent
PERIOD_MS = 40
SAMPLES = 10
CAPACITY = 250
# An explicit test-bench acceptance allowance, not a real-time guarantee.
ALLOWANCE_MS = 200


class Bridge:
    """One persistent pipe to the host monitor or a bridge on the guest."""

    def __init__(self, timeout_ms, host=None, guest_path="/tmp/ecg-qnx", port=None, ssh_config=None, *, ssh=None):
        if ssh:
            if host or not re.fullmatch(r"/[a-zA-Z0-9_./-]+", guest_path):
                raise ValueError("Expected a configured SSH command and an absolute guest path")
            args = [*ssh, guest_path]
        elif host:
            if not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*", host):
                raise ValueError("Invalid SSH destination")
            if not re.fullmatch(r"/[a-zA-Z0-9_./-]+", guest_path):
                raise ValueError("Guest executable must be an absolute path")
            args = ["ssh", "-T"]
            if ssh_config:
                args.extend(["-F", str(ssh_config)])
            if port:
                args.extend(["-p", str(port)])
            args += ["-o", "BatchMode=yes", "-o",
                    "ConnectTimeout=5", host, guest_path]
        else:
            args = [str(ROOT / "build" / ("ecg-host.exe" if os.name == "nt" else "ecg-host"))]
        self.guest_path = guest_path
        self.section_ssh = tuple(args[:-1]) if host or ssh else ()
        self.remote = bool(self.section_ssh)
        self.proc = subprocess.Popen(args + ["--timeout-ms", str(timeout_ms)],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                     text=True, encoding="ascii", bufsize=1)
        self.replies = queue.Queue()
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        try:
            for line in self.proc.stdout:
                self.replies.put(line)
        finally:
            self.replies.put(None)

    def request(self, line):
        self.proc.stdin.write(line + "\n")
        self.proc.stdin.flush()
        try:
            reply = self.replies.get(timeout=8)
        except queue.Empty:
            raise RuntimeError("Native monitor timed out") from None
        if reply is None:
            raise RuntimeError("Native monitor connection closed")
        data = json.loads(reply)
        if "error" in data:
            raise RuntimeError(str(data["error"]))
        return data

    def close(self):
        if self.proc.poll() is None:
            try:
                self.proc.stdin.write("X\n")
                self.proc.stdin.flush()
                self.proc.wait(timeout=2)
            except (OSError, subprocess.TimeoutExpired):
                self.proc.kill()
                self.proc.wait()
        self.proc.stdin.close()
        self.proc.stdout.close()


@dataclass(frozen=True)
class Packet:
    seq: int
    samples: tuple
    original_arrival_ns: int


def waveform(seq):
    def value(index):
        phase = (index * 72 / (250 * 60)) % 1
        components = ((0.18, .033, 110), (.363, .012, -120), (.39, .012, 950),
                      (.423, .018, -195), (.65, .057, 170))
        return round(sum(height * math.exp(-.5 * ((phase - center) / width) ** 2)
                         for center, width, height in components))
    return tuple(value((seq - 1) * SAMPLES + k) for k in range(SAMPLES))


def expected_steps(plan, timeout):
    """Runner-side nominal schedule from the stimulus specification."""
    expected = []
    last_state = "WAITING"
    at = 0
    last_delivery = None
    for stage, step in enumerate(plan["steps"]):
        end = at + step["duration_ms"]
        target = {"LIVE": "LIVE", "REPLAY": "STALE DATA",
                  "DISCONNECT": "SIGNAL LOST"}[step["mode"]]
        onset = at
        observable = True
        if step["mode"] == "DISCONNECT":
            onset = last_delivery + timeout if last_delivery is not None else None
            observable = onset is not None and onset < end
        else:
            last_delivery = end - PERIOD_MS
        if observable and target != last_state:
            expected.append({"stage": stage, "state": target, "at_ms": onset})
            last_state = target
        at = end
    return expected


class Bench:
    def __init__(self, bridge, timeout_ms=500):
        self.bridge = bridge
        self.timeout = timeout_ms
        self.lock = threading.RLock()
        self.stop = threading.Event()
        self.wake = threading.Event()
        self.thread = None
        self._reset()

    def _reset(self):
        self.reply = self.bridge.request("R")
        platform = self.reply.get("platform")
        if self.bridge.remote and platform != "QNX":
            raise RuntimeError("Guest did not identify itself as a QNX monitor")
        self.backend = ("QNX " + str(self.reply.get("release", "")).strip()
                        if self.bridge.remote else "Host simulation")
        self.start_ns = self.reply["now_ns"]
        self.run_id = uuid.uuid4().hex
        self.history = deque(maxlen=CAPACITY)
        self.packets = deque(maxlen=3200)
        self.delivery_count = 0
        self.transitions = deque(maxlen=3200)
        self.stimuli = deque(maxlen=3200)
        self.intervals = {key: deque(maxlen=3200) for key in ("replay_ms", "loss_ms", "recovery_ms")}
        self.proof = {}
        self.seq = 0
        self.mode = "LIVE"
        self.plan = None
        self.origin = "Manual controls"
        self.stage = None
        self.remaining = 0
        self.running = False
        self.finished = False
        self.error = None
        self.expectations = []
        self.verdict = "MANUAL"
        self.checks = []
        self.cadence = []
        self.waveform_history = deque(maxlen=512)
        self.snapshot = ()
        self.replay_index = 0
        self.first_delivery = None
        self.deadline = time.monotonic()
        self.wake.set()

    def _relative(self, ns):
        return round((ns - self.start_ns) / 1e6, 3)

    def _mode(self, mode, window=0):
        if mode == "REPLAY":
            count = window // PERIOD_MS
            if not 0 < count <= len(self.history):
                raise ValueError("Replay needs more original live packets. Let Live warm up first.")
            self.snapshot = tuple(self.history)[-count:]
            self.replay_index = 0
        else:
            self.snapshot = ()
        self.mode = mode
        self.first_delivery = None
        self.stimuli.append({"stage": self.stage, "mode": mode, "replay_window_ms": window or None,
                             "after_monitor_ns": self.reply["now_ns"]})

    def control(self, action):
        with self.lock:
            if action == "reset":
                self._reset()
            elif action in ("live", "disconnect", "replay"):
                if self.finished:
                    if action == "replay":
                        raise ValueError("Start Live to collect new history after a completed run.")
                    self._reset()
                self._mode({"live": "LIVE", "disconnect": "DISCONNECT", "replay": "REPLAY"}[action],
                           3000 if action == "replay" else 0)
                self.stimuli[-1]["stage"] = None
                self.plan, self.stage, self.running = None, None, False
                self.expectations, self.checks = [], []
                self.origin, self.verdict = "Manual controls", "MANUAL"
            else:
                raise ValueError("Unknown control action")

    def run_plan(self, plan, origin):
        validated = validate_plan(plan)
        with self.lock:
            self._reset()
            self.plan = validated
            self.origin = origin
            self.expectations = expected_steps(validated, self.timeout)
            self.running, self.verdict = True, "RUNNING"
            self._enter_stage(0)

    def _enter_stage(self, index):
        self.stage = index
        step = self.plan["steps"][index]
        self._mode(step["mode"], step["replay_window_ms"] or 0)
        self.remaining = step["duration_ms"] // PERIOD_MS

    def _consume(self, reply, packet=None):
        old = self.reply["state"]
        for event in reply["events"]:
            state, when = event["state"], event["at_ns"]
            trigger = packet["seq"] if packet and state != "SIGNAL LOST" else None
            self.transitions.append({"state": state, "at_ms": self._relative(when), "at_ns": when,
                                     "trigger_seq": trigger,
                                     "trigger_arrival_ns": packet["arrival_ns"] if trigger is not None else None})
            if state == "SIGNAL LOST":
                # A timer event can precede the first packet after a silent interval.
                self._metric("loss_ms", self.reply["last_arrival_ns"], when)
            elif state == "STALE DATA" and packet and self.mode == "REPLAY":
                self._metric("replay_ms", self.first_delivery["arrival_ns"], when)
                self.proof["replay"] = dict(self.first_delivery, high_water=reply["high_water"])
            elif state == "LIVE" and old in ("STALE DATA", "SIGNAL LOST") and packet and self.mode == "LIVE":
                self._metric("recovery_ms", self.first_delivery["arrival_ns"], when)
                self.proof["recovery"] = dict(self.first_delivery, previous_high_water=self.first_delivery["high_water_before"])
            old = state
        feature = reply.get("waveform") or {}
        previous = self.reply.get("waveform") or {}
        if (packet and reply["state"] == "LIVE" and feature.get("rr_ms") is not None
                and feature.get("count") != previous.get("count")):
            self.waveform_history.append({"seq": packet["seq"], "at_ms": packet["at_ms"],
                                          "rr_ms": feature["rr_ms"]})
        self.reply = reply

    def _metric(self, name, start, end):
        if start is not None and end >= start:
            self.intervals[name].append({"from_ns": start, "to_ns": end, "ms": (end - start) / 1e6})

    def tick(self):
        if self.finished:
            return
        if self.running and self.remaining == 0:
            if self.stage + 1 == len(self.plan["steps"]):
                self._consume(self.bridge.request("Q"))
                self.running, self.finished = False, True
                self._assess()
                return
            self._enter_stage(self.stage + 1)
        if self.mode == "DISCONNECT":
            self._consume(self.bridge.request("Q"))
        else:
            source = None
            if self.mode == "LIVE":
                self.seq += 1
                seq, samples = self.seq, waveform(self.seq)
            else:
                source = self.snapshot[self.replay_index % len(self.snapshot)]
                self.replay_index += 1
                seq, samples = source.seq, source.samples
            before = self.reply["high_water"]
            reply = self.bridge.request("P " + str(seq) + " " + " ".join(map(str, samples)))
            arrival = reply["last_arrival_ns"]
            original = source.original_arrival_ns if source else arrival
            if source is None:
                self.history.append(Packet(seq, samples, arrival))
            packet = {"seq": seq, "samples": samples, "at_ms": self._relative(arrival),
                      "arrival_ns": arrival, "mode": self.mode, "stage": self.stage,
                      "high_water_before": before, "original_arrival_ns": original,
                      "original_at_ms": self._relative(original)}
            self.packets.append(packet)
            self.delivery_count += 1
            if self.first_delivery is None:
                self.first_delivery = packet
            self._consume(reply, packet)
        if self.running:
            self.remaining -= 1

    def _assess(self):
        actual = list(self.transitions)
        self.checks = []
        def check(name, passed):
            self.checks.append({"check": name, "passed": bool(passed)})
        check("Observed transition sequence matches scenario",
              [e["state"] for e in actual] == [e["state"] for e in self.expectations])
        for expected, seen in zip(self.expectations, actual):
            stage = expected["stage"]
            state = expected["state"]
            if state == "SIGNAL LOST":
                previous = next((p for p in reversed(self.packets)
                                 if p["arrival_ns"] <= seen["at_ns"]), None)
                ok = previous is not None and self.timeout <= (seen["at_ns"] - previous["arrival_ns"]) / 1e6 <= self.timeout + ALLOWANCE_MS
            else:
                first = next((p for p in self.packets if p["stage"] == stage), None)
                ok = (first is not None and seen.get("trigger_arrival_ns") == first["arrival_ns"] and
                      0 <= (seen["at_ns"] - first["arrival_ns"]) / 1e6 <= ALLOWANCE_MS)
            check(f"Stage {stage + 1} {state} within receiver timing policy", seen["state"] == state and ok)
        # Check traffic independently of the verdicts from the native monitor.
        originals = {}
        for p in self.packets:
            if p["mode"] == "LIVE":
                originals[p["seq"]] = p
        for i, step in enumerate(self.plan["steps"]):
            traffic = [p for p in self.packets if p["stage"] == i]
            count = 0 if step["mode"] == "DISCONNECT" else step["duration_ms"] // PERIOD_MS
            check(f"Stage {i + 1} delivered {count} packets", len(traffic) == count)
            gaps = [(b["arrival_ns"] - a["arrival_ns"]) / 1e6 for a, b in zip(traffic, traffic[1:])]
            if gaps:
                mean_gap = sum(gaps) / len(gaps)
                self.cadence.append({"stage": i, "intervals": len(gaps), "mean_ms": mean_gap,
                                     "min_ms": min(gaps), "max_ms": max(gaps)})
                if count >= 25:
                    check(f"Stage {i + 1} received data at the planned cadence",
                          .85 * PERIOD_MS <= mean_gap <= 1.15 * PERIOD_MS and max(gaps) <= ALLOWANCE_MS)
            if step["mode"] == "REPLAY":
                history = [p for p in originals.values() if p["stage"] < i]
                tail = history[-(step["replay_window_ms"] // PERIOD_MS):]
                check(f"Stage {i + 1} cycled the original acquisition window",
                      len(tail) == step["replay_window_ms"] // PERIOD_MS and
                      all(p["seq"] == tail[j % len(tail)]["seq"] and
                          p["samples"] == tail[j % len(tail)]["samples"] and
                          p["arrival_ns"] > tail[j % len(tail)]["arrival_ns"]
                          for j, p in enumerate(traffic)))
        self.verdict = "PASS" if all(c["passed"] for c in self.checks) else "FAIL"

    def start(self):
        def work():
            while not self.stop.is_set():
                with self.lock:
                    try:
                        now = time.monotonic()
                        if now >= self.deadline and not self.finished and not self.error:
                            self.tick()
                            self.deadline += PERIOD_MS / 1000
                            if self.deadline <= time.monotonic():
                                self.deadline = time.monotonic() + PERIOD_MS / 1000
                    except Exception as exc:
                        self.error = str(exc)
                        self.running, self.finished, self.verdict = False, True, "FAIL"
                    delay = .25 if self.finished else max(0, self.deadline - time.monotonic())
                    self.wake.clear()
                self.wake.wait(delay)
        self.thread = threading.Thread(target=work, daemon=True)
        self.thread.start()

    def close(self):
        self.stop.set()
        self.wake.set()
        if self.thread:
            self.thread.join()
        self.bridge.close()

    def view(self, export=False):
        with self.lock:
            r = self.reply
            data = {k: r[k] for k in ("state", "high_water", "last_arrival_ns", "last_advance_ns")}
            data.update(run_id=self.run_id, mode=self.mode, backend=self.backend, origin=self.origin,
                        elapsed_ms=self._relative(r["now_ns"]), timeout_ms=self.timeout,
                        clock_resolution_ns=r.get("clock_resolution_ns"), monitor_pid=r.get("monitor_pid"),
                        platform=r.get("platform"), diagnostics=r.get("diagnostics"),
                        waveform=r.get("waveform"), waveform_history=list(self.waveform_history),
                        history_ms=len(self.history) * PERIOD_MS,
                        replay_ready=len(self.history) >= 75 and not self.finished, plan=self.plan,
                        packets=list(self.packets)[-300:], transitions=list(self.transitions),
                        stage_index=self.stage, running=self.running, expectations=self.expectations,
                        verdict=self.verdict, error=self.error,
                        metric_counts={k:len(v) for k,v in self.intervals.items()},
                        metrics={k: v[-1]["ms"] if v else None for k,v in self.intervals.items()})
            if not export:
                return data
            # Capture the run atomically. Pack immutable sample tuples outside the receive lock.
            packets = list(self.packets)
            data.pop("packets")
            data.update(format_version=1, clock="receiver monotonic nanoseconds", start_ns=self.start_ns,
                        platform=r.get("platform"), release=r.get("release"), arch=r.get("arch"),
                        packet_period_ms=PERIOD_MS, sample_rate_hz=250, timing_allowance_ms=ALLOWANCE_MS,
                        stimuli=list(self.stimuli), checks=list(self.checks), cadence=list(self.cadence),
                        examples={k: dict(v, samples=list(v["samples"])) for k, v in self.proof.items()},
                        metric_samples={k:list(v) for k,v in self.intervals.items()},
                        ledger_columns=["stage","input","source_seq","arrival_ns","sample_sha256_64"],
                        deliveries_total=self.delivery_count, ledger_capacity=self.packets.maxlen,
                        ledger_complete=len(packets) == self.delivery_count)
        block_lookup, sample_blocks, digests, indices, ledger = {}, [], [], [], []
        for packet in packets:
            samples = packet["samples"]
            index = block_lookup.get(samples)
            if index is None:
                index = len(sample_blocks)
                block_lookup[samples] = index
                sample_blocks.append(list(samples))
                digests.append(hashlib.sha256(struct.pack("<10h", *samples)).hexdigest()[:16])
            indices.append(index)
            ledger.append([packet["stage"], packet["mode"], packet["seq"], packet["arrival_ns"], digests[index]])
        data.update(ledger=ledger, sample_blocks=sample_blocks, sample_block_indices=indices)
        return data
