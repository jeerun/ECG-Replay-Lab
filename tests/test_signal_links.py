"""Compare the portable C guard with the two recorded QNX IPC transcripts."""
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from xml.etree import ElementTree

from native.build import host_compiler

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "tools/check_signal_links.mjs"
CAPTURE = ROOT / "evidence/qnx-signal-links.json"


@unittest.skipUnless(shutil.which("node"), "Node.js is required")
class SignalLinksTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.record = json.loads(CAPTURE.read_bytes())

    def test_host_c_reproduces_all_packets_and_decisions(self):
        try:
            compiler = host_compiler()
        except SystemExit:
            self.skipTest("A C11 compiler is required")
        with tempfile.TemporaryDirectory() as scratch:
            source = subprocess.run(["node", CLI, "--source"], cwd=scratch, check=True,
                                    capture_output=True, timeout=35).stdout
            self.assertEqual(hashlib.sha256(source).hexdigest(), self.record["program_sha256"])
            Path(scratch, "links.c").write_bytes(source)
            name = "links.exe" if os.name == "nt" else "links"
            extra = ["-D__USE_MINGW_ANSI_STDIO=1"] if os.name == "nt" else []
            subprocess.run([compiler, *extra, "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2",
                            "links.c", "-o", name], cwd=scratch, check=True, timeout=45)
            for mode, r in zip(("faults", "clean"), self.record["runs"]):
                raw = subprocess.run([Path(scratch, name), mode], cwd=scratch, check=True,
                                     capture_output=True, timeout=15).stdout.decode("ascii").splitlines()
                self.assertEqual((raw[0], raw[-1], len(raw)), ("HOST 1 " + mode, "END", 2102))
                expected = r["stdout"].splitlines()[3:-1]
                self.assertEqual(len(expected), 2100)
                for seen, qnx in zip(raw[1:-1], expected):
                    self.assertEqual(seen, qnx.rsplit(" ", 3)[0] + " 0 0 0")
            bad = subprocess.run([Path(scratch, name), "unknown"], cwd=scratch, capture_output=True, timeout=10)
            self.assertEqual(bad.returncode, 2)

    def test_policies_share_one_recording_and_emit_consistent_cli_exports(self):
        with tempfile.TemporaryDirectory() as scratch:
            for policy, leaks, errors in (("numbers", 591, 5), ("fields", 294, 3), ("linked", 0, 0)):
                dest = Path(scratch, policy)
                dest.mkdir()
                call = ["node", CLI, "--policy", policy, "--junit", "tests.xml",
                        "--json", "report.json", "--csv", "ticks.csv"]
                result = subprocess.run(call, cwd=dest, capture_output=True, timeout=30)
                self.assertEqual(result.returncode, int(bool(errors)), result.stderr)
                xml = ElementTree.parse(dest / "tests.xml").getroot()
                self.assertEqual(len(xml.findall("testcase")), 5)
                self.assertEqual(len(xml.findall("testcase/failure")), errors)
                data = json.loads((dest / "report.json").read_bytes())
                self.assertEqual(data["leaks"], leaks)
                self.assertEqual(data["stdout_sha256"], self.record["runs"][0]["sha256"])
                rows = list(csv.DictReader(io.StringIO((dest / "ticks.csv").read_text(encoding="ascii"))))
                self.assertEqual(len(rows), 2100)
                oxygen = rows[1680]
                self.assertEqual((oxygen["replay_ms"], oxygen["wrist_id_seen"], oxygen["wrist_id_expected"]),
                                 ("6720", "490", "560"))
                self.assertEqual(int(oxygen["oxygen_" + policy + "_released"]), int(policy != "linked"))
                self.assertLess(int(oxygen["optical_receive_line"]), int(oxygen["optical_reply_line"]))
            self.assertEqual(subprocess.run(call, cwd=dest, capture_output=True, timeout=30).returncode, 2)

    def test_corrupt_input_invalid_options_and_no_overwrite(self):
        with tempfile.TemporaryDirectory() as scratch:
            bad = Path(scratch, "bad.json")
            bad.write_bytes(b"{}")
            for args in (["--input", bad], ["--policy", "pressure"], ["--mode", "bad"],
                         ["--json", bad], ["--source", "--input", CAPTURE], ["--display", "pairs"],
                         ["--html", "out.html", "--ms", "-4"], ["--json", "x", "--csv", "x"]):
                proc = subprocess.run(["node", CLI, *args], cwd=scratch, capture_output=True, timeout=30)
                self.assertEqual(proc.returncode, 2, args)
                self.assertFalse(proc.stdout, args)
            self.assertEqual(bad.read_bytes(), b"{}")
            self.assertEqual(list(Path(scratch).iterdir()), [bad])


if __name__ == "__main__":
    unittest.main()
