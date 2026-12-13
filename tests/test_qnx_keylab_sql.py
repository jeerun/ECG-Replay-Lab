"""Exercise the Perfetto statement with the actual exported spans and tracks."""
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
QUERY = (ROOT / "tools/qnx_keylab.sql").read_text(encoding="utf-8")


class KeyTimingQuery(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        source = ROOT / "evidence/qnx-keylab.json"
        record = json.loads(source.read_bytes())["stdout"].splitlines()
        cls.replies = record[4:-6]
        cls.controller = int(record[3].split()[1])
        with tempfile.TemporaryDirectory() as tmp:
            trace = Path(tmp) / "workers.trace.json"
            subprocess.run(["node", "tools/check_keylab.mjs", "--fields", "pid,waveform,index",
                            "--trace", str(trace)], cwd=ROOT, check=True, capture_output=True)
            cls.events = json.loads(trace.read_bytes())["traceEvents"]

    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.create_function("extract_arg", 2, lambda i, key: self.args[i].get(key.removeprefix("args.")))
        self.db.executescript("""
            CREATE TABLE slice(ts, dur, name, category, arg_set_id, track_id);
            CREATE TABLE thread_track(id PRIMARY KEY, utid);
            CREATE TABLE thread(utid PRIMARY KEY, upid);
            CREATE TABLE process(upid PRIMARY KEY, pid);
        """)
        self.args = {}
        tracks = {}
        for event in self.events:
            if event["ph"] == "M":
                i = len(tracks) + 1
                tracks[event["pid"]] = i
                self.db.execute("INSERT INTO thread_track VALUES (?,?)", (i, i + 10))
                self.db.execute("INSERT INTO thread VALUES (?,?)", (i + 10, i + 20))
                self.db.execute("INSERT INTO process VALUES (?,?)", (i + 20, event["pid"]))
            elif event["ph"] == "X":
                i = len(self.args)
                self.args[i] = dict(event["args"])
                self.db.execute("INSERT INTO slice VALUES (?,?,?,?,?,?)",
                                (round(event["ts"] * 1000), round(event["dur"] * 1000),
                                 event["name"], event["cat"], i, tracks[event["pid"]]))

    def test_report_matches_every_guest_stamp_and_pid(self):
        rows = self.db.execute(QUERY).fetchall()
        self.assertEqual(len(rows), len(self.replies))
        for n, (row, line) in enumerate(zip(rows, self.replies), 1):
            fields = line.split()
            sent, received, replying, returned = map(int, fields[8:])
            self.assertEqual((row["request"], row["controller"], row["worker_pid"], row["sample_index"]),
                             (n, self.controller, int(fields[3]), int(fields[5])))
            self.assertEqual((row["deliver_ns"], row["service_ns"], row["resume_ns"], row["total_ns"]),
                             (received-sent, replying-received, returned-replying, returned-sent))

    def test_missing_duplicate_misrouted_and_contradictory_calls_are_excluded(self):
        self.db.execute("DELETE FROM slice WHERE arg_set_id=0")
        self.db.execute("INSERT INTO slice SELECT * FROM slice WHERE arg_set_id=2")
        self.db.execute("UPDATE slice SET track_id=1 WHERE arg_set_id=5")
        self.db.execute("UPDATE slice SET dur=dur+1 WHERE arg_set_id=6")
        self.db.execute("UPDATE slice SET ts=ts+1000000 WHERE arg_set_id=9")
        self.args[11]["signal"] = "other"
        self.args[12]["row"] = None
        self.args[15]["channel"] += 1
        self.args[16]["source_pid"] += 1
        rows = self.db.execute(QUERY).fetchall()
        self.assertEqual([r["request"] for r in rows], list(range(10, len(self.replies)+1)))


if __name__ == "__main__":
    unittest.main()
