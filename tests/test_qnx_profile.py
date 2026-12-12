import contextlib
import copy
import io
import json
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
import unittest

from tools.qnx_profile import ARMS, analyze_profile, main

ROOT = Path(__file__).resolve().parents[1]
PROFILE = ROOT / "evidence/qnx-timing-profile.json"


class ProfileTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.raw = json.loads(PROFILE.read_bytes())

    def test_native_campaign_and_all_observed_summaries(self):
        result = analyze_profile(self.raw)
        self.assertEqual(result["profile"], self.raw)
        self.assertIsNot(result["profile"], self.raw)
        self.assertEqual((result["call_count"], result["run_count"], result["verdict"]), (36, 12, "VERIFIED"))
        longest = max((int(run[arm]["reply_ns"]) - int(run[arm]["send_ns"]), -i, -j)
                      for i, run in enumerate(self.raw["runs"], 1) for j, arm in enumerate(ARMS))
        self.assertEqual(result["max"], {"arm": ARMS[-longest[2]], "run": -longest[1], "roundtrip_ns": longest[0]})
        for arm in ARMS:
            data = [int(r[arm]["reply_ns"])-int(r[arm]["send_ns"]) for r in self.raw["runs"]]
            expected = [min(data), max(data), median(data), median(abs(v-median(data)) for v in data),
                        max(data)-min(data), data.index(max(data))+1]
            stats = result["arms"][arm]
            self.assertEqual([stats[k] for k in ("min_ns","max_ns","median_ns","mad_ns","range_ns","max_run")],
                             expected)
            for run, obs in zip(self.raw["runs"], stats["values"]):
                self.assertEqual(obs["dispatch_ns"]+obs["compute_ns"]+obs["return_ns"], obs["roundtrip_ns"])
                self.assertEqual((obs["caller_pid"],obs["worker_pid"]),
                                 (run[arm]["caller_pid"],run[arm]["worker_pid"]))

    def test_partial_tied_exact_half_ns_and_limit_edges(self):
        p = {**self.raw, "runs": []}
        start = 2**53 + 1
        for duration in (999, 1000, 1001, 1000):
            triple = copy.deepcopy(self.raw["runs"][0])
            for arm in ARMS:
                r = triple[arm]
                r.update(send_ns=str(start), receive_ns=str(start+1), done_ns=str(start+duration-1),
                         reply_ns=str(start+duration), compute_ns=duration-2, roundtrip_ns=duration)
                start += 1005
            p["runs"].append(triple)
        result = analyze_profile(p, 1)
        self.assertEqual((result["max"]["arm"], result["max"]["run"]), ("heart", 3))
        self.assertEqual((result["over_count"], result["verdict"]), (3, "OVER"))
        self.assertEqual(result["arms"]["high"]["mad_ns"], .5)
        self.assertEqual(analyze_profile({**p, "runs": p["runs"][:2]}, 1)["arms"]["heart"]["median_ns"], 999.5)
        single = analyze_profile({**p, "runs": p["runs"][:1]}, 1)
        self.assertEqual((single["arms"]["low"]["mad_ns"],single["verdict"]), (0,"WITHIN"))

    def test_malformed_reuse_order_and_changed_workload(self):
        p = copy.deepcopy(self.raw)
        p["runs"][1] = p["runs"][0]
        with self.assertRaisesRegex(ValueError, "earlier"):
            analyze_profile(p)
        p = {**self.raw, "runs": list(reversed(self.raw["runs"]))}
        with self.assertRaisesRegex(ValueError, "order"):
            analyze_profile(p)
        p = copy.deepcopy(self.raw)
        p["runs"][0]["heart"]["waveform_sha256"] = "a"*64
        with self.assertRaises(ValueError):
            analyze_profile(p)
        p["runs"][0].pop("heart")
        with self.assertRaises(ValueError):
            analyze_profile(p)
        for value in (-.5, True, 2**53):
            with self.assertRaises(ValueError):
                analyze_profile(self.raw, value)

    def test_cli_output_is_bound_to_all_raw_clocks_and_threshold_and_can_be_replayed(self):
        def run(*args):
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                try:
                    return main(list(map(str, args)))
                except SystemExit as exc:
                    return exc.code
        with TemporaryDirectory() as folder:
            out = Path(folder)/"report.json"
            self.assertEqual(run(PROFILE, "--out", out), 0)
            self.assertEqual(run(PROFILE, "--report", out), 0)
            self.assertEqual(run(PROFILE, "--max-roundtrip-us", 0, "--out", out), 1)
            self.assertEqual(run(PROFILE, "--report", out), 1)
            self.assertEqual(run(PROFILE, "--report", out, "--max-roundtrip-us", 20000), 2)
            changed = json.loads(out.read_bytes())
            changed["profile"]["runs"][-1]["high"]["caller_pid"] += 1
            out.write_text(json.dumps(changed), encoding="utf-8")
            self.assertEqual(run(PROFILE, "--report", out), 2)
            self.assertEqual(run(PROFILE, "--out", PROFILE), 2)


if __name__ == "__main__":
    unittest.main()
