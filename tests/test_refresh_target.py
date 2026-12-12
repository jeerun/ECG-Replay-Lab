"""The display audit must still be derivable from the underlying QNX captures."""
import json
import unittest

from receipt_json import same_json
from tools import refresh_target as target


class RefreshTargetTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.archive, cls.transcripts = target.known_inputs()
        cls.file = json.loads(target.DEFAULT.read_bytes())

    def rebuild(self, text):
        return target.rebuild(text, self.archive, self.transcripts)

    def test_recorded_guest_matrix_and_full_worker_stdout(self):
        value = self.rebuild(self.file["stdout"])
        self.assertTrue(same_json(value, self.file))
        self.assertEqual(len(value["beats"]), 13)
        self.assertEqual([row["beat"] for row in value["beats"] if row["closingSamplesMs"]], list(range(4,9)))
        self.assertEqual(value["beats"][3]["phases"][3], {"periodMs":16, "mask":2})

    def test_reject_altered_guest_decision_and_digests(self):
        text = self.file["stdout"]
        for old, new in [
            ("PHASE 4 16 2", "PHASE 4 16 1"), ("BEAT 4 1938 1927 1 484", "BEAT 4 1938 1927 1 480"),
            (self.file["guest_elf_sha256"], "0"*64), (self.file["auditor_sha256"], "0"*64),
            (self.file["runs"][0]["stdout_sha256"], self.file["runs"][1]["stdout_sha256"]),
            (self.file["runs"][0]["waveform_sha256"], self.file["runs"][1]["waveform_sha256"]),
        ]:
            with self.subTest(changed=old), self.assertRaises(ValueError):
                self.rebuild(text.replace(old, new, 1))

    def test_refuses_mislabelled_archival_ipc_with_new_valid_hash(self):
        run = self.file["runs"][0]
        raw = self.transcripts[0]["qnx"]
        old_header = raw.split("\n",1)[0]
        # Replacing both fields together still cannot relabel an archival run as fresh.
        text = self.file["stdout"].replace(run["header"], old_header, 1)
        text = text.replace(run["stdout_sha256"], target.digest(raw.encode("ascii")), 1)
        with self.assertRaisesRegex(ValueError, "relabeled"):
            self.rebuild(text)
        with self.assertRaisesRegex(RuntimeError, "Connect"):
            target.capture(())


if __name__ == "__main__":
    unittest.main()
