"""Checks offline packaging and the safe QNX capture boundary."""
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import shutil
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from tools import build_watchdog_workspace as builder
from tools import capture_watchdog as probe
from tools.watchdog_resources import watchdog_resources

ROOT = Path(__file__).resolve().parents[1]


class WatchdogKit(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Node.js required")
    def test_workspace_and_reference_receipts(self):
        with ZipFile(BytesIO(builder.workspace())) as archive:
            kit = {str(Path(n).relative_to(builder.FOLDER).as_posix()): archive.read(n)
                   for n in archive.namelist()}
            self.assertEqual(set(kit), {*builder.FILES, "README.md", "SHA256SUMS",
                                        "package.json", ".vscode/tasks.json"})
            self.assertEqual(len(kit), len(archive.namelist()))
        manifest = kit.pop("SHA256SUMS").decode("ascii").splitlines()
        self.assertEqual(manifest, [f"{hashlib.sha256(b).hexdigest()}  {p}" for p, b in sorted(kit.items())])
        tasks = json.loads(kit[".vscode/tasks.json"])["tasks"]
        self.assertEqual(len(tasks), 7)
        self.assertTrue(all(task["command"] == "node" and task["type"] == "process" for task in tasks))
        diagnostic = r"C:\path with spaces\run.txt:313:1: error: short [ECG213]"
        self.assertTrue(re.match(tasks[0]["problemMatcher"]["pattern"]["regexp"], diagnostic))
        self.assertEqual(json.loads(kit["package.json"])["type"], "module")
        parts = json.loads(watchdog_resources(ROOT))
        for key in "abc":
            self.assertEqual(parts[key].encode(), kit[f"evidence/watchdog-{key}.txt"])
        self.assertEqual(parts["probe"].encode(), kit["native/watchdog.c"])

    @unittest.skipUnless(shutil.which("node"), "Node.js required")
    @patch.object(probe, "ssh_command", return_value=["verified-alias"])
    def test_capture_preserves_rejected_control_and_checks_digest(self, _):
        binary = b"fixture"
        text = (ROOT / "evidence/watchdog-c.txt").read_bytes().replace(b"\r\n", b"\n")
        body = re.sub(rb"ELF [a-f0-9]{64}", b"ELF " + hashlib.sha256(binary).hexdigest().encode(), text)

        def guest(cmd, _folder, src, _executable, guest_script):
            self.assertEqual(cmd, ["verified-alias"])
            self.assertEqual(guest_script, probe.COMMAND)
            self.assertEqual((ROOT / src).read_text(), (ROOT / "native/watchdog.c").read_text())
            return binary, body

        with patch.object(probe, "on_guest", side_effect=guest):
            self.assertEqual(probe.capture("alias", None), body)
        for invalid in (text, body.split(b"\nPULSE 96", 1)[0] + b"\n"):
            with patch.object(probe, "on_guest", return_value=(binary, invalid)):
                with self.assertRaises(ValueError):
                    probe.capture("alias", None)
