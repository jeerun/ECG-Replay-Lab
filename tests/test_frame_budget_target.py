import json
from hashlib import sha256
import subprocess
import unittest
from unittest.mock import patch

from tools import display_clock, frame_budget_target as budget


class FrameBudgetTargetTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.clock = json.loads(display_clock.DEFAULT.read_bytes())
        cls.proof = json.loads(budget.DEFAULT.read_bytes())

    def test_archived_grid_and_adjacent_cost_outcomes(self):
        lines = budget.verify(self.proof, self.clock)["stdout"].splitlines()
        self.assertEqual(sum(line.startswith("C ") for line in lines), 640)
        reference, stall = "\n".join(lines).split("ENDRUN")[:2]
        for row in ("C 18750 latest 513209089 - - 44 7",
                    "C 19000 latest - 500629695 31 43 8",
                    "C 19250 latest 507459089 - - 43 8"):
            self.assertIn(row, reference.splitlines())
        self.assertIn("C 26750 fifo 833704936 - - 31 0", stall.splitlines())
        self.assertIn("C 27000 fifo 841454936 - - 30 0", stall.splitlines())

    def test_relative_integer_ns_and_inclusive_beat_at_uint64_origins(self):
        origin = (1 << 64) - 1_000_000_000

        def make_run(receipts):
            return {"origin_ns":str(origin), "frames":[{"slot":slot, "receive_ns":str(origin + offset)}
                                                        for slot, offset in receipts]}

        run = make_run([(30,839_750_000), (3,839_750_001), (6,839_999_999), (8,840_000_000), (1,840_000_001)])
        self.assertEqual(budget.cell(run, "latest", 250), "C 250 latest 840000000 - - 1 1")
        self.assertEqual(budget.cell(run, "fifo", 250), "C 250 fifo 840000000 - - 1 0")
        for stamp, count in ((840_000_000,1), (840_000_001,0)):
            run = make_run([(2,839_900_000), (30,839_999_999), (47,stamp)])
            self.assertEqual(budget.cell(run, "latest", 250), f"C 250 latest - {stamp} 47 0 {count}")

    def test_rehashed_ledger_tampering_and_wrong_clock_fail(self):
        original = self.proof["stdout"]
        for old, new in (("C 250 fifo", "C 500 fifo"),
                         ("500629695 31 43 8", "500629695 32 43 8"),
                         ("833704936 - - 31 0", "833704935 - - 31 0"),
                         ("507459089 - - 43 8", "507459089 - - 44 8"),
                         ("ENDRUN\n", "")):
            raw = original.replace(old, new, 1)
            self.assertNotEqual(original, raw)
            edited = {**self.proof, "stdout":raw, "stdout_sha256":sha256(raw.encode("ascii")).hexdigest()}
            with self.subTest(edit=old), self.assertRaises(ValueError):
                budget.verify(edited, self.clock)
        with self.assertRaises(ValueError):
            budget.verify({**self.proof, "pid":0}, self.clock)
        new_pid = self.clock["runs"][0]["pid"] + 1
        raw = self.clock["stdout"].replace(f"RUN normal {new_pid-1} ", f"RUN normal {new_pid} ")
        with self.assertRaisesRegex(ValueError, "receiver clock"):
            budget.verify(self.proof, display_clock.rebuild(raw))

    def test_unsafe_extent_and_malformed_clock_never_reach_guest(self):
        run = self.clock["runs"][-1]
        last = run["frames"][-1]
        prefix = f"FRAME {last['slot']} {last['deadline_ns']} "
        limit = int(run["origin_ns"]) + budget.MAX_ELAPSED_NS
        def change(value):
            return display_clock.rebuild(self.clock["stdout"].replace(prefix + last["receive_ns"], prefix + str(value)))
        self.assertEqual(budget.verified_clock(change(limit))["runs"][-1]["frames"][-1]["receive_ns"], str(limit))
        with patch.object(budget.subprocess, "run") as ssh:
            with self.assertRaisesRegex(ValueError, "exact frame-budget"):
                budget.capture(["ssh", "lab"], change(limit + 1))
            with self.assertRaises(ValueError):
                budget.capture(["ssh", "lab"], {"stdout":"FRAME_BUDGET_CLOCK\nexit 1\n"})
            ssh.assert_not_called()

    def test_transport_and_partial_guest_responses(self):
        with self.assertRaisesRegex(RuntimeError, "Connect"):
            budget.capture(None, self.clock)
        with patch.object(budget.subprocess, "run", side_effect=subprocess.TimeoutExpired("ssh", 18)):
            with self.assertRaisesRegex(RuntimeError, "timed out"):
                budget.capture(["ssh", "lab"], self.clock)
        for proc, err in ((subprocess.CompletedProcess([], 1, b"", b"guest failed"), RuntimeError),
                          (subprocess.CompletedProcess([], 0, b"FRAMEBUDGET1\n", b""), ValueError)):
            with patch.object(budget.subprocess, "run", return_value=proc), self.assertRaises(err):
                budget.capture(["ssh", "lab"], self.clock)


if __name__ == "__main__":
    unittest.main()
