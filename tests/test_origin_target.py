import copy
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import origin_target as origin


class OriginTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.proof = json.loads(origin.ARCHIVE.read_bytes())

    def test_recorded_qnx_omission_checks_both_workers_and_every_native_sample(self):
        proof = origin.verify_document(self.proof)
        self.assertEqual((proof["source_index"], proof["side"]), (0, "left"))
        for case, full in zip(proof["cases"], origin.recorded_inputs()):
            raw = case["stdout"]
            r = case["receipt"]
            self.assertEqual(r["transit_stdout_sha256"], full["receipt"]["stdout_sha256"])
            self.assertEqual(r["ventilation_stdout_sha256"], full["upstream_receipt"]["stdout_sha256"])
            self.assertEqual(r["stdout_sha256"], sha256(raw.encode()).hexdigest())
            self.assertEqual(r["source_sha256"], sha256(origin.model_bytes()).hexdigest())
            self.assertEqual(r["waveform_sha256"], sha256(raw.split("\n",6)[6].encode()).hexdigest())
            for full_row, effect, text in zip(full["samples"], case["samples"], raw.splitlines()[6:]):
                vals = list(map(float, text.split()[1:]))
                self.assertTrue(all(abs(full_row[key]-muted-effect[key]) < 1e-10
                                    for key,muted in zip(origin.FIELDS,vals)))
                self.assertEqual(effect["right_u"], 0)
            self.assertEqual(case["samples"][0]["left_u"], 0)
            self.assertEqual(case["samples"][1]["brain_u"], 0)
        self.assertEqual([c["samples"][129]["brain_u"] for c in proof["cases"]], [.07742188,.01914147])

    def test_opposing_selection_has_separate_pair_and_positive_signed_difference(self):
        late = json.loads(origin.OPPOSING.read_bytes())
        self.assertEqual(origin.verify_document(late), late)
        self.assertEqual((late["source_index"],late["side"]), (44,"left"))
        normal, blocked = [c["samples"][129]["brain_u"] for c in late["cases"]]
        self.assertEqual((normal,blocked), (.00220849,.00582695))
        self.assertAlmostEqual(blocked-normal,.00361846,places=8)
        with self.assertRaisesRegex(ValueError, "relabeled live"):
            origin.verify_document({**late,"mode":"live"})
        with self.assertRaises(ValueError):
            origin.verify_document({**late,"cases":[late["cases"][0],self.proof["cases"][1]]})

    def test_tampered_pair_rejected_even_with_self_consistent_subtraction_and_hashes(self):
        def altered_native(proof):
            case = proof["cases"][0]
            lines = case["stdout"].splitlines()
            fields = lines[6+129].split(" ")
            fields[4] = f"{float(fields[4]) - .001:.8f}"
            fields[8] = f"{float(fields[8]) + .001:.8f}"
            lines[6+129] = " ".join(fields)
            case["stdout"] = "\n".join(lines)+"\n"
            case["samples"][129]["brain_u"] = float(fields[8])
            case["receipt"]["stdout_sha256"] = sha256(case["stdout"].encode()).hexdigest()
            case["receipt"]["waveform_sha256"] = sha256(("\n".join(lines[6:])+"\n").encode()).hexdigest()
        def splice(proof):
            proof["cases"][0] = proof["cases"][1]
        def modify_samples(proof):
            proof["cases"][0]["samples"][129]["brain_u"] = .6
        def forged_vent(proof):
            c = proof["cases"][0]
            c["stdout"] = c["stdout"].replace(c["receipt"]["ventilation_stdout_sha256"], "0"*64)
            c["receipt"]["ventilation_stdout_sha256"] = "0"*64
            c["receipt"]["stdout_sha256"] = sha256(c["stdout"].encode()).hexdigest()
        for edit in (altered_native, splice, modify_samples, forged_vent):
            changed = copy.deepcopy(self.proof)
            edit(changed)
            with self.assertRaises(ValueError):
                origin.verify_document(changed)
        with self.assertRaisesRegex(ValueError, "relabeled live"):
            origin.verify_document({**self.proof, "mode":"live"})

    def test_end_of_pulse_sides_and_causality(self):
        samples = origin.transit.lung_input("obstructed")[0]["samples"]
        for i in (0,29,89):
            left, right, both = [list(origin.single_interval(samples, i, side)) for side in ("left", "right", "both")]
            self.assertTrue(all(x == (0,0,0,0) for x in both[:i+1]))
            self.assertEqual(both[i+1][3], 0)
            self.assertGreater(both[i+2][3], 0)
            self.assertTrue(all(a[1]==0 and b[0]==0 for a,b in zip(left,right)))
            for a,b,c in zip(left,right,both):
                for x,y,z in zip(a,b,c):
                    self.assertAlmostEqual(x+y,z,places=12)

    def test_strict_selection_and_timeout_recovery(self):
        target = origin.OriginTarget(["ssh","test"])
        for payload in ({"side":"left","source_index":True},{"side":"left","source_index":90},
                        {"side":"left","source_index":-1},{"side":"both","source_index":0,"debug":True},
                        {"side":["right"],"source_index":0},None):
            with self.assertRaises(ValueError):
                target.execute(payload)
        with self.assertRaisesRegex(RuntimeError,"Connect"):
            origin.OriginTarget([]).execute({"side":"right","source_index":89})
        with patch.object(origin.subprocess,"run",side_effect=subprocess.TimeoutExpired("ssh",15)):
            for _ in range(2):
                with self.assertRaisesRegex(RuntimeError,"timed out"):
                    target.execute({"side":"right","source_index":89})

    def test_saved_cursor_cli_and_invalid_imports(self):
        point = {"schema":origin.POINT, "view":{"preset":"symmetric", "mode":"difference","at_ms":2580}, "proof":self.proof}
        self.assertEqual(origin.verify_document(point),point)
        for edit in ({"at_ms":2581},{"at_ms":True},{"at_ms":-20},{"preset":"other"},{"mode":"bad"}):
            with self.assertRaises(ValueError):
                origin.verify_document({**point,"view":{**point["view"],**edit}})
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "point.json"
            path.write_text(json.dumps(point),encoding="ascii")
            cmd = [sys.executable, str(origin.ROOT/"origin_target.py"), "--verify", str(path)]
            result = subprocess.run(cmd,cwd=origin.ROOT,text=True,capture_output=True)
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertIn("readout 2580 ms",result.stdout)
            self.assertIn("+0.05828041 U",result.stdout)
            another = subprocess.run([*cmd,"--at-ms","0"],cwd=origin.ROOT,text=True,capture_output=True)
            self.assertIn("readout 0 ms",another.stdout)
            bad = subprocess.run([*cmd,"--at-ms","1"],cwd=origin.ROOT,text=True,capture_output=True)
            self.assertEqual(bad.returncode,2)


if __name__ == "__main__":
    unittest.main()
