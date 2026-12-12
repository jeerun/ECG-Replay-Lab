"""Render a verified replay job as one offline, independently shareable HTML file."""

import base64
import hashlib
from html import escape
import json
import math
from pathlib import Path
from string import Template
from xml.etree import ElementTree as ET

from window_target import decimal_units


def _rows(detail):
    """Use the exact evidence recorded in JUnit, including shared TRANSIT1 baseline lines."""
    lines = detail.splitlines()[2:]
    result = []
    for location, raw in zip(lines[::2], lines[1::2]):
        label, tail = location.split(", PID ", 1)
        pid, address = tail.split(", ", 1)
        path, line = address.rsplit(":", 1)
        choice, role, preset = label.split()
        result.append({
            "worker": f"{'Previous' if choice == 'previous' else 'New'} · {preset.strip('()').capitalize()}",
            "role": f"{role.capitalize()} airway",
            "pid": pid, "line": line, "path": path, "raw": raw,
        })
    return result


def review_points(suite, comparison):
    tests = {test.attrib["name"]: test for test in suite.findall("testcase")}
    points = []
    for index, sample in enumerate(comparison["samples"]):
        if not sample.in_band:
            continue
        ms = index * comparison["sample_ms"]
        budget = tests[f"budget@{ms}ms"]
        relative = tests[f"no_worse@{ms}ms"]
        detail = budget.find("failure")
        if detail is None:
            detail = budget.find("system-out")
        points.append({
            "ms": ms, "previous": abs(sample.previous), "new": abs(sample.following),
            "budgetPass": budget.find("failure") is None, "relativePass": relative.find("failure") is None,
            "sources": _rows(detail.text),
        })
    return points


def _result(passed, element_id):
    state = "good" if passed else "bad"
    return f'<b class="status {state}" id="{element_id}">{"PASS" if passed else "FAIL"}</b>'


def _native_rows(sources):
    parts = []
    for source in sources:
        tokens = source["raw"].split(" ")
        raw = " ".join(escape(value) if i != 4 else f"<mark>{escape(value)}</mark>" for i, value in enumerate(tokens))
        parts.append(
            '<tr class="native-row"><th scope="row">'
            f'<span class="source-label">{escape(source["worker"])}</span><small>{escape(source["role"])}</small></th>'
            f'<td class="source-location" title="{escape(source["path"], quote=True)}">'
            f'<span>PID {escape(source["pid"])}</span> · line {escape(source["line"])}</td>'
            f'<td><code class="native-stdout">{raw}</code></td></tr>'
        )
    return "".join(parts)


def _plot(points, limit, selected_index):
    high = max(1, limit, *(max(point["previous"], point["new"]) for point in points))
    unit = 10 ** math.floor(math.log10(high))
    top = math.ceil(high / unit) * unit
    def ordinate(value):
        return 116 - 104 * value / top

    def abscissa(index):
        return 1000 * (index + 0.5) / len(points)

    def coordinates(field):
        return " ".join(f'{abscissa(i):.3f},{ordinate(row[field]):.3f}' for i, row in enumerate(points))

    x = abscissa(selected_index)
    point = points[selected_index]
    budget_y = ordinate(limit)
    svg = f"""<svg viewBox="0 0 1000 128" preserveAspectRatio="none" aria-hidden="true">
      <line class="budget-line" x1="0" x2="1000" y1="{budget_y:.3f}" y2="{budget_y:.3f}"/>
      <polyline class="previous-line" points="{coordinates("previous")}"/>
      <polyline class="new-line" points="{coordinates("new")}"/>
      <line id="plot-cursor" class="cursor-line" x1="{x:.3f}" x2="{x:.3f}" y1="0" y2="128"/>
    </svg>"""
    # Markers stay circular at all aspect ratios and for a single-sample band.
    dots = "".join(f'<i id="dot-{key}" class="dot {key}" style="left:{x/10:.5f}%;top:{ordinate(point[key])*100/128:.5f}%"></i>'
                   for key in ("previous", "new"))
    return svg + dots, top


def _lane(points, field):
    return "".join(f'<i class="{"pass" if p[field] else "fail"}"></i>' for p in points)


def _repeat_description(repeat):
    if repeat is None:
        return '<strong id="repeat-status">Not requested</strong><small>No repeat supplied</small>'
    matched = repeat["compared_values"] - repeat["differing_values"]
    return (f'{_result(repeat["passed"], "repeat-status")}<small>{matched:,}/{repeat["compared_values"]:,} values matched'
            f' · {repeat["distinct_count"]}/{repeat["stream_count"]} distinct receipts</small>')


def render_review(saved, comparison, junit_bytes, selected_check, bundle_bytes, repeat=None):
    """Build the download and the readout explorer from already verified CI products."""
    suite = ET.fromstring(junit_bytes)
    props = {p.attrib["name"]: p.attrib["value"] for p in suite.findall("properties/property")}
    points = review_points(suite, comparison)
    limit = saved["view"]["budget_ticks"]
    failures = int(suite.attrib["failures"])
    total = int(suite.attrib["tests"])
    picked = int(selected_check.split("@")[1].removesuffix("ms"))
    selected = next(i for i, p in enumerate(points) if p["ms"] == picked)
    first = next((i for i, p in enumerate(points) if not (p["budgetPass"] and p["relativePass"])), None)
    worst = None
    largest_excess = 0
    for index, point in enumerate(points):
        excess = max(point["new"] - limit, point["new"] - point["previous"])
        if excess > largest_excess:
            largest_excess, worst = excess, index
    current = points[selected]
    plot, top = _plot(points, limit, selected)

    def axis_label(ticks):
        return f"{ticks / 100_000_000:.9f}".rstrip("0").rstrip(".") or "0"

    data = {"points": points, "selected": selected, "first": first, "worst": worst, "top": top, "limit": limit}
    data["repeat"] = {key: repeat[key] for key in (
        "passed", "compared_values", "differing_values", "distinct_count", "stream_count"
    )} if repeat is not None else None
    safe_json = json.dumps(data, separators=(",", ":"), ensure_ascii=True).replace("&", "\\u0026").replace("<", "\\u003c").replace(">", "\\u003e")
    web = Path(__file__).resolve().parent / "web"
    scripts = [web.joinpath(name).read_text(encoding="utf-8")
               for name in ("replay-question-model.js", "replay-api-transport.js",
                            "replay-api-chat.js", "replay-question-view.js")]
    # A failed local index must leave the independent API chat usable.
    scripts[0] = "try {\n" + scripts[0] + "\n} catch { globalThis.ReplayQuestionModel = null; }"
    script = "\n".join([*scripts, SCRIPT])
    integrity = base64.b64encode(hashlib.sha256(script.encode("utf-8")).digest()).decode()
    meta = saved["view"]
    html = DOCUMENT.substitute(
        logo=(web / "replay-mark.svg").read_text(encoding="utf-8").strip(),
        css=STYLE, script=script, integrity=integrity, data=safe_json,
        job=_result(not failures and (repeat is None or repeat["passed"]), "job-verdict"),
        gate_desc="Policy checks and independent repeat" if repeat is not None else "Policy checks",
        failed=failures, total=total, points=len(points), repeat=_repeat_description(repeat),
        selected_check=escape(selected_check), ms=current["ms"], time_sec=f'{current["ms"]/1000:.2f}',
        target=f'{meta["at_ms"]/1000:.2f}', margin=meta["margin_ms"], step=comparison["sample_ms"],
        airway=escape(meta["preset"].capitalize()), side=escape(saved["side"].capitalize()),
        start=f'{points[0]["ms"]/1000:.2f}', end=f'{points[-1]["ms"]/1000:.2f}', start_ms=points[0]["ms"], end_ms=points[-1]["ms"],
        guest=escape(", ".join(dict.fromkeys(case["receipt"]["guest_system"] for case in saved["next"]["cases"]))),
        old_input=escape(props["previous_input"]), new_input=escape(props["next_input"]),
        plot=plot, top=axis_label(top), half=axis_label(top / 2),
        budget_lane=_lane(points, "budgetPass"), worse_lane=_lane(points, "relativePass"),
        marker=f'{(selected+.5)*100/len(points):.5f}', raw=_native_rows(current["sources"]),
        budget_status=_result(current["budgetPass"], "budget-status"), relative_status=_result(current["relativePass"], "no-worse-status"),
        budget_op="≤" if current["budgetPass"] else ">", relative_op="≤" if current["relativePass"] else ">",
        new=decimal_units(current["new"]), previous=decimal_units(current["previous"]), limit=decimal_units(limit),
        first_disabled="disabled" if first is None else "", worst_disabled="disabled" if worst is None else "",
        bundle=base64.b64encode(bundle_bytes).decode("ascii"),
    )
    return html.encode("utf-8")


DOCUMENT = Template("""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-$integrity'; base-uri 'none'; form-action 'none'">
<title>Paired replay CI report · ECG Replay Lab</title>
<style>$css</style>
</head>
<body>
<header class="brand-bar"><div class="wrap brand">
  <span class="brand-name"><span class="brand-logo" aria-hidden="true">$logo</span><span>ECG Replay <b>Lab</b></span></span>
  <span class="brand-context">Developer tools</span><!--ci-job-workbench-->
</div></header>
<main class="wrap">
  <header class="title">
    <div><h1>Paired replay CI report</h1><p>$side lung <span> / </span> $airway airway <span> / </span> Target $target s ± $margin ms <span> / </span> New capture on $guest</p></div>
    <a id="download-replay" class="download" download="selected.replay.zip" href="data:application/zip;base64,$bundle"><span aria-hidden="true">↓</span> Download pinned replay</a>
  </header>
  <section class="metrics" id="job-summary" tabindex="-1" aria-label="CI job summary">
    <div><h2>Job verdict</h2>$job<small>$gate_desc</small></div>
    <div><h2>Failed assertions</h2><strong>$failed <em>/ $total</em></strong><small>$points readouts · 2 checks each</small></div>
    <div><h2>Pinned check</h2><strong class="check-name" id="review-selected-check">$selected_check</strong><small>Saved in selected.replay.zip</small></div>
    <div id="repeat-metric" tabindex="-1"><h2>Independent repeat</h2>$repeat</div>
  </section>
  <div class="review-grid">
    <section class="panel review">
      <header class="section-head"><h2>Required band</h2><span>$step ms per sample</span></header>
      <div class="chart-head"><span>Absolute airway gap <small>(U)</small></span>
        <ul class="legend"><li class="ref">Previous</li><li class="candidate">New</li><li class="limit">Budget</li></ul>
      </div>
      <div id="review-track" class="chart" role="slider" tabindex="0" aria-label="Inspect a replay sample" aria-valuemin="$start_ms" aria-valuemax="$end_ms" aria-valuenow="$ms" aria-valuetext="$ms milliseconds" aria-describedby="track-help">
        <div class="y-scale" aria-hidden="true"><span>$top</span><span>$half</span><span>0</span></div>
        <div class="plot" id="plot">$plot</div>
        <div class="lane-label">Budget</div><div class="lane" aria-hidden="true">$budget_lane</div>
        <div class="lane-label">No worse</div><div class="lane" aria-hidden="true">$worse_lane</div>
        <span class="axis-unit">Time (s)</span><div class="x-axis"><span>$start</span><span>$end</span></div>
        <div class="lane-cursor" aria-hidden="true"><i id="lane-cursor" style="left:$marker%"></i></div>
      </div>
      <div class="scan-footer"><button type="button" id="first-failure" $first_disabled>First failure</button><button type="button" id="worst-regression" $worst_disabled>Worst failure</button>
      <span class="keys" id="track-help">← → step one sample</span></div>
    </section>
    <section class="panel current" aria-labelledby="sample-heading">
      <header class="section-head"><h2 id="sample-heading">Inspected sample</h2><output id="review-time" aria-live="polite">$ms ms</output></header>
      <div class="assertion"><div><h3>Budget</h3>$budget_status</div><p>New absolute gap within the budget</p><code id="budget-comparison">$new $budget_op $limit U</code></div>
      <div class="assertion"><div><h3>No worse</h3>$relative_status</div><p>New absolute gap within the previous gap</p><code id="relative-comparison">$new $relative_op $previous U</code></div>
      <div class="intervals"><small>Input omission</small><span>Previous <b>$old_input</b></span><span>New <b>$new_input</b></span></div>
    </section>
  </div>
  <section id="ask-replay" class="panel ask" aria-labelledby="ask-title" hidden>
    <header class="section-head ask-head">
      <h2 id="ask-title">Ask this replay</h2>
      <div class="ask-modes" role="group" aria-label="Answer mode">
        <button type="button" id="ask-local" aria-pressed="true">Local AI</button>
        <button type="button" id="ask-api" aria-pressed="false">API AI</button>
      </div>
      <span id="ask-engine">Offline · intent classifier</span>
    </header>
    <div id="ask-api-panel" hidden>
      <div class="api-info">
        <p id="ask-api-disclosure">Ask sends your question, up to four prior exchanges and replay measurements through this host to OpenAI. The host pays when its key is configured. Entering your own key uses your API billing. Switching to Local AI clears your key and chat.</p>
        <button type="button" id="ask-api-new" hidden>New chat</button>
      </div>
      <div id="ask-api-access" hidden>
        <label for="ask-api-key">OpenAI API key</label>
        <input type="password" id="ask-api-key" maxlength="512" placeholder="Key for this page only" autocomplete="off" autocapitalize="none" spellcheck="false">
        <button type="button" id="ask-api-clear-key">Clear key</button>
      </div>
      <div id="ask-api-history" role="log" aria-label="API AI chat" aria-live="polite" tabindex="0" hidden></div>
      <div class="api-progress">
        <p id="ask-api-status" role="status"></p>
        <button type="button" id="ask-api-retry" hidden>Retry connection</button>
        <button type="button" id="ask-api-stop" hidden>Stop</button>
      </div>
    </div>
    <form id="ask-form" class="ask-form">
      <label for="replay-question">Question about this job</label>
      <div class="ask-input"><input id="replay-question" type="text" required maxlength="300" autocomplete="off" placeholder="Why did this sample fail?"><button id="ask-submit" type="submit">Ask</button></div>
      <div class="ask-examples" aria-label="Suggested questions">
        <button type="button" data-question-intent="sample">Explain this sample</button>
        <button type="button" data-question-intent="worst">Where is the largest regression?</button>
        <button type="button" data-question-intent="repeat">Did the repeat match?</button>
      </div>
    </form>
    <div id="ask-response" class="ask-response" hidden>
      <strong class="ask-byline">Local AI</strong>
      <div id="ask-answer" role="status" aria-live="polite" aria-atomic="true"></div>
      <div id="ask-citations" class="ask-citations"></div>
    </div>
  </section>
  <section class="panel native" aria-labelledby="native-heading"><header class="section-head"><h2 id="native-heading" tabindex="-1">Native stdout</h2><span>Highlighted · retained cerebral tracer (U)</span></header>
    <table><thead><tr><th scope="col">Worker</th><th scope="col">Source</th><th scope="col">Measurement row</th></tr></thead><tbody id="review-native">$raw</tbody></table>
  </section>
</main>
<script type="application/json" id="review-data">$data</script>
<script>$script</script>
</body></html>
""")

STYLE = """
:root{color-scheme:dark;--bg:#0c171d;--surface:#111f27;--rule:#30434c;--text:#e8f0f2;--muted:#aac0c7;--mint:#79d4be;--coral:#ffa489;--ice:#80a5db;--amber:#e6bf80;--mono:ui-monospace,Consolas,'Liberation Mono',monospace;font:15px/1.4 'Segoe UI',Arial,sans-serif}
*{box-sizing:border-box}
body{margin:0;color:var(--text);background:var(--bg)}
.wrap{width:100%;max-width:1512px;margin:0 auto;padding-inline:clamp(12px,3vw,48px)}
.brand-bar{background:#14242d;border-bottom:1px solid var(--rule)}
.brand{min-height:49px;display:flex;align-items:center;gap:17px;flex-wrap:wrap;padding-block:8px}
.brand-name{display:inline-flex;align-items:center;gap:9px;font-size:17px;line-height:1.1;font-weight:700;letter-spacing:-.5px;white-space:nowrap}
.brand-name b{font-weight:inherit;color:#64f0d6}
.brand-logo svg{display:block;width:34px;height:34px}
.brand-logo rect{display:none}
@media(max-width:540px){.brand-name{gap:6px;font-size:15px}.brand-logo svg{width:27px;height:27px}}
.brand-context{color:#b3c6cc;font-size:12px;border-left:1px solid #4c616a;padding-left:17px}
.brand-bar a{margin-left:auto;color:var(--mint);font-size:13px;text-underline-offset:3px}
.title{display:flex;align-items:center;justify-content:space-between;gap:16px;padding-block:27px 21px}
h1,h2,h3,p{margin:0}
h1{font-size:clamp(26px,3vw,43px);font-weight:580;line-height:1.09;letter-spacing:-.055em}
.title p{margin-top:8px;color:var(--muted);font-size:14px}.title p span{color:#63818a;padding-inline:5px}
button,.download{font:600 12px/1.3 'Segoe UI',Arial,sans-serif;padding:8px 12px;border-radius:4px;white-space:nowrap;cursor:pointer}
.download{display:flex;align-items:center;gap:8px;text-decoration:none;color:#112825;background:#9cdecb;border:1px solid #b5efdf;padding:11px 15px}.download:hover{background:#b8eddf}.download span{font-size:16px;line-height:1}
button{background:#1a2c36;color:#d5e4e8;border:1px solid #465d67}button:hover:enabled{background:#233b47}button:disabled{color:#92a3ab;opacity:.55;cursor:default}
:focus-visible{outline:2px solid #9ce7d3;outline-offset:3px}
.metrics{display:grid;grid-template-columns:1fr 1fr 1.3fr 1.15fr;background:#172932;border:1px solid var(--rule);border-radius:5px;margin-bottom:17px}
.metrics>div{min-width:0;padding:14px 18px;border-right:1px solid var(--rule)}.metrics>div:last-child{border:0}
.metrics h2,.intervals>small{font:600 10px/1.2 'Segoe UI',Arial,sans-serif;text-transform:uppercase;letter-spacing:.12em;color:var(--muted)}
.metrics strong{display:block;margin:6px 0 2px;font:550 21px/1.2 var(--mono);letter-spacing:-.045em}
.metrics strong.check-name{font-size:clamp(14px,1.5vw,21px);overflow-wrap:anywhere}
.metrics strong em{color:#9aafb6;font:normal 16px var(--mono)}
.metrics small{display:block;color:var(--muted);font-size:12px;margin-top:3px;overflow-wrap:anywhere}
.status{display:inline-flex;align-items:center;gap:6px;font:650 11px/1.25 var(--mono);letter-spacing:.04em;color:var(--mint)}
.status:before{content:'';width:7px;height:7px;background:currentColor;border-radius:50%}
.status.bad{color:var(--coral)}.status.bad:before{border-radius:1px;transform:rotate(45deg)}
.metrics .status{font-size:20px;margin:6px 0 2px}
.review-grid{display:grid;grid-template-columns:minmax(0,1.85fr) minmax(280px,1fr);gap:14px}
.panel{background:var(--surface);border:1px solid var(--rule);border-radius:5px;min-width:0;overflow:hidden}
.section-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px;background:#182a33;border-bottom:1px solid var(--rule)}
.section-head h2{font-size:17px;font-weight:600;letter-spacing:-.025em}
.section-head span,.section-head output{color:var(--muted);font:11px/1.35 var(--mono)}
.section-head output{font-size:14px;color:#e7f4f3}
.chart-head{display:flex;justify-content:space-between;align-items:center;gap:6px 14px;flex-wrap:wrap;margin:14px 16px 8px;font-size:12px}
.chart-head small{font:11px var(--mono);color:var(--muted)}
.legend{display:flex;gap:11px;align-items:center;margin:0;padding:0;list-style:none;color:var(--muted);font-size:11px}
.legend li{display:flex;gap:5px;align-items:center}
.legend li:before{content:'';width:14px;border-top:2px solid var(--ice)}
.legend .candidate:before{border-color:var(--mint)}.legend .limit:before{border-color:var(--amber);border-style:dashed;border-width:1px 0 0}
.chart{position:relative;display:grid;grid-template-columns:62px minmax(0,1fr);grid-template-rows:121px 13px 13px 14px;align-items:stretch;gap:5px 6px;margin:0 16px;touch-action:pan-y;cursor:crosshair;border-radius:2px;user-select:none}
.plot{position:relative;min-width:0;border:1px solid #30464f;border-radius:2px;background:repeating-linear-gradient(0deg,transparent 0 24%,#2c414a 24.5% 25%),repeating-linear-gradient(90deg,transparent 0 9.8%,#23373f 9.85% 10%),#0c1a21}
.plot svg{display:block;width:100%;height:100%}
.plot polyline,.plot line{fill:none;vector-effect:non-scaling-stroke}
.previous-line{stroke:var(--ice);stroke-width:1.8}.new-line{stroke:var(--mint);stroke-width:2.2}
.budget-line{stroke:var(--amber);stroke-width:1;stroke-dasharray:5 4}
.cursor-line{stroke:#e6f2ef;stroke-width:1;stroke-dasharray:3 3}
.dot{position:absolute;width:7px;height:7px;border:1.5px solid var(--bg);border-radius:50%;transform:translate(-50%,-50%);pointer-events:none}
.dot.previous{background:var(--ice)}.dot.new{background:var(--mint)}
.y-scale{display:flex;flex-direction:column;justify-content:space-between;align-items:flex-end;padding:5px 0 4px;font:10px var(--mono);color:var(--muted)}
.lane-label,.axis-unit{font-size:10px;align-self:center;color:var(--muted);text-align:right}
.lane{display:flex;gap:1px;height:100%;min-width:0}.lane i{flex:1;min-width:0;border-radius:1px}
.lane .pass{background:#528f80}.lane .fail{background:repeating-linear-gradient(135deg,#dc9279 0 3px,#bd7c66 3px 5px)}
.x-axis{display:flex;justify-content:space-between;font:10px var(--mono);color:var(--muted);padding-top:1px}
.lane-cursor{position:absolute;left:68px;right:0;top:124px;bottom:17px;pointer-events:none}
.lane-cursor i{position:absolute;top:0;bottom:0;border-left:1px solid #fff;box-shadow:0 0 0 1px #0c171d}
.lane-cursor i:before{content:'';position:absolute;left:-3px;top:-2px;border:3px solid transparent;border-top-color:white}
.scan-footer{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin:12px 16px 14px}
.keys{font-size:11px;color:var(--muted);margin-left:auto}
.assertion{padding:12px 16px;border-bottom:1px solid var(--rule)}
.assertion>div{display:flex;justify-content:space-between;gap:5px;align-items:center}.assertion h3{font-size:14px;font-weight:600}
.assertion p{font-size:12px;color:var(--muted);margin:2px 0 6px}.assertion code{font:13px/1.4 var(--mono);color:#e3efef}
.intervals{display:grid;grid-template-columns:1fr 1fr;gap:4px 8px;padding:12px 16px;color:var(--muted);font-size:11px}
.intervals small{grid-column:1/-1}.intervals b{font:11px var(--mono);color:var(--text)}
.ask{margin-top:14px;scroll-margin-top:10px}
.ask [hidden]{display:none!important}
.ask-head{justify-content:flex-start;flex-wrap:wrap;gap:8px 16px;padding-block:10px}
.ask-modes{display:flex;gap:0}
.ask-modes button{border-radius:0;background:#102029;color:#afc4ca;padding:7px 13px;font-size:12px}
.ask-modes button:first-child{border-radius:4px 0 0 4px}
.ask-modes button:last-child{border-radius:0 4px 4px 0;margin-left:-1px}
.ask-modes button[aria-pressed=true]{background:#a2dfcf;border-color:#a2dfcf;color:#102b2d;z-index:1}
.ask-modes button[aria-pressed=true]:hover{background:#b6ecdd}
#ask-engine{margin-inline-start:auto;min-width:0;overflow-wrap:anywhere}
.ask-byline{display:block;color:var(--mint);font-size:12px;margin-bottom:4px}
#ask-api-panel{background:#0e1b23;border-bottom:1px solid var(--rule)}
.api-info,.api-progress,#ask-api-access{display:flex;align-items:center;gap:8px 14px;flex-wrap:wrap;padding:10px 16px}
.api-info{color:var(--muted);font-size:12px;line-height:1.5}
.api-info p,.api-progress p{flex:1 1 15em;overflow-wrap:anywhere}
#ask-api-panel button{padding:5px 9px;font-size:12px}
#ask-api-access{padding-block:0;font-size:12px}
#ask-api-key{flex:1 1 14em;max-width:435px;min-width:0;padding:7px 10px;border:1px solid #48636f;border-radius:3px;background:#142733;color:var(--text);font:14px var(--mono)}
#ask-api-key::placeholder{font:13px 'Segoe UI',Arial,sans-serif;color:#a5b8c1}
#ask-api-status{font-size:12px;color:var(--mint)}
#ask-api-status[data-state=error]{color:var(--coral)}
#ask-api-status[data-state=loading]{color:var(--amber)}
#ask-api-history{max-height:min(415px,55vh);overflow-y:auto;overscroll-behavior:contain;padding:0 16px;background:#102029}
#ask-api-history article{padding:14px 0;border-top:1px solid var(--rule);font-size:14px;line-height:1.5;overflow-wrap:anywhere}
.api-question{background:#203745;padding:7px 12px;border-radius:9px 9px 2px 9px;margin:0 0 8px auto;width:fit-content;max-width:min(85%,80ch)}
.api-answer{max-width:74ch;white-space:pre-wrap;line-height:1.6;font-variant-numeric:tabular-nums}
.ask-form{display:grid;grid-template-columns:minmax(220px,1.2fr) minmax(220px,1fr);gap:6px 20px;align-items:center;padding:12px 16px}
.ask-form label{grid-column:1/-1;font-size:12px;color:var(--text)}
.ask-form label span{margin-inline-start:6px;color:var(--muted)}
.ask-input{display:flex;gap:6px;min-width:0}
.ask-input input{min-width:0;flex:1;background:#0d1921;border:1px solid #49626e;border-radius:3px;padding:9px 11px;color:var(--text);font:inherit;font-size:14px}
.ask-input input::placeholder{color:#a5b8c1}
.ask-input input:focus-visible{outline:2px solid var(--mint);outline-offset:1px}
#ask-submit{background:#9cdecb;color:#112825;border:1px solid #b5efdf;min-width:54px}
.ask-examples,.ask-citations{display:flex;align-items:center;gap:5px;flex-wrap:wrap}
.ask-examples button,.ask-citations button{padding:5px 8px;font-weight:500;white-space:normal;text-align:start}
.ask-examples button{background:transparent}
.ask-response{padding:12px 16px 13px;background:#11262b;border-top:1px solid var(--rule)}
#ask-answer{max-width:74ch;font-size:14px;line-height:1.6;font-variant-numeric:tabular-nums}
#ask-answer p+p{margin-top:3px}
.ask-citations:not(:empty){margin-top:9px}
.ask-citations button{color:var(--mint);border-color:#476b65;background:#152a2f}
#job-summary:focus,#repeat-metric:focus,#native-heading:focus{outline:2px solid var(--mint);outline-offset:-2px}
@media(max-width:860px){.ask-form{grid-template-columns:1fr;row-gap:8px}}
@media(max-width:540px){.ask-form,.ask-response{padding:10px 12px}}
@media(max-width:540px){
  .ask-head,.api-info,.api-progress,#ask-api-access{padding-inline:10px}
  .ask-head{gap:6px 10px}.ask-modes button{padding:7px 10px}
  #ask-engine{width:100%;margin:0}
  #ask-api-history{padding-inline:10px}.api-question{max-width:95%}
}
@media print{.ask-form,.ask-citations,.ask-modes,#ask-api-panel{display:none}.ask:not(:has(#ask-response:not([hidden]) p)){display:none}}
.native{margin:14px 0 30px}.native .section-head{flex-wrap:wrap}
table{width:100%;border-spacing:0;text-align:left}
thead th{color:var(--muted);font:500 10px/1.3 'Segoe UI',Arial,sans-serif;letter-spacing:.08em;text-transform:uppercase;background:#13242b;padding:8px 14px}
tbody th,tbody td{border-top:1px solid #2c414a;padding:8px 14px;line-height:1.3}
.source-label{font-weight:600;font-size:12px;display:block}.native-row small{font-size:10px;font-weight:400;color:var(--muted);display:block;margin-top:2px}
.source-location{white-space:nowrap;font:11px var(--mono);color:var(--muted)}
.native-stdout{font:clamp(10px,.87vw,13px)/1.7 var(--mono);color:#d9e6e8;overflow-wrap:anywhere;white-space:pre-wrap}
mark{background:#294b43;color:#b9f3d9;border-radius:2px}
@media(max-width:1050px){.review-grid{grid-template-columns:minmax(0,1.5fr) minmax(245px,1fr)}.source-location{white-space:normal}.source-location span{white-space:nowrap}}
@media(max-width:760px){.metrics{grid-template-columns:1fr 1fr}.metrics>div:nth-child(2){border-right:0}.metrics>div:nth-child(-n+2){border-bottom:1px solid var(--rule)}.review-grid{grid-template-columns:1fr}.assertion{padding:9px 14px}.keys{font-size:10px}.native table,.native tbody{display:block}.native thead{display:none}.native-row{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;padding:9px 13px;border-top:1px solid var(--rule);gap:3px 6px}.native-row td,.native-row th{padding:0;border:0}.native-row td:last-child{grid-column:1/-1}.native-row small{display:inline;margin-left:6px}.source-label{display:inline}}
@media(max-width:540px){.title{align-items:start;flex-direction:column;padding-block:19px 15px}.title p{font-size:12px}.brand{min-height:43px}.metrics>div{padding:11px}.section-head{padding:10px 12px}.section-head h2{font-size:15px}.section-head span{font-size:10px}.chart-head{margin-inline:11px}.chart{margin-inline:11px;grid-template-columns:48px minmax(0,1fr)}.lane-cursor{left:54px}.scan-footer{margin-inline:11px}.keys{width:100%;margin-left:0}.source-location{font-size:10px}.native-stdout{font-size:11px}.native-row th small{display:block;margin:2px 0 0}}
@media print{.download,.scan-footer,button,.brand-context{display:none}body{-webkit-print-color-adjust:exact;print-color-adjust:exact}.wrap{padding-inline:0}.native{break-inside:avoid}}
"""

SCRIPT = r"""
"use strict";
(() => {
  const byId = id => document.getElementById(id);
  const model = JSON.parse(byId("review-data").textContent);
  const {points, top, limit} = model;
  const track = byId("review-track");
  let selected = model.selected;

  function units(ticks) {
    return Math.floor(ticks / 100000000) + "." + String(ticks % 100000000).padStart(8, "0");
  }

  function verdict(id, pass) {
    const badge = byId(id);
    badge.textContent = pass ? "PASS" : "FAIL";
    badge.className = "status " + (pass ? "good" : "bad");
  }

  function showSource(row, source) {
    row.querySelector(".source-label").textContent = source.worker;
    row.querySelector("small").textContent = source.role;
    const address = row.querySelector(".source-location");
    const pid = document.createElement("span");
    pid.textContent = "PID " + source.pid;
    address.title = source.path;
    address.replaceChildren(pid, document.createTextNode(" · line " + source.line));

    const raw = row.querySelector(".native-stdout");
    const parts = source.raw.match(/^((?:\S+\s+){4})(\S+)(.*)$/);
    if (parts) {
      const value = document.createElement("mark");
      value.textContent = parts[2];
      raw.replaceChildren(document.createTextNode(parts[1]), value, document.createTextNode(parts[3]));
    } else {
      raw.textContent = source.raw;
    }
  }

  function inspect(index) {
    const next = Math.max(0, Math.min(points.length - 1, index));
    if (next === selected) return;
    selected = next;
    const point = points[selected];
    const across = (selected + 0.5) / points.length;
    byId("review-time").textContent = point.ms + " ms";
    track.setAttribute("aria-valuenow", point.ms);
    track.setAttribute("aria-valuetext", point.ms + " milliseconds");
    for (const end of ["x1", "x2"]) byId("plot-cursor").setAttribute(end, across * 1000);
    for (const field of ["previous", "new"]) {
      const marker = byId("dot-" + field);
      marker.style.left = (across * 100) + "%";
      marker.style.top = ((116 - 104 * point[field] / top) * 100 / 128) + "%";
    }
    byId("lane-cursor").style.left = (across * 100) + "%";
    verdict("budget-status", point.budgetPass);
    verdict("no-worse-status", point.relativePass);
    byId("budget-comparison").textContent = units(point.new) + (point.budgetPass ? " ≤ " : " > ") + units(limit) + " U";
    byId("relative-comparison").textContent = units(point.new) + (point.relativePass ? " ≤ " : " > ") + units(point.previous) + " U";
    point.sources.forEach((source, i) => showSource(byId("review-native").rows[i], source));
    document.dispatchEvent(new CustomEvent("replay:cursor", {detail:{ms:point.ms}}));
  }

  document.addEventListener("replay:seek", event => {
    const index = points.findIndex(point => point.ms === event.detail?.ms);
    if (index >= 0) inspect(index);
  });
  track.addEventListener("keydown", event => {
    const next = {ArrowRight:selected + 1, ArrowUp:selected + 1, ArrowLeft:selected - 1,
                  ArrowDown:selected - 1, Home:0, End:points.length - 1};
    if (!Object.hasOwn(next, event.key)) return;
    event.preventDefault();
    inspect(next[event.key]);
  });
  function inspectPointer(event) {
    const rect = byId("plot").getBoundingClientRect();
    if (rect.width) inspect(Math.floor((event.clientX - rect.left) * points.length / rect.width));
  }
  track.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0) return;
    track.focus({preventScroll:true});
    track.setPointerCapture(event.pointerId);
    inspectPointer(event);
  });
  track.addEventListener("pointermove", event => {
    if (track.hasPointerCapture(event.pointerId) && event.buttons === 1) inspectPointer(event);
  });
  if (model.first !== null) byId("first-failure").addEventListener("click", () => inspect(model.first));
  if (model.worst !== null) byId("worst-regression").addEventListener("click", () => inspect(model.worst));

  const initialMs = document.documentElement.dataset.inspectMs;
  if (initialMs !== undefined && /^(0|[1-9][0-9]*)$/.test(initialMs)) {
    const index = points.findIndex(point => String(point.ms) === initialMs);
    if (index >= 0) inspect(index);
  }
  mountReplayQuestions({model, cursor:() => selected, inspect, units});
})();
"""

