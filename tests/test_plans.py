import io
import json
import os
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

from plans import PRESET, generate_plan, validate_plan


ENGLISH = ("Run normally for five seconds. Replay the last three seconds twice, disconnect for "
           "two seconds, then recover for four seconds. I want to see whether the monitor "
           "distinguishes stale data from silence.")
THAI = ("เริ่มด้วยข้อมูลสด 5 วินาที เล่นข้อมูล 3 วินาทีล่าสุดซ้ำสองรอบ "
        "แล้วตัดสัญญาณ 2 วินาที ก่อนกลับมาส่งข้อมูลสด 4 วินาที")


def stage(mode="LIVE", duration=5000, window=None):
    return {"mode": mode, "duration_ms": duration, "replay_window_ms": window}


def fixture_response(*parts, status="completed"):
    return io.BytesIO(json.dumps({
        "status": status,
        "output": [{"type": "message", "role": "assistant", "content": list(parts)}],
    }).encode())


def plan_part(steps, error=None):
    return {"type": "output_text", "text": json.dumps({"steps": steps, "error": error})}


class PlanTests(unittest.TestCase):
    def test_plan_returns_independent_copy(self):
        plan = validate_plan(PRESET)
        plan["steps"][0]["duration_ms"] = 2000
        self.assertEqual(PRESET["steps"][0], stage())

    def test_bounds_types_and_unknown_fields(self):
        invalid = [
            None, {"steps": "LIVE"}, {"steps": []}, {"steps": [stage()] * 17},
            {"steps": [stage(duration=60000)] * 3}, {"steps": [stage()], "script": ""},
            {"steps": [{}]}, {"steps": [dict(stage(), command="custom")]},
            {"steps": [stage("FLAT")]}, {"steps": [stage(["LIVE"])]},
            {"steps": [stage("LIVE", window=3000)]},
            *[{"steps": [stage(duration=d)]} for d in (0, -40, True, 40.0, "40", 41, 60040)],
        ]
        for candidate in invalid:
            with self.subTest(candidate=candidate), self.assertRaises(ValueError):
                validate_plan(candidate)

    def test_replay_history_only_counts_original_packets(self):
        for steps in (
            [stage("REPLAY", 1000, 1000)],
            [stage("DISCONNECT"), stage("REPLAY", 1000, 1000)],
            [stage(duration=1000), stage("REPLAY", 5000, 1000), stage("REPLAY", 1000, 1040)],
            [stage(duration=12000), stage("REPLAY", 1000, 10040)],
            [stage(), stage("REPLAY", 1000, None)],
            [stage(), stage("REPLAY", 1000, True)],
            [stage(), stage("REPLAY", 1000, 410)],
        ):
            with self.subTest(steps=steps), self.assertRaises(ValueError):
                validate_plan({"steps": steps})
        stages = [stage(duration=1000), stage("DISCONNECT"), stage(duration=1000),
                  stage("REPLAY", 40, 2000)]
        self.assertEqual(validate_plan({"steps": stages})["steps"], stages)

    @patch.dict(os.environ, {"OPENAI_API_KEY": ""})
    @patch("plans.urlopen", side_effect=AssertionError("Offline generation called the network"))
    def test_offline_examples_and_duration_edits(self, _unused):
        for text in (ENGLISH, THAI):
            with self.subTest(text=text):
                self.assertEqual(generate_plan(text), {"plan": PRESET, "origin": "Offline author"})
        for text in (ENGLISH.replace("for two seconds", "for six seconds"),
                     THAI.replace("ตัดสัญญาณ 2", "ตัดสัญญาณ ๖")):
            with self.subTest(text=text):
                self.assertEqual(generate_plan(text)["plan"]["steps"][2], stage("DISCONNECT", 6000))
        text = "Live 5000ms, replay last 3s for 4.4s; disconnect 0.52s and then recover 1s"
        self.assertEqual(generate_plan(text)["plan"]["steps"], [
            stage(), stage("REPLAY", 4400, 3000), stage("DISCONNECT", 520), stage(duration=1000)])

    @patch.dict(os.environ, {"OPENAI_API_KEY": "example", "ECG_AUTHOR_OFFLINE": "1"})
    @patch("plans.urlopen", side_effect=AssertionError("Offline generation called the network"))
    def test_offline_rejects_ambiguous_and_unsupported_actions(self, _unused):
        for text in ("", None, " ", "x" * 2001, "live for a while", "live 5s, shock 5s",
                     "live 5s, replay last 3s", "live 5s, replay last 3s 6", "live 5s then",
                     "live 5s, replay last 3s 0 times", "live 5s, replay last 6s twice"):
            with self.subTest(text=text), self.assertRaises(ValueError):
                generate_plan(text)


@patch.dict(os.environ, {"OPENAI_API_KEY": "fixture-key", "OPENAI_MODEL": "fixture-model",
                         "ECG_AUTHOR_OFFLINE": ""})
class ApiAuthorTests(unittest.TestCase):
    def test_one_structured_request_and_validated_response(self):
        with patch("plans.urlopen", return_value=fixture_response(plan_part(PRESET["steps"]))) as send:
            result = generate_plan(THAI)
        self.assertEqual(result, {"plan": PRESET, "origin": "OpenAI / fixture-model"})
        send.assert_called_once()
        request = send.call_args.args[0]
        self.assertEqual(request.full_url, "https://api.openai.com/v1/responses")
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(send.call_args.kwargs["timeout"], 15)
        self.assertEqual(request.get_header("Authorization"), "Bearer fixture-key")
        payload = json.loads(request.data)
        self.assertEqual(payload["input"], THAI)
        self.assertEqual(payload["model"], "fixture-model")
        self.assertFalse(payload["store"])
        self.assertNotIn("tools", payload)
        self.assertNotIn("fixture-key", request.data.decode())
        fmt = payload["text"]["format"]
        self.assertEqual(fmt["type"], "json_schema")
        self.assertTrue(fmt["strict"])
        self.assertFalse(fmt["schema"]["additionalProperties"])

    def test_refused_incomplete_and_invalid_api_outputs(self):
        for stream in (
            fixture_response({"type": "refusal", "refusal": "declined"}),
            fixture_response(plan_part(PRESET["steps"]), status="incomplete"),
            fixture_response({"type": "output_text", "text": "no json"}),
            fixture_response({"type": "output_text", "text": "[]"}),
            fixture_response(plan_part([], error="Duration is ambiguous.")),
            fixture_response(plan_part([stage("UNKNOWN")])),
            fixture_response(plan_part([stage("REPLAY", 5000, 3000)])),
            fixture_response(), io.BytesIO(b"bad json"),
        ):
            with self.subTest(response=stream), patch("plans.urlopen", return_value=stream) as send:
                with self.assertRaisesRegex(ValueError, "Load the preset"):
                    generate_plan(ENGLISH)
                send.assert_called_once()
                self.assertEqual(validate_plan(PRESET), PRESET)

    def test_provider_outage_preserves_manual_plan(self):
        for error in (TimeoutError(), HTTPError("url", 429, "Too Many Requests", None, None)):
            with self.subTest(error=error), patch("plans.urlopen", side_effect=error) as send:
                with self.assertRaisesRegex(ValueError, "Load the preset"):
                    generate_plan(ENGLISH)
                send.assert_called_once()
                self.assertEqual(validate_plan(PRESET), PRESET)
