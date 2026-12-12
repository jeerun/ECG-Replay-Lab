from hashlib import sha256
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from ventilation_target import ARCHIVE, PRESETS, ROOT, VentilationTarget, decode, model_bytes, verify


class VentilationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.archive = json.loads(ARCHIVE.read_bytes())
        cls.runs = cls.archive["cases"]

    def test_archived_stdout_and_every_measurement_match_the_closed_form_solution(self):
        self.assertEqual(self.archive["source_sha256"], sha256(model_bytes()).hexdigest())
        self.assertEqual(tuple(r["preset"] for r in self.runs), PRESETS)
        for run in self.runs:
            raw = run["stdout"].encode("ascii")
            receipt = run["receipt"]
            self.assertEqual(run, decode(raw, run["preset"], receipt["host_elapsed_ns"], "recorded"))
            self.assertEqual(receipt["stdout_sha256"], sha256(raw).hexdigest())
            self.assertEqual(receipt["sample_count"], 251)
            self.assertEqual(receipt["guest_system"], self.archive["guest_system"])
            self.assertEqual(receipt["interpreter_sha256"], "81b71072736bde2fa934545a37bb067cf6e8756dc4cd182034c6af654ba9b1f4")
            first, at_switch, last = (run["samples"][i] for i in (0, 90, 250))
            self.assertEqual({**first,"time_ms":5000}, last)
            self.assertEqual((first["airway_cmh2o"], at_switch["airway_cmh2o"]), (15, 5))
            for side in ("left", "right"):
                volume = side + "_ml"
                flow = side + "_ml_s"
                self.assertEqual(max(row[volume] for row in run["samples"]), at_switch[volume])
                self.assertTrue(all(row[flow] > 0 for row in run["samples"][:90]))
                self.assertTrue(all(row[flow] < 0 for row in run["samples"][90:250]))

    def test_obstruction_only_changes_the_left_compartment(self):
        symmetric, obstructed = (r["samples"] for r in self.runs)
        for a, b in zip(symmetric, obstructed):
            for suffix in ("_ml", "_ml_s"):
                self.assertEqual(a["left" + suffix], a["right" + suffix])
                self.assertEqual(a["right" + suffix], b["right" + suffix])
        self.assertEqual(obstructed[25]["left_ml"], 136.436030)
        self.assertEqual(obstructed[25]["right_ml"], 291.313600)
        self.assertEqual(obstructed[125]["left_ml"], 151.531681)
        self.assertEqual(obstructed[125]["right_ml"], 28.683358)
        self.assertLess(obstructed[90]["left_ml"] - obstructed[0]["left_ml"],
                        obstructed[90]["right_ml"] - obstructed[0]["right_ml"])

    def test_tampering_missing_grid_and_wrong_units_fail(self):
        run = self.runs[1]
        raw = run["stdout"].encode("ascii")
        edits = [(b"136.436030", b"137.436030"), (b"16.259086", b"0.016259"),
                 (b"QNX 8.0.0", b"Linux x86"), (b"INTERPRETER ", b"INTERPRETER x"),
                 (b"1800 5.", b"1801 5."), (self.archive["source_sha256"].encode(), b"0" * 64),
                 (b"obstructed", b"symmetric")]
        for before, after in edits:
            self.assertIn(before, raw)
            with self.subTest(before=before), self.assertRaises(ValueError):
                decode(raw.replace(before, after), "obstructed", 1, "live")
        with self.assertRaises(ValueError):
            decode(raw[:raw.rfind(b"\n", 0, -1) + 1], "obstructed", 1, "live")

    def test_offline_bad_requests_and_retry_after_failed_guest(self):
        for request in [None, {}, {"preset":True}, {"preset":[]}, {"preset":"symmetric; date"},
                        {"preset":"obstructed","extra":1}]:
            with self.subTest(request=request), self.assertRaises(ValueError):
                VentilationTarget(None).execute(request)
        with self.assertRaisesRegex(RuntimeError, "Connect"):
            VentilationTarget(None).execute({"preset":"symmetric"})
        runner = VentilationTarget(["ssh", "test-target"])
        archived = self.runs[0]
        raw = archived["stdout"].replace(str(archived["receipt"]["worker_pid"]), "100021", 1).encode("ascii")
        responses = (subprocess.TimeoutExpired("ssh", 12), subprocess.CompletedProcess([], 0, raw, b""))
        with patch("ventilation_target.subprocess.run", side_effect=responses) as call:
            with self.assertRaisesRegex(RuntimeError, "timed out"):
                runner.execute({"preset":"symmetric"})
            checked = runner.execute({"preset":"symmetric"})
        self.assertEqual(call.call_args.kwargs["input"], model_bytes())
        self.assertEqual(checked["mode"], "live")
        self.assertEqual(checked["samples"], self.runs[0]["samples"])

    def test_host_cli_replays_and_rejects_modified_exports(self):
        run = self.runs[0]
        with tempfile.TemporaryDirectory() as temp:
            file = Path(temp) / "breath.json"
            def invoke(source):
                file.write_text(json.dumps(source), encoding="ascii")
                return subprocess.run([sys.executable, str(ROOT/"ventilation_target.py"), "--verify", str(file)],
                                      cwd=ROOT, capture_output=True, text=True)
            result = invoke(run)
            self.assertEqual(result.returncode, 0)
            self.assertIn(run["receipt"]["stdout_sha256"], result.stdout)
            altered = {**run, "receipt":{**run["receipt"], "waveform_sha256":"a"*64}}
            self.assertNotEqual(invoke(altered).returncode, 0)
            self.assertNotEqual(invoke({**run, "mode":"live"}).returncode, 0)
            self.assertNotEqual(invoke({"schema":"unrelated"}).returncode, 0)
        bad = run["stdout"].replace(run["receipt"]["interpreter_sha256"], "a"*64)
        with self.assertRaisesRegex(ValueError, "interpreter"):
            verify(decode(bad.encode("ascii"), run["preset"], 10, "live"))
