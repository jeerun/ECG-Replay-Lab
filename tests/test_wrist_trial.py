"""Compile and run exactly the single file a developer downloads from the wrist test."""
from hashlib import sha256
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
CLI = ROOT / "tools/check_wrist_trial.mjs"
RECORD = ROOT / "evidence/qnx-wrist-trial.json"


@unittest.skipUnless(shutil.which("node"), "Node.js required")
class WristTrialTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.record = json.loads(RECORD.read_bytes())

    def setUp(self):
        self.working = tempfile.TemporaryDirectory(prefix="Wrist trial ")
        self.addCleanup(self.working.cleanup)
        self.folder = Path(self.working.name)

    def run_cli(self, *args, expected=0):
        result = subprocess.run(["node", CLI, *args], cwd=self.folder, timeout=30, capture_output=True)
        self.assertEqual(result.returncode, expected, result.stderr[:240])
        return result.stdout

    def compile_test(self, code):
        try:
            cc = host_compiler()
        except SystemExit:
            self.skipTest("C11 compiler required")
        (self.folder / "wrist.c").write_bytes(code)
        exe = self.folder / ("wrist.exe" if os.name == "nt" else "wrist")
        subprocess.run([cc, "-std=c11", "-O2", "-Wall", "-Wextra", "-Werror",
                        "wrist.c", "-o", exe.name], cwd=self.folder, timeout=50, check=True)
        return exe

    def test_download_matches_native_record_and_all_4200_votes(self):
        source = self.run_cli("--source")
        self.assertEqual(sha256(source).hexdigest(), self.record["program_sha256"])
        exe = self.compile_test(source)
        want = [line for line in self.record["stdout"].splitlines()
                if not line.startswith(("SYSTEM ", "ELF ", "LINKS "))]
        actual = subprocess.check_output([exe], timeout=10, cwd=self.folder).decode("ascii").splitlines()
        self.assertEqual([line for line in actual if not line.startswith("HOST ")], want)
        for policy, expected in (("packet", 1), ("latest", 1), ("sample", 1), ("linked", 0), ("unknown", 2)):
            result = subprocess.run([exe, policy], cwd=self.folder, capture_output=True, timeout=10)
            self.assertEqual(result.returncode, expected)
            if expected != 2:
                self.assertEqual(result.stdout.count(b"RULE "), 2)
                self.assertNotIn(b"VOTES ", result.stdout)

    def test_mutated_source_check_cannot_hide_behind_a_matching_id(self):
        program = self.run_cli("--source")
        self.run_cli("--before-c", "before.c")
        before = b"if (captured_ok == 1 && tag == captured_id) result |= LINKED;"
        self.assertEqual(program.count(before), 1)
        broken = (self.folder / "before.c").read_bytes()
        self.assertEqual(broken, program.replace(before, b"if (tag == captured_id) result |= LINKED;"))
        exe = self.compile_test(broken)
        result = subprocess.run([exe, "linked"], cwd=self.folder, capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 1)
        self.assertIn(b"RULE linked 21 0", result.stdout)
        self.assertIn(b"RULE linked 0 0", result.stdout)

    def test_replay_modified_compiled_output_and_detect_a_falsified_counter(self):
        program = self.run_cli("--source")
        original = b"if (captured_ok == 1 && tag == captured_id) result |= LINKED;"
        for change, shown, hidden in [(original, 0, 0),
                                      (b"if (tag == captured_id) result |= LINKED;", 21, 0),
                                      (original.replace(b"== captured_id", b"!= captured_id"), 21, 3843)]:
            exe = self.compile_test(program.replace(original, change))
            body = subprocess.check_output([exe], cwd=self.folder, timeout=10)
            (self.folder / "run.txt").write_bytes(body)
            stem = str(shown) + "-" + str(hidden)
            self.run_cli("--candidate", "run.txt", "--json", stem + ".json", "--junit", stem + ".xml",
                         expected=int(bool(shown or hidden)))
            data = json.loads((self.folder / (stem + ".json")).read_bytes())
            self.assertEqual([data["shown"], data["hidden"]], [shown, hidden])
            self.assertEqual(data["format"], "host")
            signature = sha256(body.replace(b"\r\n", b"\n")).hexdigest()
            self.assertEqual(data["candidate_sha256"], signature)
            self.assertEqual(ElementTree.parse(self.folder / (stem + ".xml")).getroot().get("name"), "wrist.candidate")
        self.run_cli("--candidate", "run.txt", "--rule", "linked", expected=2)
        self.run_cli("--candidate", "run.txt", "--c", "untrusted.c", expected=2)
        (self.folder / "run.txt").write_bytes(body.replace(b"RULE linked 21", b"RULE linked 0"))
        self.run_cli("--candidate", "run.txt", "--json", "forged.json", expected=2)
        self.assertFalse((self.folder / "forged.json").exists())

    def test_cli_produces_usable_reports_and_fails_closed(self):
        for rule, bad in (("packet", 1), ("latest", 2), ("sample", 1), ("linked", 0)):
            xml, js = rule + ".xml", rule + ".json"
            self.run_cli("--rule", rule, "--junit", xml, "--json", js,
                         "--c", rule + ".c", expected=int(bool(bad)))
            tree = ElementTree.parse(self.folder / xml)
            self.assertEqual(len(tree.findall("testcase/failure")), bad)
            self.assertEqual(tree.getroot().get("tests"), "2")
            result = json.loads((self.folder / js).read_bytes())
            self.assertEqual(result["scored"] + result["waiting"], 4200)
            self.assertEqual(result["pass"], not bad)
            self.assertEqual(result["program_sha256"], sha256((self.folder / (rule+".c")).read_bytes()).hexdigest())
        sentinel = self.folder / "linked.xml"
        original = sentinel.read_bytes()
        for args in (("--rule", "never"), ("--template", "none"), ("--junit", "linked.xml"),
                     ("--json", "new.json", "--junit", "linked.xml"),
                     ("--c", "new.json", "--json", "new.json"), ("--source", "--receipt", RECORD)):
            self.run_cli(*args, expected=2)
        self.assertEqual(sentinel.read_bytes(), original)
        self.assertFalse((self.folder / "new.json").exists())
        bogus = self.record.copy()
        bogus["source"] += "\n#error do not emit this program\n"
        bogus["source_sha256"] = sha256(bogus["source"].encode()).hexdigest()
        (self.folder / "fake.json").write_text(json.dumps(bogus), encoding="utf-8")
        self.run_cli("--receipt", "fake.json", "--c", "untrusted.c", expected=2)
        self.assertFalse((self.folder / "untrusted.c").exists())


if __name__ == "__main__":
    unittest.main()
