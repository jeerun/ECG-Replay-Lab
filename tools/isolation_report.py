"""Write a self-contained reduction summary without paths or application source."""
from base64 import b64encode
from html import escape
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

from tools.check_receiver import digest, score


def regression_zip(folder, summary, ms):
    """Include the tested arrivals and a clean guard, never a local header."""
    reduced = folder / "reduced"
    original = json.loads((reduced / "receiver.json").read_bytes())
    csv = (reduced / "packets.csv").read_bytes()
    with TemporaryDirectory(dir=folder.parent) as work:
        path = Path(work)
        (path / "packets.csv").write_bytes(csv)
        run = score(path, "--input", "packets.csv", "--budget-ms", ms, "--kit", "starter.zip")
        if run.returncode not in (0, 1):
            raise ValueError("Cannot export a clean C test.")
        with ZipFile(path / "starter.zip") as starter:
            files = {name: starter.read(name) for name in
                     ("LICENSE", "CMakeLists.txt", "test_receiver.c", "delivery.c", "receiver.h", "packets.csv")}
    for name in ("test_receiver.c", "delivery.c"):
        if digest(files[name]) != original["sources"][name]:
            raise ValueError("Exported C test differs from the tested fixture.")
    if files["packets.csv"] != csv or digest(csv) != summary["reduced_sha256"]:
        raise ValueError("Exported arrivals differ from the isolated input.")
    files["START HERE.txt"] = b"""ECG Replay Lab  /  Receiver regression test

This kit deliberately contains the reference receiver. The tested
application headers, programs and full input capture are excluded.
The smaller input preserves arrival order and original timestamps.
See isolation.json for source line numbers and search history.

1. Compile and run the frozen C11 test with the reference receiver.

    cc -std=c11 -O2 test_receiver.c -o screen
    ./screen --csv > reference.csv

   Or use a fresh CMake directory.

    cmake -S . -B build
    cmake --build build --config Release
    ctest --test-dir build -C Release --output-on-failure

2. To test your product, replace receive_packet in receiver.h with
   your trusted callback. Rebuild and run in a fresh process. A
   mismatch exits 1. A setup error exits 2.

3. Review the previously observed failures in Build check > My results.
   Select receiver.json and host.csv from observed/ together. Include
   qnx.csv when present. Repeat for control/ if available. These files
   describe the private builds, not the reference header in this ZIP.
"""
    files["isolation.json"] = (folder / "isolation.json").read_bytes()
    for name, label in [("reduced", "observed"), ("control", "control")]:
        if name == "control" and not summary["control"]:
            continue
        filenames = ["receiver.json", "host.csv"]
        if summary["platform"] == "qnx":
            filenames.append("qnx.csv")
        for filename in filenames:
            files[label + "/" + filename] = (folder / name / filename).read_bytes()
    data = BytesIO()
    with ZipFile(data, "w") as archive:
        for name, contents in files.items():
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, contents, compress_type=ZIP_DEFLATED, compresslevel=9)
    return data.getvalue()


def cell(value):
    return "Blank" if value is None or value == "-" else "#" + str(int(value))


def display_table(folder, summary):
    """Show nearby observations. The ZIP retains every reduced row."""
    lines, first = summary["original_lines"], summary["first"]
    index = lines.index(first["line"])
    lo = max(0, min(index - 3, len(lines) - 6))
    hi = min(lo + 6, len(lines))
    columns = [("reduced", "host", "Host")]
    if summary["platform"] == "qnx":
        columns.append(("reduced", "qnx", "QNX"))
    if summary["control"]:
        columns.append(("control", summary["platform"], "Control"))
    headers = ["Line", "Packet", "Age"] + [c[2] for c in columns]
    head = "".join(f'<th scope="col">{name}</th>' for name in headers)
    logs = [(folder / name / (system + ".csv")).read_text(encoding="ascii").splitlines()[1:]
            for name, system, _ in columns]
    body = []
    for i in range(lo, hi):
        seq, sent, received, _ = logs[0][i].split(",")
        labels = [str(int(lines[i])), cell(seq), str(int(received) - int(sent)) + " µs"]
        labels.extend(cell(log[i].split(",")[3]) for log in logs)
        cells = "".join(f"<td>{value}</td>" for value in labels)
        body.append(f'<tr class="{"selected" if i == index else ""}">{cells}</tr>')
    return (f'<div class="scroll" tabindex="0" role="region" aria-label="Reduced input"><table>'
            f'<caption>Rows {lo + 1}–{hi} of {len(lines):,} · Original CSV line numbers</caption>'
            f'<thead><tr>{head}</tr></thead><tbody>{"".join(body)}</tbody></table></div>')


def search_table(summary):
    rows = []
    for run in summary["runs"]:
        if run["stage"] != "search":
            continue
        first = run["first"]
        if not run["host_pass"] and summary["platform"] == "qnx":
            result = "Host mismatch"
        elif first is None:
            result = "Pass"
        elif first == summary["first"]:
            result = "Same error"
        else:
            result = "Different error"
        lines = [str(a) if a == b else f"{a}–{b}" for a, b in run["line_ranges"][:3]]
        if len(run["line_ranges"]) > 3:
            lines.append("…")
        rows.append(f'<tr><td>{len(rows)+1}</td><td>{run["packets"]:,}</td>'
                    f'<td>{", ".join(lines)}</td><td>{result}</td></tr>')
    if not rows:
        return ""
    return (f'<details><summary>Search history · {len(rows)} trials</summary><div class="scroll">'
            '<table><thead><tr><th>Trial</th><th>Packets</th><th>Original lines</th><th>Outcome</th></tr></thead>'
            f'<tbody>{"".join(rows)}</tbody></table></div></details>')


STYLE = """
:root{color-scheme:dark;font:16px/1.5 system-ui,sans-serif;background:#08151f;color:#e3f1f5}
body{max-width:880px;margin:32px auto;padding:0 20px}
header,.actions{display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap}
header{border-bottom:1px solid #37515d;padding-bottom:14px;font-weight:600}
h1{font-size:clamp(26px,5vw,40px);line-height:1.2;margin:24px 0 10px}
h2{font-size:19px;margin:16px 0 4px;color:#ffbc87}
main{padding:18px 0}
main>p{margin:6px 0 12px}p,caption,small{color:#bcd1dc}
strong,summary,header span{color:#7ce3ca}
.scroll{overflow:auto;border:1px solid #2f4b59;border-radius:9px}
table{width:100%;border-collapse:collapse;font-size:14px;background:#0b1d29;font-variant-numeric:tabular-nums}
caption{text-align:left;background:#102734;padding:10px;font-size:13px}
td,th{text-align:left;padding:9px 12px;border-top:1px solid #233f4e;white-space:nowrap}
td{font-family:ui-monospace,monospace}
tr.selected{background:#332821;color:#ffc28c}
details{margin-top:15px;padding-top:12px;border-top:1px solid #304957}
summary{cursor:pointer;font-size:15px;font-weight:560}
details .scroll{margin-top:12px}.actions{margin:20px 0 14px}
a{background:#78dfc5;color:#092b28;font-weight:650;text-decoration:none;border-radius:6px;padding:10px 14px}
a:hover{background:#b1f3df}code{overflow-wrap:anywhere}small{max-width:510px}
@media(max-width:560px){body{margin:16px auto;padding:0 12px}th,td{font-size:12px;padding:8px}header{font-size:13px}}
@media print{:root{color-scheme:light;background:white;color:black}*{background:white!important;color:black!important}
.actions{display:none}.scroll{overflow:visible}}
"""


def handoff(folder, summary, ms):
    archive = regression_zip(folder, summary, ms)
    (folder / "regression.zip").write_bytes(archive)
    encoded = b64encode(archive).decode("ascii")
    first = summary["first"]
    target = "QNX app" if summary["platform"] == "qnx" else "Host app"
    total, kept = summary["source"]["packets"], len(summary["original_lines"])
    size = f"{total:,} → {kept:,} packets" if total != kept else f"{total:,} packets retained"
    if kept == 1:
        size = f"{total:,} → 1 packet" if total > 1 else "1 packet retained"
    repeat = ("Removing any single packet prevents this exact mismatch." if kept > 1
              else "The error needs just one arrival.")
    if not summary["single_deletion_checked"]:
        repeat = "Search limit reached. A smaller case may exist."
    control = ""
    if summary["control"]:
        outcome = "passed" if summary["control_pass"] else "also failed"
        whole = "passed" if summary["full_pass"] else "failed"
        control = (f"<p>The control {outcome} on the retained input and {whole} on the full capture. "
                   "See validation.html in the original output folder for both tests.</p>")
    where = "Host passed · QNX app failed" if summary["platform"] == "qnx" else "Host test · No target"
    demo = "<p>Synthetic example with a deliberate application fault.</p>" if summary["example"] else ""
    page = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Receiver test · {size}</title><style>{STYLE}</style></head>
<body><header><span>ECG Replay Lab</span>{where}</header>
<main><h1>{size}</h1><p>{repeat}</p>{demo}
<h2>{target} showed {cell(first["displayed"])} instead of {cell(first["expected"])}</h2>
<p>First mismatch at packet {cell(first["sequence"])} on original CSV line {int(first["line"])}.
The replay starts with an empty receiver.</p>
{display_table(folder, summary)}
{control}
<div class="actions"><a download="regression.zip" href="data:application/zip;base64,{encoded}">Save C test and results ↓</a>
<small>The ZIP includes a clean reference receiver, the reduced input and recorded results.
It excludes your C headers and executables. Review packet metadata before sharing.</small></div>
{search_table(summary)}
<details><summary>Verification · SHA-256</summary>
<p>Full input<br><code>{escape(summary["source"]["input_sha256"])}</code></p>
<p>Reduced input<br><code>{escape(summary["reduced_sha256"])}</code></p>
<p>Regression ZIP<br><code>{digest(archive)}</code></p>
<p>The independent display check used an age limit of {escape(ms)} ms.
Packet time is measured in the input clock. It does not measure screen latency.</p>
</details></main></body></html>
"""
    (folder / "isolation.html").write_text(page, encoding="utf-8", newline="\n")
