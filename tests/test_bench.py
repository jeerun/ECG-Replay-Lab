"""Fixed receiver transcripts test the runner and its evidence oracle independently."""

import hashlib
import json
import struct
import unittest
from collections import deque
from dataclasses import replace

from bench import Bench


FIXTURE = {
    "steps": [
        {"mode": "LIVE", "duration_ms": 120, "replay_window_ms": None},
        {"mode": "REPLAY", "duration_ms": 160, "replay_window_ms": 80},
        {"mode": "DISCONNECT", "duration_ms": 120, "replay_window_ms": None},
        {"mode": "LIVE", "duration_ms": 80, "replay_window_ms": None},
    ]
}

# Clock ticks are 40 ms apart; a scripted observation takes 0.25 ms.
# This is a transcript of the short fixture above, not a second monitor.
OBSERVATIONS = {0: "LIVE", 3: "STALE DATA", 8: "SIGNAL LOST", 10: "LIVE"}


class Transcript:
    remote = False

    def __init__(self, observations, clock_ms=None):
        self.observations = observations
        self.clock_ms = clock_ms
        self.base = 9_000_000_000

    def request(self, command):
        if command == "R":
            self.base += 10_000_000_000
            self.tick = 0
            self.state = "WAITING"
            self.commands = []
            self.high = self.arrival = self.advance = None
            return self.response(self.base, [])
        self.commands.append(command.split())
        offset_ms = self.clock_ms[self.tick] if self.clock_ms is not None else self.tick * 40
        when = self.base + offset_ms * 1_000_000
        if command.startswith("P "):
            seq = int(self.commands[-1][1])
            self.arrival = when
            if self.high is None or seq > self.high:
                self.high, self.advance = seq, when
        event = self.observations.get(self.tick)
        self.tick += 1
        if event:
            self.state = event
        return self.response(when + 250_000, [{"state": event, "at_ns": when + 250_000}] if event else [])

    def response(self, now, events):
        return {"now_ns": now, "state": self.state, "high_water": self.high,
                "last_arrival_ns": self.arrival, "last_advance_ns": self.advance,
                "events": events}


def finish(bench):
    for _ in range(80):
        if bench.finished:
            return bench.view(export=True)
        bench.tick()
    raise AssertionError("Fixture did not finish within 80 ticks")


class RunnerEvidenceTests(unittest.TestCase):
    def run_fixture(self, observations, plan=FIXTURE, clock_ms=None):
        transport = Transcript(observations, clock_ms)
        bench = Bench(transport, timeout_ms=80)
        bench.run_plan(plan, "Regression fixture")
        return finish(bench), transport.commands

    def test_actual_stimulus_and_receiver_intervals(self):
        saved, commands = self.run_fixture(OBSERVATIONS)
        self.assertEqual(saved["verdict"], "PASS", saved["checks"])
        self.assertEqual([c[0] for c in commands], list("PPPPPPPQQQPPQ"))
        packets = [c for c in commands if c[0] == "P"]
        self.assertEqual([int(c[1]) for c in packets], [1, 2, 3, 2, 3, 2, 3, 4, 5])
        self.assertTrue(all(len(c) == 12 for c in packets))  # seq and ten sample values
        self.assertEqual(packets[1:3] * 2, packets[3:7])
        self.assertEqual([p["at_ms"] for p in saved["expectations"]], [0, 120, 320, 400])
        self.assertEqual([t["at_ms"] for t in saved["transitions"]], [0.25, 120.25, 320.25, 400.25])
        self.assertEqual(saved["metrics"], {"replay_ms": 0.25, "loss_ms": 80.25, "recovery_ms": 0.25})
        self.assertEqual({k: len(v) for k, v in saved["metric_samples"].items()},
                         {"replay_ms": 1, "loss_ms": 1, "recovery_ms": 1})

    def test_export_preserves_received_payloads_through_replay_and_ring_eviction(self):
        bench = Bench(Transcript(OBSERVATIONS), timeout_ms=80)
        bench.run_plan(FIXTURE, "Packet capture fixture")
        bench.packets = deque(maxlen=4)
        for _ in range(4):
            bench.tick()
        first = bench.view(export=True)
        self.assertTrue(first["ledger_complete"])
        self.assertEqual(first["sample_block_indices"], [0, 1, 2, 1])
        self.assertEqual(first["deliveries_total"], 4)
        bench.tick()
        second = bench.view(export=True)
        self.assertFalse(second["ledger_complete"])
        self.assertEqual(second["deliveries_total"], 5)
        self.assertEqual(second["sample_block_indices"], [0, 1, 0, 1])
        for recording, commands in ((first, bench.bridge.commands[:4]), (second, bench.bridge.commands[1:5])):
            for row, index, command in zip(recording["ledger"], recording["sample_block_indices"], commands, strict=True):
                values = recording["sample_blocks"][index]
                self.assertEqual(values, list(map(int, command[2:])))
                self.assertEqual(row[4], hashlib.sha256(struct.pack("<10h", *values)).hexdigest()[:16])

    def test_missing_stale_event_fails_and_latency_stays_missing(self):
        missing = {k: v for k, v in OBSERVATIONS.items() if v != "STALE DATA"}
        evidence, _ = self.run_fixture(missing)
        self.assertEqual(evidence["verdict"], "FAIL")
        self.assertIsNone(evidence["metrics"]["replay_ms"])
        self.assertEqual(evidence["metric_samples"]["replay_ms"], [])

    def test_second_identical_replay_packet_cannot_pass_for_the_first(self):
        one_packet_window = json.loads(json.dumps(FIXTURE))
        one_packet_window["steps"][1]["replay_window_ms"] = 40
        second_packet = dict(OBSERVATIONS)
        second_packet[4] = second_packet.pop(3)
        evidence, _ = self.run_fixture(second_packet, one_packet_window)
        self.assertEqual(evidence["metrics"]["replay_ms"], 40.25)
        self.assertEqual(evidence["verdict"], "FAIL")

    def test_loss_before_silence_threshold_fails(self):
        early = dict(OBSERVATIONS)
        early[7] = early.pop(8)
        evidence, _ = self.run_fixture(early)
        self.assertEqual(evidence["metrics"]["loss_ms"], 40.25)
        self.assertEqual(evidence["verdict"], "FAIL")

    def test_replay_cadence_includes_average_and_worst_interval(self):
        plan = {"steps": [
            {"mode": "LIVE", "duration_ms": 1000, "replay_window_ms": None},
            {"mode": "REPLAY", "duration_ms": 1000, "replay_window_ms": 80},
        ]}
        for intervals, verdict in (
            ([40] * 24, "PASS"),
            ([10] * 24, "FAIL"),  # Replay burst with intact packet IDs and payloads.
            ([240] + [31] * 23, "FAIL"),  # Mean 39.7 ms masks a long delivery gap.
        ):
            with self.subTest(intervals=intervals):
                clock_ms = list(range(0, 1001, 40))
                for gap in intervals + [40]:
                    clock_ms.append(clock_ms[-1] + gap)
                evidence, _ = self.run_fixture({0: "LIVE", 25: "STALE DATA"}, plan, clock_ms)
                self.assertEqual(evidence["verdict"], verdict, evidence["checks"])

    def test_original_sequence_with_altered_samples_fails(self):
        bench = Bench(Transcript(OBSERVATIONS), timeout_ms=80)
        bench.run_plan(FIXTURE, "Corrupt replay source")
        for _ in range(4):
            bench.tick()
        # Corrupt the next replay payload while preserving its acquisition identity.
        first, second = bench.snapshot
        bench.snapshot = (first, replace(second, samples=(123,) * 10))
        evidence = finish(bench)
        self.assertEqual(evidence["verdict"], "FAIL")
        originals = [r for r in evidence["ledger"] if r[1:3] == ["LIVE", 3]]
        replays = [r for r in evidence["ledger"] if r[1:3] == ["REPLAY", 3]]
        self.assertEqual(len(originals), 1)
        self.assertTrue(all(row[4] != originals[0][4] for row in replays))

    def test_reset_drops_previous_history_and_evidence(self):
        bench = Bench(Transcript({0: "LIVE"}))
        for _ in range(74):
            bench.tick()
        with self.assertRaises(ValueError):
            bench.control("replay")
        self.assertFalse(bench.view()["replay_ready"])
        bench.tick()
        self.assertTrue(bench.view()["replay_ready"])
        bench.control("replay")
        for _ in range(78):
            bench.tick()
        before = bench.view(export=True)
        self.assertEqual(before["history_ms"], 3000)
        self.assertEqual(before["high_water"], 75)
        self.assertEqual(before["ledger"][-1][2], 3)

        bench.control("reset")
        cleared = bench.view(export=True)
        self.assertNotEqual(cleared["run_id"], before["run_id"])
        self.assertEqual((cleared["state"], cleared["history_ms"]), ("WAITING", 0))
        self.assertIsNone(cleared["last_arrival_ns"])
        self.assertEqual(cleared["ledger"], [])
        self.assertEqual(cleared["transitions"], [])
        self.assertTrue(all(value is None for value in cleared["metrics"].values()))
        with self.assertRaises(ValueError):
            bench.control("replay")
        bench.tick()
        self.assertEqual(bench.view(export=True)["ledger"][0][2], 1)
