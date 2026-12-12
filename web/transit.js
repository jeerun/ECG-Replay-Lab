import {prepareTransit,transitLandmarks} from "./transit-data.js";
import {createTransitView} from "./transit-view.js";

const root = document.getElementById("transit-app");
const params = new URLSearchParams(location.search);
const sessionKey = preset => "transit.last." + preset;
const active = new Map();
let model, run, reference, landmarks, normalize, source;
let index = 0, speed = 1, focus = "overview", compare = true;
let playing = false, busy = true, live = false, raf = 0, savedLung = false;
const ui = createTransitView(root, {
  onSeek:seek,
  onPlay:() => { if (playing) { freeze(); } else { play(); } },
  onSpeed:value => {
    if (busy || !run) return;
    const resume = playing;
    halt();
    speed = value;
    refresh();
    if (resume) play();
  },
  onFocus:value => { if (run && !busy) { focus = value; refresh(); } },
  onCompare:value => { if (run && !busy) { compare = value; refresh(); } },
  onPreset:key => {
    if (!model || busy || !model.cases.has(key)) return;
    halt();
    select(active.get(key) || model.cases.get(key));
    status("");
  },
  onEvent:key => { if (landmarks && Object.hasOwn(landmarks,key)) seek(landmarks[key]); },
  onCapture:capture, onSave:save
});

async function request(path, payload) {
  const options = payload ? {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)} : {cache:"no-store"};
  const response = await fetch(path,options);
  const data = await response.json();
  if (!response.ok) throw Error(data.error || "Request failed (" + response.status + ").");
  return data;
}
function status(text, error = false) { ui.status(text,{busy,live,error}); }
function render() {
  if (!run) return;
  const breath = model.lungs.get(run.preset);
  const phase = run.samples[index].time_ms % breath.period_ms;
  const href = "/lungs?" + new URLSearchParams({preset:run.preset,ms:phase,cutaway:1}) +
    (savedLung ? "&capture=" + run.upstream_receipt.stdout_sha256 : "");
  const originsLink = document.getElementById("transit-origins");
  if (originsLink) originsLink.href = "/origins?" + new URLSearchParams({preset:run.preset,ms:run.samples[index].time_ms});
  ui.render({run,reference,index,focus,compare,playing,speed,landmarks,normalize,lungHref:href,source});
}
function sync() {
  if (!run) return;
  const p = new URLSearchParams({preset:run.preset,ms:run.samples[index].time_ms,focus,compare:compare?1:0,speed});
  if (run.mode === "live") p.set("capture",run.receipt.stdout_sha256);
  history.replaceState(null,"",location.pathname + "?" + p);
}
function refresh() { render(); sync(); }
function halt() { cancelAnimationFrame(raf); playing = false; }
function freeze() { halt(); refresh(); }
function seek(i) {
  if (!run || busy || !Number.isInteger(i) || i < 0 || i >= run.samples.length) return;
  halt();
  index = i;
  refresh();
}
function play() {
  if (!run || playing || busy) return;
  if (index === run.samples.length - 1) index = 0;
  const origin = performance.now() - run.samples[index].time_ms / speed;
  playing = true;
  render();
  function frame(now) {
    if (!playing) return;
    const next = Math.min(run.samples.length - 1,Math.floor(Math.max(0,now-origin) * speed / run.sample_ms));
    if (next === run.samples.length - 1) { index = next; freeze(); return; }
    if (index !== next) { index = next; render(); }
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
}
function stashUpstream(liveRun) {
  const verifiedBreath = {...model.lungs.get(liveRun.preset), mode:"live",
    receipt:liveRun.upstream_receipt, stdout:liveRun.upstream_stdout};
  try {
    sessionStorage.setItem("lung." + verifiedBreath.receipt.stdout_sha256,JSON.stringify(verifiedBreath));
    return true;
  } catch { return false; }
}
function select(next, reopened = false) {
  run = next;
  reference = model.cases.get(next.preset === "obstructed" ? "symmetric" : "obstructed");
  landmarks = transitLandmarks(next,reference);
  normalize = model.normalizeFor(next.preset);
  savedLung = next.mode === "live" && stashUpstream(next);
  source = next.mode === "recorded" ? "Recorded on QNX" : reopened ? "Reopened QNX capture" : "Captured on QNX";
  root.dataset.ready = "true";
  refresh();
}
async function capture() {
  if (!run || busy || !live) return;
  freeze();
  busy = true;
  status("Running ventilation and tracer transport on QNX…");
  try {
    const result = await request("/api/transit/run",{preset:run.preset});
    if (result.preset !== run.preset || result.receipt?.stdout_sha256 === run.receipt.stdout_sha256 ||
        result.upstream_receipt?.stdout_sha256 === run.upstream_receipt.stdout_sha256)
      throw Error("Expected a new ventilation and transit execution.");
    await model.inspectLive(result);
    active.set(result.preset,result);
    let persisted = true;
    try { sessionStorage.setItem(sessionKey(result.preset),JSON.stringify(result)); } catch { persisted = false; }
    busy = false;
    select(result);
    status(persisted ? "Both QNX worker transcripts verified." : "Capture verified. Export the recording to retain it outside this page.");
  } catch (error) { busy = false; status(error.message,true); }
}
function save() {
  if (!run || busy) return;
  freeze();
  const url = URL.createObjectURL(new Blob([JSON.stringify(run)],{type:"application/json"}));
  const a = document.createElement("a");
  a.href = url;
  a.download = "qnx-transit-" + run.preset + "-" + run.receipt.worker_pid + "-at-" + run.samples[index].time_ms + "ms.json";
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url),60000);
}
function option(key, fallback, choices) {
  if (!params.has(key)) return fallback;
  const values = params.getAll(key);
  if (values.length !== 1 || !choices.includes(values[0])) throw Error("Invalid " + key + " in the transit link.");
  return values[0];
}
async function init() {
  status("Verifying both QNX acquisitions…");
  try {
    const [archive,breaths,config] = await Promise.all([
      request("/api/transit/archive"),request("/api/ventilation/archive"),request("/api/transit/status").catch(() => ({}))
    ]);
    live = config.live_configured === true;
    model = await prepareTransit(archive,breaths);
    const key = option("preset","obstructed",["symmetric","obstructed"]);
    let selected = model.cases.get(key);
    const captureHash = params.get("capture");
    if (params.has("capture")) {
      let stored;
      try { stored = JSON.parse(sessionStorage.getItem(sessionKey(key))); } catch {}
      if (!stored || params.getAll("capture").length !== 1 || stored.receipt?.stdout_sha256 !== captureHash)
        throw Error("This capture is unavailable in this tab. Select an airway model to load a recording.");
      selected = await model.inspectLive(stored);
      active.set(key,selected);
    }
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const ms = params.has("ms") ? Number(params.get("ms")) : reduced ? transitLandmarks(selected,model.cases.get(key === "obstructed" ? "symmetric" : "obstructed")).brainPeak * selected.sample_ms : 0;
    if (params.getAll("ms").length > 1 || (params.has("ms") && !params.get("ms").trim()) ||
        !Number.isInteger(ms) || ms < 0 || ms > selected.duration_ms || ms % selected.sample_ms)
      throw Error("Select a sample on the 20 ms clock between 0 and 20000 ms.");
    index = ms / selected.sample_ms;
    focus = option("focus","overview",["overview","brain","lung"]);
    compare = option("compare","1",["0","1"]) === "1";
    speed = Number(option("speed","1",["0.5","1","2"]));
    busy = false;
    select(selected,Boolean(captureHash));
    status("");
    if (!params.size && !reduced && !document.hidden) play();
  } catch(error) {
    busy = false;
    index = 0; focus = "overview"; compare = true; speed = 1;
    root.dataset.ready = "error";
    status(error.message,true);
  }
}
document.addEventListener("visibilitychange",() => { if (document.hidden && playing) freeze(); });
window.addEventListener("pagehide",() => { if (playing) freeze(); });
init();
