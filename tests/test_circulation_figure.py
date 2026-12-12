"""The shareable figure must use the same sample and reference pressure as the CI report."""
import json
from pathlib import Path
import unittest
import xml.etree.ElementTree as ET

from tools.circulation_diff import compare, injected
from tools.circulation_figure import render

ROOT = Path(__file__).resolve().parents[1]


class CirculationFigure(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.study = json.loads((ROOT / "evidence/qnx-circulation-live.json").read_bytes())

    def labels(self, report):
        image = ET.fromstring(render(self.study, report))
        self.assertFalse(any(name.endswith("script") for name in (node.tag for node in image.iter())))
        return [node.text for node in image.iter("{http://www.w3.org/2000/svg}text")]

    def test_reference_uses_saved_position(self):
        labels = self.labels(compare(self.study, None, "native"))
        for text in ("PASS", "0 differing rows", "636 ms", "B8 / 636 ms"):
            self.assertIn(text, labels)

    def test_first_fault_anchors_both_panels(self):
        report = compare(self.study, injected(self.study), "injected")
        labels = self.labels(report)
        for text in ("FAIL", "First fault · timestamp", "320 ms", "B8 / 316 ms", "4 ms", "124.315538", "123.409004"):
            self.assertIn(text, labels)

    def test_digest_failure_preserves_context_without_identifying_a_sample(self):
        candidate = injected(self.study)
        candidate["source_waveform_sha256"] = "0" * 64
        candidate["samples"][0]["ao_mmhg"] = 99999
        labels = self.labels(compare(self.study, candidate, "file"))
        self.assertIn("Source digest differs", labels)
        self.assertIn("Host series withheld · source digest differs", labels)
        self.assertNotIn("Consumed", labels)
        self.assertIn("636 ms", labels)

    def test_outlier_at_start_of_beat_is_clipped_to_window(self):
        candidate = injected(self.study)
        sample = candidate["samples"][0]
        sample.update(time_ms=0, source_time_ms=0, ao_mmhg=1e300)
        labels = self.labels(compare(self.study, candidate, "file"))
        self.assertIn("First fault · pressure", labels)
        self.assertIn("1.0000e+300", labels)
