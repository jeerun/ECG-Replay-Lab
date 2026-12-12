"""Check waveform matching, provenance and temporal order in paired Doppler exports."""
from copy import deepcopy
import json
import unittest

from doppler_target import ARCHIVE, CLOCKS
from tools.doppler_pair_audit import CONTROL, comparison_kind, verify_control, verify_pair


class DopplerPairTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.archive = json.loads(ARCHIVE.read_bytes())
        cls.control = json.loads(CONTROL.read_bytes())
        cls.baseline, cls.oblique, cls.low_rate, cls.combined = cls.archive["cases"]

    def make_proof(self, a, b):
        acquired = deepcopy([a, b])
        # Test fixtures reuse the PIDs across a simulated reboot and sequential
        # acquisitions. An execution's clock identity distinguishes the calls.
        for index, case in enumerate(acquired):
            case["mode"] = "live"
            r = case["receipt"]
            delta = 1_000_000_000 * (index + 1) - int(r["send_ns"])
            for key in CLOCKS:
                r[key] = str(int(r[key]) + delta)
        return {"schema": "ecg-doppler-pair/v1", "kind": comparison_kind(a, b),
                "reference": [a, b], "acquired": acquired}

    def check(self, proof):
        return verify_pair(proof, self.archive, self.control)

    def test_real_control_repeats_archived_native_measurements(self):
        verified = verify_control(self.archive, self.control)
        self.assertEqual(verified["iq_b64"], self.baseline["iq_b64"])
        copied = dict(self.baseline, mode="live")
        with self.assertRaisesRegex(ValueError, "same guest execution"):
            verify_control(self.archive, copied)

    def test_four_mechanisms_and_reversed_orientation(self):
        for other, kind in ((self.control, "repeat"), (self.oblique, "angle"),
                            (self.low_rate, "rate"), (self.combined, "both")):
            for a, b in ((self.baseline, other), (other, self.baseline)):
                with self.subTest(kind=kind, first=a["angle_deg"]):
                    proof = self.make_proof(a, b)
                    self.assertEqual(proof["kind"], kind)
                    self.assertEqual(self.check(proof), proof["acquired"])

    def test_archived_data_cannot_pose_as_fresh_acquisition(self):
        proof = self.make_proof(self.baseline, self.oblique)
        proof["acquired"][0] = self.control
        with self.assertRaisesRegex(ValueError, "same guest execution"):
            self.check(proof)
        proof = self.make_proof(self.baseline, self.control)
        proof["acquired"][1] = proof["acquired"][0]
        with self.assertRaisesRegex(ValueError, "same guest execution"):
            self.check(proof)

    def test_changed_reference_answer_settings_or_native_evidence_rejected(self):
        edits = (lambda p: p.update(kind="repeat"),
                 lambda p: p["reference"][0]["receipt"].update(receive_ns="5"),
                 lambda p: p["acquired"].reverse(),
                 lambda p: p["acquired"][0]["receipt"].update(iq_sha256="0"*64),
                 lambda p: p["acquired"][0].update(source_waveform_sha256="0"*64),
                 lambda p: p["acquired"][1].update(mode="recorded"))
        for edit in edits:
            proof = deepcopy(self.make_proof(self.baseline, self.oblique))
            edit(proof)
            with self.assertRaises(ValueError):
                self.check(proof)
        with self.assertRaisesRegex(ValueError, "aligned archival reference"):
            self.check(self.make_proof(self.oblique, self.low_rate))

    def test_b_reacquired_before_a_is_rejected_even_when_both_match(self):
        proof = self.make_proof(self.baseline, self.oblique)
        proof["reference"].reverse()
        proof["acquired"].reverse()
        with self.assertRaisesRegex(ValueError, "must follow"):
            self.check(proof)


if __name__ == "__main__":
    unittest.main()
