import copy
import json
import subprocess
import unittest
from unittest.mock import patch

from tools import display_clock as clock


class DisplayClockTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.recording = json.loads(clock.DEFAULT.read_bytes())
        cls.stdout = cls.recording["stdout"]

    def test_original_stdout_reconstructs_all_tagged_frames(self):
        actual = clock.verify(self.recording)
        for run in actual["runs"]:
            self.assertEqual({row["slot"] for row in run["frames"]}, set(range(64)))
        # These are observations of the bundled run only; fresh trials can vary.
        received = []
        for run in actual["runs"]:
            row = next(frame for frame in run["frames"] if frame["slot"] == 30)
            received.append((int(row["receive_ns"]) - int(run["origin_ns"])) // 4_000_000 * 4)
        self.assertEqual(received, [484, 500])

    def test_decoded_fields_and_pins_must_match(self):
        for key, value in (("source_sha256", "0" * 64), ("stdout_sha256", "0" * 64), ("slots", True)):
            with self.subTest(field=key), self.assertRaises(ValueError):
                clock.verify({**self.recording, key:value})
        swapped = copy.deepcopy(self.recording)
        swapped["runs"].reverse()
        with self.assertRaises(ValueError):
            clock.verify(swapped)
        with self.assertRaises(ValueError):
            clock.rebuild(self.stdout.replace(clock.ELF_SHA, "0" * 64))
        with self.assertRaises(ValueError):
            clock.rebuild(self.stdout[:-1])

    def test_bad_tags_deadlines_and_timestamps_fail_reconstruction(self):
        frame = self.recording["runs"][0]["frames"][1]
        slot = frame["slot"]
        due = int(frame["deadline_ns"])
        received = frame["receive_ns"]
        original = f"FRAME {slot} {due} {received}\n"
        for changed in (f"FRAME 0 {due} {received}\n", f"FRAME {slot} {due+1} {received}\n",
                        f"FRAME {slot} {due} {due-1}\n", f"FRAME {slot} {due} {1<<64}\n"):
            with self.subTest(row=changed), self.assertRaises(ValueError):
                clock.rebuild(self.stdout.replace(original, changed))

    def test_stall_must_span_48ms_after_trigger_and_end_before_next_receive(self):
        stalled = self.recording["runs"][1]
        begin, end = int(stalled["stall_start_ns"]), int(stalled["stall_end_ns"])
        original = f"STALL {begin} {end}"
        for changed in (f"STALL {begin} {begin+clock.STALL_NS-1}",
                        f"STALL {int(stalled['origin_ns'])} {end}", f"STALL {begin} {end+10_000_000}"):
            with self.subTest(stall=changed), self.assertRaises(ValueError):
                clock.rebuild(self.stdout.replace(original, changed))
        previous_pid = self.recording["runs"][0]["pid"]
        with self.assertRaises(ValueError):
            clock.rebuild(self.stdout.replace(f"RUN stalled {stalled['pid']} ", f"RUN stalled {previous_pid} "))

    def test_accept_bunched_timestamps_and_preserve_receive_order(self):
        # Exchange two queued tags and use the same receive timestamp for both;
        # the probe and the file format preserve the receiver's actual ordering.
        r = self.recording["runs"][1]
        a, b = r["frames"][29:31]
        def line(row, timestamp):
            return f"FRAME {row['slot']} {row['deadline_ns']} {timestamp}\n"
        older = line(a, a["receive_ns"]) + line(b, b["receive_ns"])
        later = line(b, b["receive_ns"]) + line(a, b["receive_ns"])
        changed = clock.rebuild(self.stdout.replace(older, later))
        frames = changed["runs"][1]["frames"][29:31]
        self.assertEqual([f["slot"] for f in frames], [30, 29])
        self.assertEqual(frames[0]["receive_ns"], frames[1]["receive_ns"])

    def test_live_capture_reports_disconnected_timeout_and_worker_failure(self):
        with self.assertRaisesRegex(RuntimeError, "Connect"):
            clock.capture([])
        with patch.object(clock.subprocess, "run", side_effect=subprocess.TimeoutExpired("ssh", 18)):
            with self.assertRaisesRegex(RuntimeError, "timed out"):
                clock.capture(["ssh", "test"])
        fail = subprocess.CompletedProcess([], 1, b"", b"worker missing")
        with patch.object(clock.subprocess, "run", return_value=fail):
            with self.assertRaisesRegex(RuntimeError, "worker missing"):
                clock.capture(["ssh", "test"])


if __name__ == "__main__":
    unittest.main()
