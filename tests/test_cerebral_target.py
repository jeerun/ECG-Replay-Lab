"""Independent integration and receipt checks for the native cerebral RCR bed."""
from copy import deepcopy
import gzip
import json
import unittest
from unittest.mock import patch

from cerebral_target import ARCHIVE, CerebralTarget, decode
from loadstep_target import ARCHIVE as DRIVE_ARCHIVE
from receipt_json import same_json
from tools.cerebral_audit import TRANSCRIPT, audit_export, reconstruct


def evolve(p, start, end, compliance):
    """RK4 with eight substeps on the published, linearly interpolated input."""
    dt = 0.0005
    slope = (end-start)/8

    def rate(pressure, root):
        return ((root-pressure)/2 - (pressure-8)/6)/compliance

    for n in range(8):
        root = start + n*slope
        mid = root + 0.5*slope
        k1 = rate(p, root)
        k2 = rate(p+dt*k1/2, mid)
        k3 = rate(p+dt*k2/2, mid)
        k4 = rate(p+dt*k3, root+slope)
        p += dt*(k1+2*k2+2*k3+k4)/6
    return p


class CerebralTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.archive = json.loads(ARCHIVE.read_bytes())
        cls.drivers = {r["step_pct"]: r for r in json.loads(DRIVE_ARCHIVE.read_bytes())["cases"]}
        cls.raw = json.loads(gzip.decompress(TRANSCRIPT.read_bytes()))["runs"]

    def test_13_beat_rcr_against_independent_rk4(self):
        for run in self.archive["cases"]:
            drive = self.drivers[run["step_pct"]]
            c = run["compliance_milli"]/1000
            self.assertEqual(run["source_waveform_sha256"], drive["receipt"]["waveform_sha256"])
            # Independent periodic initialization by settling, starting at the outlet.
            # No state or coefficient from the native cerebral solver seeds this check.
            p = 8
            baseline = [r["ao_mmhg"] for r in drive["beats"][0]["samples"]]
            for _ in range(25):
                for x, y in zip(baseline, baseline[1:]):
                    p = evolve(p, x, y, c)
            for upstream, cerebral in zip(drive["beats"], run["beats"], strict=True):
                prior = None
                for src, result in zip(upstream["samples"], cerebral["samples"], strict=True):
                    root = src["ao_mmhg"]
                    self.assertEqual(root, result["ao_mmhg"])
                    if prior is not None:
                        p = evolve(p, prior, root, c)
                    self.assertAlmostEqual(p, result["bed_mmhg"], delta=2e-8)
                    self.assertAlmostEqual((root-p)/2, result["inflow_ml_s"], delta=2e-8)
                    self.assertAlmostEqual((p-8)/6, result["runoff_ml_s"], delta=2e-8)
                    prior = root

    def test_capture_parity_and_compliance_damping(self):
        self.assertTrue(same_json(self.archive, reconstruct(TRANSCRIPT.read_bytes())))
        for pct in (75, 145):
            stiff, compliant = sorted((c for c in self.archive["cases"] if c["step_pct"] == pct),
                                      key=lambda c: c["compliance_milli"])
            self.assertEqual(compliant["source_waveform_sha256"], stiff["source_waveform_sha256"])
            self.assertNotEqual(compliant["receipt"]["waveform_sha256"], stiff["receipt"]["waveform_sha256"])
            for a, b in zip(stiff["beats"], compliant["beats"], strict=True):
                self.assertEqual(a["summary"]["pulse_ao_mmhg"], b["summary"]["pulse_ao_mmhg"])
                self.assertGreater(a["summary"]["pulse_bed_mmhg"], b["summary"]["pulse_bed_mmhg"])
                self.assertGreater(a["summary"]["pulse_runoff_ml_s"], b["summary"]["pulse_runoff_ml_s"])

    def test_live_executes_native_and_rejects_other_settings(self):
        fixture = self.raw[-1]
        recorded = self.archive["cases"][-1]
        elf = self.archive["guest_elf_sha256"]
        header, body = fixture["qnx"].split("\n", 1)
        fields = header.split()
        fields[2:4] = ["4301", "4302"]
        fresh = (" ".join(fields)+"\n"+body).encode()
        from subprocess import CompletedProcess
        responses = [CompletedProcess([], 0, ("SHA256= "+elf).encode()), CompletedProcess([], 0, fresh)]
        with patch("pump_target.subprocess.run", side_effect=responses) as mock:
            run = CerebralTarget(["ssh", "guest"]).execute({"step_pct": 145, "compliance_milli": 320})
        self.assertEqual(mock.call_args_list[-1].args[0][-2:], [self.archive["guest_executable"], "145:320"])
        self.assertEqual(audit_export(run, self.archive)["mode"], "live")
        self.assertTrue(same_json(run["beats"], recorded["beats"]))
        for request in ({"step_pct": 100, "compliance_milli": 80}, {"step_pct": 75, "compliance_milli": True},
                        {"step_pct": 75, "compliance_milli": 80.5}, {"step_pct": 75}, [], None,
                        {"step_pct": 75, "compliance_milli": 320, "extra": "x"}):
            with self.assertRaises(ValueError):
                CerebralTarget(None).execute(request)
        with self.assertRaises(RuntimeError):
            CerebralTarget(None).execute({"step_pct": 145, "compliance_milli": 80})

    def test_rejects_changed_driver_missing_row_or_fake_receipt(self):
        raw = self.raw[0]["qnx"].splitlines()
        elf = self.archive["guest_elf_sha256"]
        for bad in (raw[:-1], [*raw[:3], raw[3].replace(raw[3].split()[1], "3.000001", 1), *raw[4:]]):
            with self.assertRaises(ValueError):
                decode("\n".join(bad).encode(), 75, 80, "qnx", "recorded", elf)
        run = deepcopy(self.archive["cases"][0])
        run["mode"] = "live"
        with self.assertRaises(ValueError):
            audit_export(run, self.archive)
        run["mode"] = "recorded"
        run["beats"][1]["samples"][1]["runoff_ml_s"] += 0.0001
        with self.assertRaises(ValueError):
            audit_export(run, self.archive)
