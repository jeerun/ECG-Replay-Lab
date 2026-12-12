"""Rebuild and link the three native receipts in a Bench rounds export."""
import json
from struct import error as StructError

from challenge_target import ARCHIVE as PRESSURE_ARCHIVE, inspect_export
from doppler_target import ARCHIVE as DOPPLER_ARCHIVE, verify_case
from pump_target import ARCHIVE as PUMP_ARCHIVE, require
from tools.pump_audit import restore_repeat_case

SCHEMA = "ecg-bench-rounds/v1"


def check_source_links(pump, doppler, freshness):
    digest = pump["receipt"]["waveform_sha256"]
    require(digest == doppler["source_waveform_sha256"] == freshness["source_waveforms"]["100"],
            "The three studies do not share the same baseline pump waveform.")
    # The native pump prints EDV and ESV to seven decimal places. The Doppler
    # worker reports their difference from the unrounded model state.
    require(abs(pump["summary"]["stroke_ml"] - doppler["summary"]["source_sv_ml"]) <= 2e-7,
            "Doppler source stroke volume differs from the pump solve.")

    # Use the delivery's original acquisition ID to locate its source values.
    # Each beat has 210 distinct sampling instants plus a closing endpoint.
    beat = [round(s["lv_mmhg"] * 10) for s in pump["samples"][:-1]]
    per_packet = freshness["slot_ms"] // freshness["sample_ms"]
    for row in freshness["rows"]:
        if row["stage"] in ("baseline", "replay"):
            offset = ((row["received_seq"] - 1) * per_packet) % len(beat)
            require(row["received"] == beat[offset:offset + per_packet],
                    "Pressure delivery does not match the pump values for its acquisition ID.")


def check_stage_order(pump, doppler, freshness):
    require(int(pump["receipt"]["reply_ns"]) <= int(doppler["receipt"]["send_ns"]),
            "The Doppler request must follow the pump reply on the guest clock.")
    require(int(doppler["receipt"]["reply_ns"]) <= int(freshness["receipt"]["start_ns"]),
            "The pressure receiver reset must follow the Doppler reply on the guest clock.")


def check_fresh_execution(case, reference):
    actual, known = case["receipt"], reference["receipt"]
    request_id = ("caller_pid", "worker_pid", "send_ns")
    clock_fields = ("send_ns", "receive_ns", "done_ns", "reply_ns")
    require(any(actual[k] != known[k] for k in request_id) and any(actual[k] != known[k] for k in clock_fields),
            "A bundled reference transaction cannot serve as a fresh rounds acquisition.")


def inspect_rounds(payload):
    """Validate a saved run against bundled native reference captures without guest access."""
    require(isinstance(payload, dict) and payload.keys() == {"schema", "pump", "doppler", "freshness"}
            and payload["schema"] == SCHEMA, "Choose a complete ECG Replay Lab Bench rounds JSON.")
    require(all(isinstance(payload[key], dict) and payload[key].get("backend") == "qnx"
                and payload[key].get("mode") == "live" for key in ("pump", "doppler", "freshness")),
            "Each stage must contain a live QNX acquisition.")

    pump_archive = json.loads(PUMP_ARCHIVE.read_bytes())
    doppler_archive = json.loads(DOPPLER_ARCHIVE.read_bytes())
    pressure_reference = json.loads(PRESSURE_ARCHIVE.read_bytes())
    baseline = next(case for case in pump_archive["cases"] if case["resistance_pct"] == 100)
    oblique = next(case for case in doppler_archive["cases"] if (case["angle_deg"], case["prf_hz"]) == (60, 8000))
    try:
        require(payload["pump"]["resistance_pct"] == 100, "Rounds require the 100% resistance pump solve.")
        require((payload["doppler"]["angle_deg"], payload["doppler"]["prf_hz"]) == (60, 8000),
                "Rounds require a 60 degree Doppler gate at 8 kHz.")
        pump = restore_repeat_case(payload["pump"], pump_archive["guest_elf_sha256"])
        doppler = verify_case(payload["doppler"], doppler_archive["guest_elf_sha256"])
        freshness = inspect_export(payload["freshness"], pressure_reference["receipt"]["monitor_sha256"])

        for actual, reference in ((pump, baseline), (doppler, oblique)):
            check_fresh_execution(actual, reference)
            require(actual["receipt"]["waveform_sha256"] == reference["receipt"]["waveform_sha256"],
                    "A native result differs from its reference waveform.")
        require(freshness["receipt"]["transcript_sha256"] != pressure_reference["receipt"]["transcript_sha256"],
                "Rounds require an independent pressure receiver capture.")
        check_source_links(pump, doppler, freshness)
        check_stage_order(pump, doppler, freshness)
    except (TypeError, KeyError, IndexError, AttributeError, OverflowError, RecursionError, StructError) as exc:
        raise ValueError("A native record is incomplete or malformed.") from exc
    return {"schema": SCHEMA, "pump": pump, "doppler": doppler, "freshness": freshness}
