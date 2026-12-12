"""Transport tests without a guest. Full guest transcript checks run in Node."""
from contextlib import redirect_stdout, redirect_stderr
from hashlib import sha256
from io import StringIO
import json
import re
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from tools import capture_qnx_recovery as probe


class RecoveryCollector(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.study = json.loads((probe.ROOT / "evidence/qnx-recovery.json").read_bytes())

    def test_fingerprints_include_transitive_local_sources(self):
        pending = {"loadstep_model.c", "recovery_target.c"}
        visited = set()
        while pending:
            name = pending.pop()
            visited.add(name)
            source = (probe.ROOT / "native" / name).read_text(encoding="utf-8")
            includes = re.findall(r'^\s*#\s*include\s+"([^"]+)"', source, re.M)
            pending.update(set(includes) - visited)
        self.assertEqual(visited, set(probe.fingerprints()))

    def test_source_digests_and_actual_guest_elf(self):
        self.assertEqual(probe.fingerprints(), self.study["source_sha256"])
        self.assertEqual(self.study["guest_elf_sha256"], self.study["cross_built_elf_sha256"])
        for run in self.study["runs"]:
            self.assertEqual(run["stdout_sha256"], sha256(run["stdout"].encode("ascii")).hexdigest())
            self.assertEqual(run["stdout"].splitlines()[1], "ELF " + self.study["guest_elf_sha256"])

    def test_compiled_bytes_and_fixed_command_go_only_to_the_selected_alias(self):
        binary = b"fixture"
        digest = sha256(binary).hexdigest()
        data = self.study["runs"][0]["stdout"].replace(self.study["guest_elf_sha256"], digest).encode("ascii")
        with tempfile.TemporaryDirectory() as tmp, redirect_stdout(StringIO()):
            path = Path(tmp) / "capture.json"
            with patch.object(probe, "build", return_value=binary), \
                    patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 0, data)) as run:
                probe.main(["--qnx-ssh", "example", "--runs", "1", "--out", str(path)])
            self.assertEqual(run.call_count, 1)
            cmd = run.call_args.args[0]
            self.assertEqual(cmd[-2], "example")
            self.assertIn("StrictHostKeyChecking=yes", cmd)
            self.assertIn("BatchMode=yes", cmd)
            self.assertEqual(cmd[-1], probe.COMMAND.replace("EXPECTED_DIGEST", digest))
            self.assertEqual(run.call_args.kwargs["input"], binary)
            content = json.loads(path.read_bytes())
            self.assertEqual(content["guest_elf_sha256"], digest)
            self.assertEqual(len(content["runs"]), 1)
            self.assertNotIn("example", path.read_text())

    def test_bad_results_and_missing_guest_never_publish_a_partial_file(self):
        raw = self.study["runs"][0]["stdout"].encode("ascii")
        with tempfile.TemporaryDirectory() as tmp, redirect_stderr(StringIO()), redirect_stdout(StringIO()):
            path = Path(tmp) / "capture.json"
            args = ["--qnx-ssh", "example", "--runs", "1", "--out", str(path)]
            for result in (subprocess.CompletedProcess([], 0, raw),  # different binary hash
                           subprocess.CompletedProcess([], 0, b""), subprocess.CompletedProcess([], 1, raw)):
                with patch.object(probe, "build", return_value=b"fixture"), patch.object(subprocess, "run", return_value=result):
                    with self.assertRaises(SystemExit) as error:
                        probe.main(args)
                    self.assertEqual(error.exception.code, 2)
                    self.assertFalse(path.exists())

    def test_malformed_target_or_existing_file_never_build_or_connect(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(probe, "build") as build, redirect_stderr(StringIO()):
            path = Path(tmp) / "new.json"
            for alias, count in (("-oOption", "1"), ("a b", "2"), ("local", "0"), ("local", "61")):
                with self.assertRaises(SystemExit):
                    probe.main(["--qnx-ssh", alias, "--runs", count, "--out", str(path)])
            path.write_text("original")
            with self.assertRaises(SystemExit):
                probe.main(["--qnx-ssh", "example", "--out", str(path)])
            self.assertEqual(path.read_text(), "original")
            build.assert_not_called()
