import contextlib
import copy
import io
import json
from pathlib import Path
import tempfile
import unittest

from tools.qnx_compare import ARMS, CLOCKS, compare_timing, main

ROOT = Path(__file__).resolve().parents[1]
ORIGINAL = ROOT / "evidence/qnx-circulation-live.json"
REPEAT = ROOT / "evidence/qnx-timing-repeat.json"


def shifted(study):
    result = {**study}
    for index, arm in enumerate(ARMS):
        receipt = {**study[arm]["receipt"]}
        start = 2**53 + 1 + index*10**9
        old = int(receipt["send_ns"])
        for key in CLOCKS:
            receipt[key] = str(start + int(receipt[key])-old)
        result[arm] = {**study[arm], "receipt": receipt}
    return result


class QnxCompareTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.first = json.loads(ORIGINAL.read_bytes())
        cls.second = json.loads(REPEAT.read_bytes())

    def test_durations_independently_recompute_for_each_of_six_real_calls(self):
        report = compare_timing(self.first, self.second)
        for row in report["rows"]:
            arm = row["arm"]
            for key, study in (("reference", self.first), ("candidate", self.second)):
                r = study[arm]["receipt"]
                a, b, c, d = (int(r[clock]) for clock in CLOCKS)
                actual = row[key]
                self.assertEqual([actual[k] for k in ("dispatch_ns","compute_ns","return_ns","roundtrip_ns")],
                                 [b-a, c-b, d-c, d-a])
                self.assertTrue(all(actual[k] == r[k] for k in
                                    (*CLOCKS, "caller_pid", "worker_pid", "guest_elf_sha256", "waveform_sha256")))
            for k, delta in row["delta"].items():
                self.assertEqual(delta, row["candidate"][k] - row["reference"][k])

    def test_same_pid_disjoint_clocks_zero_budget_and_exact_equality(self):
        candidate = shifted(self.first)
        self.assertEqual(compare_timing(self.first, candidate, 0)["verdict"], "WITHIN")
        r = candidate["low"]["receipt"]
        for growth, verdict in ((250000, "WITHIN"), (250001, "OVER")):
            r["roundtrip_ns"] = self.first["low"]["receipt"]["roundtrip_ns"] + growth
            r["reply_ns"] = str(int(r["send_ns"]) + r["roundtrip_ns"])
            report = compare_timing(self.first, candidate)
            self.assertEqual(report["verdict"], verdict)
            self.assertEqual(report["rows"][1]["delta"]["return_ns"], growth)
        self.assertEqual(compare_timing(candidate, self.first, 0)["verdict"], "WITHIN")
        for value in (True, 1.25, -1, 1000001):
            with self.assertRaisesRegex(ValueError, "Budget"):
                compare_timing(self.first, candidate, value)

    def test_independent_audit_detects_reused_acquisition_and_mutated_upstream_sample(self):
        candidate = shifted(self.first)
        candidate["heart"] = self.first["heart"]
        with self.assertRaisesRegex(ValueError, "reuses"):
            compare_timing(self.first, candidate)
        changed = copy.deepcopy(self.second)
        changed["high"]["beats"][2]["samples"][3]["bed_mmhg"] += .001
        with self.assertRaises(ValueError):
            compare_timing(self.first, changed)

    def test_cli_verdicts_recompute_saved_threshold_and_bind_even_the_nondeciding_clocks(self):
        def run(*args):
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                try:
                    return main(list(map(str, args)))
                except SystemExit as exc:
                    return exc.code

        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            controlled = shifted(self.first)
            r = controlled["high"]["receipt"]
            r["roundtrip_ns"] += 123001
            r["reply_ns"] = str(int(r["reply_ns"]) + 123001)
            repeat, report, bad, chart = [folder / name for name in
                                          ("repeat.json", "report.json", "edited.json", "figure.svg")]
            repeat.write_text(json.dumps(controlled), encoding="utf-8")
            base = [ORIGINAL, repeat]
            self.assertEqual(run(*base, "--budget-us", "124", "--svg", chart), 0)
            self.assertIn("<svg", chart.read_text(encoding="utf-8"))
            self.assertEqual(run(*base, "--budget-us", "123", "--out", report, "--svg", chart), 1)
            self.assertEqual(run(*base, "--report", report), 1)
            self.assertEqual(run(*base, "--report", report, "--budget-us", "250"), 2)
            edited = json.loads(report.read_bytes())
            edited["rows"][0]["candidate"]["receive_ns"] = "12345"
            bad.write_text(json.dumps(edited), encoding="utf-8")
            self.assertEqual(run(*base, "--report", bad), 2)
            self.assertEqual(run(*base, "--out", report, "--svg", report), 2)
            self.assertEqual(run(*base, "--svg", repeat), 2)
            self.assertEqual(run(ORIGINAL, ORIGINAL), 2)


if __name__ == "__main__":
    unittest.main()
