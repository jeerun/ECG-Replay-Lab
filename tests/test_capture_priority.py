"""Collect fixed probe bytes without requiring a guest in CI."""
from contextlib import redirect_stderr, redirect_stdout
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import re
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from tools import capture_qnx_priority as probe


class PriorityCollector(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.study = json.loads((probe.ROOT / "evidence/qnx-priority.json").read_bytes())

    def test_source_closure_binary_and_record_digests(self):
        visited, pending = set(), {"priority_target.c", "loadstep_model.c"}
        while pending:
            name = pending.pop()
            visited.add(name)
            source = (probe.ROOT / "native" / name).read_text(encoding="utf-8")
            pending.update(set(re.findall(r'^\s*#\s*include\s+"([^"]+)"', source, re.M)) - visited)
        self.assertEqual(visited, set(probe.fingerprints()))
        self.assertEqual(probe.fingerprints(), self.study["source_sha256"])
        self.assertEqual(self.study["guest_elf_sha256"], self.study["cross_built_elf_sha256"])
        for i, run in enumerate(self.study["runs"]):
            self.assertEqual(run["stdout_sha256"], sha256(run["stdout"].encode("ascii")).hexdigest())
            platform, elf, raw = run["stdout"].split("\n", 2)
            self.assertEqual(platform, "SYSTEM QNX 8.0.0 x86pc")
            self.assertEqual(elf, "ELF " + self.study["guest_elf_sha256"])
            self.assertTrue(probe.validate(raw.encode("ascii"), i))
            self.assertFalse(probe.validate(raw.encode("ascii"), i+1))

    def test_one_process_per_order_and_no_unverified_ssh_commands(self):
        binary = b"guest fixture"
        digest = sha256(binary).hexdigest()
        output = []
        for record in self.study["runs"][:4]:
            data = record["stdout"].replace(self.study["guest_elf_sha256"], digest).encode("ascii")
            output.append(subprocess.CompletedProcess([], 0, data))
        with tempfile.TemporaryDirectory() as tmp, redirect_stdout(StringIO()):
            path = Path(tmp) / "sample.json"
            with patch.object(probe, "build", return_value=binary), \
                    patch.object(subprocess, "run", side_effect=output) as run:
                probe.main(["--qnx-ssh", "ecg-bench", "--runs", "4", "--out", str(path)])
            self.assertEqual(len(run.call_args_list), 4)
            for i, call in enumerate(run.call_args_list):
                cmd = call.args[0]
                self.assertEqual(cmd[-2], "ecg-bench")
                self.assertIn("StrictHostKeyChecking=yes", cmd)
                self.assertIn("BatchMode=yes", cmd)
                self.assertIn(digest, cmd[-1])
                self.assertTrue(cmd[-1].endswith(f'"$dir/test" {i}\n'))
                self.assertEqual(call.kwargs["input"], binary)
                self.assertGreater(call.kwargs["timeout"], 0)
            data = json.loads(path.read_bytes())
            self.assertEqual(data["guest_elf_sha256"], digest)
            self.assertEqual(data["schema"], "ecg-qnx-priority/v1")
            self.assertEqual(len(data["runs"]), 4)
            self.assertNotIn(b"ecg-bench", path.read_bytes())
            self.assertNotIn(b"\r", path.read_bytes())

    def test_reject_bad_groups_host_and_existing_file_before_build(self):
        with tempfile.TemporaryDirectory() as tmp, redirect_stderr(StringIO()), patch.object(probe, "build") as build:
            path = Path(tmp) / "sample.json"
            for host, number in [("vm", "1"), ("vm", "33"), ("vm", "64"), ("-option", "4"), ("a b", "4")]:
                with self.assertRaises(SystemExit):
                    probe.main(["--qnx-ssh", host, "--runs", number, "--out", str(path)])
            path.write_bytes(b"keep")
            with self.assertRaises(SystemExit):
                probe.main(["--qnx-ssh", "ecg-bench", "--out", str(path)])
            build.assert_not_called()
            self.assertEqual(path.read_bytes(), b"keep")

    def test_incomplete_or_wrong_order_capture_cannot_be_written(self):
        binary = b"guest fixture"
        raw = self.study["runs"][0]["stdout"].replace(
            self.study["guest_elf_sha256"], sha256(binary).hexdigest()).encode("ascii")
        with tempfile.TemporaryDirectory() as tmp, redirect_stdout(StringIO()), redirect_stderr(StringIO()):
            path = Path(tmp) / "sample.json"
            for data in [raw[:-1], raw.replace(b"CALL 0", b"CALL 3"), raw.replace(b"QNX", b"BAD"),
                         raw.replace(b"130.511639", b"130.511638"), raw]:
                with patch.object(probe, "build", return_value=binary), \
                        patch.object(subprocess, "run", return_value=subprocess.CompletedProcess([], 0, data)):
                    with self.assertRaises(SystemExit):
                        probe.main(["--qnx-ssh", "vm", "--runs", "4", "--out", str(path)])
                self.assertFalse(path.exists())
