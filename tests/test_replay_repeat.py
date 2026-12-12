"""Compare and gate two QNX capture sets, keeping receipt reuse distinct from numerical drift."""
from contextlib import redirect_stderr, redirect_stdout
import copy
from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import replay_repeat as repeat
import window_target as window


CANDIDATE = window.ROOT / "evidence/qnx-repeat-candidate.json"
REFERENCE = window.ROOT / "evidence/no-worse-5840.replay.zip"
UNRELATED = window.ROOT / "evidence/budget-2480.replay.zip"


class CaptureRepeatTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.reference = window.load_capture(REFERENCE)[0]
        cls.candidate = window.load_capture(CANDIDATE)[0]

    def test_complete_grid_includes_all_eight_amounts_and_both_original_receipts(self):
        report = repeat.compare_captures(self.reference, self.candidate)
        self.assertEqual((report["samples_per_stream"], report["stream_count"], report["compared_values"]),
                         (1001, 4, 32032))
        self.assertEqual((report["receipts"], report["distinct_count"]), ("distinct", 4))
        self.assertTrue(report["passed"] and report["identical"])
        self.assertFalse(report["shared_baseline"])
        self.assertIsNone(report["first_difference"])
        self.assertEqual(report["differing_values"], 0)
        for stream in report["streams"]:
            role = stream["input"]
            for name, capture in (("reference", self.reference), ("candidate", self.candidate)):
                case = next(c for c in capture[role]["cases"] if c["preset"] == stream["preset"])
                self.assertEqual(stream[name + "_pid"], case["receipt"]["worker_pid"])
                self.assertEqual(stream[name + "_sha256"], case["receipt"]["stdout_sha256"])
            self.assertTrue(not stream["reused"] and stream["differing_samples"] == 0)
            self.assertEqual(stream["reference_waveform_sha256"], stream["candidate_waveform_sha256"])

    def test_reused_partial_and_shared_original_workers(self):
        reused = repeat.compare_captures(self.reference, self.reference)
        self.assertEqual((reused["receipts"], reused["distinct_count"], reused["identical"], reused["passed"]),
                         ("reused", 0, True, False))
        partial = {**self.candidate, "previous": self.reference["previous"]}
        report = repeat.compare_captures(self.reference, partial)
        self.assertEqual((report["receipts"], report["distinct_count"], report["identical"], report["passed"]),
                         ("partial", 2, True, False))
        self.assertEqual([s["reused"] for s in report["streams"]], [True, True, False, False])
        shared = repeat.compare_captures({**self.reference, "previous":None}, {**self.candidate, "previous":None})
        self.assertTrue(shared["shared_baseline"] and shared["passed"])
        self.assertEqual((shared["stream_count"], shared["compared_values"]), (2, 16016))

    def test_numeric_diagnostics_pick_earliest_time_before_stream_order(self):
        # Exercise drift diagnostics directly; CLI inputs always pass native validation first.
        candidate = copy.deepcopy(self.candidate)
        for role, preset, index, values in (("previous", "symmetric", 2, {8:"1.00000000"}),
                                           ("next", "obstructed", 0, {1:"-0.00000000"}),
                                           ("next", "obstructed", 1, {n:"3.00000001" for n in range(1, 9)})):
            case = next(c for c in candidate[role]["cases"] if c["preset"] == preset)
            lines = case["stdout"].splitlines()
            parts = lines[index + 6].split()
            for column, value in values.items():
                parts[column] = value
            lines[index + 6] = " ".join(parts)
            case["stdout"] = "\n".join(lines) + "\n"
        report = repeat.compare_captures(self.reference, candidate)
        self.assertFalse(report["identical"] or report["passed"])
        self.assertEqual((report["differing_values"], report["differing_samples"]), (9, 2))
        row = self.reference["next"]["cases"][1]["stdout"].splitlines()[7]
        self.assertEqual(report["first_difference"],
                         {"input":"next", "preset":"obstructed", "readout_ms":20, "field":"retained_left_u",
                          "column":2, "reference_line":8, "candidate_line":8,
                          "reference_value":row.split()[1], "candidate_value":"3.00000001"})

    def test_mismatched_identity_and_settings(self):
        for key in ("side", "sample_ms", "duration_ms", "start_index", "end_index"):
            case = copy.deepcopy(self.candidate)
            case["next"][key] = None
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "Incompatible"):
                repeat.compare_captures(self.reference, case)
        for key in repeat.INPUT_IDENTITY:
            case = copy.deepcopy(self.candidate)
            case["next"]["cases"][0]["receipt"][key] = "unrelated upstream"
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "Incompatible"):
                repeat.compare_captures(self.reference, case)
        for key in self.reference["view"]:
            view = {**self.candidate["view"], key:None}
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, "Incompatible"):
                repeat.compare_captures(self.reference, {**self.candidate, "view":view})
        with self.assertRaisesRegex(ValueError, "shared baseline"):
            repeat.compare_captures(self.reference, {**self.candidate, "previous":None})

    def test_cli_report_collision_and_gated_exit_codes(self):
        with TemporaryDirectory() as temp, redirect_stdout(StringIO()), redirect_stderr(StringIO()):
            out = Path(temp) / "repeat.json"
            args = ["--verify", str(REFERENCE), "--compare-capture", str(CANDIDATE)]
            self.assertEqual(window.main([*args, "--repeat-json", str(out), "--require-independent-repeat"]), 0)
            expected = repeat.report_bytes(repeat.compare_captures(self.reference, self.candidate))
            self.assertEqual(out.read_bytes(), expected)
            self.assertEqual(window.main(["--verify", str(REFERENCE), "--compare-capture", str(REFERENCE)]), 0)
            self.assertEqual(window.main(["--verify", str(REFERENCE), "--compare-capture", str(REFERENCE),
                                          "--require-independent-repeat"]), 1)
            for bad in (["--verify", str(REFERENCE), "--compare-capture", str(UNRELATED), "--repeat-json", str(out)],
                        [*args, "--repeat-json", str(REFERENCE)], [*args, "--repeat-json", str(CANDIDATE)],
                        ["--verify", str(REFERENCE), "--repeat-json", str(out)]):
                with self.subTest(args=bad), self.assertRaises(SystemExit) as exc:
                    window.main(bad)
                self.assertEqual(exc.exception.code, 2)
            self.assertEqual(out.read_bytes(), expected)


if __name__ == "__main__":
    unittest.main()
