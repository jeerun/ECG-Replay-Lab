"""Run the Perfetto query against the actual paired thread slices."""
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
QUERY = (ROOT / "tools/qnx_cache.sql").read_text(encoding="utf-8")


class CacheQuery(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        source = ROOT / "evidence/qnx-cache.json"
        cls.lines = json.loads(source.read_bytes())["stdout"].splitlines()[4:]
        with tempfile.TemporaryDirectory() as tmp:
            trace = Path(tmp) / "cache.trace.json"
            subprocess.run(["node", "tools/replay_cache.mjs", "--verify", str(source), "--trace", str(trace)],
                           cwd=ROOT, check=True, capture_output=True)
            cls.events = json.loads(trace.read_bytes())["traceEvents"]

    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.create_function("extract_arg", 2, lambda i, key: self.args[i].get(key.removeprefix("args.")))
        self.db.execute("CREATE TABLE slice(ts, dur, name, category, arg_set_id)")
        self.args = {}
        for i, event in enumerate(self.events):
            if event["ph"] == "X":
                self.args[i] = dict(event["args"])
                self.db.execute("INSERT INTO slice VALUES (?,?,?,?,?)",
                                (round(event["ts"] * 1000), round(event["dur"] * 1000),
                                 event["name"], event["cat"], i))

    def test_service_delivery_and_return_match_the_guest_in_ns(self):
        rows = self.db.execute(QUERY).fetchall()
        self.assertEqual(len(rows), len(self.lines))
        first = [("text", 10), ("text", 23), ("text", 44), ("time", 23)]
        self.assertEqual([(r["policy"], r["request"]) for r in rows if r["binding"] == "FAIL"
                          and r["batch"] == 1], first)
        for line, row in zip(self.lines, rows):
            key, i, writer, pid, sample, sent, start, end, returned = map(int, line.split())
            self.assertEqual((row["policy"], row["request"]-row["writer"], row["source_pid"], row["sample_index"]),
                             (("text", "time", "identity")[key], i-writer, pid, sample))
            self.assertEqual((row["deliver_ns"], row["service_ns"], row["resume_ns"], row["total_ns"]),
                             (start-sent, end-start, returned-end, returned-sent))

    def test_incomplete_duplicate_and_contradictory_calls_are_excluded(self):
        self.db.execute("DELETE FROM slice WHERE arg_set_id=2")
        self.db.execute("INSERT INTO slice SELECT * FROM slice WHERE arg_set_id=4")
        self.db.execute("UPDATE slice SET name='Reuse' WHERE arg_set_id=7")
        self.db.execute("UPDATE slice SET dur=dur+1 WHERE arg_set_id=8")
        self.args[10]["writer"] = 6
        self.args[12]["verified"] = 9
        self.db.execute("UPDATE slice SET ts=ts+10000000 WHERE arg_set_id=15")
        rows = self.db.execute(QUERY).fetchall()
        self.assertEqual((len(rows), rows[0]["request"]), (len(self.lines)-7, 8))


if __name__ == "__main__":
    unittest.main()
