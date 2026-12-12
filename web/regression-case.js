import {loadSweepSources, sweepRequest} from "./rule-sweep-control.js";
import {verifyRuleSweep} from "./rule-sweep-data.js";
import {assessSweepBudget} from "./rule-sweep-budget.js";
import {computeLoadMap} from "./load-map-data.js";
import {createLoadMapEvidence} from "./load-map-evidence.js";
import {assertDistinct} from "./native-pair.js";
import {loadMapUrl, loadSampleUrl} from "./studio-load-link.js";
import {createRegressionCase, verifyRegressionCase} from "./regression-case-data.js";

const root = document.querySelector("#regression-case");
const el = name => document.getElementById("case-" + name);
const originKey = "ecg-regression-case-input-v1";
const reviewKey = "ecg-regression-case-reviewed-v1";
const directionLabels = {absolute:"Absolute |ΔP|", above:"Positive ΔP", below:"Negative ΔP"};
const format = value => value.toLocaleString("en-US");
const signed = value => (value >= 0 ? "+" : "") + value.toFixed(8);
const sameRule = (left,right) => left && right && left.direction === right.direction &&
  left.thresholdMmhg === right.thresholdMmhg && left.holdMs === right.holdMs;
let view, connected = false, busy = true, navigating = false;
let inspector,twin,nativePair;
const hasAnalysis=document.querySelector("link[data-case-analysis]");
if (hasAnalysis) {
  const [{createRuleDeltaInspector},{createTwinReplay},{createDeltaPair}]=await Promise.all([
    import("./rule-delta.js"),import("./twin-replay.js"),import("./rule-delta-proof.js")
  ]);
  const refreshLink=document.querySelector("[data-refresh-station]") ? position=>{
    const setup=new URLSearchParams({beat:position.beat,ms:position.timeMs});
    if(view?.reviewId)setup.set("caseId",view.reviewId);
    return "/display-refresh?"+setup;
  } : null;
  twin=createTwinReplay(el("twin"),(beat,timeMs)=>inspector.seek(beat,timeMs),{refreshLink,onRefreshLink:()=>inspector.rememberCursor()});
  inspector=createRuleDeltaInspector(el("delta"),{onCursor:position=>twin.update(position)});
  nativePair=createDeltaPair(el("pair"));
}
function focusInvestigation() {
  const hash=location.hash;
  if(!view?.file || !inspector || !["#case-delta","#case-twin"].includes(hash))return;
  if(hash==="#case-twin")twin.open();
  requestAnimationFrame(()=>document.querySelector(hash).scrollIntoView({block:"start"}));
}
window.addEventListener("hashchange",focusInvestigation);

function errorMessage(message = "") {
  el("error").textContent = message;
  el("error").hidden = !message;
}

function toggleControls() {
  el("open").disabled = busy;
  el("example").disabled = busy;
  el("export").disabled = busy || !view?.file;
  el("witness-open").disabled = busy || !view?.crossing;
  el("live").disabled = busy || !connected || !view?.crossing;
  el("live").title = connected ? "Run a separate worker for each load at the worst setting." :
    "Connect a QNX guest to repeat the direct measurement.";
}

function directionUrl(v) {
  const p = new URLSearchParams({direction:v.grid.direction,threshold:v.nominal.thresholdMmhg,
    hold:v.nominal.holdMs,limit:v.nominal.limit});
  return "/rule-sweep?" + p;
}

function linkSweep(v) {
  const link = el("sweep");
  link.href = directionUrl(v);
  try {
    sessionStorage.setItem(originKey,JSON.stringify({sweep:v.sweep,nominal:v.nominal,
      ...(v.file ? {witness:v.file.witness} : {})}));
    link.href += "&from=case";
  } catch { /* The URL still reconstructs the selected nominal rule and budget. */ }
}

function fillGrid(v) {
  const {grid, assessment, nominal} = v;
  const rows = grid.thresholds.filter(t => t >= assessment.thresholdMin && t <= assessment.thresholdMax);
  const holds = grid.holds.filter(h => h >= assessment.holdMin && h <= assessment.holdMax);
  const table = el("grid");
  table.tHead.replaceChildren();
  table.tBodies[0].replaceChildren();
  const header = table.tHead.insertRow();
  function heading(row,caption,scope) {
    const th = document.createElement("th");
    th.textContent = caption;th.scope = scope;row.append(th);
  }
  heading(header,"ΔP / hold","col");
  for (const h of holds) heading(header,h + " ms","col");
  for (const t of rows) {
    const row = table.tBodies[0].insertRow();
    heading(row,t + " mmHg","row");
    for (const h of holds) {
      const cell = grid.cells.find(c => c.thresholdMmhg === t && c.holdMs === h);
      const td = row.insertCell(), isNominal = t === nominal.thresholdMmhg && h === nominal.holdMs;
      td.classList.toggle("exceed",cell.unequal > nominal.limit);
      td.classList.toggle("nominal",isNominal);
      td.classList.toggle("worst",cell === assessment.worst);
      td.textContent = format(cell.unequal);
      td.title = (isNominal ? "Nominal · " : "") + (cell === assessment.worst ? "Worst · " : "") +
        t + " mmHg / " + h + " ms · " + td.textContent + " unequal samples";
      td.setAttribute("aria-label",td.title);
    }
  }
}

function renderBudget(v) {
  const {nominal, nominalCell, assessment, grid} = v;
  const worst = assessment.worst;
  el("budget").textContent = "Budget ≤ " + format(nominal.limit);
  el("settings").textContent = assessment.failed + " / " + assessment.tested + " over budget";
  for (const [name,cell] of [["nominal",nominalCell],["worst",worst]]) {
    el(name).textContent = format(cell.unequal);
    const exceeds = cell.unequal > nominal.limit;
    el(name+"-state").textContent = exceeds ? "EXCEEDS" : "PASS";
    el(name+"-state").dataset.exceed = String(exceeds);
    el(name+"-rule").textContent = cell.thresholdMmhg + " mmHg · " + cell.holdMs + " ms hold";
  }
  el("budget-note").textContent = directionLabels[grid.direction] + " · " + format(grid.sampleCount) +
    " beat/sample positions compared between the 75% and 145% resistance protocols.";
  fillGrid(v);
}

function renderReceipts(v) {
  const {proofs} = v.witnessResult;
  const list = el("workers"), digests = el("digests");
  list.replaceChildren();digests.replaceChildren();
  function field(dl,title,value) {
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = title;dd.textContent = value;dl.append(dt,dd);
  }
  for (const p of proofs) {
    const item = document.createElement("div");item.className = "worker";
    const heading = document.createElement("h3");heading.className = "worker-heading";
    heading.textContent = p.step_pct + "% load";
    const count = document.createElement("strong"), unit = document.createElement("small");
    count.textContent = p.hits.length;unit.textContent = "stops";count.append(unit);
    const dl = document.createElement("dl");
    field(dl,"Worker PID",p.receipt.worker_pid);
    field(dl,"Round trip",(p.receipt.roundtrip_ns / 1e6).toFixed(6) + " ms");
    item.append(heading,count,dl);list.append(item);
    field(digests,p.step_pct + "% worker stdout · SHA-256",p.stdout_sha256);
  }
  field(digests,"Reconstructed samples · CSV SHA-256",v.file.witness.csv_sha256);
  el("proof-note").textContent = v.grid.proofCount + " zero-hold guest replies reconstruct the sweep. Two independent replies at " +
    v.assessment.worst.holdMs + " ms confirm the worst rule’s window boundaries and stop counts.";
}

function occupiedWindow(v) {
  const load = v.cursor.mask === 2 ? 145 : 75;
  const proof = v.witnessResult.proofs.find(p => p.step_pct === load);
  const hit = proof.hits.find(h => h.beat === v.cursor.beat && h.startMs <= v.cursor.timeMs && v.cursor.timeMs <= h.endMs);
  return {load,hit};
}

function renderCursor(v) {
  const c = v.cursor;
  el("trace-body").hidden = !c;
  if (!c) { el("cursor").textContent = "No unequal sample"; return; }
  const rule = v.witnessResult.map.rule;
  el("cursor").textContent = "Beat " + c.beat + " · " + c.timeMs + " ms";
  let caseId;
  try {
    sessionStorage.setItem(reviewKey,JSON.stringify(v.file));
    caseId = v.file.crc32;
  } catch { /* Source navigation still works if tab storage is unavailable. */ }
  v.reviewId=caseId;
  for (const [i,load] of [75,145].entries()) {
    el("delta"+load).textContent = signed(c["delta"+load]);
    el("mask"+load).textContent = c.mask & (1 << i) ? "In window" : "Outside window";
    el("studio"+load).href = loadSampleUrl(load,c.beat,c.timeMs,rule,caseId);
  }
  const {load,hit} = occupiedWindow(v);
  el("map").href = loadMapUrl(load,c.beat,c.timeMs,rule,caseId);
  el("window").hidden = !hit;
  if (hit) {
    el("window-load").textContent = load+"% QNX window";
    el("onset").textContent = hit.startMs+" ms onset";
    el("trigger").textContent = hit.triggerMs+" ms trigger ↗";
    el("trigger").href = loadSampleUrl(load,c.beat,hit.triggerMs,rule,caseId);
    el("trigger").title = "Diamond on trace · Open the QNX hold-confirmation sample in 3D studio";
    el("end").textContent = hit.endMs+" ms end";
  }
  drawScope();
}

function drawScope() {
  if (!view?.cursor || !view.witnessResult) return;
  const canvas = el("trace"), w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(2,window.devicePixelRatio || 1);
  canvas.width = Math.round(w*dpr);canvas.height = Math.round(h*dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr,0,0,dpr,0,0);
  const {map} = view.witnessResult, {cursor} = view;
  const beat = map.beats[cursor.beat-1], samples = beat.samples;
  const ticks = [0,210,420,630,840];
  const peak = Math.max(...samples.map(s => Math.max(Math.abs(s.delta75),Math.abs(s.delta145))),map.rule.thresholdMmhg);
  const extent = Math.max(2,Math.ceil(peak/2)*2);
  const left = 34, right = w-11, top = 12, bottom = h-41;
  const x = t => left + (right-left)*t/map.periodMs;
  const y = p => top + (bottom-top)*(extent-p)/(extent*2);
  function line(a,b,c,d) {
    ctx.beginPath();ctx.moveTo(a,b);ctx.lineTo(c,d);ctx.stroke();
  }
  ctx.font = "10px Consolas, monospace";ctx.textBaseline = "middle";
  for (const n of [-extent,0,extent]) {
    ctx.strokeStyle = n === 0 ? "#456065" : "#30474d";line(left,y(n),right,y(n));
    ctx.fillStyle = "#b2c4bb";ctx.textAlign = "right";ctx.fillText(n,left-5,y(n));
  }
  for (const t of ticks) {
    ctx.strokeStyle = "#284147";line(x(t),top,x(t),bottom);
    ctx.textAlign = t === 840 ? "right" : t === 0 ? "left" : "center";
    ctx.fillStyle = "#b7c7c0";ctx.fillText(t + (t === 840 ? " ms" : ""),x(t),h-7);
  }
  const rule = map.rule;
  const levels = rule.direction === "absolute" ? [-rule.thresholdMmhg,rule.thresholdMmhg] :
    [rule.direction === "above" ? rule.thresholdMmhg : -rule.thresholdMmhg];
  ctx.setLineDash([1,4]);ctx.strokeStyle = "#93866f";
  for (const n of levels) line(left,y(n),right,y(n));
  const colors = ["#78d8c5","#f4bc87"];
  for (const [i,load] of [75,145].entries()) {
    ctx.setLineDash(i ? [5,3] : []);ctx.lineWidth = 1.8;ctx.strokeStyle = colors[i];
    ctx.beginPath();
    samples.forEach((s,j) => j ? ctx.lineTo(x(s.timeMs),y(s["delta"+load])) : ctx.moveTo(x(s.timeMs),y(s["delta"+load])));
    ctx.stroke();ctx.setLineDash([]);ctx.lineWidth = 1;
    const rowY = bottom + 6 + i*7;
    ctx.fillStyle = "#233b3e";ctx.fillRect(left,rowY,right-left,4);
    ctx.fillStyle = colors[i];
    for (const s of beat.spans) if (s.mask & (1 << i)) {
      const lo = x(Math.max(0,s.startMs-map.stepMs/2)), hi = x(Math.min(map.periodMs,s.endMs+map.stepMs/2));
      ctx.fillRect(lo,rowY,Math.max(1,hi-lo),4);
    }
  }
  const cx = x(cursor.timeMs);
  ctx.setLineDash([3,3]);ctx.strokeStyle = "#f6e2bb";line(cx,top,cx,bottom+17);ctx.setLineDash([]);
  for (const [i,key] of ["delta75","delta145"].entries()) {
    ctx.beginPath();ctx.arc(cx,y(cursor[key]),3,0,Math.PI*2);
    ctx.fillStyle = colors[i];ctx.fill();ctx.strokeStyle = "#12262a";ctx.stroke();
  }
  const {load,hit} = occupiedWindow(view);
  if (hit) {
    const tx = x(hit.triggerMs), ty = y(hit.triggerDeltaMmhg);
    ctx.fillStyle = "#f4e4bb";ctx.strokeStyle = "#102126";
    ctx.beginPath();ctx.moveTo(tx,ty-4);ctx.lineTo(tx+4,ty);ctx.lineTo(tx,ty+4);ctx.lineTo(tx-4,ty);ctx.closePath();ctx.fill();ctx.stroke();
  }
  const triggerNote = hit ? " The diamond marks the "+load+"% worker confirmation at "+hit.triggerMs+" ms." : "";
  canvas.setAttribute("aria-label","Cerebral bed pressure differences across beat "+cursor.beat+
    ". The two lower tracks mark confirmed windows. At "+cursor.timeMs+" ms the 75% load is "+
    signed(cursor.delta75)+" mmHg and the 145% load is "+signed(cursor.delta145)+" mmHg."+triggerNote);
}

function display(next,source) {
  view = next;
  el("example").hidden = true;
  el("review").hidden = false;
  const {assessment,nominalCell,nominal} = view;
  const crossing = nominalCell.unequal <= nominal.limit && assessment.worstUnequal > nominal.limit;
  view.crossing = crossing;
  renderBudget(view);
  const verified = Boolean(view.file);
  root.dataset.state = verified ? "verified" : crossing ? "pending" : "no-crossing";
  root.dataset.source = source;
  const sources = {mixed:"Bundled threshold + hold recording",example:"Bundled recording",opened:"Opened case file",sweep:"Rule sensitivity",live:"Direct scans acquired this session"};
  el("provenance").textContent = sources[source];
  el("acquisition").hidden = !crossing;
  el("evidence").hidden = !verified;
  el("ci").hidden = !verified;
  if (inspector) {
    el("analysis-links").hidden=!verified;
    el("alternates").hidden=!verified;
    const other=el("other-example"),mixed=source==="mixed" || view.file?.crc32==="f50569c4";
    other.href=mixed?"/regression-case#case-delta":"/regression-case?example=mixed#case-delta";
    other.textContent=mixed?"Open hold-only example ↗":"Open threshold + hold example ↗";
    if (!verified){inspector.clear();twin.clear();nativePair.clear();}
  }
  if (verified) {
    el("status").textContent = "Regression reproduced";
    const excess = assessment.worstUnequal - nominal.limit;
    el("summary").textContent = "The nominal rule passes. The worst neighboring setting exceeds the budget by " +
      format(excess) + (excess === 1 ? " sample." : " samples.");
    renderCursor(view);renderReceipts(view);
    if(inspector){twin.setCase(view.witnessResult.map);inspector.show(view.file,view);nativePair.show(view.file,view);focusInvestigation();}
    el("command").textContent = "node tools/verify-regression-case.mjs regression-case.json --gate";
  } else if (crossing) {
    el("status").textContent = "Direct check required";
    el("summary").textContent = "The sweep crosses the budget. Attach paired QNX replies for the worst rule to complete this case.";
  } else {
    el("status").textContent = "No qualifying regression";
    el("summary").textContent = nominalCell.unequal > nominal.limit ?
      "The nominal rule already exceeds this budget. Choose a passing nominal setting in Rule sensitivity." :
      "Every setting in this neighborhood passes the budget. Choose another nominal setting or adjust the budget in Rule sensitivity.";
  }
  el("acquire-detail").textContent = (verified ? "Repeat or replace the paired check at " : "Required rule · ") +
    directionLabels[view.grid.direction] + " · " + assessment.worst.thresholdMmhg + " mmHg / " + assessment.worst.holdMs + " ms.";
  linkSweep(view);
  // Each history entry keeps its own reviewed case when a sample is opened in another workstation.
  if (verified) {
    try {
      const url = new URL(location.href);
      if (url.searchParams.get("from") === "review") url.searchParams.set("caseId",view.file.crc32);
      history.replaceState({...history.state,reviewedCase:view.file,reviewSource:source},"",url);
    }
    catch { /* The current view and exported file remain available. */ }
  }
  root.dataset.ready = "true";
  toggleControls();
}

async function openCase(file,source) {
  const {sources,archive} = await loadSweepSources();
  const checked = await verifyRegressionCase(sources,archive,file);
  display({...checked,nominal:file.nominal,sweep:file.sweep,file},source);
}

async function assemble(witness,source) {
  const {sources,archive} = await loadSweepSources();
  const file = await createRegressionCase(sources,archive,view.sweep,witness,view.nominal);
  await openCase(file,source);
}

async function fromSweep() {
  const input = JSON.parse(sessionStorage.getItem(originKey) || "null");
  if (!input?.sweep || !input.nominal) throw Error("This tab has no sweep handoff. Open the case from Rule sensitivity or choose a case file.");
  const {sources,archive} = await loadSweepSources();
  const grid = await verifyRuleSweep(sources,input.sweep,archive);
  const nominal = input.nominal;
  const assessment = assessSweepBudget(grid,nominal.thresholdMmhg,nominal.holdMs,nominal.limit);
  const nominalCell = grid.cells.find(c => c.thresholdMmhg === nominal.thresholdMmhg && c.holdMs === nominal.holdMs);
  display({sweep:input.sweep,grid,nominal,assessment,nominalCell},"sweep");
  if (!view.crossing) return;
  const worst = assessment.worst;
  // A sweep may carry a direct check for its selected cell. Only the worst rule completes this case.
  if (sameRule(input.witness?.rule,worst)) {await assemble(input.witness,"sweep");return;}
  if (worst.direction === "absolute" && worst.thresholdMmhg === 6 && worst.holdMs === 40) {
    await assemble(await sweepRequest("/api/rule-sweep/witness"),"sweep");
  }
}

async function operation(fn,prefix) {
  if (busy) return;
  busy = true;toggleControls();errorMessage();el("run-status").textContent = "";
  root.setAttribute("aria-busy","true");
  try { await fn(); }
  catch (error) {
    errorMessage(prefix + " " + error.message);
    if (!view) {
      root.dataset.state = "error";root.dataset.ready = "true";el("example").hidden = false;
      el("status").textContent = "Case unavailable";el("summary").textContent = "Open a recorded case file or return to Rule sensitivity.";
    }
  } finally {
    busy = false;root.removeAttribute("aria-busy");toggleControls();
  }
}

function chooseFile(id,action,prefix) {
  const input = el(id);
  input.addEventListener("change",() => {
    const file = input.files[0];input.value = "";
    if (!file || busy) return;
    operation(async () => {
      if (file.size > 6*1024*1024) throw Error("Choose a JSON file no larger than 6 MiB.");
      await action(JSON.parse(await file.text()));
    },prefix);
  });
}
el("open").onclick = () => el("file").click();
const openExample = async () => openCase(await sweepRequest("/api/regression-case/example"),"example");
el("example").onclick = () => operation(openExample,"Could not open bundled case.");
el("witness-open").onclick = () => el("witness-file").click();
chooseFile("file",file => openCase(file,"opened"),"Could not open case.");
chooseFile("witness-file",file => assemble(file,"sweep"),"Could not use paired proof.");
el("live").onclick = () => {
  if (el("live").disabled) return;
  operation(async () => {
    const {sources,archive} = await loadSweepSources();
    const {direction,thresholdMmhg,holdMs} = view.assessment.worst;
    const rule = {direction,thresholdMmhg,holdMs}, proofs = [];
    try {
      for (const step_pct of [75,145]) {
        if (navigating) return;
        el("run-status").textContent = "Scanning " + step_pct + "% on QNX…";
        const proof = await sweepRequest("/api/breakpoint/run",{step_pct,rule});
        if (navigating) return;
        if (proof.mode !== "live") throw Error("The worker returned a recorded transaction.");
        for (const prior of view.file?.witness.proofs || []) assertDistinct(proof.receipt,prior.receipt);
        proofs.push(proof);
      }
      await assemble(await createLoadMapEvidence(computeLoadMap(sources,rule),proofs,archive),"live");
    } finally {el("run-status").textContent = "";}
  },"Direct QNX check failed.");
};
el("export").onclick = () => {
  if (!view?.file || busy) return;
  const link = document.createElement("a");
  const url = URL.createObjectURL(new Blob([JSON.stringify(view.file,null,2)+"\n"],{type:"application/json"}));
  link.href = url;link.download = "regression-case.json";link.click();
  setTimeout(() => URL.revokeObjectURL(url),30000);
};
el("sweep").addEventListener("click",() => { if (view) linkSweep(view); });
window.addEventListener("pagehide",() => {navigating = true;});
window.addEventListener("pageshow",() => {navigating = false;});
new ResizeObserver(drawScope).observe(el("trace"));
sweepRequest("/api/breakpoint/status").then(info => {connected = info.live_configured === true;toggleControls();}).catch(() => {});
busy = false;
operation(async () => {
  const state = history.state, query = new URLSearchParams(location.search);
  if (query.get("from") === "review") {
    const ids = query.getAll("caseId"), file = JSON.parse(sessionStorage.getItem(reviewKey) || "null");
    if (query.getAll("from").length !== 1 || ids.length !== 1 || !/^[0-9a-f]{8}$/.test(ids[0]) || file?.crc32 !== ids[0])
      throw Error("The requested case is unavailable in this tab. Open its exported file or choose the bundled example.");
    await openCase(file,"opened");
  } else if (state?.reviewedCase) await openCase(state.reviewedCase,state.reviewSource || "opened");
  else if (query.get("from") === "sweep") await fromSweep();
  else if (hasAnalysis && query.get("example")==="mixed") await openCase(await sweepRequest("/api/regression-case/mixed"),"mixed");
  else await openExample();
},"Could not load case.");
