"""Check whole-range guest transcripts and the independent minimum search."""
import copy
from contextlib import redirect_stderr, redirect_stdout
from decimal import Decimal
from hashlib import sha256
from io import StringIO
from itertools import islice
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
from xml.etree import ElementTree as ET

import window_target as window


class WindowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.proof = json.loads(window.ARCHIVE.read_bytes())
        cls.view = {"at_ms": 2580, "preset": "obstructed", "budget_ticks": 10_000_000}
        cls.fulls = window.origin.recorded_inputs()

    def point(self, **view):
        return {"schema": window.POINT, "view": {**self.view, **view}, "proof": self.proof}

    def test_guest_transcripts_and_exact_minimum(self):
        saved, search = window.inspect_document(self.point())
        self.assertEqual(saved, self.point())
        self.assertEqual(search["baseline"], -37_157_327)
        self.assertEqual(search["winner"], (0, 6, -9_377_353))
        self.assertEqual(search["best_shorter"], (0, 5, -12_932_191))
        self.assertEqual((search["shorter_count"], search["passing_count"], search["candidate_count"]),
                         (441, 294, 4095))
        actual = window.native_amounts(saved["proof"], 129)
        self.assertEqual(actual, {"symmetric": 164_771_850, "obstructed": 155_394_497})
        for case, full in zip(saved["proof"]["cases"], self.fulls):
            receipt = case["receipt"]
            self.assertEqual(receipt["ventilation_stdout_sha256"], full["upstream_receipt"]["stdout_sha256"])
            self.assertEqual(receipt["transit_stdout_sha256"], full["receipt"]["stdout_sha256"])
            self.assertEqual(receipt["source_sha256"], sha256(window.model_bytes()).hexdigest())
            self.assertEqual(len(case["samples"]), 1001)

    def test_budget_inclusion_reversed_order_and_failure_to_be_minimal(self):
        # The sixth interval is necessary at this inclusive boundary.
        point, search = window.inspect_document(self.point(budget_ticks=9_377_353, preset="symmetric"))
        self.assertEqual(search["winner"], (0, 6, 9_377_353))
        for view in ({"budget_ticks": 9_377_352}, {"budget_ticks": 12_932_191},
                     {"at_ms": 0}, {"at_ms": 20_000}):
            with self.subTest(view=view), self.assertRaisesRegex(ValueError, "canonical minimum"):
                window.verify_document(self.point(**view))
        for view in ({"at_ms": 25}, {"at_ms": True}, {"preset": "unknown"},
                     {"budget_ticks": True}, {"budget_ticks": -1}, {"budget_ticks": 2**53}):
            with self.subTest(view=view), self.assertRaisesRegex(ValueError, "valid readout"):
                window.verify_document(self.point(**view))

    def test_unchanged_right_side_and_zero_width_baseline(self):
        none = window.minimum_window(self.fulls, "right", self.view)
        self.assertIsNone(none["winner"])
        self.assertEqual(none["passing_count"], 0)
        before = window.minimum_window(self.fulls, "both", {**self.view, "at_ms": 0, "budget_ticks": 0})
        self.assertEqual(before["winner"], (0, 0, 0))
        self.assertEqual(before["passing_count"], 4095)

    def test_tie_is_earliest_and_width_precedes_distance(self):
        synthetic = [{"preset": preset} for preset in window.PRESETS]
        def weights(full, side, sample):
            return ([1., 1., 0.] if full["preset"] == "symmetric" else [0.] * 3)
        with patch.object(window.origin, "SOURCE_COUNT", 3), patch.object(window, "interval_weights", weights):
            search = window.minimum_window(synthetic, "both", {**self.view, "budget_ticks": window.TICKS})
        self.assertEqual(search["winner"], (0, 1, -window.TICKS))
        self.assertEqual(search["best_shorter"], (0, 0, -2 * window.TICKS))
        self.assertEqual(search["closest"], (0, 2, 0))

    def test_adjoint_matches_forward_sources_at_late_time_and_last_interval(self):
        for full in self.fulls:
            rows = window.lung_rows(full)
            for side, at, source in (("both", 48, 47), ("left", 617, 89), ("right", 999, 43)):
                effect = next(islice(window.origin.single_interval(rows, source, side), at, None))[3]
                self.assertAlmostEqual(window.interval_weights(full, side, at)[source], effect, places=12)

    def test_rehashed_single_tick_native_change_and_changed_parents_fail(self):
        proof = copy.deepcopy(self.proof)
        case = proof["cases"][0]
        lines = case["stdout"].splitlines()
        fields = lines[135].split()
        fields[4] = f"{float(fields[4]) - 1e-8:.8f}"
        fields[8] = f"{float(fields[8]) + 1e-8:.8f}"
        lines[135] = " ".join(fields)
        case["stdout"] = "\n".join(lines) + "\n"
        case["samples"][129]["brain_u"] = float(fields[8])
        for attr, raw in (("stdout_sha256", case["stdout"]), ("waveform_sha256", "\n".join(lines[6:])+"\n")):
            case["receipt"][attr] = sha256(raw.encode()).hexdigest()
        with self.assertRaisesRegex(ValueError, "independently replayed"):
            window.verify_document(proof)
        with self.assertRaisesRegex(ValueError, "relabeled live"):
            window.verify_document({**self.proof, "mode": "live"})
        with self.assertRaisesRegex(ValueError, "identities differ"):
            window.verify_document({**self.proof, "start_index": 1})
        with self.assertRaisesRegex(ValueError, "identities differ"):
            window.verify_document({**self.proof, "cases": self.proof["cases"][::-1]})

    def test_half_open_bounds_and_liveness(self):
        def request(a, b, side="left"):
            return {"start_index": a, "end_index": b, "side": side}
        for a, b in ((0, 1), (89, 90), (0, 90)):
            self.assertEqual(window.selection(request(a,b)), (a,b,"left"))
        for payload in (request(0,0), request(-1,1), request(1,91), request(True,5), request(1,2,"all")):
            with self.assertRaises(ValueError):
                window.selection(payload)
        with self.assertRaisesRegex(RuntimeError, "Connect"):
            window.WindowTarget(None).execute(request(1,2))
        target = window.WindowTarget(["ssh"])
        with patch.object(window, "acquire", side_effect=[RuntimeError("test failure"), self.proof]):
            with self.assertRaisesRegex(RuntimeError,"test failure"):
                target.execute(request(0,6))
            self.assertEqual(target.execute(request(0,6)), self.proof)


    def test_cli_gate_uses_actual_published_ticks_and_accepts_equality(self):

        with TemporaryDirectory() as scratch, redirect_stdout(StringIO()) as output:
            path = Path(scratch) / "point.json"
            path.write_text(json.dumps(self.point(budget_ticks=9_377_353)))
            args = ["--verify", str(path)]
            self.assertEqual(window.main([*args, "--require-native-pass"]), 0)
            self.assertIn("native gate PASS", output.getvalue())
            # Inject a one-tick difference after verification to exercise the distinct
            # CI verdict. Measured and predicted values agree in the real archive.
            native = window.native_amounts(self.proof, 129)
            native["obstructed"] -= 1
            with patch.object(window, "native_amounts", return_value=native):
                self.assertEqual(window.main(args), 0)
                self.assertEqual(window.main([*args, "--require-native-pass"]), 1)
            self.assertIn("native gate FAIL", output.getvalue())

    def test_native_timing_uses_fixed_range_and_connected_sampled_band(self):
        report = window.native_timing_margin(self.proof, self.view)
        self.assertEqual(report, {
            "band": {"first_ms": 2500, "last_ms": 20000, "sample_count": 876,
                     "span_ms": 17500, "earlier_ms": 80, "later_ms": 17420},
            "earlier_failure": (2480, -10_023_913), "later_failure": None,
            "passing_count": 949, "sample_count": 1001})
        reverse = window.native_timing_margin(self.proof, {**self.view, "preset": "symmetric"})
        self.assertEqual(reverse, {**report, "earlier_failure": (2480, 10_023_913)})
        first_band = window.native_timing_margin(self.proof, {**self.view, "at_ms": 1440})
        self.assertEqual(first_band["band"], {"first_ms": 0, "last_ms": 1440, "sample_count": 73,
                                              "span_ms": 1440, "earlier_ms": 1440, "later_ms": 0})
        self.assertIsNone(first_band["earlier_failure"])
        self.assertEqual(first_band["later_failure"], (1460, -10_100_450))
        for target in (0, 20_000):
            with self.subTest(target=target):
                edge = window.native_timing_margin(self.proof, {**self.view, "at_ms":target, "budget_ticks":window.TICKS})
                self.assertEqual(edge["passing_count"], 1001)
                self.assertIsNone(edge["earlier_failure"])
                self.assertIsNone(edge["later_failure"])
                self.assertEqual(edge["band"]["earlier_ms"], target)
                self.assertEqual(edge["band"]["later_ms"], 20_000 - target)

    def test_native_timing_budget_equality_and_failed_target(self):
        report = window.native_timing_margin(self.proof, {**self.view, "budget_ticks": 9_377_353})
        self.assertEqual(report["band"]["first_ms"], 2580)
        self.assertEqual(report["band"]["earlier_ms"], 0)
        self.assertEqual(report["earlier_failure"], (2560, -9_511_587))
        missed = window.native_timing_margin(self.proof, {**self.view, "budget_ticks": 9_377_352})
        self.assertIsNone(missed["band"])
        self.assertEqual(missed["passing_count"], report["passing_count"] - 1)
        with self.assertRaisesRegex(ValueError, "valid readout"):
            window.native_timing_margin(self.proof, {**self.view, "at_ms": 1})

    def test_timing_cli_gate_requires_both_directions_and_grid(self):
        args = ["--verify", str(window.ARCHIVE)]
        with redirect_stdout(StringIO()) as output:
            self.assertEqual(window.main([*args, "--timing-margin"]), 0)
            self.assertIn("Passing band [2500, 20000] ms inclusive, 876 samples over 17500 ms", output.getvalue())
            self.assertIn("Nearest earlier failure at 2480 ms, signed gap -0.10023913 U", output.getvalue())
            self.assertEqual(window.main([*args, "--require-margin-ms", "80", "--require-native-pass"]), 0)
            self.assertEqual(window.main([*args, "--require-margin-ms", "100"]), 1)
            self.assertIn("Timing gate 100 ms in both directions: FAIL", output.getvalue())
        with redirect_stderr(StringIO()):
            for invalid in ("-20", "1", "2.0"):
                with self.subTest(invalid=invalid), self.assertRaises(SystemExit) as failed:
                    window.main([*args, "--require-margin-ms", invalid])
                self.assertEqual(failed.exception.code, 2)

    def test_zero_margin_requires_target_pass_and_accepts_sample_on_edge(self):
        # A bare capture can be inspected even when its captured range misses the budget.
        # Use the verified archive's measured target tick with and without its final digit.
        args = ["--verify", str(window.ARCHIVE), "--require-margin-ms", "0"]
        for budget, code in ((9_377_353, 0), (9_377_352, 1)):
            point = self.point(budget_ticks=budget)
            search = window.minimum_window(self.fulls, "left", point["view"])
            with self.subTest(budget=budget), patch.object(window, "inspect_document", return_value=(point, search)), redirect_stdout(StringIO()):
                self.assertEqual(window.main(args), code)

    def test_timing_csv_matches_all_native_decimal_rows_even_when_ci_gate_fails(self):
        with TemporaryDirectory() as tmp, redirect_stdout(StringIO()):
            saved = Path(tmp) / "window.json"
            csv = Path(tmp) / "result.csv"
            base = ["--verify", str(saved), "--timing-csv", str(csv)]
            saved.write_text(json.dumps(self.proof), encoding="utf-8")
            self.assertEqual(window.main([*base, "--require-margin-ms", "100"]), 1)
            data = csv.read_bytes()
            self.assertTrue(data.endswith(b"\n"))
            self.assertNotIn(b"\r", data)
            header, *rows = data.decode("ascii").splitlines()
            self.assertEqual(header, "readout_ms,target_ms,input_start_ms,input_end_ms,side,selected_preset,"
                             "source,budget_u,selected_u,reference_u,signed_gap_u,within_budget")
            self.assertEqual(len(rows), 1001)
            cases = {item["preset"]: item["stdout"].splitlines()[6:] for item in self.proof["cases"]}
            for i, (selected, ref, row) in enumerate(zip(cases["obstructed"], cases["symmetric"], rows)):
                a, b = selected.split()[4], ref.split()[4]
                signed_gap = Decimal(a) - Decimal(b)
                self.assertEqual(row.split(","), [str(20*i), "2580", "0", "120", "left", "obstructed", "qnx",
                                                 "0.10000000", a, b, format(signed_gap, ".8f"),
                                                 str(int(abs(signed_gap) <= Decimal("0.10")))])
            saved.write_text(json.dumps(self.point(preset="symmetric", budget_ticks=9_377_353)), encoding="utf-8")
            self.assertEqual(window.main(base), 0)
            row = csv.read_text(encoding="utf-8").splitlines()[130]
            self.assertEqual(row, "2580,2580,0,120,left,symmetric,qnx,0.09377353,1.64771850,1.55394497,0.09377353,1")

    def test_timing_csv_rejects_bad_proof_and_keeps_existing_files(self):
        with TemporaryDirectory() as tmp, redirect_stderr(StringIO()):
            source = Path(tmp) / "window.json"
            dest = Path(tmp) / "out.csv"
            proof = json.dumps(self.proof).encode("utf-8")
            source.write_bytes(proof)
            with self.assertRaises(SystemExit) as conflict:
                window.main(["--verify", str(source), "--timing-csv", str(source)])
            self.assertEqual(conflict.exception.code, 2)
            self.assertEqual(source.read_bytes(), proof)
            bad = self.point(at_ms=0)
            source.write_text(json.dumps(bad), encoding="utf-8")
            dest.write_text("previous", encoding="utf-8")
            with self.assertRaises(SystemExit) as rejected:
                window.main(["--verify", str(source), "--timing-csv", str(dest)])
            self.assertEqual(rejected.exception.code, 2)
            self.assertEqual(dest.read_text(encoding="utf-8"), "previous")

    def test_robust_archive_is_shortest_across_all_eleven_readouts(self):
        point = json.loads(window.ROBUST_ARCHIVE.read_bytes())
        saved, search = window.inspect_document(point)
        self.assertEqual(saved, point)
        self.assertEqual(search["winner"], (0, 7, -6_175_778))
        self.assertEqual(search["worst"], (2480, -6_912_541))
        self.assertEqual(search["best_shorter"], (0, 6, -9_377_353))
        self.assertEqual(search["shorter_worst"], (2480, -10_023_913))
        self.assertEqual((search["shorter_count"],search["passing_count"],search["candidate_count"]), (526,268,4095))
        measured = window.native_cerebral_traces(point["proof"])
        worst = max(((i*20, measured["obstructed"][i] - measured["symmetric"][i])
                     for i in range(124, 135)), key=lambda row: abs(row[1]))
        self.assertEqual(worst, search["worst"])

        reverse = {**point, "view": {**point["view"], "preset": "symmetric", "budget_ticks": 6_912_541}}
        _, checked = window.inspect_document(reverse)
        self.assertEqual(checked["worst"], (2480, 6_912_541))
        reverse["view"]["budget_ticks"] -= 1
        with self.assertRaisesRegex(ValueError, "canonical minimum"):
            window.verify_document(reverse)

    def test_versions_margins_edges_and_false_optima(self):
        point = json.loads(window.ROBUST_ARCHIVE.read_bytes())
        view = point["view"]
        for invalid in ({**point, "schema":window.POINT},
                        {**point,"view":self.view},
                        {**point,"view":{**view,"margin_ms":0}},
                        {**point,"view":{**view,"margin_ms":True}},
                        {**point,"view":{**view,"margin_ms":10}},
                        {**point,"view":{**view,"margin_ms":520}},
                        {**point,"view":{**view,"at_ms":80}},
                        {**point,"view":{**view,"at_ms":19920}},
                        {**point,"view":{**view,"at_ms":2581}}):
            with self.subTest(view=invalid["view"]), self.assertRaises(ValueError):
                window.verify_document(invalid)
        for invalid in ({**point,"view":{**view,"margin_ms":80}}, {**point,"proof":self.proof}):
            with self.subTest(view=invalid["view"]), self.assertRaisesRegex(ValueError,"canonical minimum"):
                window.verify_document(invalid)
        for proof in (self.proof, point["proof"]):
            self.assertEqual(window.verify_document(proof), proof)
            with self.assertRaisesRegex(ValueError, "relabeled live"):
                window.verify_document({**proof,"mode":"live"})
        for at_ms in (100, 19900):
            window.validate_view({**view,"at_ms":at_ms}, window.ROBUST_POINT)

    def test_robust_tie_break_uses_internal_readouts_and_earliest_peak(self):
        # At the center input 0 is the strongest. At an interior readout
        # just before it, omitting 0 leaves an 8 U gap versus 3 U for input 1.
        synthetic = [{"preset": preset} for preset in window.PRESETS]
        series = [[0.,0.,0.], [1.,6.,2.], [5.,4.,1.], [5.,4.,1.], [0.,0.,0.]]
        def weights(full, side, sample):
            return series[sample] if full["preset"] == "symmetric" else [0.]*3

        with patch.object(window.origin,"SOURCE_COUNT",3), patch.object(window,"interval_weights",weights):
            view = {**self.view,"at_ms":40,"budget_ticks":8*window.TICKS}
            center = window.minimum_window(synthetic,"both",view)
            self.assertEqual(center["winner"][:2], (0,1))
            robust = window.minimum_window(synthetic,"both",{**view,"margin_ms":40})
            self.assertEqual(robust["winner"], (1,2,-6*window.TICKS))
            self.assertEqual(robust["worst"], (40,-6*window.TICKS))
            # At 6 U omitting input 0 passes both endpoints and the center,
            # yet the necessary interior sample at 20 ms excludes it.
            strict = window.minimum_window(synthetic,"both",{**view,"margin_ms":40,"budget_ticks":6*window.TICKS})
            self.assertEqual(strict["winner"], robust["winner"])
            self.assertLess(strict["passing_count"],robust["passing_count"])

    def test_robust_cli_gates_the_full_band_and_preserves_csv(self):
        args = ["--verify", str(window.ROBUST_ARCHIVE)]
        with TemporaryDirectory() as tmp, redirect_stdout(StringIO()) as output:
            dest = Path(tmp)/"samples.csv"
            self.assertEqual(window.main([*args,"--require-native-pass","--require-margin-ms","100",
                                          "--timing-csv",str(dest)]), 0)
            rows = dest.read_text(encoding="ascii").splitlines()
            self.assertEqual(len(rows),1002)
            self.assertTrue(rows[0].endswith(",margin_ms,in_required_band,worst_in_band"))
            for i, row in enumerate(rows[1:]):
                self.assertEqual(row.rsplit(",",3)[1:], ["100",str(int(124 <= i <= 134)),str(int(i==124))])
            self.assertIn("Required readout band [2480, 2680] ms inclusive, 11 samples",output.getvalue())
            self.assertIn("Worst QNX gap in required band -0.06912541 U at 2480 ms, native gate PASS",output.getvalue())
            # Make just one interior native sample miss by a single tick; the target still passes.
            point = json.loads(window.ROBUST_ARCHIVE.read_bytes())
            ticks = window.native_cerebral_traces(point["proof"])
            ticks["obstructed"][127] = ticks["symmetric"][127]+point["view"]["budget_ticks"]+1
            with patch.object(window,"native_cerebral_traces",return_value=ticks):
                self.assertEqual(window.main([*args,"--require-native-pass"]),1)
                self.assertEqual(window.main(args),0)
            self.assertIn("Worst QNX gap in required band +0.10000001 U at 2540 ms, native gate FAIL",output.getvalue())

    def test_sweep_matches_separate_searches_and_measured_switch(self):
        robust = json.loads(window.ROBUST_ARCHIVE.read_bytes())
        native = window.sweep_native_gaps(self.fulls, self.proof, self.view["preset"])
        with patch.object(window,"search_inputs",wraps=window.search_inputs) as inputs:
            rows = window.tolerance_sweep(self.fulls, "left", self.view, native)
        self.assertEqual(inputs.call_count,51)
        self.assertEqual([r["margin_ms"] for r in rows],list(range(0,501,20)))
        for i in (0,1,4,5,9,25):
            view = ({**self.view,"margin_ms":i*20} if i else self.view)
            checked = window.minimum_window(self.fulls,"left",view)
            r = rows[i]
            self.assertEqual((r["input_start_ms"],r["input_end_ms"]),tuple(j*20 for j in checked["winner"][:2]))
            self.assertEqual((r["worst_ms"],r["worst_gap_u"]),(checked["worst"][0],window.decimal_units(checked["worst"][1])))
            self.assertEqual(r["passing_count"],checked["passing_count"])
        changes = [r for r in rows if "change" in r]
        self.assertEqual(len(changes),1)
        change = changes[0]
        self.assertEqual((change["margin_ms"],change["change"],change["witness_ms"]), (100,"breach",2480))
        self.assertEqual((change["previous_start_ms"],change["previous_end_ms"]), (0,120))
        self.assertEqual((change["previous_gap_u"],change["new_gap_u"]), ("-0.10023913","-0.06912541"))
        for col in ("previous_gap_u","new_gap_u"):
            self.assertEqual(change["qnx_"+col],change[col])
        partial = window.tolerance_sweep(self.fulls,"left",self.view,{(0,7):native[(0,7)]})
        self.assertNotIn("qnx_previous_gap_u",partial[5])
        self.assertEqual(partial[5]["qnx_new_gap_u"],change["qnx_new_gap_u"])
        self.assertEqual(window.sweep_native_gaps(self.fulls,robust["proof"],self.view["preset"]),native)

    def test_sweep_records_rank_only_switches_and_returns_to_earlier_interval(self):
        # As the band grows, two equally short intervals exchange rank twice although both pass.
        # Target [5,10,1] -> removing input 1 yields 6 rather than 11. At radius 1
        # endpoints must lift its worst above input 0; at radius 2 reverse that ranking.
        weights = [[1.,14.,1.], [12.,1.,1.], [5.,10.,1.], [12.,1.,1.], [1.,14.,1.]]
        fulls = [{"preset":p} for p in window.PRESETS]
        def counts(full,side,sample):
            return weights[sample] if full["preset"] == "symmetric" else [0.]*3
        with patch.object(window.origin,"SOURCE_COUNT",3),patch.object(window,"interval_weights",counts):
            rows = window.tolerance_sweep(fulls,"both",{**self.view,"at_ms":40,"budget_ticks":15*window.TICKS})
        self.assertEqual([r.get("input_start_ms") for r in rows[:3]], [20,0,20])
        self.assertEqual([r.get("change") for r in rows[:3]],[None,"tie-break","tie-break"])
        self.assertEqual((rows[1]["witness_ms"],rows[1]["previous_gap_u"],rows[1]["new_gap_u"]),(20,"-13.00000000","-2.00000000"))
        self.assertTrue(all(r["status"]=="outside-recording" and "passing_count" not in r for r in rows[3:]))
        none = window.tolerance_sweep(self.fulls,"right",self.view)
        self.assertTrue(all(r["status"]=="no-solution" and r["passing_count"]==0 and "input_start_ms" not in r for r in none))
        edge = window.tolerance_sweep(self.fulls,"both",{**self.view,"at_ms":0})
        self.assertEqual((edge[0]["status"],edge[0]["input_end_ms"]), ("already-passes",0))
        self.assertTrue(all(r["status"]=="outside-recording" for r in edge[1:]))

    def test_change_document_checks_both_inputs_direction_and_radius(self):
        robust = json.loads(window.ROBUST_ARCHIVE.read_bytes())
        case = {"schema":window.CHANGE,"side":"left","view":robust["view"],"next":robust["proof"],"previous":self.proof}
        saved, search = window.inspect_document(case)
        self.assertEqual(saved, case)
        self.assertEqual(search["change"]["qnx_new_gap_u"],"-0.06912541")
        for altered in ({**case,"side":"both"}, {**case,"next":None}, {**case,"previous":None},
                        {**case,"view":{**case["view"],"margin_ms":120}},
                        {**case,"previous":case["next"],"next":case["previous"]}, {**case,"unknown":True}):
            with self.subTest(side=altered["side"]),self.assertRaises(ValueError):
                window.verify_document(altered)

    def test_sweep_cli_csv_and_change_roundtrip_validate_before_writing(self):
        robust=json.loads(window.ROBUST_ARCHIVE.read_bytes())
        change={"schema":window.CHANGE,"side":"left","view":robust["view"],"previous":self.proof,"next":robust["proof"]}
        with TemporaryDirectory() as tmp,redirect_stdout(StringIO()) as output,redirect_stderr(StringIO()):
            case = Path(tmp)/"case.json"
            case.write_text(json.dumps(change),encoding="utf-8")
            csv = Path(tmp)/"sweep.csv"
            args = ["--verify",str(case),"--sweep-csv",str(csv)]
            self.assertEqual(window.main([*args,"--tolerance-sweep"]),0)
            self.assertIn("Previous [0, 120) ms QNX gap -0.10023913 U",output.getvalue())
            self.assertIn("Next [0, 140) ms QNX gap -0.06912541 U",output.getvalue())
            self.assertIn("Tolerance sweep: 26 settings",output.getvalue())
            data=csv.read_bytes()
            self.assertEqual(sha256(data).hexdigest(),"b6a395be4aa23cc267a48bd05e39b523b4978960bae38a10058d72dc91c6f52d")
            self.assertEqual(len(data.splitlines()),27)
            for extra in (["--timing-csv",str(csv)],["--sweep-csv",str(case)]):
                with self.assertRaises(SystemExit) as err:
                    window.main([*args,*extra])
                self.assertEqual(err.exception.code,2)
            self.assertEqual(json.loads(case.read_bytes()),change)
            change = copy.deepcopy(change)
            change["previous"]["cases"][0]["samples"][129]["brain_u"]+=1
            case.write_text(json.dumps(change),encoding="utf-8")
            with self.assertRaises(SystemExit):
                window.main(args)
            self.assertEqual(csv.read_bytes(),data)

    def test_recorded_equal_width_change_uses_four_distinct_guest_workers(self):
        case = json.loads(window.CHANGE_ARCHIVE.read_bytes())
        saved, report = window.inspect_document(case)
        self.assertEqual(saved,case)
        transition = report["change"]
        self.assertEqual((transition["change"],transition["witness_ms"]),( "tie-break",5500))
        self.assertEqual((transition["qnx_previous_gap_u"],transition["qnx_new_gap_u"]),("-0.01813970","-0.00100643"))
        self.assertEqual((transition["worst_ms"],transition["worst_gap_u"]),(6300,"0.01783149"))
        self.assertEqual(len({c["receipt"]["worker_pid"] for p in (case["previous"],case["next"]) for c in p["cases"]}),4)
        for item in (case["previous"],case["next"]):
            with self.assertRaisesRegex(ValueError,"relabeled live"):
                window.verify_document({**item,"mode":"live"})

    def test_baseline_origin_of_change_requires_empty_previous_slot(self):
        # A growing band first reaches a readout at which the original input fails.
        view={**self.view,"at_ms":20,"margin_ms":20,"budget_ticks":2*window.TICKS}
        fulls=[{"preset":p} for p in window.PRESETS]
        samples=[[0.,0.],[1.,0.],[3.,1.]]
        def weights(full,side,sample):
            return samples[sample] if full["preset"]=="symmetric" else [0.,0.]
        case={"schema":window.CHANGE,"side":"both","view":view,"previous":None,
              "next":{"side":"both","start_index":0,"end_index":1}}
        gaps={(0,0):[0,-window.TICKS,-4*window.TICKS], (0,1):[0,0,-window.TICKS]}
        with patch.object(window,"verify_proof",side_effect=lambda p,fs:p), patch.object(window.origin,"SOURCE_COUNT",2), \
             patch.object(window,"interval_weights",weights),patch.object(window,"sweep_native_gaps",return_value=gaps):
            saved, result = window.inspect_change(case,fulls)
            self.assertIsNone(saved["previous"])
            row=result["change"]
            self.assertEqual((row["previous_end_ms"],row["witness_ms"],row["qnx_previous_gap_u"]),(0,40,"-4.00000000"))
            with self.assertRaisesRegex(ValueError,"canonical omissions"):
                window.inspect_change({**case,"previous":case["next"]},fulls)


    def test_native_comparison_preserves_strict_brackets_through_tie_plateaus(self):
        earlier = [0, 3, 4, 1, 4, 2, 1, 0, 3, 2]
        later = [0, -1, -4, 0, -4, -2, 4, 0, -1, 2]
        view = {"at_ms": 100, "margin_ms": 80}
        out = window.compare_replays(earlier, later, view, 20)
        self.assertEqual(out["switches"], [(3, 6), (6, 8)])
        self.assertEqual(out["counts"], {"previous": 1, "next": 3, "tie": 6})
        self.assertEqual(out["band_counts"], out["counts"] | {"tie": 5})
        self.assertEqual((out["gain"], out["loss"]), (1, 6))
        self.assertEqual([r.advantage for r in out["samples"]], [0, 2, 0, 1, 0, 0, -3, 0, 2, 0])
        self.assertEqual([i for i,r in enumerate(out["samples"]) if r.reversal], [6, 8])
        tied = window.compare_replays(earlier, [-a for a in earlier], view, 20)
        self.assertEqual(tied["switches"], [])
        self.assertEqual(tied["counts"], {"previous": 0, "next": 0, "tie": 10})
        self.assertIsNone(tied["gain"])
        self.assertIsNone(tied["loss"])
        with self.assertRaisesRegex(ValueError, "same replay"):
            window.compare_replays([0], [], view, 20)

    def test_comparison_uses_full_recorded_input_for_baseline(self):
        case = {"side": "left", "view": {**self.view, "margin_ms": 100},
                "previous": None, "next": self.proof}
        out = window.comparison_for_change(case)
        originals = {c["preset"]: c["samples"] for c in self.fulls}
        measured = {c["preset"]: c["stdout"].splitlines()[6:] for c in self.proof["cases"]}
        for i, row in enumerate(out["samples"]):
            baseline = (Decimal(str(originals["obstructed"][i]["brain_u"])) -
                        Decimal(str(originals["symmetric"][i]["brain_u"])))
            changed = Decimal(measured["obstructed"][i].split()[4]) - Decimal(measured["symmetric"][i].split()[4])
            self.assertEqual((row.previous, row.following), (int(baseline*window.TICKS), int(changed*window.TICKS)))

    def test_full_native_comparison_csv_counts_and_pointwise_ci_gate(self):
        saved = json.loads(window.CHANGE_ARCHIVE.read_bytes())
        raw = [{c["preset"]: c["stdout"].splitlines()[6:] for c in saved[k]["cases"]} for k in ("previous","next")]
        with TemporaryDirectory() as tmp, redirect_stdout(StringIO()) as out:
            path = Path(tmp)/"all.csv"
            args = ["--verify", str(window.CHANGE_ARCHIVE), "--compare-replays", "--comparison-csv", str(path)]
            self.assertEqual(window.main([*args, "--require-native-pass", "--require-no-worse-in-band"]), 1)
            self.assertEqual(window.main(args), 0)
            self.assertIn("Full replay (1001 readouts): previous smaller 709, next smaller 290, equal 2",out.getvalue())
            self.assertIn("Required band (41 readouts): previous smaller 24, next smaller 17, equal 0",out.getvalue())
            self.assertIn("Greatest regression in required band at 6160 ms",out.getvalue())
            self.assertIn("No-worse gate over required band: FAIL",out.getvalue())
            data = path.read_bytes()
            self.assertTrue(data.endswith(b"\n"))
            self.assertNotIn(b"\r", data)
            header, *rows = data.decode("ascii").splitlines()
            self.assertEqual(header, ",".join(window.COMPARISON_COLUMNS))
            self.assertEqual(len(rows), 1001)
            for i, row in enumerate(rows):
                ms = i * 20
                a, b = (Decimal(case["obstructed"][i].split()[4])-Decimal(case["symmetric"][i].split()[4]) for case in raw)
                d = abs(a)-abs(b)
                self.assertEqual(row.split(","), [str(ms),"5900","400","left","obstructed","20","100","0","80",
                    "0.03000000", format(a,".8f"), format(b,".8f"), format(d,".8f"),
                    "previous" if d<0 else "next" if d>0 else "tie", str(int(abs(a)<=Decimal(".03"))),
                    str(int(abs(b)<=Decimal(".03"))),str(int(5500<=ms<=6300)),str(int(ms==5840))])
            robust = json.loads(window.ROBUST_ARCHIVE.read_bytes())
            saved.update(view=robust["view"], previous=self.proof, next=robust["proof"])
            proof = Path(tmp)/"breach.json"
            proof.write_text(json.dumps(saved))
            self.assertEqual(window.main(["--verify", str(proof), "--require-no-worse-in-band"]), 0)
            self.assertIn("Required band (11 readouts): previous smaller 0, next smaller 11, equal 0",out.getvalue())

    def test_comparison_junit_matches_native_rows_and_cli_exit_policies(self):
        saved = json.loads(window.CHANGE_ARCHIVE.read_bytes())
        with TemporaryDirectory() as tmp, redirect_stdout(StringIO()):
            report = Path(tmp) / "band.xml"
            args = ["--verify", str(window.CHANGE_ARCHIVE), "--comparison-junit", str(report)]
            self.assertEqual(window.main(args), 0)
            observational = report.read_bytes()
            self.assertEqual(window.main([*args, "--require-no-worse-in-band"]), 1)
            self.assertEqual(report.read_bytes(), observational)
        suite = ET.fromstring(observational)
        self.assertEqual([suite.get(k) for k in ("tests", "failures", "errors")], ["82", "24", "0"])
        cases = suite.findall("testcase")
        names = [case.get("name") for case in cases]
        self.assertEqual(names, [f"{gate}@{ms}ms" for ms in range(5500, 6301, 20)
                                 for gate in ("budget", "no_worse")])
        failures = [case for case in cases if case.find("failure") is not None]
        self.assertEqual([case.get("name") for case in failures], [f"no_worse@{ms}ms" for ms in range(5840, 6301, 20)])
        failure = failures[0].find("failure")
        self.assertIn("0.00833487 U exceeds previous absolute gap 0.00783442 U", failure.get("message"))
        for choice in ("previous", "next"):
            for index, case in enumerate(saved[choice]["cases"]):
                role = "selected" if case["preset"] == saved["view"]["preset"] else "peer"
                sha = suite.find(f"./properties/property[@name='{choice}.{role}.stdout_sha256']")
                self.assertEqual(sha.get("value"), case["receipt"]["stdout_sha256"])
                line = case["stdout"].splitlines()[298]
                self.assertIn(f"PID {case['receipt']['worker_pid']}, {choice}.cases[{index}].stdout:299\n{line}",
                              failure.text)
        self.assertIn("5500 ", cases[0].findtext("system-out"))

    def test_junit_budget_boundary_and_original_transit_transcript(self):
        saved = {"previous": None, "next": self.proof, "side": "left",
                 "view": {**self.view, "margin_ms": 20}}
        c = window.comparison_for_change(saved)
        sample = c["samples"][129]
        self.assertNotEqual(sample.following, 0)
        for delta in (0, -1):
            saved["view"]["budget_ticks"] = abs(sample.following) + delta
            suite = ET.fromstring(window.comparison_junit_bytes(saved, c))
            gate = suite.find("./testcase[@name='budget@2580ms']")
            self.assertEqual(gate.find("failure") is None, delta == 0)
            detail = gate.findtext("failure") if delta else gate.findtext("system-out")
            for index, case in enumerate(self.fulls):
                row = case["stdout"].splitlines()[134]
                self.assertIn(f"evidence/qnx-transit.json#cases[{index}].stdout:135\n{row}", detail)
            self.assertIn("original transit", suite.find("./properties/property[@name='previous_input']").get("value"))

    def test_comparison_rejects_unverified_or_missing_choice_and_protects_exports(self):
        with TemporaryDirectory() as tmp, redirect_stderr(StringIO()):
            path = Path(tmp)/"comparison.csv"
            path.write_text("preserve")
            invalid = Path(tmp)/"corrupted.json"
            doc = json.loads(window.CHANGE_ARCHIVE.read_bytes())
            doc["previous"]["cases"][0]["samples"][295]["brain_u"] = 7
            invalid.write_text(json.dumps(doc))
            for source in (invalid,window.ARCHIVE,window.ROBUST_ARCHIVE):
                for flag in ("--comparison-csv", "--comparison-junit"):
                    with self.subTest(source=source, flag=flag), self.assertRaises(SystemExit) as rejected:
                        window.main(["--verify",str(source),flag,str(path)])
                    self.assertEqual(rejected.exception.code, 2)
                    self.assertEqual(path.read_text(), "preserve")
            input_copy = Path(tmp) / "input.json"
            original = window.CHANGE_ARCHIVE.read_bytes()
            input_copy.write_bytes(original)
            with self.assertRaises(SystemExit) as collision:
                window.main(["--verify", str(input_copy), "--comparison-junit", str(input_copy)])
            self.assertEqual(collision.exception.code, 2)
            self.assertEqual(input_copy.read_bytes(), original)
            for args in (["--timing-csv",str(path)], ["--sweep-csv",str(path)], ["--comparison-junit",str(path)]):
                with self.subTest(flags=args), self.assertRaises(SystemExit) as conflict:
                    window.main(["--verify",str(window.CHANGE_ARCHIVE),"--comparison-csv",str(path),*args])
                self.assertEqual(conflict.exception.code, 2)
                self.assertEqual(path.read_text(), "preserve")
