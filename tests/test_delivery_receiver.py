"""Run a receiver through the frozen C checks and the independent host scorer."""
from contextlib import redirect_stdout
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from xml.etree import ElementTree
from zipfile import ZipFile

from native.build import host_compiler
from tools import check_receiver as check

ROOT = Path(__file__).resolve().parents[1]
SAMPLES = ROOT / "examples/packet-timing"
TOOL = ROOT / "tools/check_receiver.py"


def sample(name):
    return (SAMPLES / (name + ".csv")).read_bytes().replace(b"\r\n", b"\n")


@unittest.skipUnless(shutil.which("node"), "Node.js required")
class ReceiverTests(unittest.TestCase):
    def setUp(self):
        try:
            host_compiler()
        except SystemExit:
            self.skipTest("C11 compiler required")
        scratch = tempfile.TemporaryDirectory(prefix="Receiver tests ")
        self.addCleanup(scratch.cleanup)
        self.work = Path(scratch.name)
        self.input = self.work / "my capture.csv"
        self.input.write_bytes(sample("bug").replace(b"\n", b"\r\n"))
        self.out = self.work / "build results"

    def run_cli(self, *args, status=0):
        child = subprocess.run([sys.executable, "-B", TOOL, "--input", self.input.name,
                                "--out", self.out.name, *args], cwd=self.work,
                               timeout=60, capture_output=True)
        self.assertEqual(child.returncode, status, (child.stdout[:160], child.stderr[:300]))
        return child.stdout

    def test_local_only_fixes_the_prior_display_without_claiming_a_guest(self):
        self.run_cli()
        report = json.loads((self.out / "receiver.json").read_bytes())
        self.assertTrue(report["pass"] and report["host"]["pass"])
        self.assertIsNone(report["qnx"])
        self.assertIsNone(report["same_display"])
        self.assertIsNone(report["first_difference"])
        self.assertEqual(report["input_sha256"], sha256(sample("bug")).hexdigest())
        self.assertEqual(report["sources"], json.loads((ROOT / "evidence/qnx-delivery.json").read_bytes())[
            "platform"]["fixed"]["sources"])
        self.assertEqual((self.out / "host.csv").read_bytes(), sample("safe"))
        self.assertIn(b"fixed", (self.out / "host-changes.csv").read_bytes())
        self.assertEqual(ElementTree.parse(self.out / "host.xml").getroot().get("failures"), "0")
        self.run_cli("--budget-us", "1", status=2)
        self.assertEqual(json.loads((self.out / "receiver.json").read_bytes()), report)

    def test_custom_receiver_without_prior_display_can_fail_the_gate(self):
        self.input.write_bytes(check.HEADER + b"\n4294967295,20,21\n0,22,23\n1,23,32\n")
        (self.work / "ours.h").write_text(
            "static int receive_packet(uint32_t seq, uint64_t s, uint64_t r, uint64_t b, uint32_t *shown)\n"
            "{(void)s; (void)r; (void)b; *shown = seq; return 1;}\n", encoding="ascii")
        message = self.run_cli("--receiver", "ours.h", "--budget-us", "3", status=1)
        self.assertIn(b"1 display mismatch in 3 arrivals", message)
        self.assertIn(b"CSV line 4, packet 1, expected 0, displayed 1", message)
        report = json.loads((self.out / "receiver.json").read_bytes())
        self.assertFalse(report["pass"] or report["previous_display"])
        self.assertEqual(report["host"]["display_mismatches"], 1)
        self.assertFalse((self.out / "host-changes.csv").exists())
        self.assertEqual(ElementTree.parse(self.out / "host.xml").getroot().get("failures"), "1")

    def test_new_issue_gets_a_separate_line_even_if_a_previous_issue_remains(self):
        self.input.write_bytes(check.DISPLAY + b"\n0,0,200000,0\n1,201000,202000,1\n2,203000,204000,2\n")
        (self.work / "blank.h").write_text(
            "static int receive_packet(uint32_t seq, uint64_t s, uint64_t r, uint64_t b, uint32_t *shown)\n"
            "{(void)s; (void)r; (void)b; *shown = seq; return seq == 0;}\n", encoding="ascii")
        result = self.run_cli("--receiver", "blank.h", status=1)
        self.assertIn(b"CSV line 2, packet 0, expected blank, displayed 0", result)
        self.assertIn(b"First new mismatch at CSV line 3, packet 1", result)

    def test_bad_settings_and_invalid_receiver_never_publish_a_pass(self):
        self.run_cli("--budget-us", "0", status=2)
        self.run_cli("--qnx-ssh", "-bad", status=2)
        self.run_cli("--ssh-config", "unused", status=2)
        self.run_cli("--receiver", "absent.h", status=2)
        (self.work / "err.h").write_text(
            "static int receive_packet(uint32_t seq, uint64_t s, uint64_t r, uint64_t b, uint32_t *shown)\n"
            "{(void)seq; (void)s; (void)r; (void)b; (void)shown; return -1;}\n", encoding="ascii")
        self.run_cli("--receiver", "err.h", status=2)
        self.input.write_bytes(check.HEADER + b"\n0,10,1\n")
        self.run_cli(status=2)
        self.assertFalse(self.out.exists())

    def test_recorded_target_branch_is_compared_even_when_the_host_passes(self):
        # Run the real host compiler. Replay only the separately captured target output.
        program = check.run_program
        proof = json.loads((ROOT / "evidence/qnx-delivery.json").read_bytes())["platform"]["fault"]
        def use_recording(folder, ssh):
            if not ssh:
                return program(folder, None)
            self.assertEqual(sha256(sample("regressed")).hexdigest(), proof["qnx"]["csv_sha256"])
            return 1, sample("regressed"), proof["qnx"]["program_sha256"]
        with patch.object(check, "run_program", side_effect=use_recording), redirect_stdout(StringIO()):
            code = check.check(self.input, self.out, SAMPLES / "stuck-on-target.h", ssh=["fixture"])
        self.assertEqual(code, 1)
        result = json.loads((self.out / "receiver.json").read_bytes())
        self.assertTrue(result["host"]["pass"])
        self.assertFalse(result["qnx"]["pass"] or result["same_display"] or result["pass"])
        self.assertEqual(result["first_difference"], proof["first_difference"])
        self.assertEqual(result["sources"], proof["sources"])
        self.assertEqual((self.out / "platform-changes.csv").read_text().splitlines()[-1],
                         "5,73,73,72,73,qnx_only,0")
        self.assertEqual(ElementTree.parse(self.out / "qnx.xml").getroot().get("failures"), "1")

    def test_same_wrong_display_fails_and_changed_timestamps_stop_the_run(self):
        for data, status in ((sample("bug").replace(b"39000", b"39001"), 1), (sample("bug"), 0)):
            with patch.object(check, "run_program", return_value=(status, data, "f" * 64)):
                with self.assertRaises(ValueError):
                    check.check(self.input, self.out)
                self.assertFalse(self.out.exists())
        with patch.object(check, "run_program", return_value=(1, sample("bug"), "f" * 64)), redirect_stdout(StringIO()):
            code = check.check(self.input, self.out, ssh=["fixture"])
        self.assertEqual(code, 1)
        receipt = json.loads((self.out / "receiver.json").read_bytes())
        self.assertTrue(receipt["same_display"])
        self.assertFalse(receipt["pass"])
        self.assertIsNone(receipt["first_difference"])
        self.assertIn(b",both,1", (self.out / "platform-changes.csv").read_bytes())

    def test_maximum_run_matches_the_recorded_qnx_digests_and_only_diverges_at_the_end(self):
        data = json.loads((ROOT / "evidence/qnx-receiver-limit.json").read_bytes())
        src = self.work / "limit.csv"
        cmd = [sys.executable, "-B", SAMPLES / "make_limit.py", src]
        subprocess.run(cmd, check=True, capture_output=True, timeout=15)
        self.assertEqual(subprocess.run(cmd, capture_output=True, timeout=15).returncode, 2)
        self.assertEqual(len(src.read_bytes().splitlines()), 20001)
        # The normal and stuck JavaScript replays independently reconstruct the two CSVs.
        pack = self.work / "test.zip"
        cli = ["node", ROOT / "tools/check_delivery.mjs", "--input", src, "--kit", pack]
        self.assertEqual(subprocess.run(cli, capture_output=True, timeout=45).returncode, 1)
        with ZipFile(pack) as archive:
            archive.extractall(self.work)
        for key, mode in (("fault", ["--stuck"]), ("fixed", [])):
            receipt = data[key]
            self.assertEqual(receipt["input_sha256"], sha256(src.read_bytes()).hexdigest())
            self.assertEqual(receipt["packets"], 20000)
            for name, expected in receipt["sources"].items():
                path = SAMPLES / "stuck-on-target.h" if name == "receiver.h" and mode else self.work / name
                self.assertEqual(sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest(), expected)
            js = subprocess.run(["node", "test-receiver.mjs", *mode, "--save", key + ".csv"],
                                cwd=self.work, capture_output=True, timeout=45)
            self.assertEqual(js.returncode, int(bool(mode)))
            observed = (self.work / (key + ".csv")).read_bytes()
            self.assertEqual(sha256(observed).hexdigest(), receipt["qnx"]["csv_sha256"])
            self.assertEqual(receipt["same_display"], not mode)
            self.assertEqual(receipt["qnx"]["display_mismatches"], int(bool(mode)))
            self.assertEqual(receipt["host"]["csv_sha256"], data["fixed"]["qnx"]["csv_sha256"])
        self.assertEqual(data["fault"]["first_difference"],
                         {"csv_line": 20001, "sequence": 20000, "host": "20000", "qnx": "19999"})

    def test_guest_must_report_the_compiled_binary_and_qnx_platform(self):
        program = b"test fixture"
        header = check.SYSTEM + b"\nELF " + sha256(program).hexdigest().encode("ascii") + b"\n"
        for fake in (header.replace(b"QNX", b"non"), header[:-2] + b"x\n"):
            with patch.object(check, "compile_qnx", return_value=program), patch.object(
                    check.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, fake + sample("safe"))):
                with self.assertRaisesRegex(ValueError, "digest"):
                    check.run_program(ROOT / "build/test", ["fixture"])


if __name__ == "__main__":
    unittest.main()
