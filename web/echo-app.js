import {createEchoView} from "./echo-view.js";
import {inspectEchoRun} from "./echo-data.js";
import {createEchoImager, DEFAULT_BEAM, ECHO_HALF_ANGLE} from "./echo-imaging.js";
import {makeEchoCine} from "./echo-dicom.js";
import {loadSampleUrl} from "./studio-load-link.js";
import {DEFAULT_BREAKPOINT_RULE} from "./studio-breakpoint-data.js";

const root = document.querySelector("#echo-app");
const savedSchema = "ecg-virtual-echo/v1";
const eventKeys = {"aortic-open":"aorticOpen", "peak-outflow":"peakOutflow", "mitral-filling":"peakFilling"};
const query = new URLSearchParams(location.search);
const archives = new Map(), activeSources = new Map();
let archive, study, liveConfigured = false, busy = true, playing = false, animation = 0;
const origins = new WeakMap();
let beat = 4, index = 0, angle = DEFAULT_BEAM, color = true, speed = .5;
const ui = createEchoView(root, {
  onBeat: n => changeView(() => { beat = n; }),
  onSeek: n => changeView(() => { index = n; }),
  onAngle: n => changeView(() => { angle = n; }),
  onColor: value => changeView(() => { color = value; }),
  onSpeed: value => {
    if (!study || busy) return;
    const replay = playing;
    changeView(() => { speed = value; });
    if (replay) play();
  },
  onEvent: key => changeView(() => { index = study.landmarks(beat)[eventKeys[key]]; }),
  onLoad: load => switchLoad(load),
  onPlay: () => { if (study && !busy) playing ? freeze() : play(); },
  onSave: save, onOpen: openStudy, onCine: exportCine, onCapture: capture
});

async function request(path, body) {
  const options = body ? {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)} : {};
  const response = await fetch(path, {cache:"no-store", ...options});
  if (!response.ok) {
    const details = await response.json().catch(() => ({}));
    throw Error(details.error || ("Request failed (" + response.status + ")."));
  }
  return response.json();
}
function status(message, error = false) {
  ui.status(message, {busy, live:liveConfigured, error});
}
function cursor() {
  return {beat, index, angle, color, speed};
}
function checkCursor(point) {
  if (!point || !Number.isInteger(point.beat) || point.beat < 1 || point.beat > 13 ||
      !Number.isInteger(point.index) || point.index < 0 || point.index > 210 ||
      !Number.isInteger(point.angle) || Math.abs(point.angle) > ECHO_HALF_ANGLE ||
      typeof point.color !== "boolean" || ![.25,.5,1].includes(point.speed))
    throw Error("Choose a complete native sample, beam angle and playback speed.");
  return point;
}
function readNumber(key, fallback) {
  if (!query.has(key)) return fallback;
  if (query.getAll(key).length !== 1 || !query.get(key).trim()) throw Error("Invalid " + key + " in this study link.");
  return Number(query.get(key));
}
function idOf(run) {
  return [run.step_pct, run.receipt.caller_pid, run.receipt.worker_pid, run.receipt.send_ns].join(".");
}
function remember(run) {
  if (run.mode === "live") {
    try { sessionStorage.setItem("virtual-echo." + idOf(run), JSON.stringify(run.receipt)); } catch {}
  }
}
function render() {
  if (!study) return;
  const link = new URL(loadSampleUrl(study.load, beat, index * study.sampleMs, DEFAULT_BREAKPOINT_RULE), location.href);
  link.hash = "";
  link.searchParams.set("from", "echo");
  ui.render({run:study.run, provenance:origins.get(study) || "archive", ...cursor(), playing, studioHref:link.pathname + link.search});
}
function syncUrl() {
  if (!study) return;
  const params = new URLSearchParams({load:study.load,beat,ms:index * study.sampleMs,angle,color:color ? 1 : 0,speed});
  if (study.run.mode === "live") params.set("source", idOf(study.run));
  history.replaceState(null, "", location.pathname + "?" + params);
}
function halt() {
  cancelAnimationFrame(animation);
  playing = false;
}
function freeze() {
  halt();
  render();
  syncUrl();
}
function changeView(change) {
  if (!study || busy) return;
  halt();
  change();
  render();
  syncUrl();
}
function play() {
  if (playing || !study || busy) return;
  const origin = performance.now() - index * study.sampleMs / speed;
  playing = true;
  render();
  function tick(now) {
    if (!playing) return;
    const next = Math.floor(Math.max(0, (now - origin) * speed) % study.periodMs / study.sampleMs);
    if (next !== index) { index = next; render(); }
    animation = requestAnimationFrame(tick);
  }
  animation = requestAnimationFrame(tick);
}
function activate(checked, origin) {
  if (origin) origins.set(checked, origin);
  study = checked;
  activeSources.set(checked.load, checked);
  remember(checked.run);
  root.dataset.ready = "true";
  render();
  syncUrl();
}
async function switchLoad(load) {
  if (busy || !archive) return;
  halt();
  busy = true;
  status("Checking cardiac acquisition…");
  try {
    const next = activeSources.get(load) || await inspectEchoRun(archives.get(load), archive);
    activate(next);
    busy = false;
    status("");
  } catch (error) { busy = false; status(error.message, true); }
}
async function capture() {
  if (!study || busy || !liveConfigured) return;
  freeze();
  busy = true;
  status("Running the cardiac solver on QNX…");
  try {
    const fresh = await request("/api/loadstep/run", {step_pct:study.load});
    if (fresh.mode !== "live" || fresh.step_pct !== study.load) throw Error("Unexpected QNX acquisition.");
    const previous = study.run.mode === "live" ? study.run : null;
    activate(await inspectEchoRun(fresh, archive, previous), "captured");
    busy = false;
    status("New QNX reply verified.");
  } catch (error) { busy = false; status(error.message, true); }
}
function download(blob, filename) {
  const href = URL.createObjectURL(blob), anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}
function save() {
  if (!study || busy) return;
  freeze();
  download(new Blob([JSON.stringify({schema:savedSchema, run:study.run, view:cursor()})], {type:"application/json"}),
    "qnx-echo-" + study.load + "-beat-" + beat + "-" + index * study.sampleMs + "ms.json");
}
async function openStudy(file) {
  if (!file || busy || !archive) return;
  if (file.size > 5 * 1024 * 1024) { status("Choose a study smaller than 5 MiB.", true); return; }
  halt();
  render();
  busy = true;
  status("Verifying study and native samples…");
  try {
    const input = JSON.parse(await file.text());
    const saved = input?.schema === savedSchema;
    const point = saved ? checkCursor(input.view) : cursor();
    const next = await inspectEchoRun(saved ? input.run : input, archive);
    ({beat,index,angle,color,speed} = point);
    activate(next, "imported");
    busy = false;
    status("Opened verified QNX study.");
  } catch (error) { busy = false; status(error.message, true); }
}
async function exportCine() {
  if (!study || busy) return;
  freeze();
  busy = true;
  try {
    status("Preparing DICOM cine…");
    const blob = await makeEchoCine(study, beat, color, createEchoImager(), (done, total) => status("Rendering DICOM cine · " + done + " / " + total));
    download(blob, "synthetic-echo-" + study.load + "-beat-" + beat + ".dcm");
    busy = false;
    status("DICOM cine ready · 42 frames at 50 fps.");
  } catch (error) { busy = false; status(error.message, true); }
}
async function init() {
  try {
    const [source, target] = await Promise.all([
      request("/api/loadstep/archive"),
      request("/api/loadstep/status").catch(() => ({live_configured:false}))
    ]);
    archive = source;
    liveConfigured = target.live_configured === true;
    for (const run of archive.cases) archives.set(run.step_pct, run);
    const base = archives.get(readNumber("load",145));
    if (!base) throw Error("Choose the 75% or 145% QNX protocol.");
    let run = base;
    if (query.has("source")) {
      const receipt = JSON.parse(sessionStorage.getItem("virtual-echo." + query.get("source")));
      run = {...base, mode:"live", receipt};
      if (!receipt || idOf(run) !== query.get("source")) throw Error("This capture belongs to another session. Open its saved study under QNX acquisition.");
    }
    const checked = await inspectEchoRun(run, archive);
    beat = readNumber("beat",4);
    index = readNumber("ms",checked.landmarks(beat).peakOutflow * checked.sampleMs) / checked.sampleMs;
    angle = readNumber("angle",DEFAULT_BEAM);
    const overlay = readNumber("color",1);
    if (![0,1].includes(overlay)) throw Error("Invalid color-flow setting.");
    color = overlay === 1;
    speed = readNumber("speed",.5);
    checkCursor(cursor());
    activate(checked, run.mode === "live" ? "session" : "archive");
    busy = false;
    status("");
    if (!query.size && !matchMedia("(prefers-reduced-motion: reduce)").matches && !document.hidden) play();
  } catch (error) {
    busy = false;
    // A bad link must still allow opening an explicit source file or selecting another load.
    if (!study) { beat = 4; index = 75; angle = DEFAULT_BEAM; color = true; speed = .5; }
    root.dataset.ready = "error";
    status(error.message, true);
  }
}
document.addEventListener("visibilitychange", () => { if (document.hidden && playing) freeze(); });
window.addEventListener("pagehide", () => { if (playing) freeze(); });
init();
