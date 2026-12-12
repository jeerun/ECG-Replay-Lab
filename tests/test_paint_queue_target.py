import json
import subprocess
import unittest
from hashlib import sha256
from unittest.mock import patch

from tools import display_clock
from tools import paint_queue_target as paint


class PaintQueueTargetTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.clock = json.loads(display_clock.DEFAULT.read_bytes())
        cls.proof = json.loads(paint.DEFAULT.read_bytes())

    def test_archived_guest_ledger_and_stall(self):
        checked = paint.verify(self.proof, self.clock)
        self.assertEqual(checked["stdout"].count("\nPOLICY "), 16)
        self.assertEqual(checked["stdout"].count("\nJ "), 1024)
        run = self.clock["runs"][1]
        self.assertEqual(paint.policy_rows(run, "fifo", 8)[30], "J 30 509227947 517227947 - -")
        self.assertEqual(paint.policy_rows(run, "latest", 8)[30], "J 30 - - 501228703 31")
        self.assertEqual(paint.policy_rows(run, "latest", 8)[31], "J 31 509227947 517227947 - -")

    def test_complete_then_promote_before_equal_time_reads(self):
        origin = (1 << 64) - 20_000_000
        run = {"origin_ns":str(origin), "frames":[
            {"slot":slot, "receive_ns":str(origin+offset)}
            for slot, offset in ((5,0), (3,1_000_000), (4,4_000_000), (6,4_000_000), (1,4_000_000))]}
        self.assertEqual(paint.policy_rows(run, "latest", 4), [
            "J 5 0 4000000 - -", "J 3 4000000 8000000 - -", "J 4 - - 4000000 6",
            "J 6 - - 4000000 1", "J 1 8000000 12000000 - -"])
        self.assertEqual(paint.policy_rows(run, "fifo", 4)[-1], "J 1 16000000 20000000 - -")

    def test_record_or_clock_edits_rejected_even_with_new_digest(self):
        original = self.proof["stdout"]
        for old, new in (("J 30 - - 501228703 31", "J 30 - - 501228703 29"),
                         ("J 30 509227947 517227947", "J 30 509227948 517227948"),
                         ("POLICY latest 8", "POLICY fifo 8"),
                         ("ENDPOLICY\n", "")):
            raw = original.replace(old, new, 1)
            self.assertNotEqual(original, raw)
            forged = {**self.proof, "stdout":raw, "stdout_sha256":sha256(raw.encode("ascii")).hexdigest()}
            with self.subTest(change=old), self.assertRaises(ValueError):
                paint.verify(forged, self.clock)
        with self.assertRaises(ValueError):
            paint.verify({**self.proof, "pid":0}, self.clock)
        with self.assertRaises(ValueError):
            paint.verify(self.proof, {**self.clock, "stdout_sha256":"a"*64})

    def test_clock_extent_bound_and_untrusted_input_do_not_reach_ssh(self):
        run = self.clock["runs"][-1]
        final = run["frames"][-1]
        original = f"FRAME {final['slot']} {final['deadline_ns']} {final['receive_ns']}\n"
        late = int(run["origin_ns"]) + paint.MAX_ELAPSED_NS + 1
        changed = f"FRAME {final['slot']} {final['deadline_ns']} {late}\n"
        outside = display_clock.rebuild(self.clock["stdout"].replace(original, changed))
        with patch.object(paint.subprocess, "run") as run_ssh:
            with self.assertRaisesRegex(ValueError, "exact renderer"):
                paint.capture(["ssh", "lab"], outside)
            with self.assertRaises(ValueError):
                paint.capture(["ssh", "lab"], {"stdout":"malformed"})
            run_ssh.assert_not_called()

    def test_acquisition_failures(self):
        with self.assertRaisesRegex(RuntimeError, "Connect"):
            paint.capture(None, self.clock)
        with patch.object(paint.subprocess, "run", side_effect=subprocess.TimeoutExpired("ssh", 18)):
            with self.assertRaisesRegex(RuntimeError, "timed out"):
                paint.capture(["ssh", "lab"], self.clock)
        failed = subprocess.CompletedProcess([], 1, b"", b"queue audit unavailable")
        with patch.object(paint.subprocess, "run", return_value=failed):
            with self.assertRaisesRegex(RuntimeError, "queue audit unavailable"):
                paint.capture(["ssh", "lab"], self.clock)
        with patch.object(paint.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, b"END\n", b"")):
            with self.assertRaises(ValueError):
                paint.capture(["ssh", "lab"], self.clock)


if __name__ == "__main__":
    unittest.main()
