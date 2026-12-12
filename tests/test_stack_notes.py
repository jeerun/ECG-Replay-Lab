from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
import json
import sqlite3
from threading import Barrier
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from stack_notes import NoteConflict, SliceNotes, capture_keys


class SliceReviewTest(unittest.TestCase):
    def test_durable_notes_and_competing_windows(self):
        root = Path(__file__).resolve().parents[1]
        key = json.loads((root / "evidence/qnx-slice-stack.json").read_bytes())["cases"][0]["input_sha256"]
        with TemporaryDirectory() as folder:
            notes = SliceNotes(folder)
            self.assertEqual(notes.list(), {"notes": []})
            saved = notes.change({"action": "save", "input_sha256": key, "note": "Original"})
            self.assertEqual(SliceNotes(folder).list(), saved)
            revision = saved["notes"][0]["revision"]
            update = {"action": "save", "input_sha256": key, "revision": revision, "note": "Revised"}
            latest = notes.change(update)
            self.assertEqual(notes.change(update), latest)
            with self.assertRaises(NoteConflict):
                notes.change({**update, "note": "Older draft"})
            with self.assertRaises(NoteConflict):
                notes.change({**update, "action": "remove"})
            for invalid in [{"input_sha256": "unknown"}, {"note": "!" * 801}]:
                with self.assertRaises(ValueError):
                    notes.change({**update, **invalid})
            self.assertEqual(notes.change({**update, "action": "remove", "revision": latest["notes"][0]["revision"]}), {"notes": []})

    def test_legacy_read_migration_and_omitted_caliper(self):
        key = sorted(capture_keys()[0])[0]
        surface = "heart left ventricle"
        caliper = {"surface": surface, "points": [[-.25, 0], [.3, .1]]}
        with TemporaryDirectory() as directory:
            notes = SliceNotes(directory)
            with closing(sqlite3.connect(notes.database)) as legacy, legacy:
                legacy.execute("CREATE TABLE notes (input_sha256 TEXT PRIMARY KEY, note TEXT NOT NULL, "
                               "revision TEXT NOT NULL, updated_at TEXT NOT NULL)")
                legacy.execute("INSERT INTO notes VALUES (?, 'earlier note', 'r1', '2026-01-01T00:00:00Z')",(key,))
            self.assertIsNone(notes.list()["notes"][0]["caliper"])
            with closing(sqlite3.connect(notes.database)) as legacy, legacy:
                self.assertIsNone(legacy.execute("SELECT name FROM sqlite_master WHERE name='calipers'").fetchone())
            payload = {"action": "save", "input_sha256": key, "note": "earlier note", "revision": "r1",
                       "caliper": caliper}
            line = notes.change(payload)["notes"][0]
            self.assertEqual(line["caliper"], caliper)
            self.assertNotEqual(line["revision"], "r1")
            self.assertEqual(notes.change(payload)["notes"][0], line)
            # An older client may omit the new field during a text edit.
            update = {"action": "save", "input_sha256": key, "note": "updated", "revision": line["revision"]}
            edited = notes.change(update)["notes"][0]
            self.assertEqual(SliceNotes(directory).list()["notes"][0]["caliper"], caliper)
            with self.assertRaises(NoteConflict):
                notes.change({**update,"caliper":None})
            cleared = notes.change({**update,"revision":edited["revision"],"caliper":None})["notes"][0]
            self.assertIsNone(cleared["caliper"])
            self.assertEqual(cleared["note"], "updated")

    def test_invalid_calipers_do_not_create_or_change_notes(self):
        key = sorted(capture_keys()[0])[0]
        points = [[-.5, 0], [.5, 0]]
        surface = "heart left ventricle"
        with TemporaryDirectory() as directory:
            notes = SliceNotes(directory)
            for bad in ({"surface": [], "points": points}, {"surface": "unknown", "points": points},
                        {"surface": surface, "points": [[0,0],[0,0]]},
                        {"surface": surface, "points": [0,1]},
                        {"surface": surface, "points": [[1,2],[1,2,3]]},
                        {"surface": surface, "points": [[True,0],[1,1]]},
                        {"surface": surface, "points": [[float("nan"),0],[0,1]]},
                        {"surface": surface, "points": [[float("inf"),0],[0,1]]},
                        {"surface": surface, "points": [[0,17],[0,1]]}, [],
                        {"surface": surface, "points": points, "claimedDistance": 99}):
                with self.subTest(caliper=bad), self.assertRaises(ValueError):
                    notes.change({"action":"save","input_sha256":key,"caliper":bad})
            self.assertFalse(notes.database.exists())

    def test_competing_geometry_edits_and_deletion(self):
        key = sorted(capture_keys()[0])[0]
        with TemporaryDirectory() as directory:
            notes = SliceNotes(directory)
            request = {"action":"save","input_sha256":key,"note":"Shared"}
            saved = notes.change(request)["notes"][0]
            gate = Barrier(2)

            def edit(endpoint):
                gate.wait()
                try:
                    return SliceNotes(directory).change({**request, "revision":saved["revision"],
                        "caliper":{"surface":"heart left ventricle","points":[[0,0],[endpoint,1]]}})["notes"][0]
                except NoteConflict:
                    return None

            with ThreadPoolExecutor(max_workers=2) as pool:
                results = list(pool.map(edit, [.2, .8]))
            winners = [entry for entry in results if entry]
            self.assertEqual(len(winners), 1)
            self.assertEqual(notes.list()["notes"], winners)
            self.assertEqual(notes.change({**request,"action":"remove","revision":winners[0]["revision"]}), {"notes":[]})
            self.assertIsNone(notes.change(request)["notes"][0]["caliper"])

