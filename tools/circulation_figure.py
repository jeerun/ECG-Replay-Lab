"""Render an offline beat overview and a sample-level inlet comparison as a portable SVG."""
from html import escape
from math import ceil, floor


INK = "#18343d"
MUTED = "#526c74"
PAPER = "#fbfdfc"
GRID = "#dbe4e3"
AORTA = "#146f75"
LOW = "#705192"
HIGH = "#ac591e"
FAULT = "#b03538"
MONO = "Consolas, 'Liberation Mono', monospace"


def render(study, report):
    result = report["result"]
    first = result["first"] or {}
    sample_fault = "time_ms" in first
    source_matches = first.get("reason") != "source-digest"
    beat = int(first.get("beat", study["position"]["beat"]))
    cursor = first.get("time_ms", study["position"]["time_ms"])
    compliance = first.get("compliance_milli", study["position"]["compliance_milli"])
    arm = "low" if compliance == 80 else "high"
    tracks = [study[name]["beats"][beat - 1]["samples"] for name in ("heart", "low", "high")]
    heart, low, high = tracks
    candidate = (report.get("candidate") or {}).get("samples", []) if source_matches else []
    edits = {r["time_ms"]: r for r in candidate if r["beat"] == beat and r["compliance_milli"] == compliance}
    baseline = study[arm]["beats"][beat - 1]["samples"]
    period = heart[-1]["time_ms"]
    dt = study[arm]["receipt"]["cerebral_step_ms"]
    left, right = 96, 966
    svg = ['<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1320 790" role="img" aria-labelledby="title desc">',
           '<title id="title">QNX inlet pressure comparison</title>',
           f'<desc id="desc">{escape(result["verdict"])} across {result["compared_rows"]} inlet samples. '
           f'Beat {beat}, cursor {cursor:g} milliseconds. Pressure and time are modeled in the native worker.</desc>',
           '<rect width="1320" height="790" fill="#fbfdfc"/>',
           '<g font-family="Segoe UI, Arial, sans-serif">']

    def label(x, y, value, size=16, color=INK, *, bold=False, align="start", mono=False):
        font = f' font-family="{MONO}"' if mono else ""
        weight = ' font-weight="700"' if bold else ""
        svg.append(f'<text x="{x:.2f}" y="{y:.2f}" font-size="{size}" fill="{color}" '
                   f'text-anchor="{align}"{font}{weight}>{escape(str(value))}</text>')

    def line(x1, y1, x2, y2, color=GRID, width=1, dash=None):
        style = f' stroke-dasharray="{dash}"' if dash else ""
        svg.append(f'<path d="M{x1:.2f},{y1:.2f} L{x2:.2f},{y2:.2f}" fill="none" '
                   f'stroke="{color}" stroke-width="{width}"{style}/>')

    def trace(rows, key, px, py, color, dash=None):
        points = " ".join(f"{px(row['time_ms']):.2f},{py(row[key]):.2f}" for row in rows)
        style = f' stroke-dasharray="{dash}"' if dash else ""
        svg.append(f'<polyline points="{points}" fill="none" stroke="{color}" '
                   f'stroke-width="3" stroke-linejoin="round"{style}/>')

    def axes(top, bottom, t0, t1, ymin, ymax, tick, xticks):
        px = lambda t: left + (t-t0)/(t1-t0)*(right-left)
        py = lambda p: bottom - (p-ymin)/(ymax-ymin)*(bottom-top)
        for p in range(ymin, ymax + 1, tick):
            line(left, py(p), right, py(p))
            label(left-12, py(p)+4, p, 13, MUTED, align="end", mono=True)
        for t in xticks:
            line(px(t), top, px(t), bottom)
            label(px(t), bottom+21, f"{t:g}", 13, MUTED, align="middle", mono=True)
        return px, py

    label(52, 43, "ECG REPLAY LAB   /   QNX WORKBENCH", 15, AORTA, bold=True)
    label(52, 93, "Inlet pressure comparison", 42, bold=True)
    label(53, 125, f"Beat {beat} of {len(study['heart']['beats'])}   ·   {report['step_pct']}% challenge   ·   "
          f"{result['compared_rows']:,} inlet samples compared", 19, MUTED)
    line(52, 150, 1268, 150, INK, 2)
    label(52, 186, "Native pressure across one beat", 23, bold=True)
    for x, color, name in ((53, AORTA, "Aortic root"), (260, LOW, "Cerebral bed · C 0.08"),
                           (555, HIGH, "Cerebral bed · C 0.32")):
        line(x, 214, x+26, 214, color, 4)
        label(x+35, 220, name, 16)
    label(52, 249, "mmHg", 13, MUTED, mono=True)
    low_p = floor(min(min(r[key] for r in rows) for rows, key in
                      zip(tracks, ("ao_mmhg", "bed_mmhg", "bed_mmhg"))) / 10) * 10
    high_p = ceil(max(max(r[key] for r in rows) for rows, key in
                      zip(tracks, ("ao_mmhg", "bed_mmhg", "bed_mmhg"))) / 10) * 10
    px, py = axes(261, 412, 0, period, low_p, max(low_p+10, high_p), 10, [0, period/4, period/2, 3*period/4, period])
    for rows, key, color in zip(tracks, ("ao_mmhg", "bed_mmhg", "bed_mmhg"), (AORTA, LOW, HIGH)):
        trace(rows, key, px, py, color)
    cursor_color = FAULT if sample_fault else INK
    line(px(cursor), 255, px(cursor), 412, cursor_color, 2, "4 4")
    label(right, 452, "time in beat (ms)", 13, MUTED, align="end", mono=True)

    label(52, 486, "Source and host at the cursor", 23, bold=True)
    for x, color, name in ((53, AORTA, "Native aortic input"), (322, FAULT, "Host observation" if source_matches else "Host series withheld · source digest differs")):
        if color == FAULT:
            svg.append(f'<circle cx="{x+13}" cy="514" r="4.5" fill="{PAPER}" stroke="{color}" stroke-width="2"/>')
        else:
            line(x, 514, x+26, 514, color, 3)
        label(x+35, 519, name, 16)
    span = 12 * dt
    t0 = max(0, min(cursor - span/2, period-span))
    t1 = t0 + span
    window = [s for s in baseline if t0 <= s["time_ms"] <= t1]
    # Keep the reference legible even if an imported host observation is wildly out of range.
    lo = floor(min(s["ao_mmhg"] for s in window)) - 1
    hi = ceil(max(s["ao_mmhg"] for s in window)) + 1
    tick = max(1, ceil((hi-lo)/4))
    hi = lo + ceil((hi-lo)/tick)*tick
    px, py = axes(552, 670, t0, t1, lo, hi, tick, [t0+i*2*dt for i in range(7)])
    label(52, 544, "mmHg", 13, MUTED, mono=True)
    trace(window, "ao_mmhg", px, py, AORTA)
    x = px(cursor)
    line(x, 548, x, 670, cursor_color, 2, "4 4")
    for row in window if source_matches else []:
        t, expected = row["time_ms"], row["ao_mmhg"]
        actual = edits.get(t, row)["ao_mmhg"]
        y = py(max(lo, min(hi, actual)))
        if actual != expected:
            line(px(t), py(expected), px(t), y, FAULT, 2)
        if lo <= actual <= hi:
            svg.append(f'<circle cx="{px(t):.2f}" cy="{y:.2f}" r="4.5" fill="{PAPER}" stroke="{FAULT}" stroke-width="2"/>')
        else:
            direction = 1 if actual > hi else -1
            svg.append(f'<path d="M{px(t)-5:.2f},{y+6*direction:.2f} l5,{-6*direction} l5,{6*direction}" fill="none" stroke="{FAULT}" stroke-width="3"/>')
    label(right, 709, "time in beat (ms)", 13, MUTED, align="end", mono=True)

    line(996, 172, 996, 710)
    sx = 1022
    label(sx, 196, "COMPARISON", 14, MUTED, bold=True)
    label(sx, 238, result["verdict"], 39, FAULT if first else AORTA, bold=True)
    label(sx, 269, f"{result['mismatched_rows']:,} differing rows", 17)
    if first.get("reason") == "source-digest":
        label(sx, 304, "Source digest differs", 16, FAULT)
    elif sample_fault:
        label(sx, 304, f"First fault · {first['reason']}", 16, FAULT)
    line(sx, 328, 1268, 328)
    label(sx, 357, f"Beat {beat}   ·   C {compliance/1000:.2f}", 17, bold=True)
    at = next((r for r in baseline if r["time_ms"] == cursor), None)
    if at:
        host = edits.get(cursor, at)
        source_time = host.get("source_time_ms", cursor)
        source_beat = host.get("source_beat", beat)
        rows = (("Requested", f"{cursor:g} ms"), ("Consumed", f"B{source_beat:g} / {source_time:g} ms"),
                ("Sample age", f"{(beat-source_beat)*period + cursor-source_time:g} ms"),
                ("Native", f"{at['ao_mmhg']:.6f}"), ("Host", f"{host['ao_mmhg']:.6f}" if abs(host['ao_mmhg']) < 1e5 else f"{host['ao_mmhg']:.4e}"))
        if not source_matches:
            rows = (("Requested", f"{cursor:g} ms"), ("Native", f"{at['ao_mmhg']:.6f}"))
        for i, (name, value) in enumerate(rows):
            yy = 398 + 47*i
            label(sx, yy, name, 15, MUTED)
            label(1267, yy, value, 17, INK, align="end", mono=True)
    line(sx, 611, 1268, 611)
    label(sx, 642, "Source waveform SHA-256", 14, MUTED)
    label(sx, 668, report["native"]["heart"]["waveform_sha256"][:24]+"…", 14, INK, mono=True)
    line(52, 731, 1268, 731, INK)
    label(52, 761, "QNX 8.0   /   Modeled circulation   ·   C in mL/mmHg   ·   Pressure in mmHg", 15, MUTED)
    label(1268, 761, "Host regression inspector", 15, MUTED, align="end")
    svg.append("</g></svg>")
    return "\n".join(svg)+"\n"
