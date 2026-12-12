"""A profile can be reconstructed independently from every native standard output."""
import gzip
import json
from pathlib import Path
import tempfile
import unittest

from tools import qnx_profile_capture as capture

EVIDENCE = Path(__file__).resolve().parents[1] / "evidence"


class NativeStdout(unittest.TestCase):
    def test_a_changed_native_header_invalidates_the_saved_profile(self):
        source = json.loads(gzip.decompress((EVIDENCE / capture.TRANSCRIPT).read_bytes()))
        receipt = source["headers"][0]["heart"]
        parts = receipt["header"].split()
        parts[2] = str(int(parts[2]) + 1)
        receipt["header"] = " ".join(parts)
        profile = json.loads((EVIDENCE / capture.PROFILE).read_bytes())
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "changed.gz"
            path.write_bytes(gzip.compress(json.dumps(source).encode()))
            with self.assertRaisesRegex(ValueError, "native output"):
                capture.verify_stdout(path, profile)

    def test_waveform_cannot_be_borrowed_from_another_arm(self):
        source = json.loads(gzip.decompress((EVIDENCE / capture.TRANSCRIPT).read_bytes()))
        trio = source["headers"][0]
        trio["heart"]["body_sha256"] = trio["high"]["body_sha256"]
        with self.assertRaisesRegex(ValueError, "waveform"):
            capture.reconstruct(source)
