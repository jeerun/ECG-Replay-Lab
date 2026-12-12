"use strict";

const byId = id => document.getElementById(id);
const text = (id, value) => {
  const element = byId(id);
  if (element.textContent !== value) element.textContent = value;
};
const isNumber = Number.isFinite;
const seconds = ms => (ms / 1000).toLocaleString("en-US", {maximumFractionDigits: 3}) + " s";
const stamp = ms => isNumber(ms) ? "+" + (ms / 1000).toFixed(3) + " s" : "--";
const sequence = seq => isNumber(seq) ? "#" + seq : "--";
function measured(ms, resolutionNs) {
  if (!isNumber(ms)) return "--";
  if (ms === 0) return "Same tick";
  const resolutionMs = resolutionNs / 1e6;
  if (resolutionMs >= .001 && ms < resolutionMs) {
    return "< " + resolutionMs.toLocaleString("en-US", {maximumFractionDigits: 6}) + " ms";
  }
  if (ms < .001) return "<0.001 ms";
  return ms.toLocaleString("en-US", {maximumFractionDigits: ms < 1 ? 3 : 2}) + " ms";
}

const signalAlert = mountSignalAlert(byId("signal-alert"));
let current = null;
let firstReplay = null;
let latest = null;
let timelineKey = "";
let draft = null;
let draftOrigin = "";
let preset = null;
let dirty = false;
let online = false;
let changing = false;
let generating = false;
let pollTimer = 0;
let revision = 0;
let controlError = "";

async function api(url, payload) {
  const options = {cache: "no-store"};
  if (payload !== undefined) {
    options.method = "POST";
    options.headers = {"Content-Type": "application/json"};
    options.body = JSON.stringify(payload);
  }
  const response = await fetch(url, options);
  if (!response.ok) {
    let reason = "Request failed (" + response.status + ").";
    try { reason = (await response.json()).error || reason; } catch {}
    throw new Error(reason);
  }
  return response.json();
}

function updateActions() {
  const finished = current && ["PASS", "FAIL"].includes(current.verdict);
  for (const button of document.querySelectorAll("[data-control]")) {
    const action = button.dataset.control;
    button.disabled = !online || changing || (action === "replay" && !current?.replay_ready);
    if (action !== "reset") {
      button.setAttribute("aria-pressed", String(!finished && current?.mode === action.toUpperCase()));
    }
  }
  byId("preset-run").disabled = !online || !preset || changing;
  byId("run-plan").disabled = !online || !draft || dirty || changing;
  byId("save-plan").disabled = !draft || dirty;
  byId("load-preset").disabled = !preset || generating;
  byId("generate").disabled = !online || generating;
  byId("apply-plan").disabled = !online || generating;
  let hint = "";
  if (finished) hint = "Final snapshot · Live starts a new run";
  else if (current?.running) {
    hint = "Stage " + (current.stage_index + 1) + " / " + current.plan.steps.length + " · " + current.origin;
  } else if (current && !current.replay_ready) {
    const remaining = Math.max(0, 3000 - current.history_ms);
    hint = "Replay needs " + (remaining / 1000).toFixed(1) + " s more live history";
  }
  text("source-hint", hint);
  byId("replay").title = byId("replay").disabled && hint ? hint : "Replay last 3 seconds (R)";
}

function stateLabel(id, label, tone) {
  text(id, label);
  byId(id).dataset.tone = tone;
}

function renderScopes(data) {
  const state = data.state;
  const hasPacket = Boolean(latest);
  const holding = hasPacket && data.elapsed_ms - latest.at_ms >= data.timeout_ms;
  const basic = !hasPacket ? "WAITING" : holding ? "HOLDING" : "RECEIVING";
  stateLabel("basic-state", basic, hasPacket && !holding ? "good" : "neutral");
  text("basic-bpm", hasPacket ? "72" : "--");
  text("basic-valid", !hasPacket ? "Awaiting first packet" : holding ? "Last received value" : "Arrival trusted");
  stateLabel("monitor-state", state, {"LIVE":"good", "STALE DATA":"warn", "SIGNAL LOST":"lost"}[state] || "neutral");
  text("monitor-bpm", state === "LIVE" ? "72" : "--");
  let validity = "Awaiting first packet";
  if (state === "LIVE") validity = "Acquisition advancing";
  if (state === "STALE DATA") {
    const delta = data.metrics.replay_ms;
    validity = isNumber(delta) ? "Replay detected · " + measured(delta, data.clock_resolution_ns) : "Current value withheld";
  }
  if (state === "SIGNAL LOST") validity = "No current signal";
  text("monitor-valid", validity);
  drawScopes();
}

function drawScopes() {
  if (!current) return;
  const windowMs = 4000;
  const strip = telemetry.frozen || current;
  const end = strip.elapsed_ms;
  const start = end - windowMs;
  const packets = strip.packets.filter(p => p.at_ms >= start && p.at_ms <= end + 1);
  for (const id of ["basic-wave", "monitor-wave"]) {
    const canvas = byId(id);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) continue;
    const scale = Math.min(window.devicePixelRatio || 1, 3);
    if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const x = ms => (ms - start) * w / windowMs;
    const y = value => h * (.74 - .60 * value / 1000);
    for (let grid = 0; grid < 2; grid++) {
      const interval = grid ? 1000 : 200;
      ctx.strokeStyle = grid ? "#334c45" : "#203c35";
      ctx.lineWidth = .8;
      ctx.beginPath();
      for (let t = Math.ceil(start / interval) * interval; t <= end; t += interval) {
        ctx.moveTo(x(t), 0); ctx.lineTo(x(t), h);
      }
      for (let v = -500; v <= 1250; v += grid ? 500 : 125) {
        ctx.moveTo(0, y(v)); ctx.lineTo(w, y(v));
      }
      ctx.stroke();
    }
    ctx.strokeStyle = "#80f4b0";
    ctx.lineWidth = 1.7;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    // Each packet has ten 4 ms samples. The newest sample aligns with delivery.
    // Leave an empty segment if a delivery is missing instead of joining across it.
    let last = null;
    for (const p of packets) {
      const gap = last === null || p.at_ms - last > 68;
      p.samples.forEach((value, i) => {
        const px = x(p.at_ms - 4 * (p.samples.length - 1 - i));
        if (i === 0 && gap) ctx.moveTo(px, y(value));
        else ctx.lineTo(px, y(value));
      });
      last = p.at_ms;
    }
    ctx.stroke();
    telemetry.markCalipers(ctx, x, w, h);
  }
}

function renderInspector() {
  if (!current) return;
  const packet = byId("inspect-mode").value === "auto" && firstReplay ? firstReplay : latest;
  const replay = packet?.mode === "REPLAY";
  byId("proof-copy").dataset.replay = String(Boolean(replay));
  const guide = !packet ? "Awaiting a source packet." : replay
    ? "Same acquisition sequence, new delivery time."
    : "A newly acquired packet carries a new sequence.";
  text("proof-copy", guide);
  text("inspect-seq", sequence(packet?.seq));
  text("inspect-original", stamp(packet?.original_at_ms));
  text("inspect-delivery", stamp(packet?.at_ms));
  const mark = packet?.high_water_before;
  text("inspect-mark", sequence(mark));
  text("samples", packet ? packet.samples.join(", ") : "Awaiting packet");
}

function cell(row, value) {
  const column = document.createElement("td");
  column.textContent = value;
  row.append(column);
  return column;
}

function renderTimeline(data) {
  const key = JSON.stringify([data.run_id, data.expectations, data.transitions, data.verdict]);
  if (key === timelineKey) return;
  timelineKey = key;
  const expected = data.expectations;
  const actual = data.transitions;
  const planned = Boolean(data.plan);
  text("timeline-caption", planned
    ? "Planned onsets and receiver observations, relative to run start."
    : "Manual run · Observed changes on the receiver clock.");
  stateLabel("verdict", data.verdict, {PASS:"good", FAIL:"lost"}[data.verdict] || "neutral");
  const table = byId("timeline");
  table.replaceChildren();
  const size = Math.max(actual.length, expected.length);
  if (!size) {
    const row = table.insertRow();
    cell(row, planned ? "Awaiting stage" : "--"); cell(row, "Awaiting observation"); cell(row, "--");
  }
  // Retain the latest rows during prolonged manual toggling.
  for (let i = Math.max(0, size - 24); i < size; i++) {
    const exp = expected[i], obs = actual[i];
    const row = table.insertRow();
    const expCell = cell(row, exp?.state || "--");
    if (exp) {
      const onset = document.createElement("small");
      onset.textContent = stamp(exp.at_ms); expCell.append(onset);
    }
    cell(row, obs?.state || (data.running ? "Pending" : "Missing"));
    cell(row, stamp(obs?.at_ms));
    row.dataset.mismatch = String(Boolean(exp && obs && exp.state !== obs.state));
  }
}

function render(data) {
  if (!current || current.run_id !== data.run_id) { firstReplay = null; latest = null; }
  telemetry.observe(data);
  signalAlert(data);
  current = data;
  latest = data.packets.at(-1) || latest;
  if (!firstReplay) firstReplay = data.packets.find(p => p.mode === "REPLAY") || null;
  online = true;
  textBackend(data.backend, true);
  renderScopes(data); renderInspector(); renderTimeline(data);
  const captions = {replay: ["replay-caption", "From first replay arrival"],
    loss: ["timeout", "From last arrival · " + data.timeout_ms + " ms timeout"],
    recovery: ["recovery-caption", "From first fresh return"]};
  for (const [key, [id, label]] of Object.entries(captions)) {
    const ms = data.metrics[key + "_ms"], count = data.metric_counts?.[key + "_ms"];
    text("metric-" + key, measured(ms, data.clock_resolution_ns));
    const suffix = !isNumber(ms) ? " · No observation" : isNumber(count) ? " · Latest of " + count : "";
    text(id, label + suffix);
  }
  updateActions();
  showBenchError(data.error || controlError);
}

function textBackend(label, connected) {
  const el = byId("backend");
  el.lastElementChild.textContent = label;
  el.dataset.connected = String(connected);
}

function showBenchError(message) {
  byId("bench-error").hidden = !message;
  text("bench-error", message || "");
}

async function poll() {
  clearTimeout(pollTimer);
  const requestRevision = ++revision;
  try {
    const data = await api("/api/state");
    if (requestRevision === revision) render(data);
  } catch {
    if (requestRevision !== revision) return;
    online = false;
    textBackend("Disconnected", false);
    signalAlert(null);
    byId("bench-preview").contentWindow?.postMessage({type:"ecg.observation",observation:null},location.origin);
    showBenchError("Workbench connection lost. Displaying the last received snapshot.");
    updateActions();
  } finally {
    if (requestRevision === revision) pollTimer = setTimeout(poll, online ? 120 : 850);
  }
}

async function changeRun(path, payload) {
  if (changing) return;
  changing = true;
  controlError = "";
  updateActions();
  try {
    await api(path, payload);
    await poll();
  } catch (error) {
    controlError = error.message;
    showBenchError(controlError);
    throw error;
  } finally {
    changing = false;
    updateActions();
  }
}

document.querySelectorAll("[data-control]").forEach(button => {
  button.addEventListener("click", () => {
    changeRun("/api/control", {action: button.dataset.control}).catch(() => {});
  });
});
document.addEventListener("keydown", event => {
  if (event.repeat || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey ||
      event.target.closest("textarea,input,select,[contenteditable]")) return;
  const id = {l:"live",r:"replay",d:"disconnect"}[event.key.toLowerCase()];
  if (id) { event.preventDefault(); byId(id).click(); }
});
byId("inspect-mode").addEventListener("change", renderInspector);
new ResizeObserver(drawScopes).observe(document.querySelector(".channels"));

function authorStatus(message, error = false) {
  text("author-status", message);
  byId("author-status").dataset.error = String(error);
}

function setDraft(plan, origin) {
  draft = plan;
  draftOrigin = origin;
  dirty = false;
  byId("plan-json").value = JSON.stringify(plan, null, 2);
  text("plan-origin", origin);
  byId("plan-preview").replaceChildren(...plan.steps.map(step => {
    const li = document.createElement("li");
    const name = document.createElement("span"), time = document.createElement("time");
    name.textContent = step.mode === "LIVE" ? "Live acquisition" : step.mode === "DISCONNECT"
      ? "Disconnect" : "Replay preceding " + seconds(step.replay_window_ms);
    time.textContent = seconds(step.duration_ms);
    li.append(name, time); return li;
  }));
  updateActions();
}

function authorTask(handler) {
  return async () => {
    try { await handler(); } catch (error) { authorStatus(error.message, true); }
  };
}
byId("preset-run").addEventListener("click", () => {
  if (preset) changeRun("/api/run", {plan: preset.plan, origin: preset.origin}).catch(() => {});
});
byId("load-preset").addEventListener("click", () => {
  if (preset) setDraft(preset.plan, preset.origin);
  authorStatus("Preset loaded for preview.");
});
byId("plan-json").addEventListener("input", () => {
  dirty = true;
  authorStatus("Validate the edits to update the preview.");
  updateActions();
});
byId("apply-plan").addEventListener("click", authorTask(async () => {
  const result = await api("/api/validate", {plan: JSON.parse(byId("plan-json").value)});
  setDraft(result.plan, "Edited plan");
  authorStatus("Edits validated. The preview matches the plan to run.");
}));
byId("import-plan").addEventListener("change", authorTask(async () => {
  const input = byId("import-plan"), file = input.files[0];
  if (!file) return;
  input.value = "";
  if (file.size > 32000) throw new Error("Choose a plan JSON file under 32 KB.");
  const result = await api("/api/validate", {plan: JSON.parse(await file.text())});
  setDraft(result.plan, "Imported plan");
  authorStatus("Imported " + file.name + " for preview.");
}));
byId("generate").addEventListener("click", authorTask(async () => {
  generating = true; updateActions(); authorStatus("Generating a plan…");
  try {
    const result = await api("/api/generate", {text: byId("scenario").value});
    setDraft(result.plan, result.origin); authorStatus("Plan ready for review.");
  } finally { generating = false; updateActions(); }
}));
byId("run-plan").addEventListener("click", authorTask(async () => {
  if (dirty || !draft) return;
  await changeRun("/api/run", {plan: draft, origin: draftOrigin});
  authorStatus("Scenario running.");
  location.hash = "workbench";
}));
byId("save-plan").addEventListener("click", () => {
  if (!draft || dirty) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], {type:"application/json"}));
  const link = document.createElement("a");
  link.href = url; link.download = "ecg-scenario.json"; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

function markSection() {
  const section = ["#author", "#evidence"].includes(location.hash) ? location.hash.slice(1) : "workbench";
  document.body.dataset.view = section;
  byId("station").hidden = section !== "workbench";
  byId("author").hidden = section !== "author";
  byId("evidence").hidden = section !== "evidence";
  if (section === "workbench" && current) drawScopes();
  for (const link of document.querySelectorAll("nav a")) {
    if (link.hash === "#" + section) link.setAttribute("aria-current", "location");
    else link.removeAttribute("aria-current");
  }
}
window.addEventListener("hashchange", markSection);
markSection();
const draftKey = "ecg-replay-lab.scenario";
window.addEventListener("pagehide", () => {
  try {
    sessionStorage.setItem(draftKey, JSON.stringify({
      plan:draft, origin:draftOrigin, text:byId("scenario").value, json:byId("plan-json").value, dirty
    }));
  } catch { /* Browsers can disable session storage. */ }
});
async function loadPreset() {
  try {
    preset = await api("/api/preset");
    if (!draft && !dirty) {
      let saved;
      try { saved = JSON.parse(sessionStorage.getItem(draftKey)); } catch { /* Empty or unavailable. */ }
      if (saved?.plan) {
        try {
          const restored = await api("/api/validate", {plan:saved.plan});
          setDraft(restored.plan, saved.origin || "Restored plan");
          if (typeof saved.text === "string") byId("scenario").value = saved.text;
          if (saved.dirty && typeof saved.json === "string") {
            byId("plan-json").value = saved.json;
            dirty = true;
            authorStatus("Unvalidated edits restored.");
          }
        } catch { setDraft(preset.plan, preset.origin); }
      } else setDraft(preset.plan, preset.origin);
    }
    updateActions();
  } catch { setTimeout(loadPreset, 1000); }
}
updateActions();
loadPreset();
poll();
