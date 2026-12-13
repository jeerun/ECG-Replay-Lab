"""Exercise the Perfetto statement with the actual exported spans and tracks."""
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
QUERY = (ROOT / "tools/qnx_order.sql").read_text(encoding="utf-8")


class OrderTimingQuery(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        source = ROOT / "evidence/qnx-order.json"
        record = json.loads(source.read_bytes())["stdout"].splitlines()
        cls.record = record
        cls.controller = int(record[3].split()[1])
        with tempfile.TemporaryDirectory() as tmp:
            trace = Path(tmp) / "workers.trace.json"
            subprocess.run(["node", "tools/check_order.mjs", "--policy", "versioned",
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

    def test_exact_timing_and_ids_for_each_qnx_call(self):
        rows = self.db.execute(QUERY).fetchall()
        self.assertEqual(len(rows), 4320)
        for i, row in enumerate(rows):
            trial, step = divmod(i, 6)
            word = self.record[10 + 7*trial].split()[2]
            fields = self.record[11 + 7*trial + step].split()
            sent, received, release, returned, observed = map(int, fields[5:])
            self.assertEqual((row["trial"], row["step"], row["receive_step"]),
                             (trial+1, step+1, word.index(fields[1])+1))
            self.assertEqual((row["client_pid"], row["server_pid"]), (int(fields[2]), self.controller))
            self.assertEqual((row["rcvid"], row["echo_rcvid"]), tuple(fields[3:5]))
            self.assertEqual((row["deliver_ns"], row["hold_ns"], row["resume_ns"],
                              row["echo_ns"], row["total_ns"]),
                             (received-sent, release-received, returned-release,
                              observed-returned, returned-sent))

    def test_missing_extra_inconsistent_and_misattributed_pairs_are_excluded(self):
        self.db.execute("DELETE FROM slice WHERE arg_set_id=0")
        self.db.execute("INSERT INTO slice SELECT * FROM slice WHERE arg_set_id=3")
        self.db.execute("UPDATE slice SET track_id=1 WHERE arg_set_id=4")
        self.db.execute("UPDATE slice SET dur=dur+1 WHERE arg_set_id=7")
        self.db.execute("UPDATE slice SET ts=ts-10000000 WHERE arg_set_id=9")
        self.args[10]["rcvid"] = "1"
        self.args[13]["channel"] = None
        self.args[15]["signal"] = "other"
        self.args[16]["total_ns"] += 1
        rows = self.db.execute(QUERY).fetchall()
        self.assertEqual([(r["trial"]-1)*6+r["step"] for r in rows], list(range(10, 4321)))


if __name__ == "__main__":
    unittest.main()
