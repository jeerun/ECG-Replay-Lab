"""Independent checks of the Doppler acquisition, records and live bridge."""
import base64
from copy import deepcopy
from hashlib import sha256
import json
import math
from pathlib import Path
import struct
import subprocess
import sys
import unittest
from unittest.mock import patch

from doppler_target import ARCHIVE, DopplerTarget, decode, settings, verify_case
from tools import doppler_audit

ROOT = Path(__file__).resolve().parents[1]


class DopplerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = json.loads(ARCHIVE.read_bytes())
        cls.guest = cls.data["guest_elf_sha256"]
        cls.host = ROOT / "build" / ("ecg-doppler-host.exe" if sys.platform == "win32" else "ecg-doppler-host")

    def test_archive_source_and_native_pair(self):
        captures = doppler_audit.verify()["cases"]
        for case, comparison in zip(captures, self.data["host_comparisons"]):
            self.assertEqual(case["receipt"]["waveform_sha256"], comparison["waveform_sha256"])
            self.assertEqual(case["receipt"]["iq_sha256"], comparison["iq_sha256"])
            self.assertEqual(case["receipt"]["ipc_messages"], 1)
            self.assertNotEqual(case["receipt"]["caller_pid"], case["receipt"]["worker_pid"])

    def test_projection_and_multiple_nyquist_zones(self):
        aligned, angled, low_prf = self.data["cases"][:3]
        self.assertEqual(len({c["source_waveform_sha256"] for c in self.data["cases"]}), 1)
        self.assertEqual(aligned["summary"]["aliased_pulses"], 0)
        self.assertEqual(angled["summary"]["aliased_pulses"], 0)
        self.assertAlmostEqual(angled["summary"]["apparent_sv_ml"], aligned["summary"]["apparent_sv_ml"]/2, places=5)
        self.assertLess(abs(aligned["summary"]["apparent_sv_ml"]-aligned["summary"]["source_sv_ml"]), .02)
        self.assertLess(low_prf["summary"]["apparent_sv_ml"], 0)
        # At peak the positive modeled shift crosses several half-PRF boundaries.
        self.assertGreater(max(f["shift_hz"] for f in low_prf["frames"]), 1.5*low_prf["prf_hz"])
        self.assertGreater(low_prf["summary"]["aliased_pulses"], 0)
        self.assertTrue(all(abs(f["measured_hz"]) <= low_prf["prf_hz"]/2 for f in low_prf["frames"]))

    def test_raw_iq_trajectory_single_integral(self):
        for case in self.data["cases"]:
            raw = base64.b64decode(case["iq_b64"], validate=True)
            self.assertEqual(len(raw), 4*case["iq_count"])
            iq = [complex(i, q) for i, q in struct.iter_unpack("<hh", raw)]
            delta = [b*a.conjugate() for a, b in zip(iq, iq[1:])]
            # Integrating measured velocity cancels the PRF. Test the full beat
            # directly in radians without rebuilding the 4 ms estimator frames.
            signed_displacement = sum(math.atan2(d.imag, d.real) for d in delta)
            measured_cm = signed_displacement*100*1540/(4*math.pi*2_000_000)
            self.assertAlmostEqual(measured_cm, case["summary"]["measured_vti_cm"], places=7)

    def test_export_reconstruction_and_corruption(self):
        saved = self.data["cases"][0]
        self.assertEqual(verify_case(saved, self.guest), saved)
        for field, value in (("compute_ns", 0), ("worker_pid", saved["receipt"]["caller_pid"]),
                             ("waveform_sha256", "0"*64), ("iq_sha256", "1"*64)):
            bad = deepcopy(saved)
            bad["receipt"][field] = value
            with self.assertRaises(ValueError, msg=field):
                verify_case(bad, self.guest)
        bad = deepcopy(saved)
        bad["ejection_open_ms"] += 1
        with self.assertRaisesRegex(ValueError, "valve"):
            verify_case(bad, self.guest)
        bad = deepcopy(saved)
        raw = bytearray(base64.b64decode(bad["iq_b64"]))
        raw[len(raw)//2] ^= 0x78
        bad["iq_b64"] = base64.b64encode(raw).decode()
        bad["receipt"]["iq_sha256"] = sha256(raw).hexdigest()
        with self.assertRaisesRegex(ValueError, "phasor"):
            verify_case(bad, self.guest)
        bad = deepcopy(saved)
        bad["frames"][80]["measured_cm_s"] += .5
        with self.assertRaisesRegex(ValueError, "reconstruction"):
            verify_case(bad, self.guest)

    def test_bridge_input_busy_and_checksum(self):
        active = {"angle_deg": 33, "prf_hz": 4000}
        for key, invalid in (("angle_deg", -1), ("angle_deg", 76), ("angle_deg", "3"),
                             ("angle_deg", True), ("prf_hz", 3000), ("prf_hz", 2000.)):
            with self.assertRaises(ValueError):
                settings({**active, key: invalid})
        with self.assertRaises(ValueError):
            settings({**active, "extra": True})
        with self.assertRaisesRegex(RuntimeError, "Connect"):
            DopplerTarget(None).execute(active)
        target = DopplerTarget(("unused",))
        target.busy.acquire()
        with self.assertRaisesRegex(RuntimeError, "running"):
            target.execute(active)
        target.busy.release()
        response = subprocess.CompletedProcess([], 0, b"SHA256 unavailable")
        with patch("doppler_target.subprocess.run", return_value=response) as remote:
            with self.assertRaisesRegex(RuntimeError, "fingerprint"):
                target.execute(active)
            self.assertEqual(remote.call_count, 1)
            self.assertFalse(target.busy.locked())

    def test_fresh_host_solves_and_argument_bounds(self):
        if not self.host.is_file():
            self.skipTest("Build the host worker with native/build.py doppler-host")
        for angle, prf in ((0, 2000), (0, 8000), (33, 4000), (75, 2000), (75, 8000)):
            result = subprocess.check_output([str(self.host), str(angle), str(prf)])
            host = decode(result, angle, prf, "host", "comparator", None)
            self.assertEqual(host["receipt"]["ipc_messages"], 0)
            self.assertEqual(host["iq_count"], prf*840//1000+1)
        for args in ((), ("76", "2000"), ("0", "2050"), ("2.5", "4000"), ("3", "4000", "x")):
            result = subprocess.run([str(self.host), *args], capture_output=True)
            self.assertEqual(result.returncode, 2)
            self.assertEqual(result.stdout, b"")


if __name__ == "__main__":
    unittest.main()
