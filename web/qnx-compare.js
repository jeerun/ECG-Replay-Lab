import {compareTiming, defaultBudgetUs} from "./qnx-compare-data.js";

const host = document.querySelector("#qnx-compare");
const get = key => document.getElementById("qc-" + key);
const stages = [
  {key:"dispatch_ns", label:"Send → receive"},
  {key:"compute_ns", label:"Receive → done"},
  {key:"return_ns", label:"Done → reply"}
];
const total = {key:"roundtrip_ns",label:"Round trip"};
const names = {heart:"Cardiac solve", low:"Cerebral · low C", high:"Cerebral · high C"};
const arms = Object.keys(names);
const integer = new Intl.NumberFormat("en-US");
const decimal = new Intl.NumberFormat("en-US",{maximumFractionDigits:3});
const micros = n => decimal.format(n / 1000);
const signed = (n, format) => (n > 0 ? "+" : n < 0 ? "−" : "") + format(Math.abs(n));
const cell = (selector, value, container=host) => {container.querySelector(selector).textContent = value;};
const clockFields = ["send_ns","receive_ns","done_ns","reply_ns"];
const clockNames = ["Send","Receive","Done","Reply observed"];
const captures = ["reference","candidate"];

let active = null, reference = null, result = null, selected = "heart", first = true;

function rowMarkup(arm) {
  return `<button id="qc-row-${arm}" type="button" class="qc-row" data-arm="${arm}" aria-pressed="false" aria-controls="qc-detail">
    <span class="qc-arm"><b>${names[arm]}</b><small class="qc-pair"></small></span>
    ${stages.map(stage => `<span class="qc-measure" data-stage="${stage.key}">
      <small>${stage.label}</small><span class="qc-strip" aria-hidden="true"><i></i></span><b></b></span>`).join("")}
    <span class="qc-change"><strong></strong><small></small></span></button>`;
}
host.innerHTML = `<div class="qc-heading"><div><h3>Compare QNX runs</h3><p>Paired guest measurements · active minus reference</p></div>
  <div class="qc-actions"><button type="button" id="qc-example">Open measured pair</button><button type="button" id="qc-save" disabled>Save comparison JSON</button></div></div>
  <div class="qc-settings"><div class="qc-basis"><button type="button" id="qc-pin">Pin active as reference</button>
  <button type="button" id="qc-clear" disabled>Clear</button><button type="button" id="qc-swap" disabled>Swap runs</button></div>
  <label class="qc-budget" for="qc-budget">Allowed round-trip increase <span><input id="qc-budget" type="number" value="${defaultBudgetUs}" min="0" max="1000000" step="1" inputmode="numeric" required aria-describedby="qc-status"> µs / call</span></label></div>
  <div class="qc-summary"><div class="qc-source"><h4>Reference</h4><p id="qc-ref-identity"></p></div><div class="qc-source"><h4>Active</h4><p id="qc-active-identity"></p></div>
  <div class="qc-outcome"><h4>Round-trip budget</h4><b id="qc-verdict" role="status"></b></div></div>
  <p id="qc-status" role="status"></p>
  <div id="qc-results" hidden><div class="qc-chart-head"><div><h4>Elapsed-time change</h4><p id="qc-scale"></p></div><div class="qc-key"><span>Shorter</span><span>Longer</span></div></div>
  <div class="qc-columns" aria-hidden="true"><span>Transaction <small>Reference → active</small></span>${stages.map(s => `<span>${s.label}</span>`).join("")}<span>Round-trip Δ</span></div>
  <div id="qc-rows" role="group" aria-label="Compare the three native transactions">${arms.map(rowMarkup).join("")}</div>
  <section id="qc-detail" aria-labelledby="qc-detail-title"><div class="qc-detail-intro"><h4 id="qc-detail-title"></h4><p>Exact elapsed intervals · ns</p>
    <dl class="qc-pids"><div><dt>Reference caller → worker PID</dt><dd id="qc-ref-pids"></dd></div><div><dt>Active caller → worker PID</dt><dd id="qc-active-pids"></dd></div></dl>
  </div><table class="qc-numbers"><thead><tr><th scope="col">Interval</th><th scope="col">Reference</th><th scope="col">Active</th><th scope="col">Δ ns</th></tr></thead>
    <tbody>${[...stages,total].map(s => `<tr data-interval="${s.key}"><th scope="row">${s.label}</th><td></td><td></td><td></td></tr>`).join("")}</tbody></table></section>
  <details class="qc-clocks"><summary>Inspect original guest timestamps · CLOCK_MONOTONIC</summary><table class="qc-numbers"><thead><tr><th scope="col">Guest event</th><th scope="col">Reference · ns</th><th scope="col">Active · ns</th></tr></thead><tbody>
    ${clockFields.map((key,i) => `<tr data-clock="${key}"><th scope="row">${clockNames[i]}</th><td></td><td></td></tr>`).join("")}
  </tbody></table></details>
  <p class="qc-note">One observation per transaction in each run. Each interval uses its own guest clock.</p></div>`;

// Navigation preferences are independent of the controller's validated native studies.
const preferenceKey = "ecgReplayLab.qnxCompare.preferences.v1";
try {
  const saved = JSON.parse(sessionStorage.getItem(preferenceKey));
  if (saved && Number.isInteger(saved.budget) && saved.budget >= 0 && saved.budget <= 1000000) {
    get("budget").value = String(saved.budget);
  }
  if (arms.includes(saved?.arm)) selected = saved.arm;
} catch {}
window.addEventListener("pagehide", () => {
  try {
    const budget = get("budget").validity.valid ? get("budget").valueAsNumber : defaultBudgetUs;
    sessionStorage.setItem(preferenceKey,JSON.stringify({budget,arm:selected}));
  } catch {}
});

function identity(study) {
  if (!study) return "No run pinned";
  const run = study.heart;
  return `${run.step_pct}% · ${run.mode === "live" ? "live capture" : "recording"} · cardiac worker ${run.receipt.worker_pid}`;
}

function sameCapture(a, b) {
  return a && b && arms.every(arm => {
    const left = a[arm], right = b[arm];
    const fields = [...clockFields,"caller_pid","worker_pid","guest_elf_sha256","waveform_sha256"];
    return left.mode === right.mode && left.step_pct === right.step_pct &&
      fields.every(key => left.receipt[key] === right.receipt[key]);
  });
}

function state(name, verdict, message) {
  host.dataset.state = name;
  get("results").hidden = name !== "ready";
  get("save").disabled = name !== "ready";
  get("swap").disabled = name !== "ready";
  get("clear").disabled = !reference;
  get("pin").disabled = !active;
  get("verdict").textContent = verdict;
  get("status").textContent = message;
}

function select(arm, focus=false) {
  if (!result) return;
  selected = arm;
  host.dataset.selected = arm;
  for (const key of arms) get("row-"+key).setAttribute("aria-pressed",String(key === arm));
  if (focus) get("row-"+arm).focus();
  const row = result.rows.find(r => r.arm === arm);
  get("detail-title").textContent = names[arm];
  for (const [key,prefix] of [["reference","ref"],["candidate","active"]]) {
    const run = row[key];
    get(prefix+"-pids").textContent = run.caller_pid + " → " + run.worker_pid;
  }
  for (const stage of [...stages,total]) {
    const columns = host.querySelectorAll('[data-interval="'+stage.key+'"] td');
    columns[0].textContent = integer.format(row.reference[stage.key]);
    columns[1].textContent = integer.format(row.candidate[stage.key]);
    columns[2].textContent = signed(row.delta[stage.key],n => integer.format(n));
    columns[2].dataset.sign = Math.sign(row.delta[stage.key]);
  }
  for (const key of clockFields) {
    const columns = host.querySelectorAll('[data-clock="'+key+'"] td');
    captures.forEach((tag,i) => {columns[i].textContent = row[tag][key];});
  }
}

function renderChart() {
  const extent = Math.max(1,...result.rows.flatMap(row => stages.map(s => Math.abs(row.delta[s.key]))));
  get("scale").textContent = "One scale for all phases · −" + micros(extent) + " to +" + micros(extent) + " µs";
  for (const row of result.rows) {
    const button = get("row-"+row.arm);
    button.dataset.verdict = row.verdict;
    const pair = micros(row.reference.roundtrip_ns) + " → " + micros(row.candidate.roundtrip_ns) + " µs";
    cell(".qc-pair",pair,button);
    for (const stage of stages) {
      const meter = button.querySelector('[data-stage="'+stage.key+'"]');
      const delta = row.delta[stage.key];
      meter.dataset.sign = Math.sign(delta);
      meter.querySelector("i").style.width = (50 * Math.abs(delta) / extent) + "%";
      cell("b",signed(delta,micros)+" µs",meter);
    }
    cell(".qc-change strong",signed(row.delta.roundtrip_ns,micros)+" µs",button);
    cell(".qc-change small",row.verdict === "OVER" ? "Over budget" : "Within budget",button);
    button.setAttribute("aria-label",names[row.arm]+", round trip "+pair+", change "+signed(row.delta.roundtrip_ns,micros)+" microseconds, "+row.verdict.toLowerCase()+" budget");
  }
  select(selected);
}

function refresh() {
  result = null;
  delete host.dataset.verdict;
  get("ref-identity").textContent = identity(reference);
  get("active-identity").textContent = active ? identity(active) : "Waiting for guest recording";
  const input = get("budget"), budget = input.valueAsNumber;
  const valid = input.validity.valid && Number.isInteger(budget);
  input.setAttribute("aria-invalid",String(!valid));
  if (!valid) return state("error","Check budget","Enter a whole number from 0 to 1,000,000 µs per call.");
  if (!reference || !active) return state("empty","Waiting for pair","Pin this study, then acquire or open another run at the same afterload. Open measured pair loads two saved QNX captures.");
  if (sameCapture(reference,active)) return state("same","Reference pinned","The active study is the pinned capture. Acquire or open a second run at the same afterload.");
  try {result = compareTiming(reference,active,budget);}
  catch (error) {return state("error","Pair unavailable",error.message);}
  host.dataset.verdict = result.verdict;
  state("ready",result.over_count ? result.over_count + " / 3 over budget" : "All 3 within budget","");
  renderChart();
}

function request(name, detail) {document.dispatchEvent(new CustomEvent("circulation:"+name,{detail}));}
get("pin").addEventListener("click",() => {
  reference = active; request("pin-reference",reference); refresh();
});
get("clear").addEventListener("click",() => {
  reference = null; request("clear-reference"); refresh();
});
get("example").addEventListener("click",() => request("open-comparison-example"));
get("swap").addEventListener("click",() => {
  if (result) request("swap-comparison",{reference:active,candidate:reference});
});
get("budget").addEventListener("input",refresh);
get("rows").addEventListener("click",e => {
  const button = e.target.closest("button[data-arm]");
  if (button) select(button.dataset.arm);
});
get("rows").addEventListener("keydown",e => {
  if (!result || !e.target.dataset.arm) return;
  const index = arms.indexOf(e.target.dataset.arm);
  const next = {ArrowRight:(index+1)%3,ArrowDown:(index+1)%3,ArrowLeft:(index+2)%3,ArrowUp:(index+2)%3,Home:0,End:2}[e.key];
  if (next === undefined) return;
  e.preventDefault(); select(arms[next],true);
});
get("save").addEventListener("click",() => {
  if (!result) return;
  const url = URL.createObjectURL(new Blob([JSON.stringify(result,null,2)],{type:"application/json"}));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "qnx-timing-compare-"+result.step_pct+"-"+result.rows[0].reference.worker_pid+"-"+result.rows[0].candidate.worker_pid+".json";
  anchor.click(); setTimeout(() => URL.revokeObjectURL(url),30000);
});
document.addEventListener("circulation:study",e => {
  active = e.detail;
  host.hidden = false; refresh();
  if (first && location.hash === "#qnx-compare") requestAnimationFrame(() => host.scrollIntoView({block:"start"}));
  first = false;
});
document.addEventListener("circulation:comparison-reference",e => {
  reference = e.detail.reference; refresh();
});
document.addEventListener("circulation:comparison-example",e => {
  reference = e.detail.reference; active = e.detail.candidate; refresh();
});
document.addEventListener("circulation:comparison-error",e => {
  // The controller preserves both runs when an open/swap fails. Keep their evidence available.
  get("status").textContent = e.detail;
});

