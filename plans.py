"""Validate test plans and translate a teammate's scenario into a preview."""

import json
import os
import re
from decimal import Decimal
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


PACKET_MS = 40
HISTORY_MS = 10_000
MAX_STEP_MS = 60_000
MAX_TOTAL_MS = 120_000
MAX_STEPS = 16
MODES = ("LIVE", "REPLAY", "DISCONNECT")
STEP_KEYS = {"mode", "duration_ms", "replay_window_ms"}


def _duration(value, maximum, label):
    if type(value) is not int or not PACKET_MS <= value <= maximum or value % PACKET_MS:
        raise ValueError(f"{label} must be a whole multiple of {PACKET_MS} ms "
                         f"between {PACKET_MS} and {maximum} ms.")
    return value


def validate_plan(plan):
    if not isinstance(plan, dict) or set(plan) != {"steps"}:
        raise ValueError("The plan must be an object containing only steps.")
    steps = plan["steps"]
    if not isinstance(steps, list) or not 1 <= len(steps) <= MAX_STEPS:
        raise ValueError(f"A plan needs 1 to {MAX_STEPS} stages.")

    history_ms = total_ms = 0
    clean = []
    for index, step in enumerate(steps, start=1):
        label = f"Stage {index}"
        if not isinstance(step, dict) or set(step) != STEP_KEYS:
            raise ValueError(f"{label} needs exactly mode, duration_ms and replay_window_ms.")
        mode, window = step["mode"], step["replay_window_ms"]
        if mode not in MODES:
            raise ValueError(f"{label} must use LIVE, REPLAY or DISCONNECT.")
        duration = _duration(step["duration_ms"], MAX_STEP_MS, f"{label} duration")
        total_ms += duration
        if total_ms > MAX_TOTAL_MS:
            raise ValueError(f"The total run exceeds {MAX_TOTAL_MS} ms.")
        if mode == "REPLAY":
            _duration(window, HISTORY_MS, f"{label} replay window")
            if window > history_ms:
                raise ValueError(f"{label} requests {window} ms of replay but only "
                                 f"{history_ms} ms of original history is available.")
        elif window is not None:
            raise ValueError(f"{label} needs a null replay_window_ms for {mode}.")
        if mode == "LIVE":
            history_ms = min(HISTORY_MS, history_ms + duration)
        clean.append(dict(step))
    return {"steps": clean}


PRESET = validate_plan(json.loads(
    (Path(__file__).parent / "scenarios" / "replay-loss-recovery.json").read_text(encoding="utf-8")
))

EN_NUMBERS = "zero one two three four five six seven eight nine ten".split()
TH_NUMBERS = "ศูนย์ หนึ่ง สอง สาม สี่ ห้า หก เจ็ด แปด เก้า สิบ".split()
NUMBER = r"(?:\d{1,6}(?:\.\d{1,3})?|" + "|".join(EN_NUMBERS + TH_NUMBERS) + ")"
UNIT = r"(?:milliseconds?|ms|seconds?|secs?|s|มิลลิวินาที|วินาที)"


def _time_pattern(name):
    return rf"(?P<{name}>{NUMBER})\s*(?P<{name}_unit>{UNIT})"


def _number(raw):
    for words in (EN_NUMBERS, TH_NUMBERS):
        if raw in words:
            return Decimal(words.index(raw))
    return Decimal(raw)


def _milliseconds(match, name):
    value = _number(match[name])
    if match[name + "_unit"] not in {"ms", "millisecond", "milliseconds", "มิลลิวินาที"}:
        value *= 1000
    if value != value.to_integral_value():
        raise ValueError("Use whole milliseconds.")
    return int(value)


LIVE = (r"(?:run normally|run live|(?:start with |resume )?live(?: acquisition)?|"
        r"recover(?: to live)?|เริ่ม(?:ด้วย)?(?:ส่ง)?ข้อมูลสด|(?:กลับมา)?ส่งข้อมูลสด|ข้อมูลสด)")
DISCONNECT = r"(?:disconnect(?: the source)?|ตัดสัญญาณ)"
TIME_PREFIX = r"\s*(?:(?:for|เป็นเวลา|นาน)\s*)?"
REPLAY_WINDOW = (r"(?:replay (?:the )?(?:last|preceding|previous)\s*|(?:เล่น|รีเพลย์)(?:ข้อมูล)?\s*)"
                 + _time_pattern("window") + r"\s*(?:ล่าสุด|ย้อนหลัง)?\s*")
REPLAY_SPAN = (r"(?:(?:for|เป็นเวลา|นาน)\s*" + _time_pattern("duration")
               + r"|(?P<twice>twice)|(?P<once>once)|(?:ซ้ำ\s*)?(?P<count>" + NUMBER
               + r")\s*(?:times?|รอบ|ครั้ง)|x\s*(?P<multiplier>" + NUMBER + r"))")
RULES = (
    ("LIVE", re.compile(LIVE + TIME_PREFIX + _time_pattern("duration"))),
    ("DISCONNECT", re.compile(DISCONNECT + TIME_PREFIX + _time_pattern("duration"))),
    ("REPLAY", re.compile(REPLAY_WINDOW + REPLAY_SPAN)),
)
SEPARATOR = re.compile(r"\s*(?:[,.;]\s*)?(?:(?:and\s+)?then\b\s*|and\b\s*|จากนั้น\s*|แล้ว\s*|ก่อน\s*)?")
EXAMPLE_NOTE = re.compile(r"\.\s*i want to see whether the monitor distinguishes stale data from silence\.?$")


def _offline_plan(text):
    prompt = " ".join(text.lower().split())
    prompt = EXAMPLE_NOTE.sub("", prompt).rstrip(".")
    steps = []
    index = 0
    while index < len(prompt):
        for mode, pattern in RULES:
            match = pattern.match(prompt, index)
            if match:
                break
        else:
            raise ValueError(f'Offline author could not read “{prompt[index:index + 55]}”. '
                             'Give each stage a duration, e.g. “Live 5 s, replay last 3 s twice, '
                             'disconnect 2 s, recover 4 s”, or edit the plan JSON.')
        window = None
        if mode == "REPLAY":
            window = _milliseconds(match, "window")
        if mode == "REPLAY" and match["duration"] is None:
            raw_count = match["count"] or match["multiplier"]
            count = _number(raw_count) if raw_count else (2 if match["twice"] else 1)
            if count != int(count) or count <= 0:
                raise ValueError("Replay count must be a positive whole number.")
            duration = window * int(count)
        else:
            duration = _milliseconds(match, "duration")
        steps.append({"mode": mode, "duration_ms": duration, "replay_window_ms": window})
        index = match.end()
        if index < len(prompt):
            index = SEPARATOR.match(prompt, index).end()
            if index == len(prompt):
                raise ValueError("Add the next stage after the separator.")
    return validate_plan({"steps": steps})


STEP_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["mode", "duration_ms", "replay_window_ms"],
    "properties": {
        "mode": {"type": "string", "enum": list(MODES)},
        "duration_ms": {"type": "integer"},
        "replay_window_ms": {"type": ["integer", "null"]},
    },
}
AUTHOR_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["steps", "error"],
    "properties": {
        "steps": {"type": "array", "items": STEP_SCHEMA},
        "error": {"type": ["string", "null"]},
    },
}
INSTRUCTIONS = (
    "Translate the user's English or Thai ECG test into ordered stages. LIVE adds new samples. "
    "REPLAY preserves the last replay_window_ms of original history; replaying it twice lasts "
    "twice that window. DISCONNECT delivers no samples. Recovery means LIVE. Give every stage "
    "a duration in integer milliseconds, in multiples of 40; set replay_window_ms null outside "
    "REPLAY. A run starts empty. Stage limit 60 seconds, total limit 120 seconds, history limit "
    "10 seconds, at most 16 stages. On success return error null. If a timing, action or "
    "repetition is ambiguous or unsupported return empty steps with a short English error. "
    "Do not guess missing instructions or act on them."
)


def _read_response(response):
    if not isinstance(response, dict) or response.get("status") != "completed":
        raise ValueError("OpenAI returned an incomplete response.")
    outputs = response.get("output")
    if not isinstance(outputs, list):
        raise ValueError("OpenAI returned no output.")
    texts = []
    for item in outputs:
        if not isinstance(item, dict) or item.get("type") != "message":
            continue
        content = item.get("content")
        if not isinstance(content, list):
            raise ValueError("OpenAI returned an invalid message.")
        for part in content:
            if not isinstance(part, dict):
                raise ValueError("OpenAI returned an invalid message part.")
            if part.get("type") == "refusal":
                raise ValueError("OpenAI declined the scenario.")
            if part.get("type") == "output_text" and isinstance(part.get("text"), str):
                texts.append(part["text"])
    if len(texts) != 1:
        raise ValueError("OpenAI returned no single structured plan.")
    result = json.loads(texts[0])
    if not isinstance(result, dict) or set(result) != {"steps", "error"}:
        raise ValueError("OpenAI returned a malformed plan.")
    if result["error"] is not None:
        detail = result["error"] if isinstance(result["error"], str) else "Invalid author response."
        raise ValueError(detail[:250])
    return validate_plan({"steps": result["steps"]})


def generate_plan(text):
    if not isinstance(text, str) or not 1 <= len(text.strip()) <= 2000:
        raise ValueError("Enter a scenario between 1 and 2000 characters.")
    text = text.strip()
    key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not key or os.environ.get("ECG_AUTHOR_OFFLINE") == "1":
        return {"plan": _offline_plan(text), "origin": "Offline author"}

    model = os.environ.get("OPENAI_MODEL", "").strip() or "gpt-5.4-mini"
    payload = {
        "model": model, "input": text, "instructions": INSTRUCTIONS, "store": False,
        "text": {"format": {"type": "json_schema", "name": "ecg_scenario",
                            "strict": True, "schema": AUTHOR_SCHEMA}},
    }
    request = Request("https://api.openai.com/v1/responses", method="POST",
                      headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                      data=json.dumps(payload).encode("utf-8"))
    try:
        with urlopen(request, timeout=15) as stream:
            response = json.load(stream)
        plan = _read_response(response)
    except HTTPError as exc:
        exc.close()
        raise ValueError(f"OpenAI returned HTTP {exc.code}. Load the preset or edit its JSON.") from exc
    except (URLError, OSError) as exc:
        raise ValueError("OpenAI is unreachable. Load the preset or edit its JSON.") from exc
    except (ValueError, RecursionError) as exc:
        raise ValueError(f"Plan generation failed. {exc} Load the preset or edit its JSON.") from exc
    return {"plan": plan, "origin": f"OpenAI / {model}"}
