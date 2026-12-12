import gzip
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from tools import bci_audit as audit


class BlindedEegTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.transcript=(audit.ROOT/"evidence"/audit.TRANSCRIPT).read_bytes()
        cls.raw=json.loads(gzip.decompress(cls.transcript))
        cls.work=tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.work.cleanup)
        subprocess.run([sys.executable,"native/build.py","bci-host","--output-dir",cls.work.name],
                       cwd=audit.ROOT,check=True,capture_output=True)
        cls.host=Path(cls.work.name)/("ecg-bci-host.exe" if os.name=="nt" else "ecg-bci-host")

    def test_benchmark_matches_pinned_input_annotations_and_independent_spectral_classifier(self):
        case=audit.reconstruct(self.transcript)
        self.assertEqual(case,json.loads((audit.ROOT/"evidence"/audit.REPORT).read_bytes()))
        self.assertEqual(len(case["trials"]),15)
        self.assertEqual(case["hits"],sum(t["correct"] for t in case["trials"]))
        self.assertEqual(case["receipt"]["ipc_messages"],1)

    def test_reject_disclosed_heldout_label_and_tampered_ground_truth(self):
        text=self.raw["input"].replace("\n? ","\nL ",1)
        result=subprocess.run([str(self.host)],input=text.encode("ascii"),capture_output=True,timeout=8)
        self.assertEqual(result.returncode,2)
        self.assertEqual(result.stdout,b"")
        meta=json.loads(json.dumps(self.raw["metadata"]))
        first=meta["trials"][0]
        first["cue"]="left" if first["cue"]=="right" else "right"
        with self.assertRaisesRegex(ValueError,"annotations"):
            audit.parse_input(self.raw["input"],meta)

    def test_zero_power_features_and_exact_ties_are_finite_and_stable(self):
        flat=" ".join(["0"]*960)
        lines=["BCI1 30 15",*(side+" "+flat for side in ["L","R"]*15+["?"]*15)]
        reply=subprocess.run([str(self.host)],input=("\n".join(lines)+"\n").encode("ascii"),
                             capture_output=True,check=True,timeout=8)
        rows=reply.stdout.decode("ascii").splitlines()[5:]
        self.assertEqual(len(rows),15)
        self.assertTrue(all(r.split()[2:4]==["L","0"] for r in rows))
