from copy import deepcopy
import gzip
import json
import unittest

from loadstep_target import ARCHIVE, LoadStepTarget, decode, step_setting
from tools.loadstep_audit import TRANSCRIPT, audit_export, reconstruct
from test_pump_target import reference_cycle


class LoadStepTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.archive=json.loads(ARCHIVE.read_bytes())
        cls.packed=TRANSCRIPT.read_bytes()
        cls.raw=json.loads(gzip.decompress(cls.packed))["runs"][1]["qnx"]

    def test_transcripts_and_transient_integration(self):
        self.assertEqual(reconstruct(self.packed),self.archive)
        for run in self.archive["cases"]:
            for index in (3,7,8,12):
                beat=run["beats"][index]
                for (lv,arterial),row in zip(reference_cycle(beat),beat["samples"],strict=True):
                    self.assertAlmostEqual(lv,row["lv_ml"],delta=.003)
                    self.assertAlmostEqual(arterial,1.40*(row["ao_mmhg"]-.045*row["aortic_ml_s"]),delta=.003)
            changed=run["beats"][3]["summary"]
            self.assertGreater(abs(changed["cycle_inflow_ml"]-changed["cycle_outflow_ml"]),5)
            self.assertAlmostEqual(changed["cycle_inflow_ml"]-changed["cycle_outflow_ml"],changed["lv_cycle_change_ml"],places=5)

    def test_rejects_a_spliced_steady_beat_and_wrong_load(self):
        lines=self.raw.splitlines()
        size=(len(lines)-1)//13
        # Replace the first changed beat by its already adapted successor while
        # leaving the per-beat index intact. Its own rows remain internally consistent.
        start=1+3*size
        sliced=lines.copy()
        sliced[start+1:start+size]=lines[start+size+1:start+2*size]
        with self.assertRaisesRegex(ValueError,"share a state"):
            decode("\n".join(sliced).encode(),145,"qnx","recorded",None)
        with self.assertRaisesRegex(ValueError,"schedule"):
            decode(self.raw.replace("B 3 145","B 3 100").encode(),145,"qnx","recorded",None)

    def test_export_requires_exact_samples_and_native_receipt(self):
        original=self.archive["cases"][0]
        self.assertEqual(audit_export(original,self.archive),original)
        edited=deepcopy(original)
        edited["beats"][4]["samples"][37]["lv_ml"]+=0.01
        with self.assertRaisesRegex(ValueError,"beats differ"):
            audit_export(edited,self.archive)
        edited=deepcopy(original)
        edited["receipt"]["compute_ns"]+=1
        with self.assertRaisesRegex(ValueError,"timing"):
            audit_export(edited,self.archive)
        edited=deepcopy(original)
        edited["mode"]="live"
        with self.assertRaisesRegex(ValueError,"relabeled"):
            audit_export(edited,self.archive)

    def test_fixed_protocol_and_offline_error(self):
        for value in (100,True,"145",75.0,None):
            with self.assertRaises(ValueError):
                step_setting({"step_pct":value})
        with self.assertRaises(RuntimeError):
            LoadStepTarget(None).execute({"step_pct":145})
