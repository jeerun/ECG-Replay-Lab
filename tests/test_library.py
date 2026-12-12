import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import uuid

from run_library import RunLibrary


class RunLibraryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / "runs"
        self.library = RunLibrary(self.path)

    def snapshot(self, **overrides):
        return {
            "run_id": uuid.uuid4().hex, "verdict": "MANUAL", "running": False,
            "state": "LIVE", "backend": "Host simulation", "origin": "Manual controls",
            "ledger": [[None, "LIVE", 1, 100, "sample"]], "plan": None,
            **overrides,
        }

    def test_explicit_save_persists_and_refreshes_by_uuid(self):
        self.assertEqual(self.library.list(), [])
        self.assertFalse(self.path.exists())
        data = self.snapshot()
        first = self.library.save(data)
        self.assertNotIn("saved_at", data)
        self.assertEqual(first["packet_count"], 1)
        self.assertFalse(first["has_plan"])
        data["ledger"].append([None, "LIVE", 2, 200, "sample"])
        second = self.library.save(data)
        read_again = RunLibrary(self.path)
        self.assertEqual(read_again.list(), [second])
        saved = read_again.get(data["run_id"])
        self.assertEqual(saved["ledger"], data["ledger"])
        self.assertIn("+00:00", saved["saved_at"])

    def test_only_completed_or_manual_sampled_runs_can_be_saved(self):
        for bad in (self.snapshot(running=True), self.snapshot(verdict="RUNNING"),
                    self.snapshot(ledger=[]), self.snapshot(run_id="../other"),
                    self.snapshot(plan={"steps": []})):
            with self.assertRaises(ValueError):
                self.library.save(bad)
        self.assertFalse(self.path.exists())
        plan = {"steps": [{"mode": "LIVE", "duration_ms": 80, "replay_window_ms": None}]}
        failed = self.library.save(self.snapshot(plan=plan, verdict="FAIL"))
        self.assertTrue(failed["has_plan"])
        self.assertEqual(failed["modes"], ["LIVE"])

    def test_missing_corrupt_and_traversal_records(self):
        data = self.snapshot()
        self.library.save(data)
        (self.path / "notes.json").write_text("unrelated", encoding="utf-8")
        key = uuid.uuid4().hex
        corrupt = self.path / (key + ".json")
        corrupt.write_text("{invalid", encoding="utf-8")
        self.assertEqual(len(self.library.list()), 1)
        with self.assertRaises(FileNotFoundError):
            self.library.get(key)
        corrupt.write_text(json.dumps({**data, "saved_at": "invalid"}), encoding="utf-8")
        with self.assertRaises(FileNotFoundError):
            self.library.get(key)
        with self.assertRaises(FileNotFoundError):
            self.library.get(uuid.uuid4().hex)
        with self.assertRaises(ValueError):
            self.library.get("../notes")

    def test_listing_caps_visible_rows_and_preserves_older_evidence(self):
        self.library.limit = 2
        old, middle, new = [self.snapshot() for _ in range(3)]
        for snapshot in (old, middle, new):
            self.library.save(snapshot)
        self.assertEqual([r["run_id"] for r in self.library.list()],
                         [new["run_id"], middle["run_id"]])
        self.assertEqual(self.library.get(old["run_id"])["ledger"], old["ledger"])

    def test_partial_write_preserves_prior_receipt(self):
        data = self.snapshot()
        before = self.library.save(data)
        with patch("run_library.os.replace", side_effect=OSError("write failed")):
            with self.assertRaises(OSError):
                self.library.save({**data, "state": "STALE DATA"})
        self.assertEqual(self.library.list(), [before])
        self.assertEqual(self.library.get(data["run_id"])["state"], "LIVE")
        self.assertEqual(list(self.path.glob("*.tmp")), [])
