"""Exercise the recovery query offline using the Trace Event fields it reads."""
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
QUERY = (ROOT / "tools/qnx_recovery.sql").read_text(encoding="utf-8")


class RecoveryQuery(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        with tempfile.TemporaryDirectory() as work:
            trace = Path(work) / "guest.trace.json"
            subprocess.run(["node", "tools/check_recovery.mjs", "--trace", str(trace)],
                           cwd=ROOT, check=True, capture_output=True)
            cls.events = json.loads(trace.read_bytes())["traceEvents"]

    def setUp(self):
        # Project the exported intervals and instants onto the columns used by
        # the SQL. This tests its logic without downloading a Trace Processor.
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)
        self.db.row_factory = sqlite3.Row
        self.db.create_function("extract_arg", 2, lambda i, key: self.args[i].get(key.removeprefix("args.")))
        self.db.execute("CREATE TABLE slice(ts, dur, name, category, arg_set_id)")
        self.args = {}
        for i, event in enumerate(self.events):
            if event["ph"] in ("X", "i"):
                self.args[i] = event["args"].copy()
                self.db.execute("INSERT INTO slice VALUES (?,?,?,?,?)",
                                (round(event["ts"] * 1000), round(event.get("dur", 0) * 1000),
                                 event["name"], event["cat"], i))

    def test_guest_times_and_pid_changes(self):
        records = json.loads((ROOT / "evidence/qnx-recovery.json").read_bytes())
        raw = [s.split() for s in records["runs"][0]["stdout"].splitlines() if s.startswith("IPC ")]
        rows = self.db.execute(QUERY).fetchall()
        self.assertEqual([r["scenario"] for r in rows], ["exit", "timeout"])
        for row in rows:
            failed, retry = [c for c in raw if c[1] == row["scenario"] and c[2] in ("2", "3")]
            self.assertEqual(row["recovery"], "PASS")
            self.assertEqual(row["caller_error"], failed[10])
            self.assertEqual(row["first_pid"], int(failed[4]))
            self.assertEqual(row["retry_pid"], int(retry[4]))
            self.assertEqual(row["blocked_ns"], int(failed[8]) - int(failed[5]))
            self.assertEqual(row["recovery_ns"], int(retry[8]) - int(failed[8]))
            late = int(failed[7]) - int(failed[8]) if failed[1] == "timeout" else None
            self.assertEqual(row["late_reply_ns"], late)

    def verdicts(self):
        return [(r["scenario"], r["recovery"]) for r in self.db.execute(QUERY)]

    def test_missing_scenarios_remain_visible(self):
        self.db.execute("DELETE FROM slice")
        self.assertEqual(self.verdicts(), [("exit", "CHECK"), ("timeout", "CHECK")])

    def test_duplicate_retry_and_missing_late_reply(self):
        self.db.execute("INSERT INTO slice SELECT ts+1000000, dur, name, category, arg_set_id "
                        "FROM slice WHERE name GLOB 'exit / MsgSend*OK'")
        self.db.execute("DELETE FROM slice WHERE name GLOB 'Late MsgReply*'")
        self.assertEqual(self.verdicts(), [("exit", "CHECK"), ("timeout", "CHECK")])

    def test_wrong_retry_worker_and_wrong_sample(self):
        attempts = {(a["scenario"], a["sequence"]): a for a in self.args.values()}
        for a in self.args.values():
            if a["sequence"] == 3 and a["scenario"] == "exit":
                a["worker_pid"] = attempts["exit", 2]["worker_pid"]
            if a["sequence"] == 3 and a["scenario"] == "timeout":
                a["model_ms"] = 400
        self.assertEqual(self.verdicts(), [("exit", "CHECK"), ("timeout", "CHECK")])

    def test_reply_before_timeout_is_rejected(self):
        self.db.execute("UPDATE slice SET ts=0 WHERE name GLOB 'Late MsgReply*'")
        self.assertEqual(self.verdicts(), [("exit", "PASS"), ("timeout", "CHECK")])
