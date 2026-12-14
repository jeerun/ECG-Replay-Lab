"""Reproduce the QNX organ router checks without SSH, an SDP or a GPU."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from xml.etree import ElementTree

from tools.capture_continuity import input_table
from tools.capture_kernel import traced_command
from tools.capture_motion import excerpt, motion_table

ROOT = Path(__file__).resolve().parents[1]
RUN = json.loads((ROOT / "evidence/qnx-motion.json").read_text(encoding="ascii"))


class MotionTest(unittest.TestCase):
    def test_probe_is_bound_to_both_waveform_tables(self):
        source = (ROOT / "native/motion.c").read_bytes().replace(b"\r\n", b"\n")
        self.assertEqual(RUN["source"], source.decode("ascii"))
        self.assertEqual(RUN["source_sha256"], hashlib.sha256(source).hexdigest())
        table = motion_table()
        self.assertEqual(hashlib.sha256(table).hexdigest(), RUN["table_sha256"])
        projected = b"".join(b",".join(row.split(b",")[:4]) + b"},\n" for row in table.splitlines())
        self.assertEqual(projected, input_table())
        self.assertEqual(len(table.splitlines()), 420)
        self.assertEqual(len(RUN["stdout"].splitlines()), 1689)
        self.assertEqual(RUN["kernel"]["events"].count(":SND_MESSAGE "), 1681)
        self.assertIn("tracelogger", traced_command(False))

    def test_excerpt_drops_unrelated_processes_and_text(self):
        rows = []
        for line in RUN["kernel"]["events"].splitlines():
            _, text = line.split(" ", 1)
            rows.append(text)
        rows.extend(["private unrelated message", "path:/tmp/private",
                     "t:0x00000000 CPU:00 COMM         :REPLY_MESSAGE   tid:1 pid:11",
                     "t:0x00000000 CPU:00 COMM         :REPLY_MESSAGE   tid:1 pid:938013 private"])
        data = excerpt(RUN["stdout"].encode(), b"binary", "\n".join(rows).encode())["events"]
        self.assertNotIn("private", data)
        self.assertNotIn("pid:11\n", data)
        self.assertEqual(len(data.splitlines()), len(rows) - 4)
        with self.assertRaises(ValueError):
            excerpt(RUN["stdout"].encode(), b"binary", b"TRACE_CPU_NUM:: 1\n")

    @unittest.skipUnless(shutil.which("node"), "Node.js required")
    def test_fault_injection_is_a_machine_readable_ci_failure(self):
        with tempfile.TemporaryDirectory() as scratch:
            for policy, errors in (("sequence", 1), ("route", 0)):
                dst = Path(scratch) / (policy + ".xml")
                proc = subprocess.run(["node", ROOT / "tools/check_motion.mjs", "--policy", policy,
                                       "--junit", dst], cwd=scratch, capture_output=True, timeout=30)
                self.assertEqual(proc.returncode, errors, proc.stderr)
                suite = ElementTree.parse(dst).getroot()
                self.assertEqual(int(suite.get("failures")), errors)
                self.assertEqual(len(suite.findall("testcase")), 4)
                self.assertEqual(len(suite.findall("testcase/failure")), errors)


if __name__ == "__main__":
    unittest.main()
