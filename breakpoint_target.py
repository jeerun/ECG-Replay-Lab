"""Verify the independent QNX breakpoint worker against both archived pressure traces."""
from collections import deque
from decimal import Decimal
from functools import lru_cache
from hashlib import sha256
import json
import math
import re
from struct import pack

from cerebral_target import ARCHIVE as CEREBRAL_ARCHIVE
from loadstep_target import BEAT_COUNT, SAMPLES, SETTINGS
from pump_target import PERIOD_MS, ROOT, SAMPLE_MS, PumpTarget, require
from receipt_json import same_json

ARCHIVE = ROOT / "evidence/qnx-breakpoint-worker.json"
PROOF_SCHEMA = "ecg-breakpoint-proof/v1"
ARCHIVE_SCHEMA = "ecg-breakpoint-worker-archive/v1"
SCALE = 100_000_000
U64_MAX = (1 << 64) - 1
MAX_NATIVE_BYTES = 256 * 1024
CLOCKS = ("send_ns", "receive_ns", "done_ns", "reply_ns")
WINDOW_FIELDS = ("beat", "startMs", "triggerMs", "endMs", "peakMs", "triggerDeltaMmhg", "peakDeltaMmhg")


def settings(request):
    require(isinstance(request, dict) and request.keys() == {"step_pct", "rule"},
            "Supply the afterload setting and applied breakpoint rule.")
    step, rule = request["step_pct"], request["rule"]
    require(type(step) is int and step in SETTINGS, "Choose a 75% or 145% protocol.")
    require(isinstance(rule, dict) and rule.keys() == {"direction", "thresholdMmhg", "holdMs"} and
            rule["direction"] in ("above", "below", "absolute"), "Choose a supported breakpoint direction.")
    threshold, hold = rule["thresholdMmhg"], rule["holdMs"]
    require(type(threshold) in (int, float) and 0 < threshold <= 300 and math.isfinite(threshold),
            "Choose a positive threshold up to 300 mmHg.")
    require(type(hold) is int and 0 <= hold <= PERIOD_MS, "Choose a whole-number hold up to 840 ms.")
    return step, dict(rule)


@lru_cache(maxsize=2)
def pressure_pair(step):
    archive = json.loads(CEREBRAL_ARCHIVE.read_bytes(), parse_float=Decimal)
    cases = [c for c in archive["cases"] if c["step_pct"] == step]
    by_compliance = {c["compliance_milli"]: c for c in cases}
    require(len(cases) == 2 and set(by_compliance) == {80, 320}, "Incomplete native cerebral pair.")
    low, high = by_compliance[80], by_compliance[320]
    require(low["source_waveform_sha256"] == high["source_waveform_sha256"] and
            len(low["beats"]) == len(high["beats"]) == BEAT_COUNT, "Mismatched native inlet or beat count.")
    fnv = 14695981039346656037
    differences = []
    for i, (a, b) in enumerate(zip(low["beats"], high["beats"])):
        require(a["index"] == b["index"] == i and len(a["samples"]) == len(b["samples"]) == SAMPLES,
                "Incomplete native cerebral beat.")
        beat = []
        for n, (x, y) in enumerate(zip(a["samples"], b["samples"])):
            require(x["time_ms"] == y["time_ms"] == n * SAMPLE_MS and x["ao_mmhg"] == y["ao_mmhg"],
                    "The cerebral arms differ in native inlet or sample time.")
            values = [row["bed_mmhg"] * SCALE for row in (x, y)]
            require(all(int(v) == v and -(1 << 63) <= v < (1 << 63) for v in values),
                    "Invalid native fixed-point pressure.")
            l, h = map(int, values)
            for byte in pack("<qq", l, h):
                fnv = ((fnv ^ byte) * 1099511628211) & U64_MAX
            beat.append(h - l)
        differences.append(tuple(beat))
    hashes = {"low":low["receipt"]["waveform_sha256"], "high":high["receipt"]["waveform_sha256"]}
    return tuple(differences), f"{fnv:016x}", hashes


def reference_windows(differences, rule):
    """Scan the published samples independently of the wire parser and guest implementation."""
    windows = []
    direction = rule["direction"]
    dwell = (rule["holdMs"] + SAMPLE_MS - 1) // SAMPLE_MS
    for beat_number, beat in enumerate(differences, 1):
        start = None
        # The sentinel closes an open interval at the last published sample.
        for i in range(len(beat) + 1):
            if i < len(beat):
                units = beat[i]
                magnitude = abs(units) if direction == "absolute" else units if direction == "above" else -units
                if magnitude / SCALE >= rule["thresholdMmhg"]:
                    if start is None:
                        start = i
                    continue
            if start is None:
                continue
            trigger = start + dwell
            if trigger < i:
                peak = max(range(start, i), key=lambda j: abs(beat[j]))
                windows.append((beat_number, start*SAMPLE_MS, trigger*SAMPLE_MS, (i-1)*SAMPLE_MS,
                                peak*SAMPLE_MS, beat[trigger], beat[peak]))
            start = None
    return windows


def decode(raw, request, mode, elf):
    step, rule = settings(request)
    require(mode in ("recorded", "live") and isinstance(elf, str) and re.fullmatch(r"[0-9a-f]{64}", elf),
            "Invalid QNX verification identity.")
    require(isinstance(raw, bytes) and 0 < len(raw) <= MAX_NATIVE_BYTES and raw.endswith(b"\n") and b"\r" not in raw,
            "Incomplete native breakpoint transcript.")
    transcript = raw.decode("ascii")
    header, *lines = transcript[:-1].split("\n")
    tokens = header.split(" ")
    require(len(tokens) == 15 and tokens[:2] == ["BREAKPOINT1", "qnx"], "Expected a QNX breakpoint reply.")
    require(all(re.fullmatch(r"[1-9][0-9]{0,19}", t) for t in tokens[2:8]), "Invalid native PID or timestamp.")
    caller, worker, send, receive, done, reply = map(int, tokens[2:8])
    require(caller != worker and max(caller, worker) <= 0x7fffffff and
            send <= receive <= done <= reply <= U64_MAX and reply-send <= (1 << 53)-1,
            "Invalid caller, worker or clock ordering.")
    count = BEAT_COUNT * SAMPLES
    require(tokens[8] == str(step) and tokens[9] == rule["direction"] and
            re.fullmatch(r"[0-9]+(?:\.[0-9]+)?(?:e[+-][0-9]+)?", tokens[10]) and
            float(tokens[10]) == rule["thresholdMmhg"] and tokens[11:13] == [str(rule["holdMs"]), str(count)],
            "The QNX worker answered a different rule or protocol.")
    differences, fnv, hashes = pressure_pair(step)
    require(tokens[13] == fnv, "Native QNX pressure fingerprint differs from the published pair.")
    expected = reference_windows(differences, rule)
    require(tokens[14] == str(len(expected)) and len(lines) == len(expected), "QNX trigger count differs from host replay.")
    hits = []
    for i, (line, window) in enumerate(zip(lines, expected)):
        require(line == "H " + " ".join(map(str, window)), f"QNX trigger window {i+1} differs from native pressure replay.")
        hits.append(dict(zip(WINDOW_FIELDS, (*window[:5], window[5]/SCALE, window[6]/SCALE))))
    receipt = {"caller_pid":caller, "worker_pid":worker, **dict(zip(CLOCKS,tokens[4:8])),
               "compute_ns":done-receive, "roundtrip_ns":reply-send, "ipc_messages":1, "guest_elf_sha256":elf}
    return {"schema":PROOF_SCHEMA, "mode":mode, "backend":"qnx", "step_pct":step, "rule":rule,
            "hits":hits, "sample_count":count, "pair_fnv64":fnv, "waveforms":dict(hashes), "receipt":receipt,
            "stdout":transcript, "stdout_sha256":sha256(raw).hexdigest()}


def read_archive():
    return json.loads(ARCHIVE.read_bytes())


def require_new_identity(proof, recorded):
    r = proof["receipt"]
    for case in recorded:
        old = case["receipt"]
        require((r["caller_pid"],r["send_ns"]) != (old["caller_pid"],old["send_ns"]) and
                tuple(r[k] for k in CLOCKS) != tuple(old[k] for k in CLOCKS),
                "A recorded QNX transaction was relabeled as new.")


def verify_proof(proof, archive=None):
    """Check a portable native proof. Independent live timestamps are unsigned."""
    if archive is None:
        archive = read_archive()
    require(isinstance(proof,dict) and isinstance(proof.get("stdout"),str) and "mode" in proof,
            "Missing native breakpoint transcript or mode.")
    require(len(proof["stdout"]) <= MAX_NATIVE_BYTES, "The native transcript exceeds the supported size.")
    expected = decode(proof["stdout"].encode("ascii"), {"step_pct":proof.get("step_pct"),"rule":proof.get("rule")},
                      proof["mode"], archive["guest_elf_sha256"])
    require(same_json(proof,expected), "The proof fields differ from the native transcript.")
    if proof["mode"] == "recorded":
        require(any(same_json(proof,case) for case in archive["cases"]), "Unknown recorded QNX transaction.")
    else:
        require_new_identity(proof, archive["cases"])
    return expected


class BreakpointTarget(PumpTarget):
    def __init__(self, ssh):
        super().__init__(ssh)
        self.recent_requests = deque(maxlen=64)

    def execute(self, request):
        # Validation precedes SSH. The only remote argument uses bounded native settings.
        step, rule = settings(request)
        return self.run_pinned(step, rule, ARCHIVE, "live")

    def run_pinned(self, step, rule, archive_path, mode):
        step, rule = settings({"step_pct":step, "rule":rule})
        argument = f"{step}:{rule['direction']}:{rule['thresholdMmhg']:.17g}:{rule['holdMs']}"
        def check(raw, _argument, _backend, _mode, elf):
            result = decode(raw, {"step_pct":step, "rule":rule}, mode, elf)
            # The base transport holds the single-flight lock until this check returns.
            if mode == "live":
                require_new_identity(result, read_archive()["cases"])
                require_new_identity(result, self.recent_requests)
                self.recent_requests.append({"receipt":result["receipt"]})
            return result
        return self.execute_profile(argument, archive_path, "breakpoint", check)
