"""Build the two recorded replay studies for Cloudflare static assets, entirely offline."""

import base64
import hashlib
from html import escape
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from app import public_asset
from tools.build_organ_offline import DEFAULT_HOST, build_host_arg, public_host, render as offline_lab, site_module
from tools.pack_surfaces import add_transport
from tools.build_sensor_workspace import workspace as packet_workspace
from tools.build_watchdog_workspace import workspace as watchdog_workspace

PUBLIC = ROOT / "build" / "judge-site" / "public"
ASSETS = (
    "simulation-home.css", "simulation-trial.css", "delivery.css", "simulation-entry.js", "simulation-view.js", "simulation-data.js", "simulation-pairs.js", "simulation-bench.js", "simulation-ui.js",
    "simulation-plots.js", "simulation-scene.js", "simulation-materials.js", "simulation-vessel.js", "simulation-ipc.js", "simulation-debug.js", "frame-assistant.js", "frame-assistant-ui.js",
    "simulation-trial.js", "wrist-trial.js", "delivery-data.js", "delivery-kit.js", "delivery-view.js", "delivery-chart.js", "delivery-compare.js", "delivery-review.js", "delivery-review-ui.js", "delivery-isolation.js", "delivery-isolation-ui.js",
    "delivery-validation.js", "delivery-validation-example.js", "delivery-validation-ui.js", "delivery-ipc.js", "delivery-ipc-ui.js", "delivery-timing-ui.js",
    "reply-limit.js", "reply-limit-ui.js", "evidence-topics.js", "reply-assistant.js", "reply-assistant-ui.js",
    "organ-circuit.js", "organ-scan.js", "organ-routing.js", "organ-bit.js", "organ-bit-data.js",
              "organ-recovery.js", "organ-recovery-data.js",
              "organ-guest.js", "organ-priority.js", "organ-priority-data.js", "organ-priority-sweep.js", "organ-experiment.js", "organ-trace.js", "organ-inspector.js", "organ-compare.js", "organ-compare-data.js", "organ-compare-plot.js",
              "organ-cache-guest.js", "organ-cache-view.js", "organ-cache-map.js", "organ-order.js", "organ-order-tools.js", "organ-order-c.js", "organ-order-reference.js", "organ-order-case.js", "organ-order-diff.js", "organ-order-patch.js", "organ-order-kit.js", "organ-order-patch-view.js", "organ-order-wrap.js", "organ-order-wrap-c.js", "organ-order-wrap-proof.js", "organ-order-wrap-tools.js", "organ-order-wrap-view.js", "organ-body.js", "organ-body-data.js", "organ-body-tools.js", "organ-body-layers.js", "organ-body-plots.js", "organ-body-image.js", "organ-body-template.js", "organ-sensors.js", "organ-sensor-data.js", "organ-sensor-tools.js", "organ-sensor-policy.js", "organ-sensor-guard.js", "organ-wrist-data.js", "organ-wrist-view.js",
              "organ-flight.js", "organ-watchdog.js", "organ-watchdog-tour.js", "organ-watchdog-plot.js", "organ-watchdog-tools.js", "watchdog-data.js", "watchdog-report.js", "timer-check.js", "organ-monitor.js", "organ-monitor-view.js", "organ-sensor-diagnostics.js", "organ-sensor-trace.js", "organ-sensor-template.js", "organ-sensor-plot.js", "organ-sensor-image.js", "organ-manikin.js", "organ-order-report.js", "organ-order-plots.js", "organ-order-view.js", "organ-keylab.js", "organ-key-timing.js", "organ-key-compare.js", "organ-key-view.js", "organ-reducer-data.js", "organ-reducer.js", "circulation-context.json", "circulation-deep.json", "studio-scene.js",
    "circulation-scene.js", "circulation-raster.js", "circulation-contours.js", "circulation-caps.js",
    "organ-lab.css", "organ-bit.css", "organ-recovery.css", "organ-priority.css", "organ-compare.css", "organ-reducer.css", "organ-cache-view.css", "organ-key-view.css", "organ-order.css", "organ-order-wrap.css", "organ-body.css", "organ-sensors.css", "organ-wrist.css", "organ-watchdog.css", "organ-race.css", "continuity.css", "motion.css", "signal-link.css", "lab-tour.css", "lab-tour.js", "replay-tour.js", "organ-tour.js", "organ-lab.js", "organ-location.js", "organ-panel.js", "organ-lungs.js", "organ-proof.js", "organ-data.js",
    "heart-anatomy.json", "lung-surfaces.bin", "body-atlas.bin", "thorax.bin", "projection.bin", "pulmonary.bin", "heart-light.bin", "studio-light.bin", "forearm.bin", "signal-scan.bin", "lung-atlas.webp", "pump-heart.js", "pump-heart.css",
    "cardiac-scene.js", "section-view.js", "lung-scene.js", "lung-paths.js", "circulation-data.js",
    "native-pair.js", "brain-pair.js", "qnx-circulation-live.json", "qnx-ventilation.json", "qnx-one-bit.json", "qnx-recovery.json", "qnx-priority.json", "qnx-priority-repeat.json", "qnx-cache.json", "qnx-cache-10k.json", "qnx-cache-map.json", "qnx-cache-brain.json", "qnx-order.json", "qnx-order-repeat.json", "qnx-renderers.json", "qnx-frame-diff.json", "qnx-patch.json", "qnx-rollover.json", "qnx-clocks.json", "clock-replay.txt", "sensor-guard.txt", "qnx-sensors.json", "qnx-sensor-tests.json", "qnx-projection.json", "qnx-motion.json", "qnx-signal-links.json", "qnx-wrist-trial.json", "qnx-lung-pairs.json", "qnx-wrist-patch.json", "qnx-delivery.json", "qnx-builds.json", "qnx-isolation.json", "qnx-fix-validation.json", "qnx-receiver-ipc.json", "qnx-continuity.json", "qnx-continuity-repeat.json", "qnx-continuity-traced.json", "qnx-kernel.json", "qnx-continuity-offset.json", "qnx-kernel-offset.json", "qnx-continuity-traced-repeat.json", "qnx-continuity-offset-repeat.json", "qnx-kernel-traced-repeat.json", "qnx-kernel-offset-repeat.json", "qnx-wrist.json", "qnx-watchdog.json", "qnx-sensors-no-sequence.json", "qnx-keylab.json", "qnx-keylab-repeat.json",
    "replay-intro.css", "replay-theatre.css", "replay-dock.css", "replay-scrub.css",
    "replay-intro.js", "signal-scan.js", "organ-assets.js", "organ-arrival.js", "organ-timing.js", "continuity.js", "continuity-film.js", "projection.js", "projection-scan.js", "projection-refresh.js", "motion-data.js", "motion-report.js", "motion-loop.js", "motion-valve.js", "motion-scene.js", "motion-inspector.js", "motion-guide.js", "signal-link-data.js", "signal-link-report.js", "signal-link-view.js", "signal-link-plot.js", "signal-link-pairs.js", "signal-link-proof.js", "motion-copilot.js", "motion-assistant.js", "continuity-refresh.js", "continuity-scan.js", "continuity-scene.js", "continuity-valve.js", "continuity-card.js", "continuity-kernel.js", "continuity-inspector.js", "continuity-debug.js", "continuity-data.js", "continuity-display.js",
              "continuity-tools.js", "continuity-report.js", "organ-race.js", "pulse-race.js", "pulse-debug.js", "organ-race-dev.js", "replay-theatre.js", "replay-dock.js", "replay-scrub.js", "replay-theatre-brain.js",
    "brain-scene.js", "brain-slice-geometry.js", "brain-section-plate.js", "brain-anatomy.json",
    "OrbitControls.js", "three.module.js", "THREE-LICENSE.txt", "app-icon.png",
)


def replace_once(text, old, new):
    """Fail the build if the desktop report contract changes."""
    if text.count(old) != 1:
        raise ValueError(f"Expected one report fragment beginning with {old[:64]!r}")
    return text.replace(old, new, 1)


def cut(text, start, end, replacement=""):
    left = text.index(start)
    return text[:left] + replacement + text[text.index(end, left + len(start)):]


def script_hash(script):
    digest = hashlib.sha256(script.encode("utf-8")).digest()
    return "'sha256-" + base64.b64encode(digest).decode("ascii") + "'"


def judge_chat(script):
    """Specialize the existing replay client for explicit demo or personal billing."""
    script = cut(script, "  // The inspector uses an opaque", "    if (signal?.aborted)",
                 "  async function replayAIRequest(action, payload, apiKey, signal, mode) {\n")
    script = cut(script, "    const study = studyInput ?", '    if (action === "ask") {', """
    const study = document.documentElement.dataset.replayStudy;
    if (!["regression","control"].includes(study) || !["demo","personal"].includes(mode)) {
      throw failure("Choose a study and an AI mode first.");
    }
    const demo = mode === "demo";
    if (Boolean(apiKey) !== (action === "ask" && !demo)) {
      throw failure("Check your AI mode and try again.");
    }
    const headers = {"X-Replay-Mode":mode};
    // Some engines send Origin: null for a POST under the site's no-referrer default.
    // Send the site origin only. Never attach a replay URL, a cookie or query parameters.
    const options = {mode:"same-origin", referrerPolicy:"strict-origin", credentials:"omit",
      redirect:"error", cache:"no-store", headers, signal};
""")
    script = replace_once(script, 'options.headers = {"Content-Type":"application/json"};',
                          'headers["Content-Type"] = "application/json";')
    script = replace_once(script, "history, ...studyInput", "history")
    script = replace_once(script, '    if (!response.ok) {', """    if (!response.ok) {
      if (demo && (response.status === 401 || response.status === 403 || response.status === 429 || response.status >= 500)) {
        throw failure("Demo AI is unavailable. Choose Local AI or My API key.", response.status);
      }""")
    script = replace_once(script, 'typeof result?.configured !== "boolean"', 'result?.configured !== demo')

    script = replace_once(script, '  const api = byId("ask-api");', """  const api = byId("ask-api");
  const personal = byId("ask-personal");
  let mode = "local";""")
    script = replace_once(script, '"status",null,null,request.controller.signal)',
                          '"status",null,null,request.controller.signal,mode)')
    script = replace_once(script, '},secret,request.controller.signal)', '},secret,request.controller.signal,mode)')
    script = cut(script, '      message(result.configured ?', '    } finally {', """      message(result.configured ? "Demo AI is ready." : "Enter your OpenAI API key to start.");
    } catch (error) {
      if (!request.controller.signal.aborted) message(mode === "demo"
        ? "Demo AI is unavailable. Choose Local AI or My API key."
        : "Personal API access is unavailable. Retry or choose Local AI.","error");
""")
    script = cut(script, "  function selectApi(enabled)", "  function addTurn(", """  function selectApi(next) {
    if (next === mode) return;
    cancel();
    clearHistory();
    mode = next;
    active = mode !== "local";
    connection = null;
    key.value = "";
    local.setAttribute("aria-pressed",String(!active));
    api.setAttribute("aria-pressed",String(mode === "demo"));
    personal.setAttribute("aria-pressed",String(mode === "personal"));
    showEngine();
    byId("ask-api-panel").hidden = !active;
    byId("ask-api-disclosure").textContent = mode === "personal"
      ? "Your OpenAI API account is billed. Ask sends your key, question, replay data and up to four prior exchanges through this Cloudflare Worker to OpenAI. Use only on a trusted site. Switching modes clears your key and chat."
      : "Demo AI uses the site operator’s OpenAI credits. Ask sends your question, up to four prior exchanges and replay measurements to OpenAI. The app never switches to your key automatically.";
    localOutput.hidden = active || !byId("ask-answer").textContent;
    input.placeholder = active ? "Ask about the replay or follow up…" : "Why did this sample fail?";
    if (active) return connect();
    refresh();
  }

""")
    script = cut(script, '  local.addEventListener("click"', '  retry.addEventListener("click"', """  local.addEventListener("click", () => selectApi("local"));
  api.addEventListener("click", () => selectApi("demo"));
  personal.addEventListener("click", () => selectApi("personal"));
""")
    return replace_once(script, '    selectApi(false);', '    selectApi("local");')


def studio(route, files):
    page = public_asset(route)[0].decode("utf-8").replace("\r\n", "\n")
    page = replace_once(page, '<a id="ci-job-dashboard" href="/">Dashboard</a>',
                        '<a id="ci-job-dashboard" href="#native-heading">QNX source rows</a>')
    page = replace_once(page, '<span class="brand-context">Developer tools</span>',
                        '<span class="brand-context">Recorded QNX study</span>')
    page = replace_once(page, "</head>", '<link rel="icon" href="/app-icon.png"></head>')

    suffix = "control" if route.endswith("/control") else "example"
    for kind in ("job", "bundle"):
        source = f"/api/origin-window/ci-{kind}-{suffix}"
        body, _, filename = public_asset(source)
        files["downloads/" + filename] = body
        page = replace_once(page, f'href="{source}"', f'href="/downloads/{filename}"')
        if kind == "job":
            page = replace_once(page, ' download>Save offline report', f' download="{filename}">Save offline report')
        else:
            page = replace_once(page, 'download="selected.replay.zip"', f'download="{filename}"')

    page = replace_once(page, 'id="ask-api" aria-pressed="false">API AI</button>',
                        'id="ask-api" aria-pressed="false">Demo AI</button>\n'
                        '        <button type="button" id="ask-personal" aria-pressed="false">My API key</button>')
    page = replace_once(page, '<label for="ask-api-key">OpenAI API key</label>',
                        '<div class="key-heading"><label for="ask-api-key">OpenAI API key</label>'
                        '<a href="https://platform.openai.com/api-keys" target="_blank" rel="noreferrer noopener">Get a key ↗</a></div>')
    page = replace_once(page, 'id="ask-api-key" maxlength=', 'id="ask-api-key" aria-describedby="ask-api-disclosure" maxlength=')
    page = replace_once(page, "</head>", """<style>
#theatre-dock .ask-modes button {flex:1 0 auto;padding-inline:6px;min-height:39px}
#theatre-dock #ask-replay:has(#ask-personal[aria-pressed=true]) :is(.dock-gap,.dock-brief) {display:none}
#theatre-dock #ask-api-disclosure {line-height:1.5}
#theatre-dock .key-heading {display:flex;align-items:center;justify-content:space-between;width:100%;gap:4px}
#theatre-dock .key-heading label {flex-basis:auto}
#theatre-dock .key-heading a {color:var(--mint);font-size:12px;text-underline-offset:3px;white-space:nowrap}
#theatre-dock #ask-api-access input {min-height:36px}
@media (max-width:380px) {
  #theatre-dock .ask-modes button {font-size:12px;padding-inline:3px;min-height:42px}
}
</style></head>""")
    (original,) = re.findall(r"<script>(.*?)</script>", page, flags=re.DOTALL)
    hosted = judge_chat(original)
    page = replace_once(page, original, hosted)
    page = replace_once(page, script_hash(original), script_hash(hosted))
    return page.encode("utf-8")


def credits(files):
    sections = []
    for name in ("BRAIN-CREDITS.txt", "HEART-CREDITS.txt", "LUNG-CREDITS.txt", "THREE-LICENSE.txt"):
        text = escape(files[name].decode("utf-8"))
        sections.append(f'<section><h2><a href="/{name}">{name}</a></h2><pre>{text}</pre></section>')
    return ("""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'">
<link rel="icon" href="/app-icon.png">
<title>Atlas credits and licenses · ECG Replay Lab</title>
<style>
body{background:#101e26;color:#e5eef0;font:16px/1.6 system-ui,"Segoe UI",Arial,sans-serif;margin:auto;max-width:860px;padding:3vw 5vw}
a{color:#93dece;text-underline-offset:.2em}nav{display:flex;flex-wrap:wrap;gap:0 1.5rem}
nav a{display:inline-flex;align-items:center;min-height:44px}nav a:first-child{font-weight:650}
h1,h2{line-height:1.25;overflow-wrap:anywhere}h2{font-size:clamp(1.05rem,4vw,1.3rem)}
section{border-top:1px solid #304953}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}
</style></head><body><nav><a href="/">Back to simulation</a>
<a href="/replay-studio">Regression study</a>
<a href="/replay-studio/control">Passing control</a></nav>
<main><h1>Atlas credits and licenses</h1>""" + "".join(sections) + "</main></body></html>").encode("utf-8")


def build_site(host=DEFAULT_HOST, *, destination=None):
    host = public_host(host)
    public = PUBLIC if destination is None else destination
    files = {name: public_asset("/" + name)[0] for name in ASSETS}
    if host != DEFAULT_HOST:
        for name in ASSETS:
            if name.endswith(".js"):
                script = files[name].decode("utf-8")
                files[name] = site_module(script, host).encode("utf-8")
    add_transport(files)
    organ = public_asset("/organ-lab")[0].decode("utf-8")
    organ = replace_once(organ, '<a href="/">Dashboard</a>', "")
    for name in ("heart", "brain", "lung"):
        filename = name.upper() + "-CREDITS.txt"
        files[filename] = public_asset("/" + name + "-credits")[0]
        organ = replace_once(organ, 'href="/' + name + '-credits"', 'href="/' + filename + '"')
    from tools import build_receiver_example
    build_receiver_example.verify(build_receiver_example.BUNDLE, build_receiver_example.contents())
    for name in ("receiver-ctest.zip", "receiver-zero.zip"):
        files["downloads/" + name] = public_asset("/downloads/" + name)[0]
    watchdog = watchdog_workspace()
    files["downloads/watchdog.zip"] = watchdog
    organ = replace_once(organ, "<head>", '<head><meta name="watchdog-workspace" content="' +
                         hashlib.sha256(watchdog).hexdigest() + '">')
    workspace = packet_workspace()
    files["downloads/packet-debugger.zip"] = workspace
    organ = replace_once(organ, "<head>", '<head><meta name="packet-workspace" content="' +
                         hashlib.sha256(workspace).hexdigest() + '">')
    portable = offline_lab(host)
    files["downloads/organ-replay.html"] = portable
    digest = hashlib.sha256(portable).hexdigest()
    organ = replace_once(organ, '<button id="copy"',
                         f'<button id="portable" data-sha256="{digest}" disabled>Save offline lab</button>'
                         '<button id="copy"')
    organ = replace_once(organ, '<script type="module" src="/organ-lab.js">',
                         '<script type="module" data-flight-entry src="/organ-arrival.js"></script>'
                         '<script type="module" src="/organ-lab.js">')
    files["organ-lab.html"] = organ.encode("utf-8")
    files["brain-credits.html"] = credits(files)
    home = public_asset("/anatomy")[0].decode("utf-8")
    home = replace_once(home, "<head>", '<head>\n<meta name="hosted-replay" content="1">')
    home = replace_once(home, 'href="/anatomy"', 'href="/"')
    home = replace_once(home, "</head>", f'<meta name="simulation-pack" content="{digest}">\n</head>')
    files["index.html"] = files["anatomy.html"] = home.encode("utf-8")
    files["replay-studio.html"] = studio("/replay-studio", files)
    files["replay-studio/control.html"] = studio("/replay-studio/control", files)
    for relative, data in files.items():
        path = public / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return public


def main():
    host = build_host_arg(__doc__)
    print(f"Judge site ready in {build_site(host)} for https://{host}")


if __name__ == "__main__":
    main()
