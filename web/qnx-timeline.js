import {deriveTiming, perfettoTrace} from "./qnx-timing-data.js";

const runs = {
  heart: {name: "Cardiac solve", short: "Cardiac", description: "Ventricular afterload"},
  low: {name: "Cerebral · low C", short: "Cerebral · low C", description: "0.08 mL/mmHg"},
  high: {name: "Cerebral · high C", short: "Cerebral · high C", description: "0.32 mL/mmHg"}
};
const stages = [
  {key: "dispatchNs", id: "send", title: "Send → receive"},
  {key: "computeNs", id: "work", title: "Receive → done"},
  {key: "returnNs", id: "reply", title: "Done → reply"}
];
const events = [
  {field: "sendNs", name: "Send", owner: "Caller"},
  {field: "receiveNs", name: "Receive", owner: "Worker"},
  {field: "doneNs", name: "Done", owner: "Worker"},
  {field: "replyNs", name: "Reply observed", owner: "Caller"}
];
const host = document.querySelector("#qnx-timeline");
const get = id => document.getElementById("qt-" + id);
const ns = new Intl.NumberFormat("en-US");
const decimals = new Intl.NumberFormat("en-US", {maximumFractionDigits: 3});
const clockUnit = duration => duration >= 1e9 ? [1e9, "s"] :
  duration >= 1e6 ? [1e6, "ms"] : duration >= 1e3 ? [1e3, "µs"] : [1, "ns"];
function measured(duration) {
  const [unit, suffix] = clockUnit(duration);
  return decimals.format(duration / unit) + " " + suffix;
}
function niceRange(maximum) {
  const tick = Math.max(1, maximum / 4);
  const power = 10 ** Math.floor(Math.log10(tick));
  const multiple = [1,1.25,1.5,2,2.5,3,4,5,6,8,10].find(n => n * power >= tick);
  return 4 * multiple * power;
}
const columns = [0,1,2,3,4];
const orders = Object.keys(runs);
let study = null, timing = null, selected = "heart", shared = false, wasShown = false;

function rowMarkup(key) {
  const run = runs[key];
  return `<button type="button" class="qt-row" id="qt-row-${key}" data-run="${key}" aria-pressed="false" aria-controls="qt-detail">
    <span class="qt-name"><b>${run.name.replace(/ (C)$/, "\u00a0$1")}</b><small>${run.description}</small></span>
    <span class="qt-track" aria-hidden="true"><i class="qt-zero"></i><i class="qt-span">${stages.map(stage => `<i class="qt-part qt-${stage.id}"></i>`).join("")}</i><i class="qt-end"></i></span>
    <strong class="qt-total"></strong></button>`;
}
host.innerHTML = `<div class="qt-head"><div><h3>IPC timing waterfall</h3><p id="qt-provenance"></p></div>
  <button id="qt-save" type="button" title="Export guest timing in Chrome Trace Event JSON for Perfetto">
    <svg width="15" height="15" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M10 2v9m-3.4-3.5L10 11l3.4-3.5M3 12v4h14v-4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Save trace JSON</button></div>
  <div class="qt-controls"><div class="qt-legend" aria-label="Timing intervals">
  ${stages.map(s => `<span><i class="qt-${s.id}"></i>${s.title}</span>`).join("")}</div>
  <div class="qt-switch" role="group" aria-label="Timing alignment"><button type="button" id="qt-local" aria-pressed="true">Per call</button>
  <button type="button" id="qt-shared" aria-pressed="false" disabled>Live sequence</button></div></div>
  <div class="qt-scale" aria-hidden="true"><span>Transaction</span><span class="qt-ticks">${columns.map(i=>`<i data-tick="${i}"></i>`).join("")}</span><span>Round trip</span></div>
  <div id="qt-rows" role="group" aria-label="QNX transactions">${orders.map(rowMarkup).join("")}</div>
  <div id="qt-detail" role="region" aria-labelledby="qt-title">
    <div class="qt-detail-head"><div><h4 id="qt-title"></h4><p id="qt-actors"></p></div><div class="qt-worker"><span>Worker interval</span><b id="qt-work-duration"></b></div></div>
    <div class="qt-lens"><div class="qt-lens-title"><h5>Transport magnifier</h5><span id="qt-lens-scale"></span></div>
      <div class="qt-micros">${[stages[0],stages[2]].map(s => `<div class="qt-micro"><span>${s.title}</span><div aria-hidden="true"><i id="qt-micro-${s.id}" class="qt-${s.id}"></i></div><b id="qt-dur-${s.id}"></b></div>`).join("")}</div></div>
    <dl class="qt-events" aria-label="Exact guest CLOCK_MONOTONIC timestamps in nanoseconds">${events.map(e => `<div><dt>${e.name}<small>${e.owner}</small></dt><dd id="qt-${e.field}"></dd></div>`).join("")}</dl>
    <p id="qt-origin"></p>
  </div><p class="qt-status" role="status" id="qt-status"></p>`;

function select(key, focus = false) {
  if (!timing) return;
  selected = key;
  host.dataset.selected = key;
  for (const choice of orders) {
    const button = get("row-" + choice);
    button.setAttribute("aria-pressed", String(choice === key));
  }
  if (focus) get("row-" + key).focus();
  const row = timing.rows.find(item => item.key === key);
  get("title").textContent = runs[key].name;
  get("actors").textContent = "Caller PID " + row.callerPid + "  →  Worker PID " + row.workerPid;
  get("work-duration").textContent = measured(row.computeNs);
  get("work-duration").title = ns.format(row.computeNs) + " ns";
  // Transport shares a separate zero-based scale in both small panels.
  const extent = niceRange(Math.max(row.dispatchNs, row.returnNs));
  get("lens-scale").textContent = "0–" + measured(extent) + " · common scale";
  for (const stage of [stages[0], stages[2]]) {
    const duration = row[stage.key];
    get("micro-" + stage.id).style.width = (duration / extent * 100) + "%";
    get("dur-" + stage.id).textContent = measured(duration);
    get("dur-" + stage.id).title = ns.format(duration) + " ns";
  }
  for (const event of events) get(event.field).textContent = row[event.field] + " ns";
  get("origin").textContent = shared ?
    "CLOCK_MONOTONIC · " + measured(timing.spanNs) + " elapsed from first send to final reply, including gaps between transactions." :
    "CLOCK_MONOTONIC · zero is each caller’s send. The four stamps above are absolute guest nanoseconds.";
}

function render() {
  const extent = niceRange(shared ? timing.spanNs : Math.max(...timing.rows.map(r => r.totalNs)));
  const [divisor, unit] = clockUnit(extent);
  host.dataset.alignment = shared ? "sequence" : "local";
  get("shared").disabled = !timing.sharedClock;
  get("shared").title = timing.sharedClock ? "Locate each call against the first cardiac send." :
    "Recorded transactions have separate clock origins.";
  get("local").setAttribute("aria-pressed", String(!shared));
  get("shared").setAttribute("aria-pressed", String(shared));
  get("provenance").textContent = timing.sharedClock ?
    "QNX guest · one live acquisition sequence" :
    "QNX guest · independent recorded transactions";
  for (const i of columns) {
    const tick = host.querySelector('[data-tick="' + i + '"]');
    tick.textContent = decimals.format(extent * i / 4 / divisor) + (i === 4 ? " " + unit : "");
  }
  for (const row of timing.rows) {
    const button = get("row-" + row.key);
    const offset = shared ? row.offsetNs : 0;
    const track = button.querySelector(".qt-track");
    track.style.setProperty("--qt-start", (100 * offset / extent) + "%");
    track.style.setProperty("--qt-size", (100 * row.totalNs / extent) + "%");
    stages.forEach(s => {
      const section = track.querySelector(".qt-" + s.id);
      section.style.width = (row.totalNs ? row[s.key] / row.totalNs * 100 : 0) + "%";
    });
    button.querySelector(".qt-total").textContent = measured(row.totalNs);
    button.setAttribute("aria-label", runs[row.key].name + ", round trip " + ns.format(row.totalNs) + " nanoseconds");
    button.title = runs[row.key].description + " · " + ns.format(row.totalNs) + " ns round trip";
  }
  select(selected);
}
get("rows").addEventListener("click", e => {
  const button = e.target.closest("button[data-run]");
  if (button) select(button.dataset.run);
});
get("rows").addEventListener("keydown", e => {
  if (!timing || !e.target.dataset.run) return;
  const index = orders.indexOf(e.target.dataset.run);
  const next = {ArrowRight: (index+1)%3, ArrowDown: (index+1)%3,
    ArrowLeft: (index+2)%3, ArrowUp: (index+2)%3, Home: 0, End: 2}[e.key];
  if (next === undefined) return;
  e.preventDefault(); select(orders[next], true);
});
get("local").addEventListener("click", () => { if (timing) { shared = false; render(); } });
get("shared").addEventListener("click", () => { if (timing?.sharedClock) { shared = true; render(); } });
get("save").addEventListener("click", () => {
  if (!study) return;
  try {
    const trace = perfettoTrace(study);
    const url = URL.createObjectURL(new Blob([JSON.stringify(trace)], {type: "application/json"}));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "qnx-ipc-" + timing.mode + "-" + study.heart.step_pct + "-" + timing.rows[0].workerPid + ".json";
    anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
    get("status").textContent = "Trace exported · Chrome Trace Event JSON for Perfetto.";
  } catch (error) {
    get("status").textContent = "Trace export failed. " + error.message;
  }
});
document.addEventListener("circulation:study", e => {
  try {
    const nextTiming = deriveTiming(e.detail);
    timing = nextTiming; study = e.detail; shared = false;
    render(); host.dataset.ready = "true"; host.hidden = false;
    get("status").textContent = "";
    if (!wasShown && location.hash === "#qnx-timeline") requestAnimationFrame(() => host.scrollIntoView({block: "start"}));
    wasShown = true;
  } catch (error) {
    timing = null; study = null; host.dataset.ready = "false"; host.hidden = false;
    get("status").textContent = "Guest timing unavailable. " + error.message;
  }
});
