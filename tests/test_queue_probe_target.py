import json
from hashlib import sha256
import subprocess
import unittest
from unittest.mock import patch

from tools import display_clock, queue_probe_target as probe


class QueueProbeTargetTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.clock = json.loads(display_clock.DEFAULT.read_bytes())
        cls.proof = json.loads(probe.DEFAULT.read_bytes())

    def test_archived_two_ipc_calls_and_critical_snapshots(self):
        checked = probe.verify(self.proof,self.clock,"reference","latest",18750,19000)
        raw = checked["stdout"]
        self.assertNotEqual(checked["caller_pid"],checked["worker_pid"])
        self.assertEqual(raw.count("\nJ "),128)
        self.assertEqual(raw.count("\nCALL "),2)
        self.assertIn("\nS 31 30 - 30 31\n",raw)
        self.assertIn("\nS 31 29 30 29 31\n",raw)
        self.assertIn("\nJ 30 -1 -1 500629695 31\n",raw)

    def test_rehash_cannot_hide_changed_snapshot_job_or_ipc_order(self):
        prefix = next(s for s in self.proof["stdout"].splitlines() if s.startswith("CALL "))
        _,cost,sent,received,replying,returned = prefix.split()
        for old,new in (("S 31 29 30 29 31","S 31 29 - 29 31"),
                        ("494459089 513209089","494459090 513209090"),
                        (prefix," ".join(("CALL",cost,sent,returned,received,replying))),
                        (f"IPC {self.proof['caller_pid']} {self.proof['worker_pid']}",f"IPC 10 10"),
                        ("\nEND\n","\nEND\nEXTRA\n")):
            raw = self.proof["stdout"].replace(old,new,1)
            self.assertNotEqual(self.proof["stdout"],raw)
            changed = {**self.proof,"stdout":raw,"stdout_sha256":sha256(raw.encode()).hexdigest()}
            with self.subTest(edit=old), self.assertRaises(ValueError):
                probe.verify(changed,self.clock)

    def test_wrong_clock_selection_or_disconnected(self):
        raw = self.clock["stdout"].replace(f"RUN normal {self.clock['runs'][0]['pid']} ", "RUN normal 3 ")
        with self.assertRaises(ValueError):
            probe.verify(self.proof,display_clock.rebuild(raw))
        with self.assertRaises(ValueError):
            probe.verify(self.proof,self.clock,"stall","fifo",250,500)
        with patch.object(probe.subprocess,"run") as ssh:
            for policy,lo,hi in (("latest",250,750),("unknown",500,750),("fifo",True,250),("fifo",1,251)):
                with self.assertRaises(ValueError):
                    probe.capture(["ssh"], self.clock,"reference",policy,lo,hi)
            with self.assertRaises(RuntimeError):
                probe.capture(None,self.clock,"reference","latest",18750,19000)
            ssh.assert_not_called()

    def test_equal_tick_receives_respect_order_and_existing_waiter(self):
        origin=(1 << 64)-10000000
        # Job 29 finishes exactly as 31 is read. 30 moves from pending to active first.
        run={"origin_ns":str(origin),"frames":[{"slot":tag,"receive_ns":str(origin+t)}
                                               for tag,t in [(29,0),(30,100000),(31,250000),(32,250000)]]}
        rows=probe.expected_rows(run,"latest",250)
        self.assertEqual(rows[:2], ["S 30 29 - 29 30","S 31 30 - 30 31"])
        self.assertIn("J 31 -1 -1 250000 32", rows)
        for row,stamp in zip(run["frames"],(0,0,0,0)):
            row["receive_ns"]=str(origin+stamp)
        self.assertEqual(probe.expected_rows(run,"latest",250)[:2],["S 30 29 - 29 30","S 31 29 30 29 31"])
        run["frames"].append(run["frames"].pop(1))
        self.assertEqual(probe.expected_rows(run,"fifo",250)[0],"S 30 29 31,32 29 31,32,30")
        self.assertEqual(sum(row.startswith("S ") for row in probe.expected_rows(run,"fifo",250)),1)

    def test_worker_transport_and_truncated_replies(self):
        cases = [subprocess.CompletedProcess([],1,b"",b"Missing worker"),
                 subprocess.CompletedProcess([],0,b"QUEUEPROBE1\n",b"")]
        for proc,err in zip(cases,(RuntimeError,ValueError)):
            with patch.object(probe.subprocess,"run",return_value=proc), self.assertRaises(err):
                probe.capture(["ssh"],self.clock,"reference","latest",18750,19000)
        with patch.object(probe.subprocess,"run",side_effect=subprocess.TimeoutExpired("ssh",15)), self.assertRaisesRegex(RuntimeError,"timed out"):
            probe.capture(["ssh"],self.clock,"reference","latest",18750,19000)
