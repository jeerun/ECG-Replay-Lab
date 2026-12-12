"""Cross-stage and native evidence checks for the one-click QNX demonstration."""
from copy import deepcopy
import json
import unittest

from challenge_target import ARCHIVE as PRESSURE_ARCHIVE
from pump_target import ARCHIVE as PUMP_ARCHIVE
from rounds_proof import check_source_links, inspect_rounds


class RoundsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.evidence = json.loads((PUMP_ARCHIVE.parent / "qnx-rounds.json").read_bytes())

    def test_complete_round_reconstructs_as_one_export(self):
        verified = inspect_rounds(self.evidence)
        self.assertEqual(verified, self.evidence)
        digest = verified["pump"]["receipt"]["waveform_sha256"]
        self.assertEqual(digest, verified["doppler"]["source_waveform_sha256"])
        self.assertEqual(digest, verified["freshness"]["source_waveforms"]["100"])

    def test_missing_stages_wrong_schema_and_recorded_components(self):
        for key in self.evidence:
            with self.subTest(missing=key), self.assertRaises(ValueError):
                inspect_rounds({k: v for k, v in self.evidence.items() if k != key})
        for key in ("pump", "doppler", "freshness"):
            with self.subTest(recorded=key), self.assertRaises(ValueError):
                inspect_rounds(dict(self.evidence, **{key: dict(self.evidence[key], mode="recorded")}))
        for extra in ({"schema":"other"}, {"extra":True}, {"doppler":None}):
            with self.assertRaises(ValueError):
                inspect_rounds(dict(self.evidence, **extra))

    def test_changed_pump_iq_pressure_or_source_hash_is_rejected(self):
        edits = (lambda r: r["pump"]["samples"][50].update(lv_mmhg=0),
                 lambda r: r["doppler"]["receipt"].update(iq_sha256="0"*64),
                 lambda r: r["doppler"].update(source_waveform_sha256="0"*64),
                 lambda r: r["freshness"]["rows"][42]["received"].__setitem__(0, 0),
                 lambda r: r["freshness"]["receipt"].update(monitor_sha256="0"*64),
                 lambda r: r["pump"].update(resistance_pct=145),
                 lambda r: r["doppler"].update(angle_deg=0))
        for edit in edits:
            run = deepcopy(self.evidence)
            edit(run)
            with self.subTest(edit=edit), self.assertRaises(ValueError):
                inspect_rounds(run)

    def test_guest_clock_boundaries_must_follow_the_sequence(self):
        for stage, next_stage, boundary in (("pump","doppler","send_ns"), ("doppler","freshness","start_ns")):
            run = deepcopy(self.evidence)
            r = run[stage]["receipt"]
            delta = int(run[next_stage]["receipt"][boundary]) + 1 - int(r["reply_ns"])
            for key in ("send_ns", "receive_ns", "done_ns", "reply_ns"):
                r[key] = str(int(r[key]) + delta)
            with self.subTest(stage=stage), self.assertRaisesRegex(ValueError, "must follow"):
                inspect_rounds(run)

    def test_bundled_reference_with_live_label_is_rejected(self):
        reference = json.loads(PRESSURE_ARCHIVE.read_bytes())
        with self.assertRaisesRegex(ValueError, "independent pressure"):
            inspect_rounds(dict(self.evidence, freshness=dict(reference,mode="live")))
        baseline = next(c for c in json.loads(PUMP_ARCHIVE.read_bytes())["cases"] if c["resistance_pct"] == 100)
        live = {k: v for k, v in baseline.items() if k != "host_comparison"}
        live["mode"] = "live"
        with self.assertRaisesRegex(ValueError, "reference transaction"):
            inspect_rounds(dict(self.evidence,pump=live))

    def test_baseline_and_replayed_packets_are_linked_to_live_quantized_pressure(self):
        run = deepcopy(self.evidence)
        row = run["freshness"]["rows"][53]
        self.assertEqual(row["stage"], "replay")
        row["received_seq"] -= 1
        with self.assertRaisesRegex(ValueError, "acquisition ID"):
            check_source_links(run["pump"], run["doppler"], run["freshness"])
