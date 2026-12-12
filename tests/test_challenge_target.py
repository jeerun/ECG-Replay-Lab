"""Keep the archived QNX experiment reconstructible from its guest exchange."""
import copy
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from challenge_target import ARCHIVE, FreshnessTarget, render, waveform_source, stimulus, wire
from tools.challenge_audit import verify


class FreshnessChallengeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.trial = json.loads(ARCHIVE.read_bytes())
        cls.sha = cls.trial["receipt"]["monitor_sha256"]

    def rebuild(self, trace):
        return render(trace, "recorded", self.sha)

    def test_fixed_controlled_beat_is_repeated_without_changing_its_identity(self):
        rows = stimulus(waveform_source()[0])
        self.assertEqual(len(rows), 105)
        for i in range(21):
            first, replay, silent, restored = [rows[i + offset] for offset in (21, 42, 63, 84)]
            self.assertEqual(replay["received_seq"], first["source_seq"])
            self.assertEqual(replay["received"], first["source"])
            self.assertNotEqual(replay["source"], replay["received"])
            self.assertEqual(first["source_phase_ms"], replay["source_phase_ms"])
            self.assertIsNone(silent["received_seq"])
            self.assertIsNone(silent["received"])
            self.assertEqual(restored["received_seq"], restored["source_seq"])
            self.assertEqual(restored["received"], replay["source"])

    def test_native_transitions_and_loss_are_reconstructed_at_guest_time(self):
        result = self.rebuild(self.trial["transcript"])
        self.assertEqual(result, self.trial)
        self.assertEqual([e["trigger_seq"] for e in result["events"]], [1, 22, None, 85])
        self.assertTrue(all(r["accepted_seq"] == 42 for r in result["rows"][42:84]))
        loss = result["events"][2]
        origin = int(result["receipt"]["start_ns"])
        last = json.loads(result["transcript"]["exchanges"][62]["reply"])["last_arrival_ns"]
        decision = round(origin + loss["t_ms"] * 1e6)
        self.assertAlmostEqual((decision - last) / 1e6, result["metrics"]["loss_ms"], places=6)
        self.assertGreaterEqual(result["metrics"]["loss_ms"], 500)
        self.assertEqual(result["metrics"]["delivered_packets"], 84)

    def test_rejects_changed_transport_and_invalid_guest_decisions(self):
        base = self.trial["transcript"]
        for index, key, value in [(42, "high_water", 22), (42, "state", "LIVE"),
                                  (66, "monitor_pid", 1), (68, "last_advance_ns", 0),
                                  (84, "events", []), (96, "now_ns", 1)]:
            trace = copy.deepcopy(base)
            exchange = trace["exchanges"][index]
            reply = json.loads(exchange["reply"])
            reply[key] = value
            exchange["reply"] = wire(reply)
            with self.subTest(index=index, field=key), self.assertRaises(ValueError):
                self.rebuild(trace)
        for index in (42, 63):
            trace = copy.deepcopy(base)
            trace["exchanges"][index]["request"] = trace["exchanges"][0]["request"]
            with self.subTest(index=index, field="request"), self.assertRaises(ValueError):
                self.rebuild(trace)

    def test_early_loss_with_realistic_state_order_is_rejected(self):
        trace = copy.deepcopy(self.trial["transcript"])
        slot = self.trial["events"][2]["slot"]
        exchange = trace["exchanges"][slot]
        reply = json.loads(exchange["reply"])
        reply["events"][0]["at_ns"] = reply["last_arrival_ns"] + 499000000
        exchange["reply"] = wire(reply)
        with self.assertRaises(ValueError):
            self.rebuild(trace)

    def test_browser_export_verifies_and_changed_summary_waveforms_and_receipt_do_not(self):
        evidence = copy.deepcopy(self.trial)
        evidence["mode"] = "live"
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "capture.json"
            path.write_text(wire(evidence), encoding="utf-8")
            self.assertEqual(verify(path)["receipt"]["monitor_pid"], evidence["receipt"]["monitor_pid"])
            for section, key, value in [("metrics", "loss_ms", 1), ("receipt", "monitor_sha256", "0"*64),
                                        ("receipt", "transcript_sha256", "9"*64), ("source_waveforms", "145", "A"*64)]:
                wrong = copy.deepcopy(evidence)
                wrong[section][key] = value
                path.write_text(wire(wrong), encoding="utf-8")
                with self.subTest(section=section, field=key), self.assertRaises(ValueError):
                    verify(path)
            evidence["rows"][42]["received"][0] += 1
            path.write_text(wire(evidence), encoding="utf-8")
            with self.assertRaises(ValueError):
                verify(path)

    def test_offline_busy_and_fingerprint_failures_never_reuse_a_capture(self):
        with self.assertRaises(RuntimeError):
            FreshnessTarget(()).execute()
        with self.assertRaises(ValueError):
            FreshnessTarget(("ssh", "guest"), "relative/monitor")
        target = FreshnessTarget(("ssh", "guest"))
        target.busy.acquire()
        try:
            with self.assertRaises(RuntimeError):
                target.execute()
        finally:
            target.busy.release()
        with patch("challenge_target.subprocess.run") as remote:
            remote.return_value.returncode = 0
            remote.return_value.stdout = b"SHA-256(monitor)= bad"
            with self.assertRaises(RuntimeError):
                target.execute()
        self.assertTrue(target.busy.acquire(blocking=False), "A failed target retained the lock.")
        target.busy.release()
