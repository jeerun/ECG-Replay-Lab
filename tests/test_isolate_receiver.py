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
from unittest.mock import patch
import xml.etree.ElementTree as ET
from zipfile import ZipFile

from tools import trace_receiver as ipc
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
        self.assertTrue(result["full_pass"])
        self.assertTrue(result["validation_pass"])
        validation = (self.dest / "validation.json").read_bytes()
        self.assertIn(b"5,100,110,7", validation)
        self.assertNotIn(self.header.name.encode(), validation)
        self.assertNotIn(b"static int paused", validation)
        self.assertNotIn(str(self.folder).encode(), validation)
        status = json.loads((self.dest / "validation-summary.json").read_bytes())
        self.assertEqual(status["platform"], "host")
        self.assertTrue(status["pass"])
        self.assertEqual(status["original_failure_line"], 5)
        self.assertEqual(ET.parse(self.dest / "validation.xml").getroot().get("tests"), "2")
        require = subprocess.run(["node", ROOT / "tools/check_fix.mjs", "--require-qnx",
                                  "--input", self.dest / "validation.json"], cwd=self.folder, timeout=30,
                                 capture_output=True)
        self.assertEqual(require.returncode, 2)
        self.assertIn(b"Missing QNX", require.stderr)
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
            self.assertNotIn("validation.json", kit.namelist())
            self.assertNotIn("validation_pass", cases)
            for name in kit.namelist():
                self.assertNotIn(b"5,100,110,7", kit.read(name))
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
        self.assertTrue(log["full_pass"])
        self.assertTrue(log["validation_pass"])
        self.assertIn("No target", (self.dest / "isolation.html").read_text(encoding="utf-8"))
        with self.assertRaisesRegex(ValueError, "example"):
            isolate(self.input, self.header, self.folder / "another", example=True)

    def test_regression_only_on_full_capture_rejects_patch(self):
        run = subprocess.run([sys.executable, "-B", ROOT / "tools/isolate_receiver.py", "--example",
                              "--trial-fix", "--out", self.dest], cwd=self.folder, timeout=120, capture_output=True)
        self.assertEqual(run.returncode, 1, run.stderr[-400:])
        log = json.loads((self.dest / "isolation.json").read_bytes())
        self.assertTrue(log["control_pass"])
        self.assertFalse(log["full_pass"])
        self.assertFalse(log["validation_pass"])
        summary = json.loads((self.dest / "validation-summary.json").read_bytes())
        self.assertEqual(summary["platform"], "host")
        self.assertEqual(summary["reduced"]["sides"][0]["errors"], 0)
        side = summary["full"]["sides"][0]
        self.assertEqual((side["fixed"], side["remaining"], side["new_errors"]), (1, 0, 78))
        self.assertEqual(side["first"], {"csv_line": 257, "sequence": 256, "expected": 256, "displayed": 255})
        suite = ET.parse(self.dest / "validation.xml").getroot()
        self.assertEqual(suite.get("failures"), "1")
        self.assertIn("CSV line 257", suite.find("./testcase/failure").get("message"))
        self.assertIn("Full", (self.dest / "validation.html").read_text("utf-8"))
        with self.assertRaisesRegex(ValueError, "trial-fix"):
            isolate(self.input, self.header, self.folder / "bad", trial_fix=True)

    def test_bad_patch_on_short_input_rejects_even_when_full_passes(self):
        # A bad candidate only works if arrival 5 initializes its screen.
        candidate = self.folder / "candidate.h"
        candidate.write_text("""
static int receive_packet(uint32_t seq, uint64_t sent, uint64_t received,
                          uint64_t limit, uint32_t *shown)
{
    static struct delivery_state screen;
    static int seen;
    if (seq == 5) seen = 1;
    delivery_step(&screen, seq, sent, received, limit);
    *shown = screen.sequence;
    return seen;
}
""", encoding="ascii")
        with redirect_stdout(StringIO()):
            result = isolate(self.input, self.header, self.dest, corrected=candidate)
        self.assertFalse(result["control_pass"])
        self.assertTrue(result["full_pass"])
        self.assertFalse(result["validation_pass"])
        summary = json.loads((self.dest / "validation-summary.json").read_bytes())
        self.assertFalse(summary["pass"])
        self.assertIsNone(summary["reduced"]["sides"][0]["first"]["displayed"])
        self.assertEqual(summary["reduced"]["sides"][0]["remaining"], 1)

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


@unittest.skipUnless(shutil.which("node"), "Node required to check QNX reply logs")
class ReceiverRepeat(unittest.TestCase):
    """Exercise the host capture path with recorded replies and a stand-in ELF."""

    def test_one_binary_two_replays_and_no_partial_output(self):
        bundle = json.loads((ROOT / "evidence/qnx-receiver-ipc.json").read_bytes())
        binary = b"test program for unit testing only"
        logs = []
        for pair in bundle["runs"]:
            saved = pair["guard"]
            logs.append(saved["log"].replace(saved["program_sha256"], ipc.digest(binary)).encode("ascii"))
        arrivals = [b",".join(row.split()[1:4]) for row in logs[0].splitlines()[3:]]
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            csv, out = folder / "packets.csv", folder / "recording"
            csv.write_bytes(b"\n".join([ipc.HEADER, *arrivals, b""]))
            with patch.object(ipc, "compile_qnx", return_value=binary) as compiler, \
                    patch.object(ipc, "run_binary", side_effect=logs) as send:
                self.assertEqual(ipc.trace(csv, None, 100000, [], out, repeat=True), 0)
                compiler.assert_called_once()
                self.assertEqual([args.args[1] for args in send.call_args_list], [binary, binary])
            for name, raw in zip(["trace.json", "trace-repeat.json"], logs):
                self.assertEqual(json.loads((out / name).read_bytes())["log_sha256"], ipc.digest(raw))
            self.assertEqual((out / "display.csv").read_bytes(), (out / "display-repeat.csv").read_bytes())
            with self.assertRaisesRegex(ValueError, "new result"):
                ipc.trace(csv, None, 100000, [], out, repeat=True)
            for bad, message in [(logs[0], "same log twice"), (logs[1].splitlines()[0], "checksum"),
                                 (b"\n".join(logs[1].splitlines()[:-1]), "Incomplete")]:
                with patch.object(ipc, "compile_qnx", return_value=binary), \
                        patch.object(ipc, "run_binary", side_effect=[logs[0], bad]):
                    with self.assertRaisesRegex(ValueError, message):
                        ipc.trace(csv, None, 100000, [], folder / "bad", repeat=True)
                    self.assertFalse((folder / "bad").exists())
