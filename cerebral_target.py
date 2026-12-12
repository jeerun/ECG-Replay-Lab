"""Verify QNX cerebral RCR output against its published aortic pressure driver."""
from functools import lru_cache
from hashlib import sha256
import json
import math

from loadstep_target import ARCHIVE as SOURCE_ARCHIVE, BEAT_COUNT, SAMPLES, SETTINGS
from pump_target import PERIOD_MS, ROOT, SAMPLE_MS, WARMUP, PumpTarget, require

ARCHIVE = ROOT / "evidence/qnx-cerebral.json"
COMPLIANCES = (80, 320)
COLUMNS = ("time_ms", "ao_mmhg", "bed_mmhg", "inflow_ml_s", "runoff_ml_s")
SUMMARY = ("mean_ao_mmhg", "mean_bed_mmhg", "pulse_ao_mmhg", "pulse_bed_mmhg",
           "mean_inflow_ml_s", "mean_runoff_ml_s", "pulse_inflow_ml_s", "pulse_runoff_ml_s")
RP, RD, OUTLET = 2.0, 6.0, 8.0


def settings(request):
    require(isinstance(request, dict) and request.keys() == {"step_pct", "compliance_milli"} and
            type(request["step_pct"]) is int and request["step_pct"] in SETTINGS and
            type(request["compliance_milli"]) is int and request["compliance_milli"] in COMPLIANCES,
            "Choose a 75% or 145% load step and cerebral compliance of 80 or 320 thousandths.")
    return request["step_pct"], request["compliance_milli"]


@lru_cache(maxsize=1)
def source_cases():
    return {case["step_pct"]: case for case in json.loads(SOURCE_ARCHIVE.read_bytes())["cases"]}


def verify_beat(rows, summary):
    for field in COLUMNS[1:]:
        vals = [r[field] for r in rows]
        mean = (sum(vals) - (vals[0] + vals[-1])*0.5) / (len(vals)-1)
        require(abs(mean - summary["mean_"+field]) < 2e-8 and
                abs(max(vals) - min(vals) - summary["pulse_"+field]) < 2e-8,
                "Native mean or peak-to-peak amplitude differs from the plotted samples.")


def decode(raw, setting, compliance, backend, mode, elf):
    lines = raw.decode("ascii").splitlines()
    block = 2 + SAMPLES
    require(len(lines) == 1 + BEAT_COUNT*block, "Incomplete cerebral receiver output.")
    header = lines[0].split()
    require(len(header) == 10 and header[:2] == ["CEREBRAL1", backend] and
            header[-2:] == [str(setting), str(compliance)] and setting in SETTINGS and compliance in COMPLIANCES,
            "Unexpected native cerebral request.")
    caller, worker, sent, received, done, replied = map(int, header[2:8])
    require(0 < sent <= received <= done <= replied and min(worker, caller) > 0 and
            (caller != worker) == (backend == "qnx"), "Invalid native IPC receipt.")
    source = source_cases()[setting]
    beats = []
    for index, driver in enumerate(source["beats"]):
        start = 1 + index*block
        resistance = driver["resistance_pct"]
        require(lines[start].split() == ["B", str(index), str(resistance)], "Unexpected resistance schedule.")
        s = lines[start+1].split()
        require(len(s) == 1 + len(SUMMARY) and s[0] == "S", "Missing cerebral beat summary.")
        summary = dict(zip(SUMMARY, map(float, s[1:])))
        require(all(map(math.isfinite, summary.values())), "Non-finite cerebral summary.")
        samples = []
        for i, row in enumerate(lines[start+2:start+block]):
            f = row.split()
            require(len(f) == len(COLUMNS) and int(f[0]) == i*SAMPLE_MS, "Unexpected cerebral sample.")
            ao, bed, inflow, runoff = map(float, f[1:])
            require(ao == driver["samples"][i]["ao_mmhg"], "Cerebral source differs from the recorded aortic root.")
            require(all(map(math.isfinite, (bed, inflow, runoff))) and
                    abs((ao-bed)/RP-inflow) < 1e-8 and abs((bed-OUTLET)/RD-runoff) < 1e-8,
                    "QNX pressure gradients disagree with its reported flows.")
            samples.append(dict(zip(COLUMNS, [i*SAMPLE_MS, ao, bed, inflow, runoff])))
        # Published flows are discrete nodes. Trapezoidal balance over 4 ms
        # agrees with native storage to 0.000020 mL on these four protocols.
        for a, b in zip(samples, samples[1:]):
            cumulative = (a["inflow_ml_s"] - a["runoff_ml_s"] + b["inflow_ml_s"] - b["runoff_ml_s"])*0.002
            stored = compliance/1000 * (b["bed_mmhg"] - a["bed_mmhg"])
            require(abs(cumulative - stored) < 0.000020, "Native cerebral storage disagrees with net flow.")
        verify_beat(samples, summary)
        if beats:
            previous = beats[-1]["samples"][-1]
            require(all(previous[k] == samples[0][k] for k in COLUMNS[1:]),
                    "The receiver reset its cerebral state between beats.")
        beats.append({"index": index, "phase": driver["phase"], "resistance_pct": resistance,
                      "samples": samples, "summary": summary})
    waveform = ("\n".join(lines[1:])+"\n").encode("ascii")
    receipt = {"caller_pid": caller, "worker_pid": worker, "send_ns": str(sent), "receive_ns": str(received),
               "done_ns": str(done), "reply_ns": str(replied), "compute_ns": done-received,
               "roundtrip_ns": replied-sent, "waveform_sha256": sha256(waveform).hexdigest(),
               "guest_elf_sha256": elf, "ipc_messages": int(backend == "qnx"), "warmup_cycles": WARMUP,
               "cardiac_step_ms": 0.25, "cerebral_step_ms": SAMPLE_MS,
               "cerebral_intervals": BEAT_COUNT*(SAMPLES-1), "sample_count": BEAT_COUNT*SAMPLES}
    return {"schema": "ecg-cerebral/v1", "mode": mode, "backend": backend, "step_pct": setting,
            "compliance_milli": compliance, "period_ms": PERIOD_MS, "rp": RP, "rd": RD, "outlet_mmhg": OUTLET,
            "source_waveform_sha256": source["receipt"]["waveform_sha256"], "beats": beats, "receipt": receipt}


class CerebralTarget(PumpTarget):
    def execute(self, request):
        setting, compliance = settings(request)

        def decode_reply(raw, _, backend, mode, elf):
            return decode(raw, setting, compliance, backend, mode, elf)

        return self.execute_profile(f"{setting}:{compliance}", ARCHIVE, "cerebral", decode_reply)
