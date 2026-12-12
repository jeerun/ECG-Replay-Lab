"""Exercise production C with an exact boundary, a missing pulse, and clocks above 2**53."""
from hashlib import sha256
import json
from pathlib import Path
import struct
import subprocess
import tempfile
import unittest

import policy_lab as lab


def synthetic_pair():
    base = 2**54 + 1337
    ms = 1_000_000
    samples = list(range(10))
    digest = sha256(struct.pack("<10h", *samples)).hexdigest()[:16]
    steps = [("LIVE", 40), ("REPLAY", 40), ("DISCONNECT", 80),
             ("LIVE", 40), ("DISCONNECT", 160), ("LIVE", 40)]
    plan = [{"mode": mode, "duration_ms": duration, "replay_window_ms": 40 if mode == "REPLAY" else None}
            for mode, duration in steps]
    ledger = [[stage, steps[stage][0], seq, base + time * ms, digest]
              for stage, seq, time in [(0, 1, 1), (1, 1, 41), (3, 2, 160), (5, 3, 400)]]
    ticks = [base + 2 * ms, base + 121 * ms - 1, base + 121 * ms, base + 240 * ms, base + 330 * ms]
    events = [["P", str(arrival), str(seq), str(arrival + 3)] for _, _, seq, arrival, _ in ledger]
    events += [["T", str(tick)] for tick in ticks]
    events.sort(key=lambda e: int(e[1]))
    transitions = [{"state": state, "at_ns": row[3] + 3, "trigger_seq": row[2], "trigger_arrival_ns": row[3]}
                   for state, row in zip(("LIVE", "STALE DATA", "LIVE"), ledger)]
    receipt = {
        "format_version": 1, "run_id": "synthetic-policy-test", "backend": "QNX synthetic fixture",
        "platform": "QNX", "arch": "test", "release": "8.test", "monitor_pid": 1234,
        "clock_resolution_ns": 1, "state": "LIVE", "running": False, "verdict": "PASS",
        "start_ns": base, "elapsed_ms": 402.0, "timeout_ms": 500, "ledger_complete": True,
        "diagnostics": {"timer_count": 5, "packet_count": 4, "last_tick_ns": ticks[-1],
                        "max_tick_gap_ns": max(b - a for a, b in zip(ticks, ticks[1:])), "timer_period_ms": 10},
        "ledger": ledger, "sample_blocks": [samples], "sample_block_indices": [0] * 4, "transitions": transitions,
        "plan": {"steps": plan}, "stimuli": [
            {"stage": i, "mode": step["mode"], "replay_window_ms": step["replay_window_ms"],
             "after_monitor_ns": base + mark * ms} for i, (step, mark) in enumerate(zip(plan, (0, 20, 60, 145, 170, 390)))]
    }
    trace = {"schema": lab.TRACE_SCHEMA, "complete": True, "overflow": False, "packet_count": 4,
             "timer_count": 5, "start_ns": str(base), "end_ns": str(base + 402 * ms),
             "run_id": receipt["run_id"], "events": events, "capacity": 16384,
             "platform": "QNX", "arch": "test", "release": "8.test", "monitor_pid": 1234,
             "timer_period_ms": 10, "clock_resolution_ns": 1,
             "local_binary_sha256": "a" * 64, "guest_binary_sha256": "a" * 64}
    by_time = {row[3]: i for i, row in enumerate(events) if row[0] == "P"}
    trace["transition_audit"] = [{"state": t["state"], "at_ns": str(t["at_ns"]),
                                  "event_index": by_time[str(t["at_ns"])]} for t in transitions]
    return receipt, trace


class PolicyLabTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        build_dir = tempfile.TemporaryDirectory()
        cls.addClassCleanup(build_dir.cleanup)
        cls.binary = lab.compile_replay(build_dir.name)

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        directory = Path(self.dir.name)
        self.receipt_path = directory / "receipt.json"
        self.trace_path = directory / "trace.json"
        self.atlas_path = directory / "atlas.json"
        self.receipt, self.trace = synthetic_pair()

    def write_pair(self):
        self.receipt_path.write_bytes(json.dumps(self.receipt).encode())
        self.trace["receipt_sha256"] = sha256(self.receipt_path.read_bytes()).hexdigest()
        self.trace_path.write_bytes(json.dumps(self.trace).encode())

    def inputs(self):
        self.write_pair()
        return lab.load_inputs(self.receipt_path, self.trace_path)

    def test_exact_threshold_clock_and_full_coverage(self):
        atlas = lab.generate_atlas(self.inputs(), self.binary)
        t = atlas["transitions"]
        policies = {ms: [t[j] for j in part["vector"]] for part in atlas["ranges"]
                    for ms in range(part["min_ms"], part["max_ms"] + 1)}
        self.assertEqual(list(policies), list(range(80, 1601)))
        self.assertEqual([e["state"] for e in policies[500]], ["LIVE", "STALE DATA", "LIVE"])
        self.assertEqual(policies[500], [t[j] for j in atlas["observed"]])
        base = self.receipt["start_ns"]
        at_80 = [int(e["at_ns"]) - base for e in policies[80] if e["state"] == "SIGNAL LOST"]
        self.assertEqual(at_80, [121_000_000, 240_000_000])
        at_81 = [int(e["at_ns"]) - base for e in policies[81] if e["state"] == "SIGNAL LOST"]
        self.assertEqual(at_81, [330_000_000])  # No pulse existed before the short gap ended.
        self.assertEqual(policies[80][-1]["at_ns"], str(base + 400_000_003))
        self.assertEqual(atlas["windows"][0]["gap_ms"], 119)
        self.assertEqual(atlas["windows"][0]["last_packet_index"], 1)

    def test_regeneration_detects_altered_range_and_source_bytes(self):
        inputs = self.inputs()
        atlas = lab.generate_atlas(inputs, self.binary)
        lab.save_atlas(self.atlas_path, atlas)
        lab.verify_atlas(self.atlas_path, atlas)
        altered = json.loads(self.atlas_path.read_bytes())
        altered["ranges"][0]["vector"].pop()
        lab.save_atlas(self.atlas_path, altered)
        with self.assertRaisesRegex(ValueError, "regeneration"):
            lab.verify_atlas(self.atlas_path, atlas)
        self.receipt_path.write_bytes(self.receipt_path.read_bytes() + b" ")
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            lab.load_inputs(self.receipt_path, self.trace_path)
        lab.save_atlas(self.atlas_path, atlas)
        self.write_pair()
        self.trace_path.write_bytes(self.trace_path.read_bytes() + b" ")
        updated = lab.generate_atlas(lab.load_inputs(self.receipt_path, self.trace_path), self.binary)
        with self.assertRaisesRegex(ValueError, "regeneration"):
            lab.verify_atlas(self.atlas_path, updated)

    def test_baseline_timestamp_must_match_even_by_one_nanosecond(self):
        self.trace["events"][0][3] = str(int(self.trace["events"][0][3]) + 1)
        with self.assertRaisesRegex(ValueError, "Baseline replay"):
            lab.generate_atlas(self.inputs(), self.binary)

    def test_audit_and_missing_native_result_rejected(self):
        inputs = self.inputs()
        raw = subprocess.check_output([str(self.binary), *inputs.native_args], input=inputs.native_input)
        with self.assertRaisesRegex(ValueError, "omitted"):
            lab.atlas_from_output(inputs, b"\n".join(raw.splitlines()[:-1]))
        self.trace["transition_audit"][0]["event_index"] = 7
        with self.assertRaisesRegex(ValueError, "audit"):
            lab.atlas_from_output(self.inputs(), raw)

    def test_refuses_incomplete_or_inconsistent_tapes(self):
        cases = [
            lambda r, t: t.update(overflow=True),
            lambda r, t: t.update(complete=False),
            lambda r, t: t["events"].pop(),
            lambda r, t: t["events"][0].__setitem__(1, 0),
            lambda r, t: t["events"][0].__setitem__(1, str(2**64)),
            lambda r, t: t["events"][0].__setitem__(2, "77"),
            lambda r, t: t["events"][1].__setitem__(1, t["start_ns"]),
            lambda r, t: r["diagnostics"].update(max_tick_gap_ns=1),
            lambda r, t: r["sample_blocks"][0].__setitem__(0, 3),
            lambda r, t: r.update(ledger_complete=False),
            lambda r, t: r["stimuli"].pop(),
            lambda r, t: t.update(guest_binary_sha256="0" * 64),
            lambda r, t: t.update(capacity=2),
            lambda r, t: t.update(end_ns=str(int(t["end_ns"]) + 10_000)),
        ]
        for i, change in enumerate(cases):
            with self.subTest(i=i):
                self.receipt, self.trace = synthetic_pair()
                change(self.receipt, self.trace)
                with self.assertRaises(ValueError):
                    self.inputs()

    def test_binary_rejects_malformed_native_input_and_invalid_thresholds(self):
        for lo, hi, data in [
            ("79", "1600", b""), ("80", "1601", b""),
            ("80", "80", b"T 1\nP 4 4 -1 0 0 0 0 0 0 0 0 0 0\n"),
            ("80", "80", b"P 1 2 1 0 0 0 0 0 0 0 0 0 0\nT 1\n"),
            ("80", "80", b"P 1 2 1 0 0 0 0 0 0 0 0 0 0\nT 3")]:
            with self.subTest(lo=lo, hi=hi, data=data):
                proc = subprocess.run([str(self.binary), lo, hi], input=data, capture_output=True)
                self.assertNotEqual(proc.returncode, 0)
