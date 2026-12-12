"""Independently check the stage file downloaded from the workbench."""
import json
from pathlib import Path
import unittest

from comparison_verifier import verify_stage_difference


EVIDENCE = Path(__file__).resolve().parents[1] / "evidence"


class ComparisonReportTests(unittest.TestCase):
    def setUp(self):
        names = ("qnx-stage-1-comparison.json", "qnx-flight-recorder.json",
                 "qnx-instrumented-cadence-fail.json")
        self.report, self.subject, self.reference = (json.loads((EVIDENCE / n).read_bytes()) for n in names)

    def test_download_agrees_with_both_qnx_ledgers(self):
        self.assertEqual(verify_stage_difference(self.report, self.subject, self.reference), (1, 124, 124))

    def test_one_nanosecond_edit_is_detected(self):
        interval = self.report["reference"]["stage_evidence"]["intervals"][108]
        interval["to_ns"] = str(int(interval["to_ns"]) + 1)
        with self.assertRaisesRegex(ValueError, r"reference.*intervals\[108\].to_ns"):
            verify_stage_difference(self.report, self.subject, self.reference)

    def test_swapped_side_and_changed_summary_fail(self):
        with self.assertRaisesRegex(ValueError, r"subject.run_id"):
            verify_stage_difference(self.report, self.reference, self.subject)
        self.report["delta_reference_minus_subject_ms"]["mean"] = 0
        with self.assertRaisesRegex(ValueError, "delta_reference_minus_subject_ms.mean"):
            verify_stage_difference(self.report, self.subject, self.reference)
