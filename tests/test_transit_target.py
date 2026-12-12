import copy
from hashlib import sha256
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import transit_target as t
import ventilation_target as lung


class TransitTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.archive = json.loads(t.ARCHIVE.read_bytes())
        cls.normal, cls.obstructed = cls.archive["cases"]

    def test_real_transcripts_bind_both_processes_and_replay_all_mass_transfers(self):
        self.assertEqual(self.archive["source_sha256"], sha256(t.model_bytes()).hexdigest())
        for run in self.archive["cases"]:
            checked = t.verify(run)
            upstream, raw = t.lung_input(run["preset"])
            self.assertEqual(checked["upstream_receipt"], upstream["receipt"])
            receipt = checked["receipt"]
            self.assertEqual(receipt["input_sha256"], sha256(raw).hexdigest())
            self.assertEqual(receipt["stdout_sha256"], sha256(checked["stdout"].encode()).hexdigest())
            self.assertNotEqual(receipt["worker_pid"], upstream["receipt"]["worker_pid"])
            self.assertEqual(receipt["sample_count"], 1001)
            self.assertEqual(checked["samples"][0], dict.fromkeys(("time_ms", *t.FIELDS), 0))
            for sample in checked["samples"]:
                self.assertLessEqual(abs(sample["input_u"] - sum(sample[k] for k in t.FIELDS[:-1])), 4e-8)
            delivered = sum(upstream["samples"][90][k] - upstream["samples"][0][k] for k in ("left_ml", "right_ml"))
            self.assertAlmostEqual(checked["samples"][90]["input_u"], 0.1*delivered, places=7)
            for sample in checked["samples"][90:]:
                self.assertEqual(sample["input_u"], checked["samples"][90]["input_u"])

    def test_asymmetric_branch_and_delayed_downstream_peaks(self):
        a, b = self.normal["samples"], self.obstructed["samples"]
        self.assertTrue(all(s["left_u"] == s["right_u"] for s in a))
        self.assertTrue(all(x["right_u"] == y["right_u"] for x,y in zip(a,b)))
        self.assertGreater(a[-1]["input_u"], b[-1]["input_u"])
        for trace, arterial, cerebral in ((a,2020,4040), (b,2280,4300)):
            peak = lambda key: max(trace, key=lambda s:s[key])["time_ms"]
            self.assertEqual((peak("arterial_u"), peak("brain_u")), (arterial, cerebral))
            self.assertEqual(trace[1]["brain_u"], 0)
            self.assertGreater(trace[1]["arterial_u"], 0)
            self.assertEqual(trace[90]["exhaled_u"], 0)
            self.assertGreater(trace[91]["exhaled_u"], 0)

    def test_mass_preserving_forgeries_driver_splices_and_false_provenance_are_rejected(self):
        src = self.obstructed
        row = src["stdout"].splitlines()[5 + 215]
        parts = row.split()
        parts[3] = f"{float(parts[3]) - 0.25:.8f}"
        parts[4] = f"{float(parts[4]) + 0.25:.8f}"
        self.assertRaisesRegex(ValueError, "Transfer differs", t.decode,
                               src["stdout"].replace(row," ".join(parts)).encode(), src["preset"], 1, "recorded")
        edits = [
            {**src,"mode":"live"},
            {**src,"upstream_stdout":self.normal["upstream_stdout"]},
            {**src,"upstream_receipt":{**src["upstream_receipt"],"worker_pid":99}},
            {**src,"receipt":{**src["receipt"],"input_sha256":"c"*64}},
            {**src,"samples":[*src["samples"][:-1], {**src["samples"][-1],"brain_u":True}]},
            {**src,"stdout":src["stdout"].replace(row,row.replace("4300 ","4301 ",1))},
        ]
        for edited in edits:
            with self.assertRaises(ValueError):
                t.verify(edited)

    def test_live_pipeline_sends_the_original_new_transaction_and_releases_after_timeout(self):
        src = self.normal
        archived_pid = src["upstream_receipt"]["worker_pid"]
        def lung_reply(pid):
            raw = src["upstream_stdout"].replace(str(archived_pid),str(pid),1)
            return lung.decode(raw.encode(), src["preset"], 11111, "live")
        new_lung = lung_reply(110011)
        # Both new upstream transactions produce the same six-column waveform.
        different_lung = lung_reply(110012)
        replacement = src["stdout"].replace(str(src["receipt"]["worker_pid"]),"120012",1)
        replacement = replacement.replace(src["upstream_receipt"]["stdout_sha256"], new_lung["receipt"]["stdout_sha256"])
        replacement = replacement.replace(" " + str(archived_pid) + "\n"," 110011\n",1)
        replies = (subprocess.TimeoutExpired("ssh", 15), subprocess.CompletedProcess([],0,replacement.encode(),b""))
        worker = t.TransitTarget(["ssh","example"])
        with patch.object(lung.VentilationTarget, "execute", return_value=new_lung) as upstream_call, \
             patch.object(t.subprocess,"run",side_effect=replies) as downstream_call:
            with self.assertRaisesRegex(RuntimeError, "timed out"):
                worker.execute({"preset":"symmetric"})
            fresh = worker.execute({"preset":"symmetric"})
        self.assertEqual(upstream_call.call_count, 2)
        self.assertTrue(downstream_call.call_args.kwargs["input"].endswith(new_lung["stdout"].encode()))
        self.assertEqual(t.verify(fresh),fresh)
        spliced = {**fresh,"upstream_receipt":different_lung["receipt"],"upstream_stdout":different_lung["stdout"]}
        with self.assertRaisesRegex(ValueError,"upstream lung waveform"):
            t.verify(spliced)

    def test_cli_reproduces_point_difference_and_rejects_tampering(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp)/"export.json"
            def invoke(case, *args):
                file.write_text(json.dumps(case),encoding="ascii")
                return subprocess.run([sys.executable,str(t.ROOT/"transit_target.py"),"--verify",str(file),*args],
                                      capture_output=True,text=True,cwd=t.ROOT)
            ok = invoke(self.obstructed,"--at-ms","4300")
            self.assertEqual(ok.returncode,0,ok.stderr)
            self.assertIn("brain_u=2.18269697",ok.stdout)
            self.assertIn("-0.27816522 U",ok.stdout)
            self.assertEqual(invoke(self.obstructed,"--at-ms","4301").returncode,2)
            altered = copy.deepcopy(self.obstructed)
            altered["samples"][215]["brain_u"] += 1
            self.assertEqual(invoke(altered).returncode,2)
        for invalid in (None,{},{"preset":[]},{"preset":"symmetric", "dose":1}):
            with self.assertRaises(ValueError):
                t.TransitTarget(None).execute(invalid)
        with self.assertRaisesRegex(RuntimeError,"Connect"):
            t.TransitTarget(None).execute({"preset":"obstructed"})

