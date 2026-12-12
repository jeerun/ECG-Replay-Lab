import json
from pathlib import Path
import unittest
from xml.etree import ElementTree as ET

from tools.qnx_compare_figure import duration, render

EVIDENCE = Path(__file__).resolve().parents[1] / "evidence"


class CompareFigure(unittest.TestCase):
    def test_example_labels_match_the_exported_report(self):
        for name in ("qnx-timing-comparison.json", "qnx-timing-limit.json"):
            with self.subTest(name=name):
                report = json.loads((EVIDENCE / name).read_bytes())
                svg = ET.fromstring(render(report))
                labels = [e.text for e in svg.iter("{http://www.w3.org/2000/svg}text")]
                self.assertIn(report["verdict"] + " BUDGET", labels)
                for row in report["rows"]:
                    self.assertIn(duration(row["delta"]["roundtrip_ns"], signed=True), labels)

    def test_single_nanosecond_change_is_visible(self):
        self.assertEqual(duration(-1, signed=True), "−1 ns")
        self.assertEqual(duration(1001, signed=True), "+1.001 µs")
