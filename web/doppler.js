import {createSpectrumView, decodeIQ, signedSpectrum} from "./doppler-spectrum.js";
import {createDopplerProbe} from "./doppler-probe.js";

const byId = id => document.getElementById(id);
const el = name => byId("dp-" + name);
const put = (name, value) => { el(name).textContent = value; };
const emit = (name, detail) => document.dispatchEvent(new CustomEvent("doppler:" + name, {detail}));
const cases = new Map(), spectra = new WeakMap();
const caseKey = (angle, prf) => angle + "/" + prf;
const controls = [...document.querySelectorAll("#dp-presets button")];
const jumps = [...document.querySelectorAll("#dp-jumps button")];
const params = new URLSearchParams(location.search);
const requestedAngle = Number(params.get("angle") ?? 0);
const requestedPrf = Number(params.get("prf") ?? 8000);
const validTarget = Number.isInteger(requestedAngle) && requestedAngle >= 0 && requestedAngle <= 75 &&
  [2000,4000,8000].includes(requestedPrf);
const requestedTime = Number(params.get("time") ?? 314);
let timeMs = Number.isFinite(requestedTime) ? requestedTime : 314;
let active = null, source = null, live = false, targetKnown = false, archiveKnown = false, requestId = 0, pending = false;
let playing = false, anim = 0, lastTick = 0, events = {};
const scope = createSpectrumView(el("canvas"), userSeek);
const probe = createDopplerProbe(el("probe"));

async function read(url, options) {
  const response = await fetch(url, {cache:"no-store", ...options});
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw Error(payload?.error || "Acquisition service returned HTTP " + response.status + ".");
  return payload;
}
function message(msg, error = false) {
  put("message", msg);
  el("message").dataset.error = String(error);
}
function controlsState() {
  for (const button of controls) {
    const key = caseKey(button.dataset.angle, button.dataset.prf);
    button.disabled = !cases.has(key);
    button.setAttribute("aria-pressed", String(source === "recorded" && active === cases.get(key)));
  }
  el("angle").disabled = el("prf").disabled = !live || !archiveKnown;
  el("run").disabled = !live || !archiveKnown || pending;
  put("run", pending ? "Acquiring…" : "Acquire on QNX");
  for (const id of ["play","prev","next","scrub","speed","projected","tracked","json","reset"]) el(id).disabled = !active;
  byId("doppler-export").disabled = !active;
  for (const button of jumps) button.disabled = !Number.isFinite(events[button.dataset.at]);
}
function setTarget(angle, prf) {
  el("angle").value = angle;
  el("prf").value = prf;
  put("angle-set", angle + "°");
}
function describe() {
  if (!active) return;
  const target = caseKey(el("angle").value, el("prf").value);
  if (live && target !== caseKey(active.angle_deg, active.prf_hz)) {
    message("Target " + el("angle").value + "° / " + Number(el("prf").value)/1000 +
      " kHz. Acquire to update the displayed " + active.angle_deg + "° / " + active.prf_hz/1000 + " kHz beat.");
    return;
  }
  const worker = "QNX worker PID " + active.receipt.worker_pid + " · " +
    active.iq_count.toLocaleString("en-US") + " complex samples.";
  message(worker + (live ? " Live acquisition available." : targetKnown ? " Offline replay." : ""));
}
function shareSelection() {
  if (!active) return;
  const url = new URL(location.href);
  url.searchParams.set("angle", active.angle_deg);
  url.searchParams.set("prf", active.prf_hz);
  url.searchParams.set("time", timeMs);
  history.replaceState(null, "", url);
}
function seek(t) {
  if (!active || !Number.isFinite(t)) return;
  timeMs = Math.max(0, Math.min(active.period_ms, Math.round(t * 4)/4));
  const frame = active.frames[Math.min(active.frames.length - 1, Math.floor(timeMs/active.frame_ms))];
  const velocity = v => (v/100).toFixed(2) + " m/s";
  put("time", String(timeMs)); el("scrub").value = timeMs;
  put("axial", velocity(frame.true_cm_s)); put("projection", velocity(frame.projected_cm_s));
  put("estimate", velocity(frame.measured_cm_s)); put("shift", Math.round(frame.measured_hz) + " Hz");
  const phase = timeMs >= active.ejection_open_ms && timeMs < active.ejection_close_ms ? "Aortic ejection" : "Outside ejection";
  put("phase", phase + " · frame " + frame.time_ms + " ms");
  el("canvas").setAttribute("aria-valuenow", timeMs);
  el("canvas").setAttribute("aria-valuetext", timeMs + " milliseconds, " + phase + ", " + velocity(frame.measured_cm_s));
  scope.seek(timeMs); probe.seek(timeMs); emit("cursor", {timeMs});
}
function stop() {
  playing = false; cancelAnimationFrame(anim);
  put("play", "Play beat"); el("play").setAttribute("aria-pressed", "false");
}
function userSeek(t) {
  stop(); seek(t); shareSelection();
}
function playback(now) {
  if (!playing) return;
  const next = timeMs + (now-lastTick) * Number(el("speed").value);
  lastTick = now;
  seek(next % active.period_ms);
  anim = requestAnimationFrame(playback);
}
function display(capture, origin) {
  const r = capture?.receipt, s = capture?.summary;
  const finite = (record, names) => record && names.every(name => Number.isFinite(record[name]));
  const validFrame = (row,k) => finite(row,["time_ms","true_cm_s","projected_cm_s","measured_cm_s","measured_hz",
    "flow_ml_s","aliased_pulses"]) && row.time_ms === (k+.5)*capture.frame_ms;
  if (capture?.backend !== "qnx" || capture.mode !== origin || capture.schema !== "ecg-doppler/v1" ||
      capture.iq_format !== "s16le-iq" || !Number.isInteger(capture.angle_deg) || capture.angle_deg < 0 ||
      capture.angle_deg > 75 || capture.period_ms !== 840 || capture.frame_ms !== 4 ||
      !finite(capture,["ejection_open_ms","ejection_close_ms"]) || !Array.isArray(capture.frames) ||
      capture.frames.length !== capture.period_ms/capture.frame_ms || !capture.frames.every(validFrame) ||
      capture.iq_count !== capture.prf_hz*capture.period_ms/1000+1 ||
      !finite(r,["worker_pid","caller_pid","compute_ns","roundtrip_ns"]) || r.ipc_messages !== 1 ||
      !finite(s,["nyquist_cm_s","measured_vti_cm","source_sv_ml","peak_projected_cm_s","aliased_pulses"])) {
    throw Error("Incomplete QNX acquisition.");
  }
  if (!spectra.has(capture)) spectra.set(capture, signedSpectrum(decodeIQ(capture.iq_b64, capture.iq_count), capture.prf_hz));
  const peak = capture.frames.reduce((a,b) => b.true_cm_s > a.true_cm_s ? b : a);
  events = {open:capture.ejection_open_ms, close:capture.ejection_close_ms, peak:peak.time_ms,
    fold:capture.frames.find(frame => frame.aliased_pulses > 0)?.time_ms};
  stop(); active = capture; source = origin;
  setTarget(capture.angle_deg, capture.prf_hz);
  const originLabel = origin === "live" ? "Fresh QNX acquisition" : "Recorded on QNX";
  put("origin", originLabel); el("origin").dataset.mode = origin;
  put("sv", s.source_sv_ml.toFixed(1)); put("vpeak", (s.peak_projected_cm_s/100).toFixed(2));
  put("vti", s.measured_vti_cm.toFixed(2)); put("limit", "±" + (s.nyquist_cm_s/100).toFixed(3).replace(/0$/, ""));
  const folded = s.aliased_pulses > 0;
  put("fold", folded ? s.aliased_pulses + " intervals" : "None");
  el("fold-state").dataset.fold = String(folded);
  put("settings", "LVOT · beam " + capture.angle_deg + "° · PRF " + capture.prf_hz/1000 + " kHz");
  put("proof-status", originLabel + " · one native MsgSend / MsgReceive / MsgReply exchange");
  put("caller", "PID " + r.caller_pid); put("worker", "PID " + r.worker_pid);
  put("compute", (r.compute_ns/1e6).toFixed(3) + " ms"); put("roundtrip", (r.roundtrip_ns/1e6).toFixed(3) + " ms");
  put("samples", capture.iq_count.toLocaleString("en-US"));
  el("scrub").max = capture.period_ms;
  el("canvas").setAttribute("aria-valuemax", capture.period_ms);
  scope.setCase(capture, spectra.get(capture)); probe.setCase(capture);
  emit("case", {capture,source}); seek(timeMs); controlsState(); describe(); shareSelection();
}

async function acquire() {
  if (!live || !archiveKnown || pending) return;
  const angle_deg = Number(el("angle").value), prf_hz = Number(el("prf").value);
  const id = ++requestId;
  pending = true; controlsState(); message("Awaiting QNX receiver · " + angle_deg + "° / " + prf_hz/1000 + " kHz.");
  try {
    const capture = await read("/api/doppler/run", {method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({angle_deg,prf_hz})});
    if (id !== requestId) return;
    if (capture.angle_deg !== angle_deg || capture.prf_hz !== prf_hz) throw Error("Receiver settings do not match the request.");
    display(capture,"live");
  } catch (error) {
    if (id === requestId) message("Acquisition failed. " + error.message +
      (active ? " Displaying the previous " + active.angle_deg + "° / " + active.prf_hz/1000 + " kHz beat." : ""), true);
  } finally {
    if (id === requestId) {pending = false; controlsState();}
  }
}
function editTarget() {
  ++requestId; pending = false;
  put("angle-set", el("angle").value + "°"); controlsState(); describe();
}
el("angle").addEventListener("input", editTarget);
el("prf").addEventListener("change", editTarget);
el("run").addEventListener("click", acquire);
for (const button of controls) button.addEventListener("click", () => {
  ++requestId; pending = false;
  const capture = cases.get(caseKey(button.dataset.angle,button.dataset.prf));
  try {display(capture,"recorded");}
  catch (error) {controlsState(); message("Recording unavailable. " + error.message, true);}
});
for (const id of ["projected","tracked"]) el(id).addEventListener("change", () =>
  scope.setOverlays(el("projected").checked,el("tracked").checked));
el("play").addEventListener("click", () => {
  if (playing) {stop(); shareSelection(); return;}
  playing = true; lastTick = performance.now();
  put("play","Pause beat"); el("play").setAttribute("aria-pressed","true");
  anim = requestAnimationFrame(playback);
});
el("scrub").addEventListener("input", () => userSeek(Number(el("scrub").value)));
el("prev").addEventListener("click", () => userSeek(timeMs-active.frame_ms));
el("next").addEventListener("click", () => userSeek(timeMs+active.frame_ms));
el("reset").addEventListener("click", () => probe.reset());
for (const button of jumps) button.addEventListener("click", () => userSeek(events[button.dataset.at]));
document.addEventListener("doppler:seek", e => userSeek(e.detail?.timeMs));
document.addEventListener("doppler:window", e => scope.setWindow(e.detail));
document.addEventListener("visibilitychange", () => {if (document.hidden && playing) {stop(); shareSelection();}});
byId("doppler-export").addEventListener("click", () => {
  if (active) emit("report",{capture:active,source,timeMs,spectrum:scope.snapshot()});
});
el("json").addEventListener("click", () => {
  if (!active) return;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(active,null,2)], {type:"application/json"}));
  link.download = "doppler-" + source + "-" + active.angle_deg + "deg-" + active.prf_hz + "hz.json";
  link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000);
});

async function start() {
  controlsState();
  const status = read("/api/sections/status").then(info => {live = info.live_configured === true;}).catch(() => {})
    .finally(() => {targetKnown = true; controlsState(); if (!pending) describe();});
  try {
    const archive = await read("/api/doppler/archive");
    if (archive.schema !== "ecg-doppler-archive/v1" || !Array.isArray(archive.cases)) throw Error("Unexpected capture index.");
    for (const c of archive.cases) if (c.mode === "recorded" && c.backend === "qnx") cases.set(caseKey(c.angle_deg,c.prf_hz),c);
    const requested = validTarget && cases.get(caseKey(requestedAngle,requestedPrf));
    const fallback = cases.get(caseKey(0,8000)) || cases.values().next().value;
    if (!fallback) throw Error("The recording index is empty.");
    archiveKnown = true;
    display(requested || fallback, "recorded");
    if (validTarget && !requested) {
      await status;
      if (!requestId && active === fallback) {
        if (live) {setTarget(requestedAngle,requestedPrf); describe();}
        else message("Requested settings have no recording. Showing " + fallback.angle_deg + "° / " + fallback.prf_hz/1000 + " kHz.");
      }
    }
  } catch (error) {
    archiveKnown = true;
    put("origin", "Recording unavailable");
    put("proof-status", "Awaiting a QNX acquisition record.");
    message("Could not open the QNX recording. " + error.message, true);
    controlsState();
  }
}
start();
