"""Capture a QNX range omission and verify a minimum-window breakpoint offline."""
import argparse
import csv
from contextlib import contextmanager
from hashlib import sha256
import json
import math
from os import replace
from pathlib import Path
import re
import subprocess
from tempfile import NamedTemporaryFile
from threading import Lock
from time import perf_counter_ns
from typing import NamedTuple
from xml.etree import ElementTree as ET

import origin_target as origin
import transit_target as transit
from pump_target import require
from receipt_json import same_json

ROOT = Path(__file__).resolve().parent
ARCHIVE = ROOT / "evidence/qnx-origin-window.json"
ROBUST_ARCHIVE = ROOT / "evidence/qnx-robust-window.json"
CHANGE_ARCHIVE = ROOT / "evidence/qnx-tolerance-change.json"
MODEL = ROOT / "native/origin_window.awk"
SCHEMA = "ecg-tracer-window/v1"
POINT = "ecg-tracer-window-point/v1"
ROBUST_POINT = "ecg-tracer-window-point/v2"
CHANGE = "ecg-tracer-change/v1"
MAX_MARGIN_MS = 500
TICKS = 100_000_000
PRESETS = transit.PRESETS
FIELDS = origin.FIELDS


def model_bytes():
    return MODEL.read_bytes().replace(b"\r\n", b"\n")


def selection(request):
    require(isinstance(request, dict) and request.keys() == {"start_index", "end_index", "side"},
            "Choose an input range and a source side.")
    start, end, side = request["start_index"], request["end_index"], request["side"]
    require(type(start) is int and type(end) is int and 0 <= start < end <= origin.SOURCE_COUNT and
            side in ("left", "right", "both"), "Choose a nonempty range within the 90 tagged intervals.")
    return start, end, side


def lung_rows(full):
    r = full["upstream_receipt"]
    return transit.lung.decode(full["upstream_stdout"].encode("ascii"), full["preset"],
                               r["host_elapsed_ns"], "recorded")["samples"]


def decode(raw, selection_, full, elapsed):
    start, end, side = selection_
    require(isinstance(raw, bytes) and len(raw) <= 200000 and raw.endswith(b"\n") and b"\r" not in raw and
            type(elapsed) is int and 0 < elapsed < 2**53, "Invalid QNX window capture framing.")
    lines = raw.decode("ascii").splitlines()
    require(len(lines) == origin.COUNT + 6, "Incomplete QNX window capture.")
    r = full["receipt"]
    vent_hash = full["upstream_receipt"]["stdout_sha256"]
    model_hash = sha256(model_bytes()).hexdigest()
    header = re.fullmatch(r"WINDOW1 (symmetric|obstructed) ([0-9]+) ([0-9]+) (left|right|both) ([1-9][0-9]{0,9})", lines[0])
    require(header and header.groups()[:4] == (full["preset"],str(start),str(end),side) and int(header[5]) < 2**31 and
            lines[1:6] == ["SYSTEM " + r["guest_system"], "SOURCE " + model_hash,
                           "VENTILATION " + vent_hash, "TRANSIT " + r["stdout_sha256"],
                           "INTERPRETER " + r["interpreter_sha256"]], "Window or QNX input identities differ.")
    # The query removes a window on the guest. The verifier instead sums the independently
    # isolated source impulses already used to verify the single-interval experiment.
    breath = lung_rows(full)
    impulses = [origin.single_interval(breath, source, side) for source in range(start, end)]
    samples = []
    reference = transit.mass_history(breath)
    for i, (line, histories, full_row) in enumerate(zip(lines[6:], zip(*impulses), reference)):
        parts = line.split(" ")
        require(len(parts) == 9 and parts[0] == str(i * transit.SAMPLE_MS) and
                all(re.fullmatch(r"-?[0-9]{1,3}\.[0-9]{8}", value) for value in parts[1:]),
                "Invalid window sample or output precision.")
        muted, effects = tuple(map(float, parts[1:5])), tuple(map(float, parts[5:]))
        expected = (math.fsum(values) for values in zip(*histories))
        base = full["samples"][i]
        require(all(m >= 0 and abs(base[k] - m - e) < 1e-10 and
                    amount_ticks(m) == amount_ticks(original - removed)
                    for k, m, e, original, removed in zip(FIELDS, muted, effects, full_row, expected)),
                f"Window omission differs from the independently replayed sources at {i*transit.SAMPLE_MS} ms.")
        samples.append({"time_ms":i*transit.SAMPLE_MS, **dict(zip(FIELDS,effects))})
    waveform = ("\n".join(lines[6:]) + "\n").encode("ascii")
    return {"preset":full["preset"], "samples":samples, "stdout":raw.decode("ascii"), "receipt":{
        "guest_system":r["guest_system"], "worker_pid":int(header[5]), "source_sha256":model_hash,
        "interpreter_sha256":r["interpreter_sha256"], "ventilation_stdout_sha256":vent_hash,
        "transit_stdout_sha256":r["stdout_sha256"], "stdout_sha256":sha256(raw).hexdigest(),
        "waveform_sha256":sha256(waveform).hexdigest(), "sample_count":origin.COUNT, "host_elapsed_ns":elapsed}}


_RUN = """set -eu
export LC_ALL=C
umask 077
dir=$(mktemp -d /tmp/ecg-window.XXXXXXXX)
trap 'rm -f "$dir/model.awk" "$dir/ventilation.txt" "$dir/transit.txt"; rmdir "$dir"' EXIT
cd "$dir"
awk 'BEGIN {f="model.awk"} $0=="%%VENTILATION%%" {f="ventilation.txt";next} $0=="%%TRANSIT%%" {f="transit.txt";next} {print > f}'
digest() { openssl dgst -sha256 "$1" | awk '{print $NF}'; }
exe=$(command -v awk)
sh -c 'exec "$1" -v worker_pid="$$" -v preset="$2" -v start_index="$3" -v end_index="$4" -v side="$5" -v system_name="$6" -v model_hash="$7" -v vent_hash="$8" -v transit_hash="$9" -v interpreter_hash="${10}" -f model.awk ventilation.txt transit.txt' run "$exe" PRESET FIRST LAST SIDE "$(uname -srm)" "$(digest model.awk)" "$(digest ventilation.txt)" "$(digest transit.txt)" "$(digest "$exe")"
"""


def record_case(ssh, full, selection_):
    start, end, side = selection_
    cmd = _RUN.replace("PRESET",full["preset"]).replace("FIRST",str(start)).replace("LAST",str(end)).replace("SIDE",side)
    data = (model_bytes() + b"%%VENTILATION%%\n" + full["upstream_stdout"].encode("ascii") +
            b"%%TRANSIT%%\n" + full["stdout"].encode("ascii"))
    before = perf_counter_ns()
    try:
        reply = subprocess.run([*ssh,cmd],input=data,capture_output=True,timeout=15)
    except subprocess.TimeoutExpired:
        raise RuntimeError("The QNX window worker timed out.") from None
    elapsed = perf_counter_ns() - before
    if reply.returncode:
        raise RuntimeError("QNX could not run the window experiment. Check the guest and interpreter.")
    try:
        return decode(reply.stdout, selection_, full, elapsed)
    except ValueError as exc:
        raise RuntimeError("The QNX window reply failed verification.") from exc


def result(mode, choice, cases):
    return {"schema":SCHEMA, "mode":mode, "start_index":choice[0], "end_index":choice[1], "side":choice[2],
            "sample_ms":transit.SAMPLE_MS, "duration_ms":transit.DURATION_MS, "cases":cases}


def acquire(ssh, request, mode):
    choice = selection(request)
    require(mode in ("live","recorded"), "Invalid window acquisition mode.")
    return result(mode, choice, [record_case(ssh,full,choice) for full in origin.recorded_inputs()])


class WindowTarget:
    def __init__(self, ssh):
        self.ssh = tuple(ssh or ())
        self.busy = Lock()

    def execute(self, request):
        selection(request)
        if not self.ssh:
            raise RuntimeError("Connect a QNX guest to verify a new range.")
        if not self.busy.acquire(blocking=False):
            raise RuntimeError("A QNX range check is already running.")
        try:
            return acquire(self.ssh,request,"live")
        finally:
            self.busy.release()


def verify_proof(proof, fulls):
    require(isinstance(proof,dict) and proof.get("schema") == SCHEMA and proof.get("mode") in ("live","recorded"),
            "Choose a QNX range verification.")
    choice = selection({k:proof.get(k) for k in ("start_index","end_index","side")})
    items = proof.get("cases")
    require(isinstance(items,list) and len(items) == 2, "Expected two QNX range runs.")
    cases = []
    for item, full in zip(items, fulls):
        require(isinstance(item,dict) and isinstance(item.get("stdout"),str) and isinstance(item.get("receipt"),dict),
                "Both range worker transcripts are required.")
        cases.append(decode(item["stdout"].encode("ascii"),choice,full,item["receipt"].get("host_elapsed_ns")))
    checked = result(proof["mode"],choice,cases)
    require(same_json(checked, proof), "Range results or receipt differ from the original QNX transcript.")
    comparison = json.loads(CHANGE_ARCHIVE.read_bytes())
    archives = (json.loads(ARCHIVE.read_bytes()), json.loads(ROBUST_ARCHIVE.read_bytes())["proof"],
                comparison["previous"], comparison["next"])
    if proof["mode"] == "recorded":
        require(any(same_json(archive,checked) for archive in archives), "Recorded range workers differ from the archived runs.")
    else:
        recorded = {c["receipt"]["stdout_sha256"] for archive in archives for c in archive["cases"]}
        require(all(c["receipt"]["stdout_sha256"] not in recorded for c in cases),
                "A recorded range worker cannot be relabeled live.")
    return checked


def interval_weights(full, side, sample):
    """Run the linear transport equations backwards from one cerebral readout.

    The adjoint weights give the fraction of an input unit arriving at the readout.
    Multiplication by the measured branch displacement recovers each source contribution.
    This tests the browser's forward source histories using a different calculation.
    """
    breath, settings = lung_rows(full), full["settings"]
    dt = transit.SAMPLE_MS / 1000
    pg, pa, pb = (math.exp(-dt/settings[k]) for k in ("pulmonary_tau_s","arterial_tau_s","brain_tau_s"))
    weights = [0.] * origin.SOURCE_COUNT
    for key, branch in (("left_ml","left"),("right_ml","right")):
        if side not in (branch,"both"):
            continue
        gas = artery = 0.
        brain = 1.
        for t in range(sample-1,-1,-1):
            i = t % (len(breath)-1)
            volume = breath[i][key]
            delta = breath[i+1][key] - volume
            mixed = pg * gas + (1-pg) * artery
            if t < origin.SOURCE_COUNT:
                weights[t] += max(delta, 0.) * settings["input_u_per_ml"] * mixed
            fraction = max(-delta,0.) / (settings["mixing_ml_per_side"] + volume)
            gas = (1-fraction) * mixed
            artery = pa*artery + (1-pa)*settings["brain_fraction"]*brain
            brain *= pb
    return weights


def amount_ticks(value):
    return math.floor(max(0., value) * TICKS + .5)


def validate_view(view, schema=None):
    robust = (isinstance(view, dict) and "margin_ms" in view) if schema is None else schema == ROBUST_POINT
    fields = {"at_ms", "preset", "budget_ticks"}
    if robust:
        fields.add("margin_ms")
    require(isinstance(view, dict) and view.keys() == fields and
            origin.valid_time(view["at_ms"]) and view["preset"] in PRESETS and
            type(view["budget_ticks"]) is int and 0 <= view["budget_ticks"] < 2**53,
            "Choose a valid readout time, preset order and budget in units of 1e-8 U.")
    if robust:
        margin = view["margin_ms"]
        require(type(margin) is int and 0 < margin <= MAX_MARGIN_MS and margin % transit.SAMPLE_MS == 0,
                "Choose a search margin from 20 to 500 ms on the native sample grid.")
        require(margin <= view["at_ms"] <= transit.DURATION_MS - margin,
                "The complete requested readout band must fit in the recording.")


def search_inputs(fulls, active, side, sample):
    """Independently recover full and prefix inventories for one readout."""
    inventories = {}
    for full in fulls:
        both = interval_weights(full, "both", sample)
        source = both if side == "both" else interval_weights(full, side, sample)
        prefix = [0.]
        for value in source:
            prefix.append(prefix[-1] + value)
        inventories[full["preset"]] = (math.fsum(both), prefix)
    other = next(preset for preset in PRESETS if preset != active)
    return (*inventories[active], *inventories[other])


def readout_gap(inputs, start, end):
    a, pa, b, pb = inputs
    return amount_ticks(a - (pa[end] - pa[start])) - amount_ticks(b - (pb[end] - pb[start]))


def minimum_window(fulls, side, view):
    """Score each fixed input on every required readout, including both band edges."""
    validate_view(view)
    require(side in ("both", "left", "right"), "Invalid source lung.")
    budget = view["budget_ticks"]
    step = transit.SAMPLE_MS
    margin = view.get("margin_ms", 0)
    lo_ms = view["at_ms"] - margin
    times = range(lo_ms, view["at_ms"] + margin + 1, step)
    band = [search_inputs(fulls, view["preset"], side, time_ms // step) for time_ms in times]
    center = margin // step

    def score(start, end):
        worst_index = 0
        worst_gap = 0
        target_gap = 0
        for i, inputs in enumerate(band):
            gap = readout_gap(inputs, start, end)
            if i == center:
                target_gap = gap
            if abs(gap) > abs(worst_gap):
                worst_index, worst_gap = i, gap
        return (start, end, target_gap), (times[worst_index], worst_gap)

    empty, empty_worst = score(0, 0)
    closest, closest_worst = empty, empty_worst
    winner = empty if abs(empty_worst[1]) <= budget else None
    worst = empty_worst if winner is not None else None
    best_shorter = shorter_worst = None
    shorter_count = passing = 0
    tested = 1  # Include the unmodified baseline in the shortest-window certificate.
    for width in range(1, origin.SOURCE_COUNT + 1):
        row = [score(start, start + width) for start in range(origin.SOURCE_COUNT - width + 1)]
        best, best_worst = min(row, key=lambda item: abs(item[1][1]))
        passing += sum(abs(peak[1]) <= budget for _, peak in row)
        if winner is None and abs(best_worst[1]) <= budget:
            winner, worst = best, best_worst
            best_shorter, shorter_worst = closest, closest_worst
            shorter_count = tested
        if abs(best_worst[1]) < abs(closest_worst[1]):
            closest, closest_worst = best, best_worst
        tested += len(row)
    return {"baseline": empty[2], "winner": winner, "best_shorter": best_shorter,
            "shorter_count": shorter_count, "passing_count": passing, "candidate_count": tested - 1,
            "closest": closest, "worst": worst, "baseline_worst": empty_worst,
            "shorter_worst": shorter_worst, "closest_worst": closest_worst}


def inspect_change(payload, fulls):
    require(payload.keys() == {"schema","side","view","previous","next"}, "Invalid tolerance change document.")
    view, side = payload["view"], payload["side"]
    validate_view(view, ROBUST_POINT)
    require(side in ("left","right","both"), "Invalid source lung.")
    next_proof = verify_proof(payload["next"], fulls)
    previous = verify_proof(payload["previous"], fulls) if payload["previous"] is not None else None
    require(next_proof["side"] == side and (previous is None or previous["side"] == side),
            "Both QNX omissions must match the selected change side.")
    native = sweep_native_gaps(fulls, next_proof, view["preset"], previous)
    rows = tolerance_sweep(fulls, side, view, native)
    step = transit.SAMPLE_MS
    change = rows[view["margin_ms"] // step]
    require("change" in change, "The selected tolerance has no canonical change between winning omissions.")
    old_range = (previous["start_index"] * step, previous["end_index"] * step) if previous else (0,0)
    new_range = (next_proof["start_index"] * step, next_proof["end_index"] * step)
    require(old_range == (change["previous_start_ms"],change["previous_end_ms"]) and
            new_range == (change["input_start_ms"],change["input_end_ms"]),
            "The supplied QNX pair does not reproduce the previous and next canonical omissions.")
    search = minimum_window(fulls, side, view)
    search["change"], search["sweep"] = change, rows
    return {"schema":CHANGE,"view":view,"side":side,"previous":previous,"next":next_proof}, search


def inspect_document(payload):
    fulls = origin.recorded_inputs()
    if isinstance(payload, dict) and payload.get("schema") == CHANGE:
        return inspect_change(payload, fulls)
    if not isinstance(payload, dict) or payload.get("schema") not in (POINT, ROBUST_POINT):
        return verify_proof(payload, fulls), None
    require(payload.keys() == {"schema", "proof", "view"}, "Invalid minimum-window document.")
    view = payload["view"]
    validate_view(view, payload["schema"])
    proof = verify_proof(payload["proof"], fulls)
    search = minimum_window(fulls, proof["side"], view)
    chosen = search["winner"]
    require(chosen is not None and chosen[:2] == (proof["start_index"], proof["end_index"]),
            "Verified QNX range is not the canonical minimum at the saved readout, order and budget.")
    return {"schema": payload["schema"], "view": view, "proof": proof}, search


def verify_document(payload):
    return inspect_document(payload)[0]


def muted_cerebral_ticks(row):
    # Column five is the measured muted pool, published to eight decimal places.
    return int(row.split()[4].replace(".", ""))


def native_amounts(proof, sample):
    return {case["preset"]: muted_cerebral_ticks(case["stdout"].splitlines()[6+sample])
            for case in proof["cases"]}


def native_cerebral_traces(proof):
    return {case["preset"]: [muted_cerebral_ticks(row) for row in case["stdout"].splitlines()[6:]]
            for case in proof["cases"]}


def native_timing_margin(proof, view):
    """Inspect the fixed input omission at every sampled readout of a verified proof."""
    validate_view(view)
    step = proof["sample_ms"]
    center = view["at_ms"] // step
    budget = view["budget_ticks"]
    active = view["preset"]
    other = next(preset for preset in PRESETS if preset != active)
    ticks = native_cerebral_traces(proof)
    gaps = [a - b for a, b in zip(ticks[active], ticks[other])]
    last = len(gaps) - 1
    earlier = next((i for i in range(center - 1, -1, -1) if abs(gaps[i]) > budget), None)
    later = next((i for i in range(center + 1, last + 1) if abs(gaps[i]) > budget), None)
    band = None
    if abs(gaps[center]) <= budget:
        first = earlier + 1 if earlier is not None else 0
        final = later - 1 if later is not None else last
        band = {"first_ms": first * step, "last_ms": final * step, "sample_count": final - first + 1,
                "span_ms": (final - first) * step, "earlier_ms": (center - first) * step,
                "later_ms": (final - center) * step}

    def failure_at(i):
        return (i * step, gaps[i]) if i is not None else None

    return {"band": band, "earlier_failure": failure_at(earlier), "later_failure": failure_at(later),
            "passing_count": sum(abs(gap) <= budget for gap in gaps), "sample_count": len(gaps)}


def print_timing_margin(margin, sample_ms):
    print(f"QNX timing for the fixed omission, sampled every {sample_ms} ms, "
          f"{margin['passing_count']}/{margin['sample_count']} readouts pass")
    band = margin["band"]
    if band is None:
        print("The target fails. It has no contiguous passing band.")
    else:
        print(f"Passing band [{band['first_ms']}, {band['last_ms']}] ms inclusive, "
              f"{band['sample_count']} samples over {band['span_ms']} ms")
        print(f"Headroom from target: {band['earlier_ms']} ms earlier, {band['later_ms']} ms later")
    for direction in ("earlier", "later"):
        failure = margin[direction + "_failure"]
        if failure is None:
            print(f"No {direction} failing readout in the recording.")
        else:
            time_ms, gap_ticks = failure
            print(f"Nearest {direction} failure at {time_ms} ms, signed gap {gap_ticks / TICKS:+.8f} U")


def decimal_units(ticks):
    whole, fraction = divmod(abs(ticks), TICKS)
    return f"{'-' if ticks < 0 else ''}{whole}.{fraction:08d}"


def native_band_peak(pools, view, step):
    active = view["preset"]
    other = next(preset for preset in PRESETS if preset != active)
    margin = view["margin_ms"]
    times = range(view["at_ms"] - margin, view["at_ms"] + margin + 1, step)
    measured = ((ms, pools[active][ms // step] - pools[other][ms // step]) for ms in times)
    return max(measured, key=lambda pair: abs(pair[1]))


def write_timing_csv(path, proof, view):
    """Export verified guest rows with the selected input and target embedded in every row."""
    active = view["preset"]
    other = next(preset for preset in PRESETS if preset != active)
    budget = view["budget_ticks"]
    ticks = native_cerebral_traces(proof)
    step = proof["sample_ms"]
    settings = (view["at_ms"], proof["start_index"] * step, proof["end_index"] * step,
                proof["side"], active, "qnx", decimal_units(budget))
    header = ("readout_ms", "target_ms", "input_start_ms", "input_end_ms", "side",
              "selected_preset", "source", "budget_u", "selected_u", "reference_u",
              "signed_gap_u", "within_budget")
    margin = view.get("margin_ms")
    if margin is not None:
        header += ("margin_ms", "in_required_band", "worst_in_band")
        peak_ms, _ = native_band_peak(ticks, view, step)
    def rows():
        for sample, (a, b) in enumerate(zip(ticks[active], ticks[other])):
            gap = a - b
            ms = sample * step
            row = (ms, *settings, decimal_units(a), decimal_units(b), decimal_units(gap), int(abs(gap) <= budget))
            if margin is not None:
                row += (margin, int(abs(ms - view["at_ms"]) <= margin), int(ms == peak_ms))
            yield row

    write_csv(path, header, rows())


@contextmanager
def atomic_export(path, **options):
    pending = None
    try:
        with NamedTemporaryFile(dir=path.parent, delete=False, **options) as f:
            pending = Path(f.name)
            yield f
        replace(pending, path)
    finally:
        if pending is not None and pending.exists():
            pending.unlink()


def write_csv(path, header, rows):
    with atomic_export(path, mode="w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(header)
        writer.writerows(rows)


SWEEP_COLUMNS = (
    "margin_ms", "target_ms", "side", "selected_preset", "budget_u", "status", "input_start_ms", "input_end_ms",
    "worst_ms", "worst_gap_u", "passing_count", "previous_start_ms", "previous_end_ms", "witness_ms",
    "previous_gap_u", "new_gap_u", "qnx_previous_gap_u", "qnx_new_gap_u", "change",
)


def signed_gaps(ticks, active):
    reference = next(p for p in PRESETS if p != active)
    return [a - b for a, b in zip(ticks[active], ticks[reference])]


def original_cerebral_traces(fulls):
    return {full["preset"]: [amount_ticks(s["brain_u"]) for s in full["samples"]] for full in fulls}


def sweep_native_gaps(fulls, proof, active, previous=None):
    """Measured signed gaps indexed by exactly the fixed omissions used in this sweep."""
    result = {(0, 0): signed_gaps(original_cerebral_traces(fulls), active)}

    # The user's validated capture takes precedence over a bundled recording for the same range.
    supplied = [proof] if previous is None else [previous, proof]
    archived = [json.loads(ARCHIVE.read_bytes()), json.loads(ROBUST_ARCHIVE.read_bytes())["proof"]]
    for item in archived:
        if item["side"] == proof["side"] and not any(
                (item["start_index"], item["end_index"]) == (p["start_index"], p["end_index"]) for p in supplied):
            checked = verify_proof(item, fulls)
            result[(checked["start_index"], checked["end_index"])] = signed_gaps(native_cerebral_traces(checked), active)
    for item in supplied:
        result[(item["start_index"], item["end_index"])] = signed_gaps(native_cerebral_traces(item), active)
    return result


def tolerance_sweep(fulls, side, view, native=None):
    """Grow the band by one sample at each end and retain each candidate's worst readout."""
    validate_view(view)
    require(side in ("both", "left", "right"), "Invalid source lung.")
    active, budget, target = view["preset"], view["budget_ticks"], view["at_ms"]
    step = transit.SAMPLE_MS
    candidates = [(0, 0)] + [(start, start + width) for width in range(1, origin.SOURCE_COUNT + 1)
                            for start in range(origin.SOURCE_COUNT - width + 1)]
    peaks = [0] * len(candidates)
    peak_times = [target] * len(candidates)
    inputs = {}
    previous = None
    rows = []
    for margin in range(0, MAX_MARGIN_MS + 1, step):
        row = {"margin_ms": margin, "target_ms": target, "side": side,
               "selected_preset": active, "budget_u": decimal_units(budget)}
        rows.append(row)
        lo, hi = target - margin, target + margin
        if lo < 0 or hi > transit.DURATION_MS:
            row["status"] = "outside-recording"
            continue
        for ms in ((target,) if margin == 0 else (lo, hi)):
            weights = search_inputs(fulls, active, side, ms // step)
            inputs[ms] = weights
            for i, (start, end) in enumerate(candidates):
                gap = readout_gap(weights, start, end)
                if abs(gap) > abs(peaks[i]) or (abs(gap) == abs(peaks[i]) and ms < peak_times[i]):
                    peaks[i], peak_times[i] = gap, ms
        # Array order is shortest width first and then earliest start, including empty.
        passing = [i for i, gap in enumerate(peaks) if abs(gap) <= budget]
        row["passing_count"] = len(passing) - int(bool(passing) and passing[0] == 0)
        if not passing:
            row["status"] = "no-solution"
            previous = None
            continue
        best = min(passing, key=lambda i: (candidates[i][1] - candidates[i][0], abs(peaks[i])))
        start, end = candidates[best]
        row.update(status="already-passes" if best == 0 else "found", input_start_ms=start * step,
                   input_end_ms=end * step, worst_ms=peak_times[best], worst_gap_u=decimal_units(peaks[best]))
        if previous is not None and previous != best:
            witness = peak_times[previous]
            old = candidates[previous]
            row.update(previous_start_ms=old[0] * step, previous_end_ms=old[1] * step,
                       witness_ms=witness, previous_gap_u=decimal_units(peaks[previous]),
                       new_gap_u=decimal_units(readout_gap(inputs[witness], start, end)),
                       change="breach" if abs(peaks[previous]) > budget else "tie-break")
            for name, interval in (("qnx_previous_gap_u",old),("qnx_new_gap_u",(start,end))):
                if native is not None and interval in native:
                    row[name] = decimal_units(native[interval][witness // step])
        previous = best
    return rows


def print_sweep(rows):
    print("Tolerance sweep: 26 settings, two-sided readout tolerance in 20 ms steps")
    for row in rows:
        margin = row["margin_ms"]
        if "input_start_ms" in row:
            print(f"+/-{margin:3} ms  [{row['input_start_ms']}, {row['input_end_ms']}) ms  "
                  f"worst {row['worst_gap_u']} U at {row['worst_ms']} ms; {row['passing_count']} nonempty pass")
        else:
            print(f"+/-{margin:3} ms  {row['status']}")
        if "change" in row:
            old = row.get("qnx_previous_gap_u", "unavailable")
            new = row.get("qnx_new_gap_u", "unavailable")
            print(f"  {row['change']} at {row['witness_ms']} ms: host {row['previous_gap_u']} -> "
                  f"{row['new_gap_u']} U; QNX old {old}, new {new}")


COMPARISON_COLUMNS = (
    "readout_ms", "target_ms", "margin_ms", "side", "selected_preset", "previous_start_ms",
    "previous_end_ms", "next_start_ms", "next_end_ms", "budget_u", "previous_gap_u", "next_gap_u",
    "advantage_u", "leader", "previous_pass", "next_pass", "in_required_band", "reversal",
)


class ReplaySample(NamedTuple):
    previous: int
    following: int
    advantage: int
    leader: str
    in_band: bool
    reversal: bool


def compare_replays(previous, following, view, sample_ms):
    """Classify measured gaps on the native grid and bracket changes in strict leadership."""
    require(len(previous) == len(following) and bool(previous), "Both native gap series must cover the same replay.")
    counts = {"previous": 0, "next": 0, "tie": 0}
    band_counts = counts.copy()
    switches = []
    samples = []
    last_strict = None
    gain = loss = None
    target, margin = view["at_ms"], view["margin_ms"]
    for i, (a, b) in enumerate(zip(previous, following)):
        advantage = abs(a) - abs(b)
        leader = "next" if advantage > 0 else "previous" if advantage < 0 else "tie"
        time_ms = i * sample_ms
        in_band = abs(time_ms - target) <= margin
        counts[leader] += 1
        if in_band:
            band_counts[leader] += 1
            if advantage > 0 and (gain is None or advantage > samples[gain].advantage):
                gain = i
            if advantage < 0 and (loss is None or advantage < samples[loss].advantage):
                loss = i
        reversal = leader != "tie" and last_strict is not None and leader != samples[last_strict].leader
        if reversal:
            switches.append((last_strict, i))
        if leader != "tie":
            last_strict = i
        samples.append(ReplaySample(a, b, advantage, leader, in_band, reversal))
    return {"samples": samples, "counts": counts, "band_counts": band_counts,
            "switches": switches, "gain": gain, "loss": loss, "sample_ms": sample_ms}


def comparison_for_change(saved):
    previous = saved["previous"]
    active = saved["view"]["preset"]
    earlier = native_cerebral_traces(previous) if previous else original_cerebral_traces(origin.recorded_inputs())
    later = native_cerebral_traces(saved["next"])
    return compare_replays(signed_gaps(earlier, active), signed_gaps(later, active),
                           saved["view"], saved["next"]["sample_ms"])


def write_comparison_csv(path, saved, comparison):
    step = comparison["sample_ms"]
    view = saved["view"]
    budget = view["budget_ticks"]
    old = saved["previous"]
    new = saved["next"]
    settings = (view["at_ms"], view["margin_ms"], saved["side"], view["preset"],
                old["start_index"] * step if old else 0, old["end_index"] * step if old else 0,
                new["start_index"] * step, new["end_index"] * step, decimal_units(budget))
    def rows():
        for i, (a, b, advantage, leader, in_band, reversal) in enumerate(comparison["samples"]):
            yield (i * step, *settings, decimal_units(a), decimal_units(b), decimal_units(advantage), leader,
                   int(abs(a) <= budget), int(abs(b) <= budget), int(in_band), int(reversal))
    write_csv(path, COMPARISON_COLUMNS, rows())


def comparison_junit_bytes(saved, comparison):
    """Serialize the two CI policies for every readout in a verified change's required band."""
    view = saved["view"]
    budget = view["budget_ticks"]
    step = comparison["sample_ms"]
    active = view["preset"]
    suite = ET.Element("testsuite", name="Paired cerebral replay", errors="0", skipped="0")
    properties = ET.SubElement(suite, "properties")

    def add_property(name, value):
        ET.SubElement(properties, "property", name=name, value=str(value))

    add_property("target_ms", view["at_ms"])
    add_property("margin_ms", view["margin_ms"])
    add_property("sample_ms", step)
    add_property("side", saved["side"])
    add_property("selected_preset", active)
    add_property("budget_u", decimal_units(budget))
    sources = []
    for choice in ("previous", "next"):
        proof = saved[choice]
        if proof is None:
            cases = origin.recorded_inputs()
            source = "evidence/qnx-transit.json#"
            header_lines = 5
            interval = "original transit (no omission)"
        else:
            cases = proof["cases"]
            source = choice + "."
            header_lines = 6
            interval = f"[{proof['start_index'] * step}, {proof['end_index'] * step}) ms"
        add_property(choice + "_input", interval)
        for index, case in enumerate(cases):
            preset = case["preset"]
            role = "selected" if preset == active else "peer"
            receipt = case["receipt"]
            prefix = f"{choice} {role} ({preset}), PID {receipt['worker_pid']}, {source}cases[{index}].stdout"
            add_property(f"{choice}.{role}.stdout_sha256", receipt["stdout_sha256"])
            sources.append((prefix, header_lines, case["stdout"].splitlines()))

    total = failures = 0
    for i, sample in enumerate(comparison["samples"]):
        if not sample.in_band:
            continue
        time_ms = i * step
        readings = [f"Previous signed gap {decimal_units(sample.previous)} U",
                    f"New signed gap {decimal_units(sample.following)} U"]
        for prefix, header_lines, lines in sources:
            offset = header_lines + i
            readings.extend((f"{prefix}:{offset + 1}", lines[offset]))
        detail = "\n".join(readings)
        for gate, limit, label in (("budget", budget, "budget"), ("no_worse", abs(sample.previous), "previous absolute gap")):
            total += 1
            case = ET.SubElement(suite, "testcase", classname="qnx.paired_replay", name=f"{gate}@{time_ms}ms")
            if abs(sample.following) > limit:
                failures += 1
                message = f"New absolute gap {decimal_units(abs(sample.following))} U exceeds {label} {decimal_units(limit)} U"
                ET.SubElement(case, "failure", type=gate, message=message).text = detail
            else:
                ET.SubElement(case, "system-out").text = detail
    suite.set("tests", str(total))
    suite.set("failures", str(failures))
    ET.indent(suite)
    return ET.tostring(suite, encoding="utf-8", xml_declaration=True) + b"\n"


def print_replay_comparison(comparison):
    samples, step = comparison["samples"], comparison["sample_ms"]
    print("Native replay comparison by absolute cerebral gap")
    for name, counts in (("Full replay", comparison["counts"]), ("Required band", comparison["band_counts"])):
        print(f"{name} ({sum(counts.values())} readouts): "
              f"previous smaller {counts['previous']}, next smaller {counts['next']}, equal {counts['tie']}")
    switches = comparison["switches"]
    print(f"Strict leadership reversals: {len(switches)}")
    # Large inputs still retain both sides of each change in the CSV.
    report = switches if len(switches) <= 8 else [switches[0], switches[-1]]
    for before, after in report:
        for index in (before, after):
            a, b, _, leader, _, _ = samples[index]
            print(f"  {index * step} ms: previous {decimal_units(a)} U, next {decimal_units(b)} U; {leader} smaller")
    for label, index in (("Strongest improvement", comparison["gain"]), ("Greatest regression", comparison["loss"])):
        if index is None:
            print(f"{label} in required band: none")
        else:
            a, b, adv, _, _, _ = samples[index]
            print(f"{label} in required band at {index * step} ms: previous {decimal_units(a)} U, "
                  f"next {decimal_units(b)} U, absolute-gap reduction {decimal_units(adv)} U")


def load_capture(path):
    import paired_ci_bundle as bundles

    with path.open("rb") as f:
        data = f.read(bundles.MAX_BUNDLE_BYTES + 1)
    if data.startswith(b"PK") or path.suffix.lower() == ".zip":
        handoff, search = bundles.inspect_bundle_with_search(data)
        return handoff["case"], search, handoff
    require(len(data) <= origin.MAX_DOCUMENT, "Choose a window recording under 2 MiB.")
    saved, search = inspect_document(json.loads(data))
    return saved, search, None


def main(argv=None):
    import paired_ci_bundle as bundles
    import replay_repeat

    parser = argparse.ArgumentParser(description="Independently verify QNX omission runs and a saved minimum window.")
    parser.add_argument("--verify", type=Path, required=True, metavar="CASE.json|BUNDLE.zip")
    parser.add_argument("--require-native-pass", action="store_true",
                        help="exit 1 if a required QNX readout exceeds the saved budget")
    parser.add_argument("--tolerance-sweep", action="store_true",
                        help="inspect all 26 tolerance settings and the readout behind each winner change")
    parser.add_argument("--sweep-csv", type=Path, metavar="PATH",
                        help="write all tolerance decisions and any measured QNX switch evidence as CSV")
    parser.add_argument("--timing-csv", type=Path, metavar="PATH",
                        help="export every verified QNX readout, signed gap and budget verdict as CSV")
    parser.add_argument("--timing-margin", action="store_true",
                        help="report the contiguous passing readouts around the target for this fixed omission")
    parser.add_argument("--require-margin-ms", type=int, metavar="MS",
                        help="require this much passing time on both sides of the target on the native sample grid")
    parser.add_argument("--compare-replays", action="store_true",
                        help="compare both verified omissions in a saved tolerance change across every QNX readout")
    parser.add_argument("--comparison-csv", type=Path, metavar="PATH",
                        help="export the paired native replay gaps, leader and reversal at each readout")
    parser.add_argument("--comparison-junit", type=Path, metavar="PATH",
                        help="export both pointwise CI gates and their native source rows for the saved band")
    parser.add_argument("--require-no-worse-in-band", action="store_true",
                        help="exit 1 if the new omission has a larger absolute gap anywhere in the saved band")
    parser.add_argument("--ci-bundle", type=Path, metavar="OUT.zip",
                        help="save both QNX experiments and their JUnit report at one CI check")
    parser.add_argument("--ci-check", metavar="GATE@MSms",
                        help="select the bundled check, for example no_worse@5840ms (default: first failure)")
    parser.add_argument("--compare-capture", type=Path, metavar="CANDIDATE", help="compare two verified captures of the same experiment")
    parser.add_argument("--repeat-json", type=Path, metavar="PATH", help="write the capture comparison and per-worker receipts")
    parser.add_argument("--require-independent-repeat", action="store_true",
                        help="exit 1 unless all values match under distinct worker receipts")
    args = parser.parse_args(argv)
    if (args.repeat_json or args.require_independent_repeat) and not args.compare_capture:
        parser.error("--repeat-json and --require-independent-repeat require --compare-capture")
    if args.ci_check is not None and not args.ci_bundle:
        parser.error("--ci-check requires --ci-bundle")
    if args.require_margin_ms is not None and (args.require_margin_ms < 0 or args.require_margin_ms % transit.SAMPLE_MS):
        parser.error(f"--require-margin-ms must be a nonnegative multiple of {transit.SAMPLE_MS} ms")
    try:
        saved, search, handoff = load_capture(args.verify)
        if search is None:
            proof = saved
            view = {"at_ms": 2580, "preset": "obstructed", "budget_ticks": 10_000_000}
            search = minimum_window(origin.recorded_inputs(), proof["side"], view)
        elif saved["schema"] == CHANGE:
            proof, view = saved["next"], saved["view"]
        else:
            proof, view = saved["proof"], saved["view"]
        comparison = None
        if args.compare_replays or args.comparison_csv or args.comparison_junit or args.require_no_worse_in_band:
            require(saved["schema"] == CHANGE, "Replay comparison requires a saved two-window tolerance change.")
            comparison = comparison_for_change(saved)
        inputs = {p.resolve() for p in (args.verify, args.compare_capture) if p is not None}
        outputs = [p.resolve() for p in (args.timing_csv, args.sweep_csv, args.comparison_csv,
                                         args.comparison_junit, args.ci_bundle, args.repeat_json) if p is not None]
        require(len(set(outputs)) == len(outputs) and inputs.isdisjoint(outputs),
                "Choose distinct paths for the proof and exports.")
        repeat = None
        if args.compare_capture:
            candidate, _, _ = load_capture(args.compare_capture)
            repeat = replay_repeat.compare_captures(saved, candidate)
        sweep = search.get("sweep")
        if (args.tolerance_sweep or args.sweep_csv is not None) and sweep is None:
            fulls = origin.recorded_inputs()
            native_gaps = sweep_native_gaps(fulls, proof, view["preset"])
            sweep = tolerance_sweep(fulls, proof["side"], view, native_gaps)
        if args.ci_bundle is not None:
            check = args.ci_check
            if check is None and handoff is not None:
                check = handoff["check"]
            bundle = bundles.make_bundle(saved, check)
            with atomic_export(args.ci_bundle, mode="wb") as f:
                f.write(bundle)
        if args.comparison_junit is not None:
            report = comparison_junit_bytes(saved, comparison)
            with atomic_export(args.comparison_junit, mode="wb") as f:
                f.write(report)
        if args.repeat_json is not None:
            with atomic_export(args.repeat_json, mode="wb") as f:
                f.write(replay_repeat.report_bytes(repeat))
        if args.comparison_csv is not None:
            write_comparison_csv(args.comparison_csv, saved, comparison)
        if args.timing_csv is not None:
            write_timing_csv(args.timing_csv, proof, view)
        if args.sweep_csv is not None:
            write_csv(args.sweep_csv, SWEEP_COLUMNS, ([r.get(k) for k in SWEEP_COLUMNS] for r in sweep))
    except (ValueError, OSError, RecursionError) as exc:
        parser.exit(2, f"Window verification failed: {exc}\n")

    if handoff:
        verdict = "PASS" if handoff["passed"] else "FAIL"
        print(f"Verified CI bundle: {handoff['check']} {verdict}, "
              f"{handoff['failures']} failed of {handoff['tests']} checks")
    if args.ci_bundle is not None:
        print(f"Exported verified CI replay bundle to {args.ci_bundle}")
    if "change" in search:
        change = search["change"]
        print(f"Verified tolerance change +/-{change['margin_ms']} ms, {change['change']} at {change['witness_ms']} ms")
        print(f"Previous [{change['previous_start_ms']}, {change['previous_end_ms']}) ms "
              f"QNX gap {change['qnx_previous_gap_u']} U")
        print(f"Next [{change['input_start_ms']}, {change['input_end_ms']}) ms QNX gap {change['qnx_new_gap_u']} U")
        if saved["previous"] is not None:
            for case in saved["previous"]["cases"]:
                receipt = case["receipt"]
                print(f"Previous {case['preset']} QNX PID {receipt['worker_pid']}, stdout SHA-256 {receipt['stdout_sha256']}")
        else:
            print("Previous omission uses the paired original QNX recordings.")
    start, end = proof["start_index"], proof["end_index"]
    print(f"PASS {proof['mode']} QNX {proof['side']} range [{start*20}, {end*20}) ms")
    sample = view["at_ms"] // transit.SAMPLE_MS
    native = native_amounts(proof, sample)
    for case in proof["cases"]:
        r = case["receipt"]
        preset = case["preset"]
        print(f"{preset} QNX PID {r['worker_pid']}, muted cerebral {native[preset]/TICKS:.8f} U, "
              f"stdout SHA-256 {r['stdout_sha256']}")
    budget = view["budget_ticks"]
    active = view["preset"]
    other = next(preset for preset in PRESETS if preset != active)
    print(f"Readout {view['at_ms']} ms, {active} minus {other}, absolute budget {budget/TICKS:.8f} U")
    print(f"Search {search['passing_count']}/{search['candidate_count']} nonempty ranges pass, "
          f"baseline {search['baseline']/TICKS:+.8f} U")
    winner = search["winner"]
    peak_time = peak_gap = None
    if "margin_ms" in view:
        lo = view["at_ms"] - view["margin_ms"]
        hi = view["at_ms"] + view["margin_ms"]
        step = proof["sample_ms"]
        times = range(lo, hi + 1, step)
        print(f"Required readout band [{lo}, {hi}] ms inclusive, {len(times)} samples, "
              f"target {view['at_ms']} ms +/- {view['margin_ms']} ms")
        peak_time, peak_gap = native_band_peak(native_cerebral_traces(proof), view, step)
    if winner is None:
        print("No contiguous range meets the host budget.")
    elif winner[1] == 0:
        print("Baseline already passes without omission.")
    else:
        print(f"Host minimum [{winner[0]*20}, {winner[1]*20}) ms, "
              f"predicted residual {winner[2]/TICKS:+.8f} U, PASS")
        a, b, gap = search["best_shorter"]
        if peak_gap is not None:
            host_time, host_gap = search["worst"]
            print(f"Worst host gap in required band {host_gap/TICKS:+.8f} U at {host_time} ms")
            shorter_time, gap = search["shorter_worst"]
            print(f"Best shorter [{a*20}, {b*20}) ms: worst {gap/TICKS:+.8f} U at {shorter_time} ms, "
                  f"{search['shorter_count']} shorter candidates including baseline, all FAIL")
        else:
            print(f"Best shorter [{a*20}, {b*20}) ms: {gap/TICKS:+.8f} U, "
                  f"{search['shorter_count']} shorter candidates including baseline, all FAIL")
    native_gap = native[active] - native[other]
    if peak_gap is None:
        gate = "PASS" if abs(native_gap) <= budget else "FAIL"
        print(f"Actual QNX residual for the captured range {native_gap/TICKS:+.8f} U, native gate {gate}")
    else:
        print(f"Actual QNX residual at target {native_gap/TICKS:+.8f} U")
        gate = "PASS" if abs(peak_gap) <= budget else "FAIL"
        print(f"Worst QNX gap in required band {peak_gap/TICKS:+.8f} U at {peak_time} ms, native gate {gate}")
    failed = args.require_native_pass and gate == "FAIL"
    if args.timing_margin or args.require_margin_ms is not None:
        margin = native_timing_margin(proof, view)
        print_timing_margin(margin, proof["sample_ms"])
        if args.require_margin_ms is not None:
            band = margin["band"]
            meets_margin = band is not None and min(band["earlier_ms"], band["later_ms"]) >= args.require_margin_ms
            print(f"Timing gate {args.require_margin_ms} ms in both directions: {'PASS' if meets_margin else 'FAIL'}")
            failed = failed or not meets_margin
    if args.timing_csv is not None:
        print(f"Exported {proof['cases'][0]['receipt']['sample_count']} QNX timing rows to {args.timing_csv}")
    if args.tolerance_sweep:
        print_sweep(sweep)
    if args.sweep_csv is not None:
        print(f"Exported {len(sweep)} tolerance settings to {args.sweep_csv}")
    if comparison is not None:
        if args.compare_replays or args.require_no_worse_in_band:
            print_replay_comparison(comparison)
        if args.comparison_csv is not None:
            print(f"Exported {len(comparison['samples'])} native comparison rows to {args.comparison_csv}")
        if args.comparison_junit is not None:
            print(f"Exported two JUnit checks per required readout to {args.comparison_junit}")
        if args.require_no_worse_in_band:
            regressed = comparison["band_counts"]["previous"] > 0
            print(f"No-worse gate over required band: {'FAIL' if regressed else 'PASS'}")
            failed = failed or regressed
    if repeat is not None:
        replay_repeat.print_report(repeat)
        if args.require_independent_repeat:
            failed = failed or not repeat["passed"]
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
