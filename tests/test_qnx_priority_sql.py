"""Exercise the Perfetto query against the exact events emitted by the host."""
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
QUERY = (ROOT / "tools/qnx_priority.sql").read_text(encoding="utf-8")


class PriorityQuery(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with tempfile.TemporaryDirectory() as tmp:
            trace = Path(tmp) / "test.trace.json"
            subprocess.run(["node", "tools/check_priority.mjs", "--trace", str(trace)], cwd=ROOT,
                           check=True, capture_output=True)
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
                self.args[i] = event["args"].copy()
                self.db.execute("INSERT INTO slice VALUES (?,?,?,?,?)",
                                (round(event["ts"] * 1000), round(event["dur"] * 1000),
                                 event["name"], event["cat"], i))

    def verdicts(self):
        return [r["verdict"] for r in self.db.execute(QUERY)]

    def test_original_clocks_and_deadline(self):
        first = json.loads((ROOT / "evidence/qnx-priority.json").read_bytes())["runs"][0]
        rows = self.db.execute(QUERY).fetchall()
        self.assertEqual(self.verdicts(), ["PASS", "PASS", "MISS", "PASS"])
        for line in first["stdout"].splitlines()[3:]:
            p = line.split()
            cell = int(p[1])
            sent, received, _, returned, start, finish, cost = map(int, p[12:19])
            row = rows[cell]
            self.assertEqual(row["server_priority"], int(p[9]))
            self.assertEqual(row["workload"], ("idle", "busy")[cell // 2])
            self.assertEqual(row["policy"], ("fixed", "inherit")[cell % 2])
            self.assertEqual(row["elapsed_ns"], returned - sent)
            self.assertEqual(row["wait_ns"], received - sent)
            self.assertEqual(row["overlap_ns"], max(0, min(finish, received)-max(start, sent)))
            self.assertEqual(row["peer_cpu_ns"], cost)
            self.assertEqual(row["budget_ns"], 4000000)

    def test_missing_cell_and_duplicate_work(self):
        self.db.execute("DELETE FROM slice WHERE name = 'MsgSend / busy / inherit'")
        self.db.execute("INSERT INTO slice SELECT * FROM slice WHERE name = 'Competing work'")
        self.assertEqual(self.verdicts(), ["PASS", "PASS", "CHECK", "CHECK"])
        self.db.execute("DELETE FROM slice")
        self.assertEqual(self.verdicts(), ["CHECK"] * 4)

    def test_inconsistent_priority_budget_or_sample(self):
        for field, wrong in [("server_priority", 18), ("budget_ns", 1), ("pressure_mmhg", 0), ("cpu", 1)]:
            item = next(a for a in self.args.values() if a["cell"] == 3)
            old = item[field]
            item[field] = wrong
            self.assertEqual(self.verdicts(), ["PASS", "PASS", "MISS", "CHECK"])
            item[field] = old

    def test_reply_outside_the_client_call(self):
        self.db.execute("UPDATE slice SET ts = ts + 50000000 WHERE name = 'Prepare reply'")
        self.assertEqual(self.verdicts(), ["CHECK"] * 4)
