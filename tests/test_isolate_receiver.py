"""Stateful C reduction and reconstruction of the original line numbers."""
from base64 import b64decode
from contextlib import redirect_stdout
from io import StringIO
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile

from tools.isolate_receiver import Failure, failure, isolate, line_ranges, minimize

ROOT = Path(__file__).resolve().parents[1]


class Reduction(unittest.TestCase):
    def test_noncontiguous_and_nonmonotone(self):
        # The error needs two earlier transitions and a restoring transition.
        # Some shorter prefixes introduce another error instead.
        calls = set()

        def reproduces(ids):
            self.assertEqual(tuple(sorted(set(ids))), ids)
            self.assertIn(87, ids)
            self.assertNotIn(ids, calls)
            calls.add(ids)
            return {3, 50, 87}.issubset(ids) and (20 not in ids or 36 in ids)

        best, complete, count = minimize(98, 89, reproduces, 130)
        self.assertTrue(complete)
        self.assertEqual(count, len(calls))
        self.assertEqual(best, (3, 50, 87))
        self.assertEqual(line_ranges(best), [[5, 5], [52, 52], [89, 89]])

    def test_tail_dependency_and_stop_at_budget(self):
        tested = []
        result = minimize(6, 3, lambda rows: tested.append(rows) or 5 in rows)
        self.assertEqual(result, ((1, 5), True, len(tested)))
        self.assertIn((1,), tested)
        self.assertEqual(len(tested), len(set(tested)))
        self.assertEqual(minimize(4, 5, lambda rows: False, 1), ((0, 1, 2, 3), False, 1))
        self.assertEqual(minimize(1, 2, lambda _: self.fail()), ((0,), True, 0))
        self.assertEqual(minimize(20000, 20001, lambda _: True, 1), ((19999,), True, 1))
        with self.assertRaises(StopIteration):
            minimize(10, 5, lambda rows: next(iter([])))
        for args in [(0, 2, 3), (20001, 3, 2), (2, 1, 1), (2, 4, 2), (4, 3, 0), (4, 3, 257)]:
            with self.assertRaises(ValueError):
                minimize(*args[:2], lambda _: False, args[2])

    def test_first_mismatch_uses_original_line_and_display(self):
        first = {"csv_line": 3, "sequence": 7, "expected_sequence": 7, "displayed_sequence": None}
        self.assertEqual(failure(first, (31, 48)), Failure(50, 7, 7, None))
        self.assertNotEqual(failure(first, (31, 48)), failure(first, (31, 47)))
        self.assertNotEqual(failure(first, (31, 48)), failure({**first, "displayed_sequence": 0}, (31, 48)))
        self.assertIsNone(failure(None, (31, 48)))
        self.assertEqual(line_ranges((0, 1, 3, 4, 5, 8)), [[2, 3], [5, 7], [10, 10]])


@unittest.skipUnless(shutil.which("node"), "Node.js required")
class NativeTest(unittest.TestCase):
    def setUp(self):
        (ROOT / "build").mkdir(exist_ok=True)
        tmp = tempfile.TemporaryDirectory(dir=ROOT / "build")
        self.addCleanup(tmp.cleanup)
        self.folder = Path(tmp.name)
        self.input = self.folder / "input.csv"
        # The prior display values are deliberately wrong. They may not
        # influence the receiver or survive in the isolated arrivals.
        self.input.write_bytes(b"sequence,sent_us,received_us,displayed_sequence\r\n"
                               b"5,100,110,7\r\n9,200,220,2\r\n8,150,230,1\r\n10,300,320,0\r\n")
        self.header = self.folder / "callback.h"
        bad = (ROOT / "examples/packet-timing/stuck-on-target.h").read_text(encoding="ascii")
        self.header.write_text(bad.replace("#ifdef __QNXNTO__", "#if 1"), encoding="ascii")
        self.dest = self.folder / "reports"

    def test_compile_search_confirm_and_all_selections(self):
        with redirect_stdout(StringIO()):
            result = isolate(self.input, self.header, self.dest, reference=True, subsets=True)
        self.assertTrue(result["single_deletion_checked"])
        self.assertEqual(result["original_lines"], [3, 4, 5])
        self.assertEqual(result["first"], {"line": 5, "sequence": 10, "expected": 10, "displayed": 9})
        self.assertEqual(result["platform"], "host")
        self.assertTrue(result["control_pass"])
        self.assertEqual((self.dest / "reduced/packets.csv").read_bytes(),
                         b"sequence,sent_us,received_us\n9,200,220\n8,150,230\n10,300,320\n")
        cases = json.loads((self.dest / "subsets.json").read_bytes())
        self.assertEqual([x["mask"] for x in cases["cases"]], list(range(1, 8)))
        for x in cases["cases"]:
            self.assertEqual(x["original"]["receipt"]["pass"], x["mask"] != 7)
            self.assertTrue(x["control"]["receipt"]["pass"])
        for folder in ["reduced", "control"]:
            self.assertTrue((self.dest / folder / "review.html").is_file())
        self.assertNotIn(str(self.folder), json.dumps(cases))
        report = (self.dest / "isolation.html").read_text(encoding="utf-8")
        self.assertIn("Host app showed #9 instead of #10", report)
        self.assertNotIn(str(self.folder), report)
        self.assertNotIn("<script", report)
        archive = self.dest / "regression.zip"
        encoded = report.split("data:application/zip;base64,")[1].split('"')[0]
        self.assertEqual(b64decode(encoded, validate=True), archive.read_bytes())
        with ZipFile(archive) as kit:
            self.assertNotIn("observed/qnx.csv", kit.namelist())
            self.assertEqual(kit.read("packets.csv"), (self.dest / "reduced/packets.csv").read_bytes())
            self.assertEqual(kit.read("control/host.csv"), (self.dest / "control/host.csv").read_bytes())
            self.assertEqual(kit.read("observed/host.csv"), (self.dest / "reduced/host.csv").read_bytes())
            for name in kit.namelist():
                self.assertNotIn(b"static int paused;", kit.read(name))
                self.assertNotIn(self.header.name.encode("utf-8"), kit.read(name))
        with self.assertRaisesRegex(ValueError, "new output"):
            isolate(self.input, self.header, self.dest)

    def test_host_demo_runs_without_a_guest_or_input_files(self):
        result = subprocess.run([sys.executable, "-B", ROOT / "tools/isolate_receiver.py",
                                 "--example", "--out", self.dest],
                                cwd=self.folder, timeout=120, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr[-400:])
        log = json.loads((self.dest / "isolation.json").read_bytes())
        self.assertTrue(log["example"])
        self.assertEqual(log["platform"], "host")
        self.assertIsNone(log["source"]["qnx"])
        self.assertEqual(log["source"]["packets"], 20000)
        self.assertEqual(log["original_lines"], [19999, 20000, 20001])
        self.assertTrue(log["control_pass"])
        self.assertIn("No target", (self.dest / "isolation.html").read_text(encoding="utf-8"))
        with self.assertRaisesRegex(ValueError, "example"):
            isolate(self.input, self.header, self.folder / "another", example=True)

    def test_passing_header_and_failed_fix(self):
        with redirect_stdout(StringIO()):
            with self.assertRaisesRegex(ValueError, "passed"):
                isolate(self.input, ROOT / "examples/packet-timing/stuck-on-target.h", self.dest)
            self.assertFalse(self.dest.exists())
            result = isolate(self.input, self.header, self.dest, trials=1, corrected=self.header)
        self.assertFalse(result["single_deletion_checked"])
        self.assertFalse(result["control_pass"])
        self.assertTrue((self.dest / "control/review.html").exists())
        page = (self.dest / "isolation.html").read_text(encoding="utf-8")
        self.assertIn("Search limit reached", page)
        self.assertIn("The control also failed", page)
