"""Check the guest replies separately from the browser and the on-target C sweep."""
from contextlib import redirect_stderr, redirect_stdout
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from tools import capture_keylab as lab


HERE = Path(__file__).resolve().parents[1] / "evidence"
FILES = (HERE / "qnx-keylab.json", HERE / "qnx-keylab-repeat.json")


def altered(study, row, column, value):
    lines = study["stdout"].splitlines()
    fields = lines[row].split()
    fields[column] = str(value)
    lines[row] = " ".join(fields)
    out = "\n".join(lines) + "\n"
    return dict(study, stdout=out, stdout_sha256=sha256(out.encode("ascii")).hexdigest())


class KeyLab(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.first, cls.second = [json.loads(p.read_bytes()) for p in FILES]

    def test_two_captures_replay_the_same_signals_on_separate_workers(self):
        def pids(capture):
            header = capture["stdout"].splitlines()[3].split()
            return {header[1], header[2], header[4]}

        self.assertEqual(len(pids(self.first) | pids(self.second)), 6)
        self.assertEqual(self.first["guest_elf_sha256"], self.second["guest_elf_sha256"])
        self.assertNotEqual(self.first["stdout_sha256"], self.second["stdout_sha256"])
        recorded, expanded = lab.check(self.first)
        self.assertEqual(lab.check(self.second), [recorded, expanded])
        self.assertEqual(recorded[:2], [474609, 1135])
        self.assertEqual(expanded[:2], [1898436, 2270])
        self.assertEqual(recorded[8], 0)  # PID + time
        self.assertEqual(expanded[8], 1848)
        self.assertEqual(recorded[2:].count(0), 18)
        self.assertEqual([k for k, v in enumerate(expanded[2:]) if not v], [14, 15, 28, 29, 30, 31])

    def test_identity_is_unique_in_each_scenario(self):
        samples = lab.readings()
        self.assertEqual(len(samples), 1135)
        for workers in (None, (7, 11)):
            with self.subTest(workers=workers), self.assertRaisesRegex(ValueError, "Ambiguous"):
                lab.scores([samples[0], samples[0]], workers)
        with self.assertRaisesRegex(ValueError, "Ambiguous"):
            lab.scores(samples[:1], (5, 5))

    def test_grouping_counts_ordered_pairs_within_widget(self):
        source = lab.readings()
        sample = [source[211 + 27], source[211 + 251 + 27]]
        once, twice = lab.scores(sample), lab.scores(sample, (47, 49))
        self.assertEqual(once[:2], [4, 2])
        self.assertEqual(twice[:2], [16, 4])
        for k in range(32):
            with self.subTest(k=k):
                self.assertEqual(once[k + 2], 0 if k & (4 | 8) else 2)
                self.assertEqual(twice[k + 2], {0: 12, 4: 4, 8: 4, 12: 0}[k & 12])

    def test_envelope_is_bound_to_source_binary_and_output(self):
        for patch_data in ({"extra": ""}, {"schema": "v1"}, {"source_sha256": {}},
                           {"guest_elf_sha256": "f" * 64}, {"stdout_sha256": "a" * 64},
                           {"stdout": self.first["stdout"].rstrip()}, {"stdout": [1]}):
            with self.subTest(field=next(iter(patch_data))), self.assertRaises(ValueError):
                lab.check({**self.first, **patch_data})

    def test_rehashing_cannot_hide_wrong_clocks_workers_rows_or_counts(self):
        lines = self.first["stdout"].splitlines()
        h = lines[3].split()
        sent = int(lines[4].split()[8])
        edits = [(0, 2, "9"), (1, 1, "0" * 64), (2, 1, "f" * 64), (3, 1, h[2]),
                 (3, 4, h[2]), (3, 5, -1), (3, 6, 100), (4, 1, 1), (4, 3, h[4]),
                 (5, 4, "0" * 64), (6, 5, 4), (15, 6, 42), (123, 7, -999),
                 (4, 9, sent - 1), (4, 11, sent), (5, 8, sent), (7, 10, "4.0"),
                 (-7, 11, 2**63), (-6, -1, 9), (-1, 11, 0)]
        for line, index, value in edits:
            with self.subTest(line=line, index=index), self.assertRaises(ValueError):
                lab.check(altered(self.first, line, index, value))

    def test_verify_command_is_offline_and_rejects_output(self):
        with patch.object(lab, "capture") as capture, redirect_stdout(StringIO()) as output:
            lab.main(["--verify", str(FILES[0])])
            self.assertIn("1,848 incorrect", output.getvalue())
            with redirect_stderr(StringIO()), self.assertRaises(SystemExit) as err:
                lab.main(["--verify", str(FILES[0]), "--out", str(FILES[1])])
            self.assertEqual(err.exception.code, 2)
            capture.assert_not_called()

    def test_capture_never_replaces_existing_files_or_saves_invalid_runs(self):
        with TemporaryDirectory() as tmp, patch.object(lab, "capture") as capture, \
                patch.object(lab.guest_probe, "ssh_command", return_value=[]):
            dst = Path(tmp) / "record.json"
            args = ["--qnx-ssh", "example", "--out", str(dst)]
            capture.return_value = {}
            with redirect_stderr(StringIO()), self.assertRaises(SystemExit):
                lab.main(args)
            self.assertFalse(dst.exists())
            capture.return_value = self.first
            with redirect_stdout(StringIO()):
                lab.main(args)
            with redirect_stderr(StringIO()), self.assertRaises(SystemExit):
                lab.main(args)
            self.assertEqual(capture.call_count, 2)
            self.assertEqual(json.loads(dst.read_bytes()), self.first)


if __name__ == "__main__":
    unittest.main()
