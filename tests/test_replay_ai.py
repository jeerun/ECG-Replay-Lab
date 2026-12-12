"""Exercise the hosted replay assistant without ever using real credentials or the network."""
import json
import os
from unittest import TestCase, main
from unittest.mock import patch

import replay_ai as ai
from window_target import load_capture


QUESTION = {"study": "regression", "ms": 5840, "question": "Why did this point fail?", "history": []}
SESSION_KEY = "test-session-secret"
HOST_KEY = "test-host-secret"


def completed(answer, citations, panels=()):
    text = json.dumps({"answer": answer, "citations": citations, "panels": panels})
    return json.dumps({"status": "completed", "output": [
        {"type": "reasoning", "summary": []},
        {"type": "message", "content": [{"type": "output_text", "text": text}]}]}).encode()


class ReplayAITests(TestCase):
    def setUp(self):
        environment = patch.dict(os.environ, {"OPENAI_API_KEY": ""})
        environment.start()
        self.addCleanup(environment.stop)
        transport = patch.object(ai, "HTTPSConnection")
        self.factory = transport.start()
        self.addCleanup(transport.stop)
        self.connection = self.factory.return_value
        self.response = self.connection.getresponse.return_value
        self.response.status = 200
        self.response.read.return_value = completed("First failing sample", [5840])

    def context(self):
        request = self.connection.request.call_args
        self.assertEqual(request.args, ("POST", "/v1/responses"))
        payload = json.loads(request.kwargs["body"])
        self.assertEqual(payload["model"], ai.MODEL)
        self.assertFalse(payload["store"])
        self.assertTrue(payload["text"]["format"]["strict"])
        self.assertNotIn(SESSION_KEY, str(payload))
        self.assertNotIn(HOST_KEY, str(payload))
        self.assertNotIn("stdout_sha256", payload["input"])
        self.assertNotIn("waveform", payload["input"])
        return json.loads(payload["input"])

    def assert_provider_error(self, code, **kwargs):
        with self.assertRaises(ai.ReplayAIError) as caught:
            ai.ask(QUESTION, **kwargs)
        self.assertEqual(caught.exception.status, code)
        self.assertNotIn(SESSION_KEY, str(caught.exception))

    def test_status_and_missing_key_do_not_use_network(self):
        self.assertEqual(ai.status(), {"configured": False, "model": ai.MODEL})
        for key in (None, "", "   ", "fake\r\nkey", "x" * 513):
            with self.subTest(key_size=len(key or "")):
                self.assert_provider_error(401, api_key=key)
        self.factory.assert_not_called()
        os.environ["OPENAI_API_KEY"] = HOST_KEY
        self.assertEqual(ai.status(), {"configured": True, "model": ai.MODEL})

    def test_host_key_precedence_and_verified_regression(self):
        os.environ["OPENAI_API_KEY"] = HOST_KEY
        history = [{"question": "Where was the first failure?", "answer": "At 5840 ms."}]
        answer = ai.ask(dict(QUESTION, history=history), SESSION_KEY)
        self.assertEqual(answer, {"answer": "First failing sample", "citations": [5840], "model": ai.MODEL})
        self.factory.assert_called_once_with("api.openai.com", timeout=25)
        self.assertEqual(self.connection.request.call_args.kwargs["headers"]["Authorization"], "Bearer " + HOST_KEY)
        self.connection.close.assert_called_once()
        context = self.context()
        self.assertEqual(context["cursor_ms"], 5840)
        self.assertEqual(context["history"], history)
        self.assertEqual(context["question"], QUESTION["question"])
        self.assertNotIn("next.cases", str(context))
        self.assertLess(len(self.connection.request.call_args.kwargs["body"]), 20_000)
        evidence = context["evidence"]
        self.assertEqual((evidence["assertions"], evidence["failures"]), (82, 24))
        self.assertEqual((evidence["first_failure_ms"], evidence["worst_failure_ms"]), (5840, 6160))
        self.assertEqual(evidence["largest_excess_u"], "0.01523804")
        self.assertFalse(evidence["job_passed"])
        self.assertTrue(evidence["repeat"]["passed"])
        self.assertEqual(evidence["repeat"]["compared_values"], 32032)
        self.assertEqual(len(evidence["rows"]), 41)
        sample = next(r for r in evidence["rows"] if r[0] == 5840)
        self.assertEqual(sample[1:6], ["0.00783442", "0.00833487", "0.00050045", True, False])
        self.assertEqual(sample[6], [299] * 4)
        self.assertEqual(sample[7][1], "1.87002132")
        self.assertEqual([r["pid"] for r in evidence["workers"]], ["4349986", "4517922", "4685858", "4853794"])

    def test_english_replies_for_both_studies(self):
        for study, ms in (("regression", 5840), ("control", 2480)):
            request, _ = ai._request(dict(QUESTION, study=study, ms=ms))
            instructions = json.loads(request)["instructions"]
            self.assertIn("Always respond in English", instructions)
            self.assertIn("explain them in English", instructions)
            self.assertNotIn("user's language", instructions)

    def test_budget_instructions_use_fixed_limit_even_when_previous_gap_is_close(self):
        for study, ms, budget in (("control", 2480, "0.10000000"), ("regression", 5840, "0.03000000")):
            request, _ = ai._request(dict(QUESTION, study=study, ms=ms))
            body = json.loads(request)
            row = next(row for row in json.loads(body["input"])["evidence"]["rows"] if row[0] == ms)
            self.assertIn(f"fixed limit {budget} U", body["instructions"])
            self.assertNotIn(f"fixed limit {row[1]} U", body["instructions"])
            checks = json.loads(body["input"])["cursor_checks"]
            self.assertEqual(checks[0], f"Budget PASS ({row[2]} <= {budget} U)")
            self.assertEqual(checks[1], "No worse PASS (0.06912541 <= 0.10023913 U)" if study == "control"
                             else "No worse FAIL (0.00833487 > 0.00783442 U)")
            self.assertEqual(len(checks), 2)

    def test_control_no_repeat_and_custom_reused_worker_gate(self):
        self.response.read.return_value = completed("All sample assertions pass.", [2480])
        control = dict(QUESTION, study="control", ms=2480)
        ai.ask(control, SESSION_KEY)
        self.assertEqual(self.connection.request.call_args.kwargs["headers"]["Authorization"], "Bearer " + SESSION_KEY)
        self.assertFalse(ai.status()["configured"])
        facts = self.context()["evidence"]
        self.assertIsNone(facts["repeat"])
        self.assertTrue(facts["job_passed"])
        self.assertIsNone(facts["worst_failure_ms"])
        self.assertEqual((facts["assertions"], facts["failures"]), (22, 0))

        case = load_capture(ai.EVIDENCE / "budget-2480.replay.zip")[0]
        custom = dict(control, study="custom", case=case)
        ai.ask(custom, SESSION_KEY)
        self.assertEqual(self.context()["evidence"], facts)
        ai.ask(dict(custom, candidate=case), SESSION_KEY)
        reused = self.context()["evidence"]
        self.assertEqual(reused["failures"], 0)
        self.assertFalse(reused["job_passed"])
        self.assertEqual(reused["repeat"]["receipts"], "reused")

    def test_invalid_request_or_unverified_case_never_sent(self):
        for change in ({"ms": 5839}, {"ms": 5840.0}, {"ms": True}, {"ms": -1}, {"question": " "},
                       {"study": "other"}, {"case": {}}, {"study": "custom"}, {"study": "custom", "case": {}},
                       {"question": "x" * 301}, {"history": [{}]}, {"history": [{}] * 5},
                       {"history": [{"question": "ok", "answer": "ok", "extra": 3}]}, {"url": "untrusted"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                ai.ask({**QUESTION, **change}, SESSION_KEY)
        case = load_capture(ai.EVIDENCE / "no-worse-5840.replay.zip")[0]
        candidate = load_capture(ai.EVIDENCE / "budget-2480.replay.zip")[0]
        with self.assertRaisesRegex(ValueError, "Incompatible"):
            ai.ask(dict(QUESTION, study="custom", case=case, candidate=candidate), SESSION_KEY)
        case["next"]["cases"][0]["stdout"] += "edited"
        with self.assertRaises(ValueError):
            ai.ask(dict(QUESTION, study="custom", case=case), SESSION_KEY)
        self.factory.assert_not_called()

    def test_auth_and_rate_errors_never_echo_provider_or_redirect(self):
        self.response.read.return_value = SESSION_KEY.encode()
        results = [(401, 401), (403, 403), (429, 429), (500, 502), (307, 502)]
        for provider_status, expected in results:
            with self.subTest(provider_status=provider_status):
                self.response.status = provider_status
                self.assert_provider_error(expected, api_key=SESSION_KEY)
        self.response.read.assert_not_called()
        self.assertEqual(self.factory.call_count, len(results))
        self.assertEqual(self.connection.close.call_count, len(results))

    def test_host_owns_all_numbers_and_worker_provenance(self):
        self.response.read.return_value = completed("The gap was 3000 U.", [6160], ["comparison", "workers"])
        reply = ai.ask(QUESTION, SESSION_KEY)["answer"]
        self.assertNotIn("3000 U", reply)
        self.assertIn("6160 ms · Largest excess", reply)
        self.assertIn("No worse FAIL (0.01528900 > 0.00005096 U)", reply)
        self.assertIn("Increase 0.01523804 U", reply)
        self.assertIn("PID 4349986, line 315", reply)
        self.assertNotIn(r"\n", reply)
        self.response.read.return_value = completed("The run reproduced the failure.", [], ["summary", "repeat"])
        reply = ai.ask(QUESTION, SESSION_KEY)["answer"]
        self.assertIn("58 of 82 passed", reply)
        self.assertIn("32,032 of 32,032", reply)
        self.assertIn("0 differences", reply)

    def test_exact_values_and_panels_across_both_recordings(self):
        for study in ("control", "regression"):
            evidence = ai._example(study)
            panels = ai.proof_panels(evidence)
            self.assertEqual(set(panels), set(ai.PANELS))
            for ms, old, new, delta, bp, rp, lines, values in evidence["rows"]:
                key = str(ms)
                text = panels["comparison"][key]
                self.assertIn(old, text)
                self.assertIn(new, text)
                self.assertIn(delta.lstrip("-"), text)
                self.assertIn("Budget PASS" if bp else "Budget FAIL", text)
                self.assertIn("No worse PASS" if rp else "No worse FAIL", text)
                for line, value in zip(lines, values):
                    self.assertIn(f"line {line}", panels["workers"][key])
                    self.assertIn(value, panels["measurements"][key])

    def test_reject_unknown_panels_and_missing_sample_references(self):
        for selection in (["comparison"], ["workers"], ["missing"], ["setup", "setup"],
                          ["workers", "measurements", "setup", "summary"], {}, [None], ["__proto__"]):
            self.response.read.return_value = completed("Some evidence.", [], selection)
            self.assert_provider_error(502, api_key=SESSION_KEY)

    def test_transport_failure_and_incomplete_replies(self):
        for error, code in ((TimeoutError(SESSION_KEY), 504), (OSError(SESSION_KEY), 502)):
            self.connection.getresponse.side_effect = error
            self.assert_provider_error(code, api_key=SESSION_KEY)
        self.connection.getresponse.side_effect = None
        for data in (b"bad json", b'{"status":"incomplete"}', b" " * (ai.MAX_RESPONSE_BYTES + 1),
                     completed(SESSION_KEY, []), completed("", []), completed("a", [5840, 5840]),
                     completed("a", [6161]), completed("a", [5840.0]), completed("a", [5840, 5860, 5880, 5900])):
            self.response.read.return_value = data
            self.assert_provider_error(502, api_key=SESSION_KEY)
        self.response.read.return_value = json.dumps({"status": "completed", "output": [
            {"type": "message", "content": [{"type": "refusal", "refusal": SESSION_KEY}]}]}).encode()
        self.assert_provider_error(422, api_key=SESSION_KEY)
        self.response.read.return_value = completed("Insufficient evidence.", [])
        self.assertEqual(ai.ask(QUESTION, SESSION_KEY)["citations"], [])


if __name__ == "__main__":
    main()
