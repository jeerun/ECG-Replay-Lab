"""Replay host-only observations while preserving the stored native runs."""
import copy
import json
from pathlib import Path
import unittest

from tools.circulation_diff import compare, injected

ROOT = Path(__file__).resolve().parents[1]


class CirculationDiffTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        def load(name):
            return json.loads((ROOT/"evidence"/name).read_bytes())["cases"]
        cls.study = {"heart": next(r for r in load("qnx-loadstep.json") if r["step_pct"] == 145)}
        low, high = (r for r in load("qnx-cerebral.json") if r["step_pct"] == 145)
        cls.study.update(low=low, high=high)

    def test_injection_preserves_native_records_and_uses_the_previous_sample(self):
        baseline = json.dumps(self.study, sort_keys=True)
        self.assertEqual(compare(self.study, None, "native")["result"]["verdict"], "PASS")
        candidate = injected(self.study)
        result = compare(self.study, candidate, "injected")["result"]
        self.assertEqual((result["mismatched_rows"], result["compared_rows"]), (1, 5486))
        self.assertEqual((result["first"]["beat"], result["first"]["age_ms"]), (8, 4))
        self.assertEqual(json.dumps(self.study, sort_keys=True), baseline)

    def test_channel_identity_and_duplicate_observation(self):
        candidate = injected(self.study)
        row = candidate["samples"][0]
        row["channel"] = "bed_mmhg"
        self.assertEqual(compare(self.study, candidate, "file")["result"]["first"]["reason"], "channel")
        with self.assertRaises(ValueError):
            compare(self.study, candidate, "injected")
        candidate["samples"].append(copy.copy(row))
        with self.assertRaises(ValueError):
            compare(self.study, candidate, "file")

    def test_report_binds_source_waveform_and_guest_clocks(self):
        candidate = injected(self.study)
        candidate["source_waveform_sha256"] = "0"*64
        report = compare(self.study, candidate, "file")
        self.assertEqual(report["result"]["first"]["reason"], "source-digest")
        for arm in ("heart", "low", "high"):
            self.assertEqual(report["native"][arm]["reply_ns"], self.study[arm]["receipt"]["reply_ns"])

