"""Draw the README chart directly from the bundled QNX JUnit evidence."""
from decimal import Decimal
from pathlib import Path
from xml.etree import ElementTree as ET

EVIDENCE = Path(__file__).resolve().parents[1] / "evidence"


def measurements():
    suite = ET.parse(EVIDENCE / "paired-ci.junit.xml")
    budget = Decimal(suite.find(".//property[@name='budget_u']").get("value"))
    points = []
    for case in suite.findall("testcase"):
        name = case.get("name")
        if not name.startswith("budget@"):
            continue
        ms = int(name.split("@")[1].removesuffix("ms"))
        lines = case.findtext("system-out").splitlines()
        previous, current = (abs(Decimal(line.split()[-2])) for line in lines[:2])
        relative = suite.find(f"testcase[@name='no_worse@{ms}ms']")
        if (relative is None or (relative.find("failure") is not None) != (current > previous)
                or case.find("failure") is not None or current > budget):
            raise ValueError(f"Inconsistent study at {ms} ms")
        points.append((ms, previous, current))
    return sorted(points), budget


def chart():
    rows, budget = measurements()
    failures = [r for r in rows if r[2] > r[1]]
    first = failures[0]
    worst = max(failures, key=lambda r: r[2] - r[1])
    start, end = rows[0][0], rows[-1][0]

    def x(ms):
        return 95 + 932 * (ms - start) / (end - start)

    def y(value):
        return 309 - 221 * float(value / budget)

    def points(data, column):
        return " ".join(f"{x(r[0]):.1f},{y(r[column]):.1f}" for r in data)

    svg = [f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 372" role="img" aria-labelledby="title desc">
<title id="title">Absolute gap between airway presets across {len(rows)} QNX samples</title>
<desc id="desc">All samples meet budget. The new input first exceeds the previous gap at {first[0]} ms. The largest increase is {worst[2]-worst[1]} U at {worst[0]} ms.</desc>
<rect width="1080" height="372" rx="14" fill="#0d191f"/>
<g font-family="Arial,Helvetica,sans-serif" font-size="18" fill="#b7cbd4">
<text x="28" y="43" font-size="22" font-weight="bold" fill="#eff9fd">Absolute tracer gap (U)</text>
<path d="M420 36h34" stroke="#96baf9" stroke-width="4" stroke-dasharray="8 4"/>
<text x="465" y="43">Previous input</text>
<path d="M610 36h34" stroke="#5ee8c4" stroke-width="4"/>
<text x="655" y="43">New input</text>
<rect x="781" y="27" width="20" height="17" rx="3" fill="#8f493d"/>
<text x="813" y="43">Increase over previous</text>
<text x="1027" y="77" text-anchor="end" font-size="16">Budget</text>''']
    for n in range(4):
        tick = budget * n / 3
        stroke = 'stroke="#91a7b1" stroke-dasharray="5 5"' if n == 3 else 'stroke="#30424a"'
        svg.append(f'<path d="M95 {y(tick):.1f}H1027" {stroke}/>')
        svg.append(f'<text x="77" y="{y(tick)+6:.1f}" text-anchor="end">{tick:.2f}</text>')
    for ms in (start, first[0], worst[0], end):
        svg.append(f'<text x="{x(ms):.1f}" y="347" text-anchor="middle">{ms:,} ms</text>')
    # Shade only consecutive failed samples, without inventing a crossing between samples.
    if rows[rows.index(first):] != failures:
        raise ValueError("This chart expects one continuous failing interval")
    region = points(failures, 2) + " " + points(reversed(failures), 1)
    svg.append(f'<polygon fill="#8f493d" fill-opacity=".68" points="{region}"/>')
    svg.append(f'<polyline fill="none" stroke="#96baf9" stroke-width="3.5" stroke-dasharray="9 5" points="{points(rows, 1)}"/>')
    svg.append(f'<polyline fill="none" stroke="#5ee8c4" stroke-width="3.5" points="{points(rows, 2)}"/>')
    for label, (ms, previous, current) in (("First failure", first), ("Largest increase", worst)):
        px = x(ms)
        svg.append(f'''<path d="M{px:.1f} 114V309" stroke="#ffb09c" stroke-dasharray="4 4" stroke-width="1.5"/>
<text x="{px-13:.1f}" y="126" fill="#f6fbff" text-anchor="end" font-weight="bold">{label}</text>
<text x="{px-13:.1f}" y="152" fill="#ffb09c" text-anchor="end">+{current-previous:.8f} U</text>
<circle cx="{px:.1f}" cy="{y(current):.1f}" r="6" fill="#0d191f" stroke="#ffb09c" stroke-width="3"/>''')
    svg.append("</g>\n</svg>\n")
    return "\n".join(svg)


if __name__ == "__main__":
    (EVIDENCE / "replay-comparison.svg").write_bytes(chart().encode("utf-8"))
