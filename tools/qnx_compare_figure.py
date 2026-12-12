"""Create a standalone SVG for an independently verified paired QNX timing report."""
import math
import xml.etree.ElementTree as ET


INK, MUTED, GRID = "#19343b", "#4f666c", "#d6e1df"
REF, CAND, OVER = "#56619b", "#16716c", "#ad402e"
ARM_NAMES = {"heart": "Cardiac afterload", "low": "Cerebral · C 0.08", "high": "Cerebral · C 0.32"}


def tick_ceiling(value):
    power = 10 ** math.floor(math.log10(max(1, value)))
    return next(n * power for n in (1, 2, 2.5, 4, 5, 8, 10) if n * power >= value)


def duration(ns, *, signed=False):
    divisor, unit = (1_000_000, "ms") if abs(ns) >= 1_000_000 else (1000, "µs") if abs(ns) >= 1000 else (1, "ns")
    magnitude = f"{abs(ns)/divisor:,.3f}".rstrip("0").rstrip(".")
    prefix = "−" if ns < 0 else "+" if signed and ns > 0 else ""
    return f"{prefix}{magnitude} {unit}"


def render(report):
    root = ET.Element("svg", xmlns="http://www.w3.org/2000/svg", viewBox="0 0 1200 730",
                      role="img", attrib={"aria-labelledby": "title desc"})
    ET.SubElement(root, "title", id="title").text = "Paired QNX timing comparison"
    ET.SubElement(root, "desc", id="desc").text = (
        f"{report['over_count']} of three calls exceeded an allowed round-trip increase of {report['budget_us']} microseconds.")
    ET.SubElement(root, "rect", width="1200", height="730", fill="#fbfdfc")
    panel = ET.SubElement(root, "g", attrib={"font-family": "Segoe UI, Arial, sans-serif"})
    rows = report["rows"]
    limit = report["budget_us"] * 1000
    outcome = OVER if report["over_count"] else CAND

    def label(x, y, text, size=16, color=INK, bold=False, anchor="start", mono=False):
        style = {"x": str(x), "y": str(y), "fill": color, "font-size": str(size), "text-anchor": anchor}
        if bold:
            style["font-weight"] = "700"
        if mono:
            style["font-family"] = "Consolas, 'Liberation Mono', monospace"
        ET.SubElement(panel, "text", style).text = text

    def line(x1, y1, x2, y2, color=GRID, width=1, dash=""):
        style = {"x1": str(x1), "y1": str(y1), "x2": str(x2), "y2": str(y2),
                 "stroke": color, "stroke-width": str(width)}
        if dash:
            style["stroke-dasharray"] = dash
        ET.SubElement(panel, "line", style)

    label(48, 38, "ECG REPLAY LAB   /   QNX 8.0", 14, CAND, True)
    label(48, 92, "Paired IPC timing", 46, bold=True)
    label(50, 126, f"{report['step_pct']}% afterload    ·    One observed round trip per worker in each capture", 17, MUTED)
    label(1152, 81, report["verdict"] + " BUDGET", 27, outcome, True, "end")
    label(1152, 116, f"{report['over_count']} of 3 calls over   ·   allowance +{duration(limit)}", 16, MUTED, anchor="end")
    line(48, 151, 1152, 151, INK, 2)
    label(48, 189, "Round-trip time", 24, bold=True)
    label(680, 189, "Change from reference", 24, bold=True)
    left, right, split, end = 234, 620, 701, 1140
    longest = max(row[run]["roundtrip_ns"] for row in rows for run in ("reference", "candidate"))
    max_time = tick_ceiling(max(longest, 1))
    signed_bound = tick_ceiling(max(1, limit, *(abs(row["delta"]["roundtrip_ns"]) for row in rows)))
    time_x = lambda n: left + (right-left)*n/max_time
    change_x = lambda n: split + (end-split)*(1+n/signed_bound)/2
    for n in (0, max_time/2, max_time):
        x = time_x(n)
        line(x, 239, x, 450)
        label(x, 227, duration(n), 14, MUTED, anchor="middle", mono=True)
    zero = change_x(0)
    for n in (-signed_bound, 0, signed_bound):
        x = change_x(n)
        line(x, 239, x, 450, INK if n == 0 else GRID)
        label(x, 227, duration(n, signed=True), 14, MUTED, anchor="middle", mono=True)
    line(change_x(limit), 239, change_x(limit), 450, OVER, 2, "4 4")
    for i, row in enumerate(rows):
        y = 269 + i*73
        label(48, y+6, ARM_NAMES[row["arm"]], 18, bold=True)
        line(left, y-5, time_x(row["reference"]["roundtrip_ns"]), y-5, REF, 6)
        line(left, y+7, time_x(row["candidate"]["roundtrip_ns"]), y+7, CAND, 6)
        value = row["delta"]["roundtrip_ns"]
        color = OVER if row["verdict"] == "OVER" else CAND
        x = change_x(value)
        line(zero, y, x, y, color, 6)
        ET.SubElement(panel, "circle", cx=str(x), cy=str(y), r="4", fill=color)
        label(48, y+28, duration(value, signed=True), 14, color, mono=True)
    for x, color, name in ((234, REF, "Reference"), (386, CAND, "Candidate"), (701, OVER, "Allowed increase")):
        line(x, 470, x+25, 470, color, 3, "4 4" if color == OVER else "")
        label(x+34, 475, name, 15, MUTED)

    line(48, 500, 1152, 500)
    label(48, 535, "Where the time changed", 23, bold=True)
    positions = (481, 693, 893, 1150)
    phases = (("dispatch_ns", "Send → receive"), ("compute_ns", "Receive → done"),
              ("return_ns", "Done → reply"), ("roundtrip_ns", "Round trip"))
    for x, (_, title) in zip(positions, phases):
        label(x, 563, title, 14, MUTED, anchor="end")
    for i, row in enumerate(rows):
        y = 595+i*33
        line(48, y+9, 1152, y+9)
        label(48, y, ARM_NAMES[row["arm"]], 16)
        for x, (key, _) in zip(positions, phases):
            label(x, y, duration(row["delta"][key], signed=True), 16, bold=key == "roundtrip_ns", anchor="end", mono=True)
    label(48, 704, "Differences are candidate minus reference, measured within each guest transaction.", 15, MUTED)
    return ET.tostring(root, encoding="unicode") + "\n"
