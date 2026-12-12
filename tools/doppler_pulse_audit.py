"""Recalculate a marked 0.5 ms phase comparison directly from two QNX I/Q trains."""
from argparse import ArgumentParser
from collections import Counter
import base64
from cmath import phase
import json
import math
from pathlib import Path
import struct
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from doppler_target import require
from receipt_json import same_json
from tools.doppler_audit import verify as verify_archive
from tools.doppler_pair_audit import CONTROL, verify_pair


def samples(capture):
    raw = base64.b64decode(capture["iq_b64"], validate=True)
    pairs = list(struct.iter_unpack("<hh", raw))
    require(len(pairs) == capture["iq_count"] and all(i or q for i, q in pairs),
            "Incomplete pulse train or zero-length I/Q vector.")
    return pairs


def phase_change(first, second):
    return phase(complex(*first).conjugate() * complex(*second))


def measurement(index, slow, fast):
    endpoints = slow[index:index+2]
    substeps = fast[4*index:4*index+5]
    low_phase = phase_change(*endpoints)
    high_phase = math.fsum(phase_change(a, b) for a, b in zip(substeps, substeps[1:]))
    cycles = (high_phase - low_phase) / math.tau
    turns = round(cycles)
    require(abs(cycles - turns) < 1e-12, "The phase paths do not share endpoints.")
    # Output uses whole millihertz, matching the browser's Math.round tie rule.
    scale = 2000 * 1000 / math.tau
    return {"schema": "ecg-doppler-pulse/v1", "interval_index": index,
            "start_us": 500 * index, "end_us": 500 * (index + 1), "turns": turns,
            "low_iq": [list(v) for v in endpoints], "high_iq": [list(v) for v in substeps],
            "low_shift_millihz": math.floor(scale * low_phase + .5),
            "high_shift_millihz": math.floor(scale * high_phase + .5)}


def verify_pulse(proof, archive, control):
    require(isinstance(proof, dict) and proof.get("kind") == "rate", "Choose a rate-only pair.")
    low, high = sorted(verify_pair(proof, archive, control), key=lambda c: c["prf_hz"])
    require((low["prf_hz"], high["prf_hz"]) == (2000, 8000) and low["angle_deg"] == high["angle_deg"] == 0,
            "Two aligned acquisitions at 2 kHz and 8 kHz are required.")
    require(high["summary"]["aliased_pulses"] == 0, "The reference has folded intervals.")
    slow, fast = samples(low), samples(high)
    require(len(fast) == 4 * (len(slow)-1) + 1 and slow == fast[::4], "I/Q pairs on the common grid differ.")
    rows = [measurement(i, slow, fast) for i in range(len(slow)-1)]
    counts = Counter(row["turns"] for row in rows)
    for i, frame in enumerate(low["frames"]):
        require(sum(row["turns"] != 0 for row in rows[8*i:8*i+8]) == frame["aliased_pulses"],
                "The folded interval count differs from the native frame.")
    if "microscope" in proof:
        saved = proof["microscope"]
        index = saved.get("interval_index") if isinstance(saved, dict) else None
        require(type(index) is int and 0 <= index < len(rows), "Invalid pulse bookmark.")
        require(same_json(saved, rows[index]), "Saved pulse evidence differs from the raw I/Q pair.")
    else:
        index = max(range(len(rows)), key=lambda i: rows[i]["high_shift_millihz"])
    return rows[index], counts


if __name__ == "__main__":
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("export", type=Path, help="A rate pair or a saved pulse evidence JSON")
    args = parser.parse_args()
    try:
        row, counts = verify_pulse(json.loads(args.export.read_bytes()), verify_archive(), json.loads(CONTROL.read_bytes()))
        print(f"PASS {sum(counts.values())} shared intervals; counts by complete turns: {dict(sorted(counts.items()))}.")
        print(f"Interval {row['interval_index']}, {row['start_us']/1000:.1f} to {row['end_us']/1000:.1f} ms: "
              f"2 kHz {row['low_shift_millihz']/1000:+.3f} Hz, 8 kHz {row['high_shift_millihz']/1000:+.3f} Hz, "
              f"turn difference {row['turns']:+d}.")
    except (OSError, ValueError, IndexError, TypeError, KeyError, OverflowError, RecursionError) as error:
        parser.exit(1, f"Pulse evidence verification failed: {error}\n")
