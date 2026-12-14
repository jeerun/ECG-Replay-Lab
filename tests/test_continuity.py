"""Cross-check the offline collector, including negative host paths, without SSH."""
from contextlib import redirect_stderr, redirect_stdout
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from tools import capture_continuity as probe


class ContinuityTest(unittest.TestCase):
    def capture(self, repeat=False):
        filename = "qnx-continuity-repeat.json" if repeat else "qnx-continuity.json"
        return json.loads((probe.ROOT / "evidence" / filename).read_bytes())

    def test_c_source_and_waveform_table(self):
        table = probe.input_table()
        self.assertEqual(len(table.splitlines()), 420)
        self.assertEqual(table.splitlines()[0], b"{10638,8759,1626,0},")
        for doc in [self.capture(), self.capture(True)]:
            self.assertEqual(probe.digest(table), doc["table_sha256"])
            self.assertEqual(doc["inputs"], probe.SOURCES)
            self.assertEqual(doc["source"], (probe.ROOT / "native/continuity.c").read_text("ascii"))
            self.assertEqual(probe.digest(doc["source"].encode("ascii")), doc["source_sha256"])
            for run in doc["runs"]:
                self.assertEqual(probe.digest(run["stdout"].encode("ascii")), run["sha256"])

    def test_changed_waveform_rejected_before_compiling(self):
        with patch.dict(probe.SOURCES, {"qnx-ventilation.json": "0" * 64}), patch.object(probe, "on_guest") as guest:
            with self.assertRaisesRegex(ValueError, "Unexpected QNX source"):
                probe.collect(["ssh", "unused"])
        guest.assert_not_called()

    def test_collection_rejects_mismatched_target_identity(self):
        with patch.object(probe, "on_guest", return_value=(b"probe", b"SYSTEM X\nEND\n")), \
                patch.object(probe.subprocess, "run") as command:
            command.return_value.stdout = b"SYSTEM X\nEND\n"
            with self.assertRaisesRegex(ValueError, "Guest, executable or transcript"):
                probe.collect(["ssh", "unused"])
            self.assertEqual(command.call_args.kwargs["input"], b"probe")
            cmd = command.call_args.args[0][-1]
            self.assertIn(probe.digest(b"probe"), cmd)
            self.assertTrue(cmd.endswith('"$dir/test" late\n'))

    def test_no_remote_work_when_output_or_ssh_alias_invalid(self):
        with tempfile.TemporaryDirectory() as base, patch.object(probe, "collect") as guest:
            dest = Path(base) / "old.json"
            dest.write_bytes(b"before")
            for alias, name in [("host", dest), ("bad alias", Path(base) / "new.json")]:
                with redirect_stderr(io.StringIO()), self.assertRaises(SystemExit) as exc:
                    probe.main(["--qnx-ssh", alias, "--out", str(name)])
                self.assertEqual(exc.exception.code, 2)
            self.assertEqual(dest.read_bytes(), b"before")
            guest.assert_not_called()

    def test_only_node_validated_captures_are_persisted(self):
        with tempfile.TemporaryDirectory() as base, patch.object(probe, "collect") as guest:
            target = Path(base) / "new.json"
            argv = ["--qnx-ssh", "unused", "--out", str(target)]
            guest.return_value = self.capture()
            guest.return_value["runs"][0]["stdout"] = "END\n"
            with patch.object(probe.subprocess, "run", side_effect=probe.subprocess.CalledProcessError(2, "check")), \
                    redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                probe.main(argv)
            self.assertFalse(target.exists())
            guest.return_value = self.capture(True)
            with redirect_stdout(io.StringIO()):
                probe.main(argv)
            self.assertEqual(json.loads(target.read_bytes()), guest.return_value)
