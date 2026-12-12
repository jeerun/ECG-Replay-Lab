import {explainRuleDelta, inspectDeltaSample, ruleDeltaCsv} from "./rule-delta-data.js";
import {loadSampleUrl} from "./studio-load-link.js";

const loads = [75, 145];
const families = ["nominal", "worst"];
const labels = {nominal:"Nominal", worst:"Neighbor"};
const inks = {75:"#79d8c5", 145:"#f0b785"};
const masks = ["neither load", "75% only", "145% only", "both loads"];
const reviewKey = "ecg-regression-case-reviewed-v1";
const cursorKey = "ecg-rule-delta-cursor-v1";
const signed = value => (value >= 0 ? "+" : "−") + Math.abs(value).toFixed(8);
const format = value => value.toLocaleString("en-US");

const markup = `
<section id="rd-inspector" aria-labelledby="rd-title" data-ready="false">
  <header class="rd-header"><div><h2 id="rd-title">Rule change debugger</h2>
    <p id="rd-summary"></p></div><button id="rd-csv" type="button">Export intervals CSV ↓</button></header>
  <div class="rd-counts">
    <div><span>Newly unequal</span><strong id="rd-added"></strong></div>
    <div><span>No longer unequal</span><strong id="rd-removed"></strong></div>
    <div><span>Net change</span><strong id="rd-net"></strong></div>
  </div>
  <div class="rd-picker"><label for="rd-span">Changed interval</label><div>
    <button id="rd-prev-span" type="button" aria-label="Previous changed interval">‹</button>
    <select id="rd-span"></select>
    <button id="rd-next-span" type="button" aria-label="Next changed interval">›</button></div>
    <span id="rd-membership"></span></div>
  <div class="rd-instruments"><div class="rd-scope">
    <div class="rd-scope-heading"><h3>Pressure &amp; hold state</h3><span id="rd-beat"></span></div>
    <div class="rd-key"><span class="rd-key75">75% load</span><span class="rd-key145">145% load</span>
      <span class="rd-key-pending">Waiting</span><span class="rd-key-confirmed">Confirmed</span><span class="rd-key-drop">Dropped</span></div>
    <canvas id="rd-trace" role="img" aria-label="Signed pressure and hold state across the selected beat"></canvas>
    <div class="rd-scrub"><button id="rd-prev-sample" type="button" aria-label="Previous native sample">−4 ms</button>
      <input type="range" id="rd-time" aria-label="Native sample time in this beat">
      <button id="rd-next-sample" type="button" aria-label="Next native sample">+4 ms</button>
      <output id="rd-cursor" for="rd-time"></output></div>
  </div><div class="rd-readout">
    <div class="rd-scope-heading"><h3>At the cursor</h3><span>High − low compliance</span></div>
    <div class="rd-table-wrap"><table class="rd-states"><thead><tr><th scope="col">Rule</th><th scope="col">75% load</th><th scope="col">145% load</th></tr></thead>
    <tbody><tr class="rd-pressure"><th scope="row">ΔP <small>mmHg</small></th><td id="rd-p75"></td><td id="rd-p145"></td></tr>
    <tr><th scope="row">Nominal <small id="rd-rule-nominal"></small></th><td id="rd-nominal-75"></td><td id="rd-nominal-145"></td></tr>
    <tr><th scope="row">Neighbor <small id="rd-rule-worst"></small></th><td id="rd-worst-75"></td><td id="rd-worst-145"></td></tr>
    </tbody></table></div>
    <nav class="rd-links" aria-label="Replay the cursor in 3D">
      <a id="rd-twin" href="#case-twin" title="Go to two-load 3D replay">Twin replay ↗</a>
      <div class="rd-source-rule"><label for="rd-source-rule">Studio rule</label><select id="rd-source-rule"><option value="worst">Neighbor</option><option value="nominal">Nominal</option></select></div>
      <a id="rd-studio75">75% load ↗</a><a id="rd-studio145">145% load ↗</a></nav>
  </div></div>
  <div class="rd-explanation"><div><h3 id="rd-focus"></h3><p id="rd-reason"></p></div>
    <div class="rd-landmarks">
      <button id="rd-onset" type="button"></button><button id="rd-confirm" type="button"></button>
      <button id="rd-reset" type="button"></button></div></div>
  <p id="rd-minimum">Hold states replay the QNX threshold intervals on the host. The two direct QNX replies verify the neighboring rule’s confirmed windows.</p>
</section>`;

function restoreCursor(file, model) {
  const fromRefresh=location.hash==="#case-twin" && new URLSearchParams(location.search).get("return")==="refresh";
  if (!fromRefresh && location.hash !== "#case-delta" && performance.getEntriesByType("navigation")[0]?.type !== "back_forward") return null;
  try {
    const saved = JSON.parse(sessionStorage.getItem(cursorKey));
    if (saved?.crc32 !== file.crc32 || !Number.isInteger(saved.index)) return null;
    const span = model.spans[saved.index];
    if (!span || saved.beat !== span.beat || !Number.isInteger(saved.timeMs) ||
        saved.timeMs < 0 || saved.timeMs > model.periodMs || saved.timeMs % model.stepMs) return null;
    return saved;
  } catch { return null; }
}

function ruleCaption(rule) {
  const symbol = {absolute:"|ΔP| ≥", above:"ΔP ≥", below:"ΔP ≤"}[rule.direction];
  const threshold = rule.direction === "below" ? "−" + rule.thresholdMmhg : rule.thresholdMmhg;
  return symbol + " " + threshold + " mmHg · " + rule.holdMs + " ms";
}

function landmark(button, title, timeMs, go) {
  button.hidden = timeMs == null;
  if (button.hidden) { button.onclick = null; return; }
  button.textContent = title + " · " + timeMs + " ms";
  button.onclick = () => go(timeMs);
}

function describeState(cell, state, rule) {
  cell.dataset.phase = state.phase;
  cell.dataset.outcome = state.outcome;
  const name = {pending:"Waiting", confirmed:"Confirmed", idle:"Idle"}[state.phase];
  const detail = state.phase === "pending" ? state.elapsedMs + " / " + rule.holdMs + " ms" :
    state.phase === "confirmed" ? "at " + state.triggerMs + " ms" : "Outside criterion";
  const tag = document.createElement("b"), note = document.createElement("small");
  tag.textContent = name; note.textContent = detail;
  cell.replaceChildren(tag, note);
}

function drawBeat(canvas, model, rows, span, cursorMs) {
  if (!canvas.clientWidth) return;
  const w = canvas.clientWidth, h = canvas.clientHeight, ratio = Math.min(devicePixelRatio || 1, 2);
  const px = Math.round(w * ratio), py = Math.round(h * ratio);
  if (canvas.width !== px) canvas.width = px;
  if (canvas.height !== py) canvas.height = py;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0); ctx.clearRect(0, 0, w, h);
  const left = 63, right = w - 12, top = 19, base = h - 95, rowGap = 11;
  const x = t => left + t / model.periodMs * (right - left);
  const extreme = Math.max(model.nominalRule.thresholdMmhg, model.worstRule.thresholdMmhg,
    ...rows.map(s => Math.max(Math.abs(s.delta75), Math.abs(s.delta145))));
  const scale = Math.max(2, Math.ceil(extreme / 2) * 2);
  const y = value => top + (base-top) * (scale-value) / (2*scale);
  const slotY = n => base + 13 + n*rowGap + (n >= 2 ? 4 : 0);
  const edge = t => x(Math.max(0, Math.min(model.periodMs, t)));
  function line(x1,y1,x2,y2) {
    ctx.beginPath(); ctx.moveTo(x1,y1); ctx.lineTo(x2,y2); ctx.stroke();
  }
  ctx.font = "10px Consolas, monospace"; ctx.textBaseline = "middle";
  ctx.fillStyle = "#101f24"; ctx.fillRect(0,0,w,h);
  for (const tick of [0,210,420,630,840]) {
    ctx.strokeStyle = "#2c4147"; line(x(tick),top,x(tick),slotY(3)+8);
    ctx.textAlign = tick === 840 ? "right" : tick === 0 ? "left" : "center";
    ctx.fillStyle = "#b4c7bd"; ctx.fillText(tick + (tick === 840 ? " ms" : ""),x(tick),h-9);
  }
  for (const tick of [-scale,0,scale]) {
    ctx.strokeStyle = tick === 0 ? "#4d6264" : "#2c4147"; line(left,y(tick),right,y(tick));
    ctx.fillStyle = "#afc4b9"; ctx.textAlign = "right";
    ctx.fillText((tick > 0 ? "+" : "") + tick,left-7,y(tick));
  }
  ctx.textAlign = "left"; ctx.fillStyle = "#c3d3ca"; ctx.fillText("ΔP mmHg",5,9);
  const x0 = edge(span.startMs-model.stepMs/2), x1 = edge(span.endMs+model.stepMs/2);
  ctx.fillStyle = "rgba(244,188,135,0.10)"; ctx.fillRect(x0,top,x1-x0,slotY(3)+8-top);
  ctx.setLineDash([3,4]); ctx.strokeStyle = "#8b7e69";
  const levels = new Set();
  for (const rule of [model.nominalRule, model.worstRule]) {
    if (rule.direction !== "below") levels.add(rule.thresholdMmhg);
    if (rule.direction !== "above") levels.add(-rule.thresholdMmhg);
  }
  for (const level of levels) line(left,y(level),right,y(level));
  for (const load of loads) {
    ctx.lineWidth = 1.65;ctx.setLineDash(load === 75 ? [] : [5,3]);ctx.strokeStyle = inks[load];
    ctx.beginPath(); rows.forEach((s,i) => i ? ctx.lineTo(x(s.timeMs),y(s["delta"+load])) :
      ctx.moveTo(x(s.timeMs),y(s["delta"+load])));ctx.stroke();
  }
  ctx.setLineDash([]);ctx.lineWidth=1;
  for (const [i,load] of loads.entries()) {
    for (const [j,family] of families.entries()) {
      const rowY = slotY(i*2+j);
      ctx.fillStyle = "#bccbc4"; ctx.textAlign = "right";
      ctx.fillText((family === "nominal" ? "Nom " : "Nbr ") + load + "%",left-5,rowY+3);
      ctx.fillStyle = "#24373c";ctx.fillRect(left,rowY,right-left,7);
      for (const s of rows) {
        const state = s[family][load];
        if (state.phase === "idle") continue;
        const lo = edge(s.timeMs-model.stepMs/2), hi = edge(s.timeMs+model.stepMs/2);
        ctx.fillStyle = inks[load];
        if (state.phase === "pending") {
          ctx.globalAlpha = 0.65; ctx.fillRect(lo,rowY+2,Math.max(0.65,hi-lo-0.55),3); ctx.globalAlpha = 1;
        } else ctx.fillRect(lo,rowY,hi-lo+.12,7);
        if (state.outcome === "dropped" && s.timeMs === state.endMs) {
          const cx = x(s.timeMs);ctx.strokeStyle = "#f9d8aa";ctx.lineWidth = 1.3;
          line(cx-2.4,rowY,cx+2.4,rowY+7);line(cx+2.4,rowY,cx-2.4,rowY+7);ctx.lineWidth = 1;
        }
      }
    }
  }
  const cx = x(cursorMs), point = rows[cursorMs/model.stepMs];
  ctx.strokeStyle = "#f4e9c7";ctx.setLineDash([3,2]);line(cx,top-3,cx,slotY(3)+8);ctx.setLineDash([]);
  for (const load of loads) {
    ctx.beginPath();ctx.arc(cx,y(point["delta"+load]),3,0,2*Math.PI);
    ctx.fillStyle = inks[load];ctx.fill();ctx.strokeStyle = "#142529";ctx.stroke();
  }
}

export function createRuleDeltaInspector(host, {onCursor} = {}) {
  host.innerHTML = markup;
  const el = name => host.querySelector("#rd-"+name);
  const panel = el("inspector"), canvas = el("trace"), range = el("time"), picker = el("span");
  let model, fileId, caseId, rows = [], index = 0, timeMs = 0;
  const current = () => model.spans[index];

  function rememberCursor() {
    if (!model) return;
    try {sessionStorage.setItem(cursorKey, JSON.stringify({crc32:fileId,index,beat:current().beat,timeMs,sourceRule:el("source-rule").value}));}
    catch { /* The inspector can run without tab storage. */ }
  }

  function updateSourceLink(load,span) {
    const family = el("source-rule").value, rule = model[family+"Rule"];
    const link = el("studio"+load);
    link.href = loadSampleUrl(load,span.beat,timeMs,rule,caseId,"delta");
    link.title = labels[family]+" rule · "+load+"% source · beat "+span.beat+", "+timeMs+" ms";
  }

  function seek(ms) {
    if (!model || !Number.isFinite(ms)) return;
    timeMs = Math.max(0,Math.min(model.periodMs,Math.round(ms/model.stepMs)*model.stepMs));
    const point = rows[timeMs/model.stepMs], span = current();
    panel.dataset.ms = timeMs; range.value = timeMs;
    const stamp = "Beat "+span.beat+" · "+timeMs+" ms";
    range.setAttribute("aria-valuetext",stamp);
    el("cursor").textContent = timeMs + " ms";
    el("prev-sample").disabled = timeMs === 0;
    el("next-sample").disabled = timeMs === model.periodMs;
    for (const load of loads) {
      el("p"+load).textContent = signed(point["delta"+load]);
      for (const family of families) {
        describeState(el(family+"-"+load),point[family][load],model[family+"Rule"]);
      }
      updateSourceLink(load,span);
    }
    canvas.setAttribute("aria-label",stamp+". Nominal and neighboring hold states for both loads appear in the cursor table.");
    drawBeat(canvas,model,rows,span,timeMs);
    onCursor?.({beat:span.beat,timeMs});
  }

  function choose(next, start) {
    if (!model || !model.spans[next]) return;
    const span = model.spans[next];
    if (rows[0]?.beat !== span.beat) {
      rows = Array.from({length:1+model.periodMs/model.stepMs},(_,i)=>inspectDeltaSample(model,span.beat,i*model.stepMs));
    }
    index = next;picker.value = String(index);
    panel.dataset.index = index;panel.dataset.beat = span.beat;panel.dataset.kind = span.kind;
    el("beat").textContent = "Beat "+span.beat+" · "+model.stepMs+" ms grid";
    el("prev-span").disabled = index === 0;el("next-span").disabled = index === model.spans.length-1;
    el("membership").textContent = masks[span.beforeMask]+" → "+masks[span.afterMask];
    const changed = (span.beforeMask ^ span.afterMask) === 1 ? 75 : 145;
    const point = rows[span.startMs/model.stepMs];
    const keptFamily = point.nominal[changed].occupied ? "nominal" : "worst";
    const rejectedFamily = keptFamily === "nominal" ? "worst" : "nominal";
    const kept = point[keptFamily][changed], other = point[rejectedFamily][changed];
    el("focus").textContent = changed + "% load · " + labels[keptFamily] + " window only";
    const otherRule = model[rejectedFamily+"Rule"];
    let resetTime = null;
    if (other.outcome === "dropped") {
      const duration = other.endMs-other.startMs;
      el("reason").textContent = "The "+labels[rejectedFamily].toLowerCase()+" excursion lasts "+duration+
        " ms, "+(otherRule.holdMs-duration)+" ms short of its "+otherRule.holdMs+" ms hold.";
      resetTime = Math.min(model.periodMs,other.endMs+model.stepMs);
    } else {
      el("reason").textContent = "At "+span.startMs+" ms this load meets the "+labels[keptFamily].toLowerCase()+
        " threshold. It falls outside the "+labels[rejectedFamily].toLowerCase()+" rule’s qualifying window.";
    }
    landmark(el("onset"),labels[keptFamily]+" onset",kept.startMs,seek);
    landmark(el("confirm"),labels[keptFamily]+" trigger",kept.triggerMs,seek);
    landmark(el("reset"),other.endMs === model.periodMs ? "Beat end" : labels[rejectedFamily]+" reset",resetTime,seek);
    seek(start ?? span.startMs);
  }

  function clear() {
    host.hidden = true; panel.dataset.ready = "false"; model = null;rows = [];
    fileId = caseId = null;picker.replaceChildren();
  }

  function show(file,checked) {
    const nextModel = explainRuleDelta(file,checked);
    clear();model = nextModel;fileId = file.crc32;caseId = null;
    try {
      const savedCase = JSON.parse(sessionStorage.getItem(reviewKey));
      if (savedCase?.crc32 === fileId) caseId = fileId;
    } catch { /* A source link still carries the actual sample and rule. */ }
    host.hidden = false;
    el("summary").textContent = format(model.nominalUnequal)+" → "+format(model.worstUnequal)+
      " unequal samples across "+format(model.sampleCount)+" paired positions.";
    el("added").textContent = "+"+format(model.added);
    el("removed").textContent = model.removed ? "−"+format(model.removed) : "0";
    el("net").textContent = (model.net >= 0 ? "+" : "−") + format(Math.abs(model.net));
    for (const family of families) el("rule-"+family).textContent = ruleCaption(model[family+"Rule"]);
    const options = model.spans.map((span,i) => {
      const option = document.createElement("option");option.value = i;
      option.textContent = (i+1)+"/"+model.spans.length+" · Beat "+span.beat+" · "+span.startMs+"–"+span.endMs+" ms · "+
        (span.kind === "added" ? "+" : "−")+span.count;
      return option;
    });
    picker.replaceChildren(...options);
    range.min = 0;range.max = model.periodMs;range.step = model.stepMs;
    const restored = restoreCursor(file,model);
    el("source-rule").value = restored?.sourceRule === "nominal" ? "nominal" : "worst";
    choose(restored?.index ?? Math.max(0,model.spans.findIndex(s => s.kind === "added")),restored?.timeMs);
    panel.dataset.ready = "true";
  }

  el("source-rule").onchange = () => {if (model) for (const load of loads) updateSourceLink(load,current());};
  picker.onchange = () => choose(Number(picker.value));
  el("prev-span").onclick = () => choose(index-1);
  el("next-span").onclick = () => choose(index+1);
  range.oninput = () => seek(range.valueAsNumber);
  el("prev-sample").onclick = () => seek(timeMs-model.stepMs);
  el("next-sample").onclick = () => seek(timeMs+model.stepMs);
  canvas.addEventListener("click",event => {
    if (!model) return;
    const bounds = canvas.getBoundingClientRect();
    seek((event.clientX-bounds.left-63)/(bounds.width-75)*model.periodMs);
  });
  for (const load of loads) el("studio"+load).addEventListener("click",rememberCursor);
  el("csv").onclick = () => {
    if (!model) return;
    const url = URL.createObjectURL(new Blob([ruleDeltaCsv(model)],{type:"text/csv;charset=utf-8"}));
    const link = document.createElement("a");link.href = url;link.download = "rule-change-"+fileId+".csv";link.click();
    setTimeout(() => URL.revokeObjectURL(url),30000);
  };
  new ResizeObserver(() => {if (model && rows.length) drawBeat(canvas,model,rows,current(),timeMs);}).observe(canvas);
  clear();
  return {show,clear,rememberCursor,seek(beat,ms) {
    if (model && beat === current().beat && Number.isInteger(ms) && ms >= 0 && ms <= model.periodMs && ms % model.stepMs === 0 && ms !== timeMs) seek(ms);
  }};
}
