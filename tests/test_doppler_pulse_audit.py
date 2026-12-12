"""Check the offline pulse bookmark against independent native reference records."""
from copy import deepcopy
import json
import unittest

from doppler_target import ARCHIVE
from tools.doppler_pair_audit import CONTROL
from tools.doppler_pulse_audit import verify_pulse


class PulseAuditTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.archive = json.loads(ARCHIVE.read_bytes())
        cls.control = json.loads(CONTROL.read_bytes())
        cls.base = json.loads((ARCHIVE.parent / "qnx-doppler-pair-live.json").read_bytes())

    def test_peak_and_native_fold_counts(self):
        row, counts = verify_pulse(self.base, self.archive, self.control)
        self.assertEqual(counts, {0:1269, 1:239, 2:172})
        self.assertEqual((row["interval_index"], row["start_us"], row["end_us"], row["turns"]), (599,299500,300000,2))
        self.assertEqual((row["low_shift_millihz"],row["high_shift_millihz"]),(-25919,3974081))
        self.assertEqual(row["high_iq"][::4], row["low_iq"])
        selected, _ = verify_pulse(dict(self.base, microscope=row), self.archive, self.control)
        self.assertEqual(selected,row)

    def test_changed_pulse_measurements_are_rejected(self):
        row, _ = verify_pulse(self.base, self.archive, self.control)
        bad = deepcopy(row)
        bad["high_iq"][2][0] += 1
        for annotation in [bad, dict(row, turns=0), dict(row, interval_index=True),
                           dict(row, interval_index=1680), dict(row, high_shift_millihz=0)]:
            with self.subTest(annotation=annotation), self.assertRaises(ValueError):
                verify_pulse(dict(self.base,microscope=annotation),self.archive,self.control)
