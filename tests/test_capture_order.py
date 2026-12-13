"""Independent replay of all six-client experiments and malformed wire data."""
from contextlib import redirect_stderr, redirect_stdout
from hashlib import sha256
from io import StringIO
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from tools import capture_order as lab


FILES = [lab.ROOT / "evidence" / f"qnx-order{x}.json" for x in ("", "-repeat")]


def edit(record, index, field, value):
    lines = record["stdout"].splitlines()
    parts = lines[index].split()
    parts[field] = str(value)
    lines[index] = " ".join(parts)
    text = "\n".join(lines) + "\n"
    return dict(record, stdout=text, stdout_sha256=sha256(text.encode()).hexdigest())


class OrderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.a, cls.b = [json.loads(p.read_bytes()) for p in FILES]

    def test_distinct_guest_processes_and_same_display_histories(self):
        self.assertEqual(self.a["guest_elf_sha256"], self.b["guest_elf_sha256"])
        self.assertNotEqual(self.a["stdout_sha256"], self.b["stdout_sha256"])
        pids = set()
        for doc in (self.a, self.b):
            lines = doc["stdout"].splitlines()
            header = lines[3].split()
            pids.update([header[1], *header[3:]])
            self.assertEqual(len(set(row.split()[3] for row in lines[10::7])), 720)
            self.assertEqual(len([r for r in lines if r.startswith("R ")]), 4320)
            stats = lab.check(doc)
            for name, expected in zip(lab.POLICIES, [(720, 630, 630), (720, 0, 0), (0, 360, 360), (0, 0, 0)]):
                self.assertEqual(tuple(stats[name][k] for k in ("mixed", "backward", "stale")), expected)
        self.assertEqual(len(pids), 14)

    def test_only_the_final_two_lung_replies_switch(self):
        self.assertEqual(lab.histories("023541"), ["001575", "001577", "000070", "000077"])
        self.assertEqual(lab.histories("023514"), ["001557", "001557", "000007", "000007"])
        self.assertEqual(lab.classify("001557"), (True, False, False))
        self.assertEqual(lab.classify("000070"), (False, True, True))

    def test_rehashed_but_inconsistent_rows_and_barriers(self):
        raw = [r.split() for r in self.a["stdout"].splitlines()]
        cases = [(0, 2, "7.1.0"), (1, 1, "a"*64), (2, 1, "b"*64),
                 (3, 3, raw[3][4]), (3, 1, raw[3][4]), (4, -1, 100), (8, 4, "0"*64),
                 (10, 2, "123450" if raw[10][2] != "123450" else "012345"),
                 (10, 3, "012354"), (17, 3, "012345"), (10, 4, "777777"), (10, 7, "000000"),
                 (11, 2, 1), (11, 3, raw[12][3]), (11, 4, raw[13][3]), (12, 4, raw[11][4]),
                 (11, 3, 1 << 63), (11, 6, int(raw[11][5])-1), (11, 8, int(raw[11][7])-1),
                 (12, 7, int(raw[11][9])-1), (18, 5, int(raw[16][9])-1),
                 (11, 9, int(raw[11][8])-1), (5049, 9, (1 << 63)-1)]
        for i, k, val in cases:
            with self.subTest(row=i, field=k):
                with self.assertRaises(ValueError):
                    lab.check(edit(self.a, i, k, val))

    def test_invalid_container(self):
        for doc in [None, [], dict(self.a, stdout_sha256="0"*64), dict(self.a, extra=0),
                    dict(self.a, source_sha256={}), dict(self.a, guest_elf_sha256="x"),
                    dict(self.a, stdout=self.a["stdout"][:-1])]:
            with self.assertRaises(ValueError):
                lab.check(doc)

    def test_offline_verification_and_no_overwrite(self):
        log = StringIO()
        with redirect_stdout(log), redirect_stderr(log), patch.object(lab, "capture") as capture:
            lab.main(["--verify", str(FILES[0])])
            self.assertIn("4,320 sample replies", log.getvalue())
            with tempfile.TemporaryDirectory() as tmp:
                dest = Path(tmp) / "record.json"
                dest.write_bytes(b"keep")
                for args in (["--qnx-ssh", "guest"], ["--verify", str(FILES[0])]):
                    with self.assertRaises(SystemExit) as error:
                        lab.main(args + ["--out", str(dest)])
                    self.assertEqual(error.exception.code, 2)
                self.assertEqual(dest.read_bytes(), b"keep")
            capture.assert_not_called()


if __name__ == "__main__":
    unittest.main()
