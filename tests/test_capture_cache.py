"""Offline checks for the cold-start cache replay. No compiler or guest needed."""
from contextlib import redirect_stderr, redirect_stdout
from copy import deepcopy
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from tools import capture_cache_map as sweep
from tools import capture_qnx_cache as probe
from tools import host_cache_example as cache

ROOT = Path(__file__).resolve().parents[1]


def load(name):
    return json.loads((ROOT / "evidence" / name).read_bytes())


class CacheCapture(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.short = load("qnx-cache.json")
        cls.stress = load("qnx-cache-10k.json")

    def test_guest_evidence_and_full_replay(self):
        self.assertEqual(probe.check(self.short), (192, [7, 2, 0]))
        self.assertEqual(probe.check(self.stress), (30000, [909, 1, 0]))
        self.assertEqual(self.short["guest_elf_sha256"], self.stress["guest_elf_sha256"])
        items = cache.resolve(self.stress["sequence"])
        wrong = [(i, writer) for i, (writer, item) in enumerate(cache.replay(items, "time"))
                 if item["shown"] != items[i]["shown"]]
        self.assertEqual(wrong, [(9999, 0)])
        self.assertEqual([items[i]["text"] for i in [0, -1]], ["299.1", "299.1"])
        self.assertNotEqual(items[0]["shown"]["pid"], items[-1]["shown"]["pid"])

    def test_complete_map_and_separate_brain_replay(self):
        matrix = load("qnx-cache-map.json")
        self.assertEqual(sweep.check(matrix), (474609, [9260, 506, 0]))
        self.assertEqual(matrix["guest_elf_sha256"], self.short["guest_elf_sha256"])
        brain = load("qnx-cache-brain.json")
        self.assertEqual(probe.check(brain), (6, [1, 1, 0]))
        self.assertEqual(brain["guest_elf_sha256"], matrix["guest_elf_sha256"])
        self.assertEqual([r["signal"] for r in brain["sequence"]["requests"]], ["brain/high", "brain/low"])
        self.assertEqual(matrix["batches"][66]["writers"][3114], "3")

    def test_writer_mask_derives_from_actual_guest_replies(self):
        brain = load("qnx-cache-brain.json")
        group = probe.batches(brain["sequence"])
        raw = brain["stdout"].encode("ascii")
        binary = brain["guest_elf_sha256"]
        wire = probe.encode(group)
        batch = sweep.validate_batch(raw, binary, group, wire)
        self.assertEqual(batch["writers"], "3")
        self.assertEqual(batch["stdout_sha256"], brain["stdout_sha256"])
        with self.assertRaises(ValueError):
            sweep.validate_batch(raw, binary, group, wire+b" ")

    def test_map_rejects_missing_pairs_bad_header_or_mislabeled_flags(self):
        for key, replacement in (("writers", "0"*5000), ("writers", "7"),
                                 ("header", []), ("stdout_sha256", "invalid")):
            bad = load("qnx-cache-map.json")
            bad["batches"][0][key] = replacement
            with self.assertRaises(ValueError):
                sweep.check(bad)
        bad = load("qnx-cache-map.json")
        bad["batches"].pop()
        with self.assertRaises(ValueError):
            sweep.check(bad)

    def test_drop_one_controls_are_cold_and_sufficient(self):
        full, *pairs = probe.batches(None)
        self.assertEqual(len(full), 48)
        self.assertEqual(len(pairs), 12)
        for k in range(4):
            first, last, both = pairs[3*k:3*k+3]
            self.assertEqual(first + last, both)
            for key in cache.KEYS:
                for batch in (first, last, both):
                    rows = list(cache.replay(batch, key))
                    bad = [(i, writer) for i, (writer, row) in enumerate(rows)
                           if row["shown"] != batch[i]["shown"]]
                    collision = key == "text" or (key == "time" and k == 1)
                    self.assertEqual(bad, [(1, 0)] if len(batch) == 2 and collision else [])

    def test_refuses_unknown_fields_non_grid_times_and_outputs_as_inputs(self):
        valid = cache.example()["requests"][0]
        for row in [None, False, {}, dict(valid, passed=True), dict(valid, shown={}),
                    dict(valid, signal=[]), dict(valid, signal="lungs"), dict(valid, signal="brain/high ", requested_ms=0),
                    *[dict(valid, requested_ms=t) for t in (-4, 1, 844, True, 4.0, "4", None)]]:
            with self.subTest(row=row), self.assertRaises(ValueError):
                cache.resolve(dict(schema=cache.SCHEMA, requests=[row]))
        for sequence in (None, {}, dict(cache.example(), verdict="ok"), dict(cache.example(), requests=[]),
                         dict(cache.example(), requests=[valid]*10001)):
            with self.assertRaises(ValueError):
                cache.resolve(sequence)

    def test_altered_source_binary_and_raw_bytes(self):
        for key in ("schema", "source_sha256", "cross_built_elf_sha256", "guest_elf_sha256",
                    "stdout", "stdout_sha256", "extra"):
            with self.subTest(key=key), self.assertRaises(ValueError):
                probe.check({**self.short, key: "a"*64})
        changed = deepcopy(self.stress)
        changed["sequence"]["requests"][0]["signal"] = "lungs/obstructed"
        with self.assertRaisesRegex(ValueError, "input"):
            probe.check(changed)

    def test_rehashing_a_different_reply_does_not_bypass_replay(self):
        for line, field, replacement in ((0, 1, "Other"), (1, 1, "0"*64), (2, 1, "0"*64),
                                         (3, 5, "65"), (3, 2, "0"), (4, 1, "01"),
                                         (4, 3, "1"), (4, 4, "1"), (4+22, 2, "22"),
                                         (4+64, 0, "2"), (4+128, 5, "1"), (4, 6, "1"),
                                         (4, 8, str(2**63))):
            lines = self.short["stdout"].splitlines()
            words = lines[line].split()
            words[field] = replacement
            lines[line] = " ".join(words)
            edited = "\n".join(lines)+"\n"
            with self.subTest(line=line, field=field), self.assertRaises(ValueError):
                probe.check(dict(self.short, stdout=edited, stdout_sha256=sha256(edited.encode()).hexdigest()))

    def test_ssh_alias_and_file_guards_before_building(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(probe.guest_probe, "build") as build, \
                patch.object(subprocess, "run") as launch:
            out = Path(tmp) / "capture.json"
            bad = Path(tmp) / "bad sequence.json"
            bad.write_text("null", encoding="ascii")
            for args in (["--qnx-ssh=-F"], ["--qnx-ssh", "a b"], ["--qnx-ssh", "lab\n"],
                         ["--qnx-ssh", "local", "--requests", str(bad)],
                         ["--verify", str(bad)]):
                with redirect_stderr(StringIO()), self.assertRaises(SystemExit) as raised:
                    probe.main([*args, "--out", str(out)])
                self.assertEqual(raised.exception.code, 2)
            self.assertFalse(out.exists())
            with redirect_stderr(StringIO()), self.assertRaises(SystemExit):
                probe.main(["--qnx-ssh", "test", "--out", str(bad)])
            self.assertEqual(bad.read_text(encoding="ascii"), "null")
            build.assert_not_called()
            launch.assert_not_called()

    def test_check_command_is_offline(self):
        with patch.object(subprocess, "run") as launch, redirect_stdout(StringIO()) as log:
            probe.main(["--verify", str(ROOT / "evidence/qnx-cache.json")])
        launch.assert_not_called()
        self.assertIn("Matched 192 QNX calls", log.getvalue())


if __name__ == "__main__":
    unittest.main()
