from contextlib import redirect_stderr, redirect_stdout
from copy import deepcopy
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from xml.etree import ElementTree

from tools import check_qnx_bit as bit
import ventilation_target as vent


class OneBitReplay(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original = bit.read_capture(bit.ARCHIVE)
        cls.runs = bit.verify(cls.original)

    def test_four_processes_same_input_and_exactly_one_changed_bit_per_edit(self):
        programs = bit.programs()
        self.assertEqual(4, len({r["pid"] for r in self.runs.values()}))
        self.assertEqual(programs["baseline"], programs["restored"])
        self.assertEqual(programs["baseline"], vent.model_bytes())
        for name, mask in (("comment", 0x20), ("changed", 0x02)):
            edits = [a ^ b for a, b in zip(programs["baseline"], programs[name]) if a != b]
            self.assertEqual(edits, [mask])
        for name, run in self.runs.items():
            self.assertEqual(sha256(programs[name]).hexdigest(), run["source_sha256"])
            self.assertEqual(len(run["samples"]), 251)
            self.assertEqual([r["time_ms"] for r in run["samples"]], list(range(0, 5001, 20)))

    def test_ordinary_lung_endpoint_still_rejects_both_nonstandard_programs(self):
        for name in bit.TRIALS:
            raw = self.original["runs"][name]["stdout"].encode("ascii")
            if name in ("comment", "changed"):
                with self.assertRaisesRegex(ValueError, "source"):
                    vent.decode(raw, "obstructed", 1, "live")
            else:
                self.assertEqual(vent.decode(raw, "obstructed", 1, "live")["samples"], self.runs[name]["samples"])

    def test_full_precision_matches_and_peak(self):
        for name in bit.TRIALS:
            differences = bit.compare(self.runs, name)
            self.assertEqual(differences, {k: 251 if name == "changed" and k.startswith("left_") else 0
                                           for k in vent.FIELDS})
        t, delta = bit.peak(self.runs, "changed")
        self.assertEqual(t, 700)
        self.assertAlmostEqual(delta, 112.564190, places=6)
        self.assertEqual(self.runs["baseline"]["samples"][35]["right_ml"], 321.270563)
        self.assertEqual(self.runs["changed"]["samples"][35]["right_ml"], 321.270563)

    def test_tampered_output_fails_even_with_a_recomputed_digest(self):
        run = self.original["runs"]["changed"]
        source = self.runs["changed"]["source_sha256"]
        interpreter = run["stdout"].split("INTERPRETER ")[1].splitlines()[0]
        edits = [
            ("283.925551", "283.925552"), ("700 15.", "701 15."),
            (source, self.runs["baseline"]["source_sha256"]),
            (interpreter, "f"*64), ("QNX 8.0.0 x86pc", "QNX 8.0.0 aarch64le"),
            (str(self.runs["changed"]["pid"]), str(self.runs["comment"]["pid"])),
            ("obstructed", "symmetric"), ("\n", "\r\n")
        ]
        for old, new in edits:
            with self.subTest(old=old), self.assertRaises(ValueError):
                study = deepcopy(self.original)
                self.assertIn(old, run["stdout"])
                trial = study["runs"]["changed"]
                trial["stdout"] = trial["stdout"].replace(old, new, 1)
                trial["stdout_sha256"] = sha256(trial["stdout"].encode("ascii")).hexdigest()
                bit.verify(study)

    def test_strict_import_shape_and_read_only_verification(self):
        trial = self.original["runs"]["baseline"]
        for change in (None, [], True, {"schema": bit.SCHEMA}, {**self.original, "passed": True},
                       {**self.original, "reference_source": "# replacement"},
                       {**self.original, "runs": {**self.original["runs"], "baseline": {**trial, "verdict": 1}}},
                       {**self.original, "runs": {**self.original["runs"], "changed": trial}}):
            with self.subTest(kind=type(change)), self.assertRaises(ValueError):
                bit.verify(change)
        with tempfile.TemporaryDirectory() as tmp, patch.object(vent, "_run_model") as run:
            path = Path(tmp) / "saved.json"
            raw = bit.serialize(self.original).encode("ascii")
            path.write_bytes(raw.replace(b"\n", b"\r\n"))
            self.assertEqual(bit.read_capture(path), self.original)
            for bad in (b"\xff", b"x"*(bit.MAX_BYTES+1), b'{"schema":"a","schema":"b"}', b"["*5000):
                path.write_bytes(bad)
                with redirect_stderr(StringIO()), self.assertRaises(SystemExit) as failed:
                    bit.main(["--verify", str(path)])
                self.assertEqual(failed.exception.code, 2)
            for options in (["--qnx-ssh", "unused"], ["--capture", str(path), "--qnx-ssh", "ok"],
                            ["--capture", str(path.parent/"new.json"), "--qnx-ssh", "-oAnything"]):
                with redirect_stderr(StringIO()), self.assertRaises(SystemExit) as failed:
                    bit.main(options)
                self.assertEqual(failed.exception.code, 2)
            run.assert_not_called()

    def test_capture_only_sends_versioned_programs_and_publishes_a_complete_set(self):
        calls = []
        def transport(ssh, preset, program):
            calls.append((ssh, preset, program))
            name = bit.TRIALS[len(calls)-1]
            return self.original["runs"][name]["stdout"].encode("ascii"), 45
        with tempfile.TemporaryDirectory() as tmp, redirect_stdout(StringIO()):
            path = Path(tmp)/"data.json"
            args = ["--capture", str(path), "--qnx-ssh", "guest"]
            with patch.object(vent, "_run_model", side_effect=RuntimeError("interrupted")):
                with redirect_stderr(StringIO()), self.assertRaises(SystemExit):
                    bit.main(args)
                self.assertFalse(path.exists())
            with patch.object(vent, "_run_model", side_effect=transport):
                self.assertEqual(bit.main(args), 0)
            self.assertEqual(bit.read_capture(path), self.original)
        self.assertEqual([s for _, _, s in calls], list(bit.programs().values()))
        for ssh, preset, _ in calls:
            self.assertIn("StrictHostKeyChecking=yes", ssh)
            self.assertIn("BatchMode=yes", ssh)
            self.assertEqual(ssh[-1], "guest")
            self.assertEqual(preset, "obstructed")
        with patch.object(vent, "model_bytes", return_value=b"untrusted"), patch.object(vent, "_run_model") as run:
            with self.assertRaises(ValueError):
                bit.acquire(["ssh", "guest"])
            run.assert_not_called()

    def test_cli_expected_changes_and_strict_build_gate_have_separate_exit_codes(self):
        with tempfile.TemporaryDirectory() as tmp:
            for name in (None, *bit.TRIALS[1:]):
                out = Path(tmp) / f"{name}.xml"
                cmd = [sys.executable, str(bit.ROOT / "tools/check_qnx_bit.py"), "--junit", str(out)]
                result = subprocess.run(cmd+([] if name is None else ["--case", name]), capture_output=True, text=True)
                self.assertEqual(result.returncode, int(name == "changed"), result.stderr)
                suite = ElementTree.parse(out).getroot()
                self.assertEqual(int(suite.attrib["tests"]), 15 if name is None else 5)
                self.assertEqual(int(suite.attrib["failures"]), 2 if name == "changed" else 0)
                self.assertEqual([t.get("name") for t in suite if t.find("failure") is not None],
                                 ["left_ml", "left_ml_s"] if name == "changed" else [])
                original = out.read_bytes()
                second = subprocess.run(cmd, capture_output=True)
                self.assertEqual(second.returncode, 2)
                self.assertEqual(original, out.read_bytes())


if __name__ == "__main__":
    unittest.main()
