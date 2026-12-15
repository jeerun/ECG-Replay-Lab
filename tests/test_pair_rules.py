"""Exercise the standalone two-channel C test and its native receipt."""
from hashlib import sha256
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest

from native.build import host_compiler

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / "tools/check_pair_rules.mjs"
LOG = ROOT / "evidence/qnx-lung-pairs.json"


@unittest.skipUnless(shutil.which("node"), "Node.js required")
class PairRuleTest(unittest.TestCase):
    def test_generated_file_on_host(self):
        log = json.loads(LOG.read_bytes())
        with tempfile.TemporaryDirectory(prefix="Lung pair ") as folder:
            source = subprocess.check_output(["node", CLI, "--source"], cwd=folder, timeout=60)
            self.assertEqual(sha256(source).hexdigest(), log["source_sha256"])
            path = Path(folder)
            (path / "lung-pairs.c").write_bytes(source)
            try:
                compiler = host_compiler()
            except (RuntimeError, FileNotFoundError) as exc:
                self.skipTest(str(exc))
            binary = path / "pair-test.exe"
            subprocess.run([compiler, "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2",
                            "lung-pairs.c", "-o", binary], cwd=folder, check=True, timeout=60)
            output = []
            for arg, status in (("total", 1), ("channels", 1), ("rows", 1), ("exact", 0), ("all", 0)):
                result = subprocess.run([binary, arg], cwd=folder, capture_output=True, timeout=10)
                self.assertEqual(result.returncode, status)
                self.assertFalse(result.stderr)
                output.extend(result.stdout.decode("ascii").splitlines())
                output.append(f"EXIT {status}")
            self.assertEqual(log["host"], output)
            self.assertEqual(log["qnx"][2:], output)
            default = subprocess.check_output([binary], cwd=folder, timeout=10)
            self.assertEqual(default.decode("ascii").strip(), output[6])
            self.assertEqual(subprocess.run([binary, "unknown"], cwd=folder, capture_output=True,
                                             timeout=10).returncode, 2)

    def test_a_modified_receipt_fails_the_standalone_check(self):
        with tempfile.TemporaryDirectory(prefix="Lung check ") as folder:
            data = json.loads(LOG.read_bytes())
            subprocess.run(["node", CLI, "--check", LOG], cwd=folder, capture_output=True,
                           check=True, timeout=60)
            data["qnx"][2] = data["qnx"][2].replace("missed=14", "missed=0")
            path = Path(folder) / "modified.json"
            path.write_text(json.dumps(data), encoding="utf-8")
            result = subprocess.run(["node", CLI, "--check", path], cwd=folder, capture_output=True, timeout=60)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn(b"receipt did not match", result.stderr)
