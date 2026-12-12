from hashlib import sha256
import json
from pathlib import Path
import struct
import unittest

from recorder import build_recording


ROOT = Path(__file__).resolve().parents[1]
START = 2**60 + 17
A = list(range(-5, 5))
B = list(range(10, 20))


def digest(samples):
    return sha256(struct.pack("<10h", *samples)).hexdigest()[:16]


def short_run():
    a, b = digest(A), digest(B)
    return {
        "format_version": 1, "run_id": "test", "backend": "Host simulation",
        "verdict": "MANUAL", "start_ns": START, "timeout_ms": 500,
        "clock_resolution_ns": 1_000_000, "ledger_complete": True,
        "sample_rate_hz": 250, "deliveries_total": 3,
        "ledger": [[None, "LIVE", 1, START + 100, a],
                   [None, "LIVE", 2, START + 40_000_100, b],
                   [None, "REPLAY", 1, START + 80_000_100, a]],
        "sample_blocks": [A.copy(), B.copy()], "sample_block_indices": [0, 1, 0],
        "transitions": [
            {"state": "LIVE", "at_ns": START + 125, "trigger_seq": 1, "trigger_arrival_ns": START + 100},
            {"state": "STALE DATA", "at_ns": START + 80_000_699, "trigger_seq": 1,
             "trigger_arrival_ns": START + 80_000_100},
            {"state": "SIGNAL LOST", "at_ns": START + 581_000_000},
        ],
    }


class RecorderTests(unittest.TestCase):
    def test_compiled_qnx_receipt_pairs_acquisition_51_and_observed_stale(self):
        receipt = json.loads((ROOT / "evidence/qnx-flight-recorder.json").read_text(encoding="utf-8"))
        model = build_recording(receipt)
        self.assertTrue(model["ledger_complete"])
        self.assertTrue(model["waveform_available"])
        self.assertEqual(model["sample_rate_hz"], 250)
        i = model["first_replay_index"]
        replay = model["packets"][i]
        original = model["packets"][replay["original_index"]]
        self.assertEqual((i, replay["seq"], replay["identity"], replay["high_water_before"]),
                         (125, "51", "repeat", "125"))
        self.assertEqual(original["identity"], "original")
        self.assertEqual(original["original_index"], replay["original_index"])
        self.assertEqual(original["seq"], replay["seq"])
        self.assertEqual(original["block_index"], replay["block_index"])
        self.assertGreater(int(replay["arrival_ns"]), int(original["arrival_ns"]))
        stale = model["transitions"][model["first_replay_transition_index"]]
        self.assertEqual((stale["state"], stale["packet_index"]), ("STALE DATA", i))
        self.assertGreaterEqual(int(stale["at_ns"]), int(replay["arrival_ns"]))
        self.assertIsNone(next(e for e in model["transitions"] if e["state"] == "SIGNAL LOST")["packet_index"])
        json.dumps(model, allow_nan=False)

    def test_legacy_failed_stage_retains_its_verdict_and_cadence(self):
        receipt = json.loads((ROOT / "evidence/qnx-instrumented-cadence-fail.json").read_text(encoding="utf-8"))
        for key in ("waveform", "waveform_history", "diagnostics", "ledger_complete", "deliveries_total"):
            receipt.pop(key, None)
        model = build_recording(receipt)
        self.assertTrue(model["ledger_complete"])
        self.assertEqual(model["verdict"], "FAIL")
        self.assertEqual([c["check"] for c in model["checks"] if not c["passed"]],
                         ["Stage 1 received data at the planned cadence"])
        self.assertGreater(model["cadence"][0]["mean_ms"], 46)
        self.assertFalse(model["waveform_available"])
        self.assertEqual(model["sample_blocks"], [])
        self.assertTrue(all(p["block_index"] is None for p in model["packets"]))
        reps = model["representative_samples"]
        self.assertTrue(any(v["role"] == "replay" and v["packet_index"] == 125 and len(v["samples"]) == 10 for v in reps))

    def test_uint64_join_and_exact_first_transition(self):
        r = short_run()
        r["ledger"][0][2] = r["ledger"][2][2] = 2**60 + 9
        r["ledger"][1][2] = 2**60 + 11
        r["transitions"][0]["trigger_seq"] = r["transitions"][1]["trigger_seq"] = 2**60 + 9
        r["transitions"][1]["at_ms"] = 0  # Rounded or inaccurate hints do not move the event.
        r["metrics"] = {"replay_ms": 0, "loss_ms": None}
        r["metric_samples"] = {"replay_ms": [{"from_ns": START + 80_000_100, "to_ns": START + 80_000_699}]}
        model = build_recording(r)
        self.assertEqual(model["start_ns"], str(START))
        replay = model["packets"][2]
        self.assertEqual(replay["seq"], str(2**60 + 9))
        self.assertEqual(replay["high_water_before"], str(2**60 + 11))
        self.assertEqual(replay["arrival_ns"], str(START + 80_000_100))
        self.assertAlmostEqual(replay["at_ms"], 80.000100)
        self.assertIsNone(model["packets"][0]["gap_ms"])
        self.assertEqual(replay["gap_ms"], 40)
        event = model["transitions"][1]
        self.assertEqual(event["at_ns"], str(START + 80_000_699))
        self.assertAlmostEqual(event["at_ms"], 80.000699)
        self.assertEqual(model["metrics"], {"replay_ms": 0.000599, "loss_ms": None, "recovery_ms": None})
        self.assertEqual(model["clock_resolution_ns"], 1_000_000)

    def test_trimmed_and_conflicting_packets_cannot_claim_an_original(self):
        r = short_run()
        r.pop("sample_block_indices")
        r.pop("sample_blocks")
        r["ledger"] = r["ledger"][2:]
        model = build_recording(r)
        self.assertFalse(model["ledger_complete"])
        self.assertEqual((model["packets"][0]["identity"], model["packets"][0]["original_index"]),
                         ("unmatched", None))
        self.assertIsNone(model["packets"][0]["high_water_before"])
        self.assertIsNone(model["transitions"][0]["packet_index"])
        r = short_run()
        r.pop("sample_blocks")
        r.pop("sample_block_indices")
        r["ledger"][2][4] = digest(B)
        model = build_recording(r)
        self.assertEqual((model["packets"][2]["identity"], model["packets"][2]["original_index"]),
                         ("conflict", None))

    def test_ambiguous_triggers_and_timer_events_are_unlinked(self):
        r = short_run()
        r["ledger"].append(r["ledger"][-1].copy())
        r["deliveries_total"] += 1
        r["sample_block_indices"].append(0)
        r["transitions"][2].update(trigger_seq=1, trigger_arrival_ns=START + 100)
        model = build_recording(r)
        self.assertIsNone(model["transitions"][1]["packet_index"])
        self.assertIsNone(model["transitions"][2]["packet_index"])
        self.assertIsNone(model["first_replay_transition_index"])

    def test_receiver_summary_preserves_optional_native_counters(self):
        receipt = json.loads((ROOT / "evidence/qnx-flight-recorder.json").read_text(encoding="utf-8"))
        result = build_recording(receipt)["receiver"]
        self.assertEqual(result["platform"], "QNX")
        self.assertEqual(result["arch"], receipt["arch"])
        self.assertEqual(result["monitor_pid"], receipt["monitor_pid"])
        self.assertEqual(result["packet_count"], len(receipt["ledger"]))
        self.assertGreater(result["timer_count"], 0)
        self.assertEqual(result["timer_count"], receipt["diagnostics"]["timer_count"])
        self.assertEqual(result["timer_period_ms"], 10)
        self.assertEqual(result["max_tick_gap_ns"], str(receipt["diagnostics"]["max_tick_gap_ns"]))
        self.assertTrue(all(value is None for value in build_recording(short_run())["receiver"].values()))
        receipt["diagnostics"]["max_tick_gap_ns"] = 2**60 + 1
        self.assertEqual(build_recording(receipt)["receiver"]["max_tick_gap_ns"], str(2**60 + 1))
        receipt["diagnostics"]["timer_count"] = -1
        with self.assertRaises(ValueError):
            build_recording(receipt)

    def test_partial_receipt_preserves_unavailable_values(self):
        r = {"format_version": 1, "run_id": "empty", "backend": "Host simulation",
             "verdict": "MANUAL", "start_ns": START, "ledger": [],
             "metrics": {"replay_ms": 0}, "metric_samples": {"replay_ms": []}}
        model = build_recording(r)
        self.assertFalse(model["ledger_complete"])
        self.assertFalse(model["waveform_available"])
        for key in ("duration_ms", "first_replay_index", "first_replay_transition_index",
                    "timing_allowance_ms", "clock_resolution_ns", "sample_rate_hz"):
            self.assertIsNone(model[key], key)
        self.assertTrue(all(v is None for v in model["metrics"].values()))

    def test_bad_sample_sidecars_are_rejected(self):
        variants = [
            {"sample_blocks": None}, {"sample_block_indices": None},
            {"sample_blocks": [A, A]}, {"sample_blocks": [A[:-1], B]},
            {"sample_blocks": [[32768] + A[1:], B]}, {"sample_blocks": [[True] + A[1:], B]},
            {"sample_block_indices": [0, 1]}, {"sample_block_indices": [0, 2, 0]},
            {"sample_block_indices": [0, True, 0]}, {"sample_block_indices": [0, 0, 0]},
        ]
        for change in variants:
            with self.subTest(change=change), self.assertRaises(ValueError):
                build_recording({**short_run(), **change})

    def test_malformed_fields_bounds_and_nonchronological_times(self):
        for change in ({"format_version": True}, {"format_version": 2}, {"start_ns": 1.0},
                       {"start_ns": -1}, {"start_ns": 2**64}, {"ledger": [[]] * 3201},
                       {"elapsed_ms": float("nan")}, {"clock_resolution_ns": False},
                       {"checks": [{"check": "error", "passed": "false"}]},
                       {"ledger_complete": 1}, {"deliveries_total": 1},
                       {"diagnostics": {"packet_count": 4}},
                       {"transitions": [{"state": "LIVE", "at_ns": None}]},
                       {"ledger_columns": ["stage", "input", "input", "arrival_ns", "source_seq"]}):
            with self.subTest(change=list(change)), self.assertRaises(ValueError):
                build_recording({**short_run(), **change})
        for col, value in [(0, 16), (1, "DISCONNECT"), (2, True), (3, START - 1),
                           (3, 12.5), (4, "bad"), (4, None)]:
            r = short_run()
            r["ledger"][1][col] = value
            with self.subTest(col=col), self.assertRaises(ValueError):
                build_recording(r)
        with self.assertRaises(ValueError):
            build_recording(None)
