import copy
import json
import subprocess
import unittest
from unittest.mock import patch

from tools import display_clock, frame_budget_target, receipt_race_target as race


class ReceiptRaceTargetTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.clock = json.loads(display_clock.DEFAULT.read_bytes())
        cls.proof = json.loads(race.DEFAULT.read_bytes())

    def test_four_original_qnx_inputs_and_one_nanosecond_transition(self):
        proof = race.verify(self.proof,self.clock,"reference","latest",19000,500959089)
        blocks = proof["stdout"].split("\nTRIAL ")[1:]
        self.assertEqual([int(b.split()[0]) for b in blocks],[500629695,500959088,500959089,500959090])
        self.assertEqual(len(set(b.split()[1] for b in blocks)),4)
        self.assertIn("J 30 -1 -1 500629695 31",blocks[0])
        self.assertIn("J 30 -1 -1 500959088 31",blocks[1])
        for b in blocks[2:]:
            self.assertIn("J 30 500959089 519959089 -1 -1",b)
        self.assertEqual(proof["stdout"].count("\nJ "),256)
        self.assertEqual(proof["stdout"].count("\nS "),8)

    def test_planned_trials_keep_original_bytes_and_respect_following_read_and_deadline(self):
        saved = copy.deepcopy(self.clock)
        run,index,times = race.plan(self.clock,"reference","latest",19000,500959080)
        self.assertEqual(times,[500629695,500959080,500959088,500959089,500959090])
        obs = int(run["frames"][index]["receive_ns"])-int(run["origin_ns"])
        for time in times:
            changed = race.trial(run,index,time)
            self.assertEqual([i for i,(a,b) in enumerate(zip(run["frames"],changed["frames"])) if a!=b],[] if time==obs else [index])
            self.assertEqual(race.worker_input(changed).count("\n"),65)
        self.assertEqual(self.clock,saved)
        for t in [499999999,516818763,True,500959089.0]:
            with self.subTest(time=t),self.assertRaises(ValueError):
                race.plan(self.clock,"reference","latest",19000,t)

    def test_end_of_run_and_recorded_sleep_boundaries(self):
        clock = copy.deepcopy(self.clock)
        run = clock["runs"][0]
        run["frames"][-2]["slot"],run["frames"][30]["slot"] = run["frames"][30]["slot"],run["frames"][-2]["slot"]
        last = int(clock["runs"][1]["origin_ns"])-int(run["origin_ns"])-1
        race.plan(clock,"reference","fifo",40000,last)
        with self.assertRaises(ValueError):
            race.plan(clock,"reference","fifo",40000,last+1)
        run["frames"][-1]["slot"],run["frames"][-2]["slot"] = run["frames"][-2]["slot"],run["frames"][-1]["slot"]
        with self.assertRaisesRegex(ValueError,"final read"):
            race.plan(clock,"reference","fifo",40000,last)

        # A valid clock with reordered tags 30 then 28 makes the moved challenger
        # the read that starts the sleep. Even a tie with the next read is too late.
        stall = self.clock["runs"][1]
        origin = 3_000_000_000
        order = list(range(64));order.remove(30);order.insert(order.index(28),30)
        slots = [{"slot":s,"deadline_ns":str(origin+(4+16*s)*1000000),
                  "receive_ns":str(origin+1_500_000_000+i*2_000_000 + (50_000_000 if i>29 else 0))}
                 for i,s in enumerate(order)]
        begin = int(slots[29]["receive_ns"])+11
        altered = {**stall,"origin_ns":str(origin),"frames":slots,"stall_start_ns":str(begin),"stall_end_ns":str(begin+48_000_000)}
        altered_clock = {"runs":[self.clock["runs"][0],altered]}
        race.plan(altered_clock,"stall","latest",250,begin-origin)
        with self.assertRaises(ValueError):
            race.plan(altered_clock,"stall","latest",250,begin-origin+1)

    def test_changed_trial_inputs_hashes_and_state_rejected_even_after_rehash(self):
        p=self.proof; raw=p["stdout"]
        before=next(s for s in raw.splitlines() if s.startswith("TRIAL 500959088 "))
        timestamp=next(s for s in raw.splitlines() if s.startswith("CALL "))
        _,cost,sent,received,replying,returned=timestamp.split()
        for old,new in [(before,before[:-1]+("a" if before[-1]!="a" else "b")),
                        ("TRIAL 500959089 ","TRIAL 500959088 "),
                        ("J 30 500959089 519959089","J 30 500959088 519959088"),
                        ("S 31 30 - 30 31","S 31 30 29 30 31"),
                        (timestamp,f"CALL {cost} {sent} {returned} {received} {replying}"),
                        ("ENDRACE\n","ENDRACE\nEXTRA\n")]:
            edited = raw.replace(old,new,1)
            self.assertNotEqual(raw,edited)
            with self.subTest(change=old), self.assertRaises(ValueError):
                race.verify({**p,"stdout":edited,"stdout_sha256":race.fingerprint(edited)},self.clock)
        for change in [{"at_ns":500959088},{"clock_sha256":"f"*64},{"source_sha256":"0"*64},{"guest_elf_sha256":"0"*64},{"extra":1}]:
            with self.subTest(change=change),self.assertRaises(ValueError):
                race.verify({**p,**change},self.clock)
        with self.assertRaises(ValueError):
            race.verify(p,self.clock,"stall","fifo",250,500959089)

    def test_disconnected_invalid_selections_and_failed_guest(self):
        args = self.clock,"reference","latest",19000,500959089
        with patch.object(race.subprocess,"run") as ssh:
            with self.assertRaises(RuntimeError): race.capture(None,*args)
            for t in (None,True,499999999,frame_budget_target.MAX_ELAPSED_NS):
                with self.assertRaises(ValueError): race.capture(["ssh"],*args[:4],t)
            ssh.assert_not_called()
        with patch.object(race.subprocess,"run",side_effect=subprocess.TimeoutExpired("ssh",22)),self.assertRaisesRegex(RuntimeError,"timed out"):
            race.capture(["ssh"],*args)
        with patch.object(race.subprocess,"run",return_value=subprocess.CompletedProcess([],1,b"",b"worker missing")),self.assertRaisesRegex(RuntimeError,"worker missing"):
            race.capture(["ssh"],*args)
        with patch.object(race.subprocess,"run",return_value=subprocess.CompletedProcess([],0,b"RECEIPTRACE1\n",b"")),self.assertRaises(ValueError):
            race.capture(["ssh"],*args)
