"""Independent checks on the two paired synthetic rollover captures."""

import csv
from hashlib import sha256
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
SAMPLE = ROOT / "evidence/receiver-zero.zip"
FILES = ("packets.csv", "validation.json", "trace.json", "trace-repeat.json")


class RolloverFiles(unittest.TestCase):
    def test_archive_and_recorded_displays(self):
        with ZipFile(SAMPLE) as z:
            names = {"Source/original.h", "Source/trial.h", "Source/fixed.h", "LICENSE", "README.md", "SHA256SUMS"}
            names.update(folder + "/" + name for folder in ("Trial", "Fixed") for name in FILES)
            self.assertEqual(sorted(z.namelist()), sorted(names))
            sums = "".join(sha256(z.read(n)).hexdigest() + "  " + n + "\n" for n in sorted(names - {"SHA256SUMS"}))
            self.assertEqual(sums.encode("ascii"), z.read("SHA256SUMS"))
            capture = z.read("Trial/packets.csv")
            self.assertEqual(capture, z.read("Fixed/packets.csv"))
            records = list(csv.reader(capture.decode("ascii").splitlines()))
            self.assertEqual(len(records), 514)
            self.assertEqual(records[0], ["sequence", "sent_us", "received_us"])
            arrivals = [tuple(map(int, row)) for row in records[1:]]
            # Recompute the display with a separate single-stream oracle. The first
            # packet is one microsecond late. The second is exactly on the limit.
            expected = []
            last = stamp = None
            for seq, sent, received in arrivals:
                if received - sent <= 37500 and (
                    last is None or (sent >= stamp and 0 < (seq - last) % 2**32 < 2**31)
                ):
                    last, stamp = seq, sent
                expected.append("-" if last is None else str(last))
            self.assertEqual(expected[:2], ["-", "4294967168"])
            self.assertEqual(expected[128:134], ["4294967295", "0", "0", "0", "0", "4"])
            logs = set()
            for folder in ("Trial", "Fixed"):
                data = json.loads(z.read(folder + "/validation.json"))
                self.assertEqual(data["original_lines"], [2, 3])
                self.assertEqual(data["full"]["input"].encode("ascii"), capture)
                after = data["full"]["candidate"]
                self.assertEqual(after["receipt"]["budget_us"], 37500)
                displays = expected.copy()
                if folder == "Trial":
                    displays[129:133] = ["-"] * 4
                for field, values in (("host", expected), ("qnx", displays)):
                    rows = list(csv.reader(after[field].splitlines()))[1:]
                    self.assertEqual([r[-1] for r in rows], values)
                for name in ("trace.json", "trace-repeat.json"):
                    record = json.loads(z.read(folder + "/" + name))
                    self.assertEqual(sha256(record["log"].encode("ascii")).hexdigest(), record["log_sha256"])
                    logs.add(record["log_sha256"])
                    replies = record["log"].splitlines()[3:]
                    self.assertEqual(len(replies), len(arrivals))
                    for i, reply in enumerate(replies):
                        self.assertEqual(reply.split()[:5], [str(i + 1), *records[i + 1], displays[i]])
            self.assertEqual(len(logs), 4)

    def test_same_inputs_and_headers_through_the_cli(self):
        with tempfile.TemporaryDirectory() as tmp, ZipFile(SAMPLE) as z:
            base = Path(tmp)
            # Only extract the explicitly named inputs. The CLI hashes C files without executing them.
            for name in ("Source/original.h", "Source/trial.h", "Source/fixed.h"):
                z.extract(name, base)
            for name, code in (("Trial", 1), ("Fixed", 0)):
                for file in FILES:
                    z.extract(name + "/" + file, base)
                work = base / name
                report = work / "report.json"
                proc = subprocess.run([
                    "node", "tools/check_fix.mjs", "--require-qnx", "--input", work / "validation.json",
                    "--original", base / "Source/original.h", "--candidate", base / "Source" / (name.lower() + ".h"),
                    "--trace", work / "trace.json", "--repeat-trace", work / "trace-repeat.json",
                    "--packets", work / "packets.csv", "--report", report,
                ], cwd=ROOT, capture_output=True, timeout=40)
                self.assertEqual(proc.returncode, code, proc.stderr)
                result = json.loads(report.read_bytes())
                self.assertTrue(result["capture_file_matched"])
                self.assertTrue(result["reduced"]["pass"])
                self.assertEqual(result["full"]["sides"][1]["errors"], code * 4)
                self.assertEqual(len(result["qnx_trace"]["logs"]), 2)
