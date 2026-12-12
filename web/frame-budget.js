import {createReceiverClock} from "./receiver-clock-data.js";
import {createFrameBudget, selectFrameBudget, inspectBudgetPair, verifyFrameBudgetTarget, frameBudgetCsv} from "./frame-budget-data.js";
import {createReceiverAnatomy} from "./receiver-anatomy.js";
import {sweepRequest} from "./rule-sweep-control.js";

const el = id => document.getElementById("fb-" + id);
const root = document.getElementById("frame-budget");
const defaults = {run:"reference", policy:"latest", beat:4, minUs:16000, maxUs:22000, costUs:18750};
const state = {...defaults};
const nsPerMs = 1_000_000, stepUs = 250, fullMaxUs = 40000;
const names = {visible:"Visible in beat", replaced:"Replaced", late:"After beat", missing:"Missing tag", "no-gap":"No native interval"};
const colors = {visible:"#7ddac3", replaced:"#edb07e", late:"#cea6dd", missing:"#c0cdd1", "no-gap":"#94acc0"};
const policyName = {fifo:"FIFO", latest:"Keep latest"};
const clamp = (value,low,high) => Math.max(low, Math.min(high,value));
const cost = us => (us / 1000).toFixed(2);
const nsStamp = ns => (ns / nsPerMs).toFixed(6).replace(/\.?0+$/, "") + " ms";
const validCost = value => Number.isInteger(value) && value >= stepUs && value <= fullMaxUs && value % stepUs === 0;
let heart, refresh, study, sweep, clock, selection, overview, pair, cursorNs = 0, hit;
let archiveFile, archiveResult, pendingCapture, pendingTime, microscope, race, beatScan, pressureScan, pressurePlayback, budgetAudit;
const sessionPrefix = "ecg.frame-budget.study.v1.";
let busy = false, connected = false, animation = 0;
const anatomy = createReceiverAnatomy(el("anatomy"), {seek:seekMs, setRun:value => setSelection("run",value),
  togglePlayback:play, anchor:"#fb-anatomy", comparison:"costs"});

const anatomySteps = document.createElement("div");
anatomySteps.className = "fb-anatomy-steps";
for (const [id,label] of [["previous","← Previous change"],["next","Next change →"]]) {
  const button = document.createElement("button");
  button.id = "fb-anat-"+id;
  button.type = "button";
  button.textContent = label;
  button.disabled = true;
  button.onclick = () => el(id).click();
  anatomySteps.append(button);
}
el("anatomy").querySelector(".ra-tools").append(anatomySteps);

function notice(text) {
  el("message").hidden = !text;
  el("message").textContent = text;
}
function writeLink() {
  if (!selection) return;
  const url = new URL(location.href);
  const params = new URLSearchParams({...state,ms:cursorNs / nsPerMs});
  const view = document.getElementById("ra-view").value;
  const load = document.getElementById("ra-load").value;
  const plane = document.getElementById("ra-plane").value;
  if (view !== "heart") params.set("view",view);
  if (load !== "145") params.set("load",load);
  if (view === "section" && plane !== "10") params.set("plane",plane);
  if (document.getElementById("ra-compare").value === "source") params.set("compare","source");
  if (root.dataset.source !== "archive") {
    params.set("capture",clock.stdoutSha256);
    params.set("audit",study.audit.stdout_sha256);
  }
  const scanOrigin = ["#fb-anatomy","#fb-lineage"].includes(url.hash) ? url.searchParams.get("fromScan") : null;
  if (url.hash === "#fb-beat-scan" || scanOrigin === "1") beatScan?.link(params);
  if (url.hash === "#fb-pressure-residual" || scanOrigin === "pressure") pressureScan?.link(params);
  if (scanOrigin === "1" || scanOrigin === "pressure") params.set("fromScan",scanOrigin);
  microscope?.link(params);
  race?.link(params,inRaceAnatomy());
  if (!["#fb-race","#fb-microscope","#fb-lineage","#fb-beat-scan","#fb-pressure-residual"].includes(url.hash) && document.getElementById("ra-toggle").getAttribute("aria-expanded") === "true") url.hash = "fb-anatomy";
  else if (url.hash === "#fb-anatomy") url.hash = "";
  url.search = params.toString();
  history.replaceState(null,"",url);
}
function readLink() {
  const query = new URLSearchParams(location.search);
  const next = {...defaults};
  for (const key of [...Object.keys(defaults),"ms"]) {
    if (!query.has(key)) continue;
    const value = query.get(key);
    if (query.getAll(key).length !== 1 || !value) throw Error("The link contains an invalid setting.");
    if (key === "run" || key === "policy") next[key] = value;
    else {
      if (!(key === "ms" ? /^\d+(?:\.\d{1,6})?$/ : /^\d+$/).test(value)) throw Error("The link contains an invalid number.");
      next[key] = Number(value);
    }
  }
  if (next.ms !== undefined && (next.ms < 0 || next.ms > clock.beatMs) ||
      !clock.runs.some(row => row.id === next.run) || !Object.hasOwn(policyName,next.policy) ||
      !Number.isInteger(next.beat) || next.beat < 1 || next.beat > clock.beats.length ||
      ![next.minUs,next.maxUs,next.costUs].every(validCost) || next.minUs > next.maxUs) throw Error("The linked settings are outside this study.");
  for (const key of ["view","load","compare"]) {
    const select = document.getElementById("ra-"+key);
    if (query.has(key) && [...select.options].some(option => option.value === query.get(key))) select.value = query.get(key);
  }
  if (race && location.hash==="#fb-anatomy" && query.get("raceView")==="1") document.getElementById("ra-compare").value="race";
  const plane = query.get("plane");
  if (plane !== null && /^-?\d{1,2}$/.test(plane) && Math.abs(Number(plane)) <= 30) document.getElementById("ra-plane").value = plane;
  const {ms,...filters} = next;
  Object.assign(state,filters);
  return ms === undefined ? null : Math.round(ms * nsPerMs);
}
function controls() {
  const locked = busy || !selection;
  microscope?.setLocked(locked,connected);
  race?.setLocked(locked,connected);
  beatScan?.setLocked(locked);
  pressureScan?.setLocked(locked);
  for (const id of ["run","policy","beat","min","max","apply","full","save","open","csv","play","time"]) el(id).disabled = locked;
  for (const id of ["live","audit-file"]) el(id).disabled = locked || !connected;
  const info = connected ? "Record and verify a new QNX guest audit." : "Connect a QNX guest to enable capture and audit.";
  el("live").title = el("audit-file").title = info;
  el("previous").disabled = locked || !selection.flips.some(edge => edge.lowerUs < state.costUs);
  el("next").disabled = locked || !selection.flips.some(edge => edge.lowerUs > state.costUs);
  for (const id of ["previous","next"]) el("anat-"+id).disabled = el(id).disabled;
  const traceButton = document.getElementById("rr-trace-frames");
  if (traceButton) traceButton.disabled = locked || !inRaceAnatomy();
  const distinct=inRaceAnatomy()?Boolean(race.report?.witness):pair?.distinct;
  el("witness").disabled = locked || !distinct;
  el("witness").title = distinct ? "Seek to differing aortic valve states at the same instant." : "No valve state difference between these two displays in this beat.";
  el("grid").setAttribute("aria-disabled",String(locked));
}
function refreshWindow(time = null) {
  const context = {runId:state.run,policy:state.policy,beat:state.beat};
  selection = selectFrameBudget(sweep,{...context,minUs:state.minUs,maxUs:state.maxUs});
  overview = selectFrameBudget(sweep,context);
  for (const key of ["run","policy","beat"]) el(key).value = state[key];
  el("min").value = state.minUs;
  el("max").value = state.maxUs;
  el("tally").textContent = selection.gapTimes.length ? selection.visible + " / " + selection.cells.length + " visible" : selection.cells.length + (selection.cells.length === 1 ? " cost" : " costs") + " · no native interval";
  el("flips").textContent = selection.flips.length + (selection.flips.length === 1 ? " coverage change" : " coverage changes");
  el("bands").innerHTML = selection.bands.map(b => `<tr><td>${cost(b.minUs)}${b.minUs !== b.maxUs ? " – "+cost(b.maxUs) : ""} ms</td><td>${b.count}</td><td data-kind="${b.status}">${names[b.status]}</td></tr>`).join("");
  el("gap").textContent = selection.gapTimes.length
    ? "The native 75% and 145% loads have different aortic valve states at " + selection.gapTimes.join(", ") + " ms. Coverage requires that source sample to reach the display by " + clock.beatMs + " ms."
    : "The native valves close together at this beat’s recorded resolution. Tag 30 still has a queue outcome, but this beat has no closing interval to preserve.";
  selectPair(state.costUs,time);
}
function setSelection(key,value) {
  if (busy || !selection) return;
  stop();
  state[key] = value;
  refreshWindow();
  writeLink();
}
function selectPair(requested,time = null) {
  const maxLeft = Math.max(state.minUs,state.maxUs - stepUs);
  state.costUs = clamp(requested,state.minUs,maxLeft);
  const upperUs = Math.min(state.costUs + stepUs,state.maxUs);
  pair = inspectBudgetPair(sweep,{runId:state.run,beat:state.beat,policy:state.policy,lowerUs:state.costUs,upperUs});
  const singleton = upperUs === state.costUs;
  const rows = selection.cells.filter(cell => cell.costUs === state.costUs || cell.costUs === upperUs);
  el("compare-title").textContent = singleton ? "Selected paint cost" : "Adjacent paint costs";
  el("context").textContent = "Tag 30 · beat " + state.beat + " · " + policyName[state.policy];
  el("pair").innerHTML = rows.map(cell => {
    const fate = cell.replacedNs !== null ? "Replaced by #" + cell.bySlot : cell.finishNs !== null ? "Presented" : "Tag absent";
    const timeNs = cell.finishNs ?? cell.replacedNs;
    return `<article class="fb-side" data-cost-us="${cell.costUs}" data-kind="${cell.status}">
      <header class="fb-pair-head"><h3>${cost(cell.costUs)} <span>ms</span></h3><strong class="fb-outcome">${names[cell.status]}</strong></header>
      <dl><div><dt>Tag 30 fate</dt><dd>${fate}</dd></div>
      <div><dt>Beat-relative event time</dt><dd>${timeNs === null ? "—" : nsStamp(timeNs)}</dd></div>
      <div><dt>Source sample</dt><dd>${cell.sourceMs === null ? "—" : cell.sourceMs + " ms"}</dd></div>
      <div><dt>Within this beat</dt><dd>${cell.presented} shown · ${cell.replaced} replaced</dd></div></dl></article>`;
  }).join("");
  const grid = el("grid");
  grid.setAttribute("aria-valuemin",state.minUs);
  grid.setAttribute("aria-valuemax",maxLeft);
  grid.setAttribute("aria-valuenow",state.costUs);
  grid.setAttribute("aria-valuetext",rows.map(row => cost(row.costUs)+" milliseconds, "+names[row.status]).join(" compared with "));
  cursorNs = time ?? pair.cursorNs;
  microscope?.update(sweep,{runId:state.run,beat:state.beat,policy:state.policy,lowerUs:pair.lowerUs,upperUs:pair.upperUs},budgetAudit,study.clock,pair.distinct?pair.cursorNs:null);
  race?.update(sweep,{runId:state.run,beat:state.beat,policy:state.policy,lowerUs:pair.lowerUs,upperUs:pair.upperUs},budgetAudit,study.clock);
  if(document.getElementById("ra-compare").value==="race" && !race?.report?.candidate)document.getElementById("ra-compare").value="costs";
  renderCursor();
  drawCharts();
  controls();
}
function inRaceAnatomy() {
  return Boolean(race?.report?.candidate && document.getElementById("ra-compare").value==="race");
}
function renderCursor() {
  const raceMode=inRaceAnatomy();
  let {native,lower,upper} = pair.at(cursorNs);
  if(raceMode){
    const samples=clock.beats[state.beat-1].samples;
    [lower,upper]=race.frames(cursorNs).map(f=>f&&{...f,sample:samples[f.sourceMs/clock.stepMs]});
  }
  if(race){
    root.dataset.anatomyMode=raceMode?"race":"budget";
    const pressureReview = raceMode && location.hash === "#fb-anatomy" && new URLSearchParams(location.search).get("fromScan") === "pressure";
    const selected = pressureReview ? pressureScan?.selection : null;
    const pressureVisible = selected?.report === race.report && selected?.beat === state.beat &&
      selected?.load === Number(document.getElementById("ra-load").value);
    pressurePlayback?.(pressureVisible ? selected : null,lower,upper);
    document.getElementById("rr-slow").hidden=!raceMode || pressureVisible;
    const traceButton = document.getElementById("rr-trace-frames");
    if (traceButton) traceButton.hidden = !raceMode;
    document.getElementById("rr-slow").disabled=!race.report?.witness;
    el("anatomy").querySelector(".ra-header p").textContent=raceMode?
      "Recorded and retimed pulse inputs at "+cost(race.report.costUs)+" ms paint, shown at the same beat cursor.":
      "Compare the last completed frame at two paint times using the same replay cursor.";
  }
  for (const [key,value] of Object.entries(state)) root.dataset[key] = value;
  root.dataset.ms = cursorNs / nsPerMs;
  root.dataset.upperUs = pair.upperUs;
  const stamp = frame => frame ? "tag "+frame.slot+" at "+frame.sourceMs+" ms" : "awaiting paint";
  const different = lower && upper ? [75,145].filter(load => lower.sample["open"+load] !== upper.sample["open"+load]) : [];
  const diffs = different.length ? " · valve differs at "+different.map(value=>value+"%").join(" / ") : "";
  el("frame-stamps").textContent = raceMode ? "Recorded · "+stamp(lower)+" / Retimed · "+stamp(upper)+diffs : pair.lowerUs === pair.upperUs ? "Display "+stamp(lower)+" · source "+native.timeMs+" ms" :
    "A · "+stamp(lower)+"   /   B · "+stamp(upper)+diffs;
  el("time").value = cursorNs / nsPerMs;
  el("ms").textContent = nsStamp(cursorNs);
  anatomy.update({heart,beat:state.beat,timeMs:cursorNs / nsPerMs,run:state.run,heldMs:lower?.sourceMs ?? null,
    comparisonFrames:[{label:raceMode?"Recorded input":cost(pair.lowerUs)+" ms paint",ms:lower?.sourceMs ?? null},{label:raceMode?"Retimed input":cost(pair.upperUs)+" ms paint",ms:upper?.sourceMs ?? null}]});
}
function stop() {
  cancelAnimationFrame(animation); animation = 0;
  anatomy.setPlaying(false);
  el("play").setAttribute("aria-pressed","false");
  el("play").textContent = "▶ Play";
  const pressureButton = document.getElementById("pr-slow");
  if (pressureButton) pressureButton.setAttribute("aria-pressed","false");
}
function seekMs(value) {
  if (!pair || busy || !Number.isFinite(value)) return;
  stop();
  cursorNs = clamp(Math.round(value * nsPerMs),0,sweep.endNs);
  renderCursor();
  writeLink();
}
function play() {
  if (!pair || busy) return;
  if (animation) {stop(); writeLink(); return;}
  runPlayback(cursorNs >= sweep.endNs ? 0 : cursorNs,sweep.endNs,4);
}
function runPlayback(startNs,endNs,speedDivisor) {
  const start=performance.now();
  const tick = now => {
    cursorNs = clamp(Math.floor(startNs + (now - start) * nsPerMs / speedDivisor),startNs,endNs);
    renderCursor();
    if (cursorNs >= endNs) {stop(); writeLink();} else animation = requestAnimationFrame(tick);
  };
  anatomy.setPlaying(true);
  el("play").setAttribute("aria-pressed","true");
  el("play").textContent = "Ⅱ Pause";
  animation = requestAnimationFrame(tick);
}

function canvasContext(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return null;
  const scale = Math.min(devicePixelRatio || 1,3);
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const c = canvas.getContext("2d");
  c.scale(canvas.width / w,canvas.height / h);
  return {c,w,h};
}
function drawCharts() {
  if (!selection || !pair) return;
  const view = canvasContext(el("grid"));
  if (!view) return;
  const {c,w,h} = view, left = 45, right = w - 9, top = 35, floor = h - 55;
  const n = selection.cells.length, dx = (right-left)/n;
  const x = index => left+(index+.5)*dx;
  hit = {left,right,dx};
  const eventMs = cell => (cell.finishNs ?? cell.replacedNs) / nsPerMs;
  const times = selection.cells.filter(cell => cell.finishNs !== null || cell.replacedNs !== null).map(eventMs);
  let low = times.length ? Math.floor((Math.min(...times)-2)/5)*5 : 0;
  let high = times.length ? Math.ceil((Math.max(...times)+2)/5)*5 : clock.beatMs;
  if (high-low < 20) {low -= 5; high += 5;}
  const y = t => top + (high - t) / (high-low) * (floor-top);
  const line = (x1,y1,x2,y2,ink,width=1) => {
    c.beginPath(); c.strokeStyle=ink; c.lineWidth=width; c.moveTo(x1,y1); c.lineTo(x2,y2); c.stroke();
  };
  const label = (s,tx,ty,align="left",ink="#aabdbb") => {c.fillStyle=ink;c.textAlign=align;c.fillText(s,tx,ty);};
  c.font = '10px Consolas, monospace';
  c.fillStyle = "#112329";
  c.fillRect(left,top,right-left,floor-top);
  label("Tag 30 event time (ms)",left,14,"left","#c3d5cf");
  for (let i=0;i<=3;i++) {
    const t = low+(high-low)*i/3;
    line(left,y(t),right,y(t),"#30464b");
    label(String(Math.round(t)),left-6,y(t)+3,"right");
  }
  if (clock.beatMs>=low && clock.beatMs<=high) {
    c.setLineDash([4,3]);line(left,y(clock.beatMs),right,y(clock.beatMs),"#cdb4d0");c.setLineDash([]);
    label("Beat end",right-3,y(clock.beatMs)-3,"right","#e0c9e3");
  }
  const axisY = h-30, stripY = floor+6;
  for (let i=0; i<n; i++) {
    const cell=selection.cells[i], px=x(i), ink=colors[cell.status];
    c.fillStyle=ink;
    c.fillRect(left+i*dx+.25,stripY,Math.max(.6,dx-.5),8);
    if (cell.finishNs===null && cell.replacedNs===null) continue;
    const py=y(eventMs(cell));
    line(px,floor,px,py,ink+"38",Math.min(dx*.6,2));
    const r=Math.min(3.5,Math.max(1.2,dx*.35));
    c.beginPath();
    if (cell.replacedNs!==null) {
      c.moveTo(px,py-r-1);c.lineTo(px+r+1,py);c.lineTo(px,py+r+1);c.lineTo(px-r-1,py);c.closePath();
    } else {c.arc(px,py,r,0,Math.PI*2);}
    c.fill();
  }
  const si=(pair.lowerUs-state.minUs)/stepUs, ei=(pair.upperUs-state.minUs)/stepUs;
  const x1=left+si*dx,x2=left+(ei+1)*dx;
  c.strokeStyle="#eceac7";c.lineWidth=1;c.strokeRect(x1+.5,top+.5,Math.max(1,x2-x1-1),stripY+10-top);
  c.fillStyle="#e8e4c9";c.textAlign="center";
  c.fillText(ei===si?"A":dx>=14?"A   B":"A/B",clamp((x1+x2)/2,left+12,right-12),top-5);
  const ticks = Math.min(n,Math.max(2,Math.floor((right-left)/72)));
  for (let i=0;i<ticks;i++) {
    const index = ticks===1 ? 0 : Math.round((n-1)*i/(ticks-1));
    const pos=x(index);
    line(pos,stripY+10,pos,stripY+13,"#51666a");
    label(cost(selection.cells[index].costUs),pos,axisY+2,n>1 && i===0?"left":n>1 && i===ticks-1?"right":"center");
  }
  label("Paint time per frame (ms)",(left+right)/2,h-6,"center","#c3d5cf");
  const full = canvasContext(el("overview"));
  if (!full) return;
  const unit = full.w/overview.cells.length;
  for (const [i,row] of overview.cells.entries()) {
    full.c.fillStyle=colors[row.status];
    full.c.fillRect(i*unit,7,unit+.1,7);
  }
  const begin=(state.minUs/stepUs-1)*unit, after=state.maxUs/stepUs*unit;
  full.c.fillStyle="#09191daa";full.c.fillRect(0,6,begin,9);full.c.fillRect(after,6,full.w-after,9);
  full.c.strokeStyle="#f9e6b9";full.c.strokeRect(begin+.5,3,Math.max(.5,after-begin-1),14);
}
function pickCost(value) {
  if (!selection || busy) return;
  stop();selectPair(value);writeLink();
}
el("grid").onpointerdown = event => {
  if (event.button!==0 || !hit || busy) return;
  const px=event.clientX-el("grid").getBoundingClientRect().left;
  const index=clamp(Math.floor((px-hit.left)/hit.dx),0,selection.cells.length-1);
  pickCost(selection.cells[index].costUs);
};
el("grid").onkeydown = event => {
  const v={ArrowLeft:state.costUs-stepUs,ArrowRight:state.costUs+stepUs,Home:state.minUs,End:state.maxUs};
  if (Object.hasOwn(v,event.key)){event.preventDefault();pickCost(v[event.key]);}
};
for (const key of ["run","policy","beat"]) el(key).onchange = () => {
  setSelection(key,key==="beat"?Number(el(key).value):el(key).value);
};
el("range").onsubmit = event => {
  event.preventDefault();if(busy || !selection)return;
  const minUs=el("min").valueAsNumber, maxUs=el("max").valueAsNumber;
  if (!validCost(minUs) || !validCost(maxUs) || minUs>maxUs) {
    notice("Choose an inclusive range from 250 to 40000 µs in 250 µs steps, with From at or below To.");
    return;
  }
  notice("");stop();Object.assign(state,{minUs,maxUs});refreshWindow();writeLink();
};
el("full").onclick = () => {
  if (busy || !selection) return;
  notice("");stop();Object.assign(state,{minUs:stepUs,maxUs:fullMaxUs});refreshWindow();writeLink();
};
el("previous").onclick = () => {const edge=selection.flips.findLast(row=>row.lowerUs<state.costUs);if(edge)pickCost(edge.lowerUs);};
el("next").onclick = () => {const edge=selection.flips.find(row=>row.lowerUs>state.costUs);if(edge)pickCost(edge.lowerUs);};
el("witness").onclick = () => inRaceAnatomy() ? showRaceAnatomy(race.report.witness.cursorNs,race.report.witness.load) : seekMs(pair.cursorNs/nsPerMs);
el("time").oninput = () => seekMs(el("time").valueAsNumber);
el("time").onkeydown = event => {
  const delta = (event.shiftKey?10:1)*nsPerMs, times={ArrowLeft:cursorNs-delta,ArrowRight:cursorNs+delta,Home:0,End:sweep.endNs};
  if(Object.hasOwn(times,event.key)){event.preventDefault();seekMs(times[event.key]/nsPerMs);}
};
el("play").onclick = play;
el("anatomy").addEventListener("change",event=>{
  if (pair && pressureScan && event.target.id==="ra-load") {stop();renderCursor();}
  writeLink();
});
document.getElementById("ra-toggle").addEventListener("click",writeLink);
document.addEventListener("visibilitychange",()=>{if(document.hidden && animation){stop();writeLink();}});
new ResizeObserver(drawCharts).observe(el("grid"));

function download(name,text,type) {
  const a = document.createElement("a"), url=URL.createObjectURL(new Blob([text],{type}));
  a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
el("save").onclick = () => download("frame-budget-study.json",JSON.stringify(study)+"\n","application/json");
el("csv").onclick = () => download(`frame-budget-${state.run}-${state.policy}-beat-${state.beat}.csv`,frameBudgetCsv(selection),"text/csv;charset=utf-8");
async function check(file) {
  if (file?.schema!=="ecg-frame-budget-study/v1" || !file.clock || !file.audit || Object.keys(file).length!==3)
    throw Error("Choose a complete frame budget study.");
  const nextClock=await createReceiverClock(heart,refresh,file.clock);
  const nextSweep=createFrameBudget(nextClock), proof=await verifyFrameBudgetTarget(nextSweep,file.audit);
  return {nextClock,nextSweep,proof};
}
function commit(file,result,source,time = null) {
  const {proof} = result;
  study=file;clock=result.nextClock;sweep=result.nextSweep;budgetAudit=proof;
  root.dataset.source=source;root.dataset.ready="true";pendingCapture=null;el("request").hidden=true;
  const labels={archive:"Archived QNX audit",live:"Live QNX audit",opened:"Opened QNX audit",restored:"Restored QNX audit",audited:"Saved clock audited on QNX"};
  el("origin").textContent=labels[source];
  el("proof").textContent=proof.guestSystem+" · audit PID "+proof.pid+" · "+proof.cells+" modeled cost / policy results matched guest stdout. Timing input comes from QNX receiver timestamps.";
  el("digests").replaceChildren(...[["Receiver stdout",proof.clockSha256],["Guest audit stdout",proof.stdoutSha256],["Auditor source",proof.auditorSha256]].flatMap(([label,digest])=>{
    const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=label;dd.textContent=digest;return [dt,dd];
  }));
  refreshWindow(time);
  const anchor = location.hash;
  if (["#fb-beat-scan","#fb-pressure-residual"].includes(anchor)) requestAnimationFrame(()=>{
    if (location.hash === anchor) document.getElementById(anchor.slice(1))?.scrollIntoView({block:"start"});
  });
}
// Serialize a checked JSON document with stable object key order. A saved clock can be
// pretty-printed or reordered; a server response must preserve all its underlying values.
function canonical(value) {
  if (Array.isArray(value)) return "["+value.map(canonical).join(",")+"]";
  if (value && typeof value==="object") return "{"+Object.keys(value).sort().map(key=>JSON.stringify(key)+":"+canonical(value[key])).join(",")+"}";
  return JSON.stringify(value);
}
function studyKey(hash,auditHash) {return sessionPrefix+hash+"."+auditHash;}
function remember(file) {
  try {
    const hash=file.clock.stdout_sha256, auditHash=file.audit.stdout_sha256;
    sessionStorage.setItem(studyKey(hash,auditHash),JSON.stringify(file));
    sessionStorage.setItem(sessionPrefix+hash,auditHash);
    return "";
  } catch {
    return "This tab could not retain the acquisition. Save the study JSON to reopen this link.";
  }
}
function matches(file,request) {
  return file.clock.stdout_sha256 === request.clock && (!request.audit || file.audit.stdout_sha256 === request.audit);
}
async function replace(get,source) {
  if (busy || (!selection && !pendingCapture)) return;
  stop();busy=true;controls();el("request-open").disabled=el("use-archive").disabled=true;
  notice(source==="live"?"Recording both receiver runs and auditing paint costs on QNX…":source==="audited"?"Auditing the saved clock on QNX…":"Verifying the selected study…");
  try {
    const file=await get(),result=await check(file);
    if (source==="live" && result.nextClock.stdoutSha256===clock.stdoutSha256) throw Error("The guest returned the active clock. Capture a fresh receiver run.");
    if (pendingCapture && !matches(file,pendingCapture)) throw Error("Choose the saved study for the receiver and audit digests in this link.");
    commit(file,result,source,pendingCapture?pendingTime:null);writeLink();notice(remember(file));
  } catch (error) {notice((selection?"The active study was retained. ":"Could not open this acquisition. ")+error.message);}
  finally {busy=false;controls();el("request-open").disabled=el("use-archive").disabled=false;}
}
el("request-open").onclick = () => el("file").click();
el("use-archive").onclick = () => {
  if (busy || !pendingCapture) return;
  Object.assign(state,defaults);commit(archiveFile,archiveResult,"archive");writeLink();notice("");
};
el("live").onclick = () => replace(()=>sweepRequest("/api/frame-budget/run",{}),"live");
el("open").onclick = () => el("file").click();
el("audit-file").onclick = () => el("clock-file").click();
for (const [id,source] of [["file","opened"],["clock-file","audited"]]) el(id).onchange=()=>{
  const file=el(id).files[0];el(id).value="";if(!file)return;
  replace(async()=>{
    if(file.size>1024*1024)throw Error("Choose a file no larger than 1 MiB.");
    const data=JSON.parse(await file.text());
    if(source==="opened")return data;
    await createReceiverClock(heart,refresh,data);
    const response=await sweepRequest("/api/frame-budget/audit",data);
    if(canonical(response?.clock)!==canonical(data))throw Error("The audit response used a different receiver clock.");
    return response;
  },source);
};
function showQueueAnatomy(ns) {
  showPairedAnatomy(ns,"costs");
}
function showRaceAnatomy(ns,load,view="valve") {
  if(race?.report?.candidate)showPairedAnatomy(ns,"race",load,view);
}
function showPairedAnatomy(ns,mode,load,viewKey="valve") {
  if (!pair || busy || !Number.isSafeInteger(ns) || ns<0 || ns>sweep.endNs) return;
  const view=document.getElementById("ra-view"), compare=document.getElementById("ra-compare");
  const toggle=document.getElementById("ra-toggle");
  view.value=viewKey; compare.value=mode;
  if(load)document.getElementById("ra-load").value=String(load);
  view.dispatchEvent(new Event("change")); compare.dispatchEvent(new Event("change"));
  seekMs(ns/nsPerMs);
  const url=new URL(location.href);url.hash="fb-anatomy";url.searchParams.delete("eventNs");url.searchParams.delete("phase");
  history.replaceState(null,"",url);
  if(toggle.getAttribute("aria-expanded")!=="true") toggle.click();
  writeLink();el("anatomy").scrollIntoView({block:"start"});toggle.focus({preventScroll:true});
}
async function mountQueueMicroscope() {
  const host=el("microscope");if(!host)return;
  try {
    const {createQueueMicroscope}=await import("./queue-microscope.js");
    microscope=createQueueMicroscope(host,{showAnatomy:showQueueAnatomy,download,writeLink});
    for(const container of [document.querySelector(".fb-tools"),anatomySteps]){
      const link=document.createElement("a");link.className="qm-shortcut";link.href="#fb-microscope";
      link.textContent=container===anatomySteps?"Inspect queue decision ↓":"Queue microscope ↓";
      container.append(link);
    }
  } catch(error){host.textContent="Could not open Queue microscope. "+error.message;}
}
function openScanFrame(beat,load,ns,view,origin="1") {
  if (busy || !race?.report?.candidate) return;
  stop();
  if (state.beat !== beat) setSelection("beat",beat);
  if (view === "lineage") race.openLineage(ns,load);
  else showRaceAnatomy(ns,load,view);
  const url = new URL(location.href);
  url.searchParams.set("fromScan",origin);
  history.replaceState(null,"",url);
  writeLink();
  if (view !== "lineage") renderCursor();
}
function wireScan(host,controller,label) {
  controller.restore(new URLSearchParams(location.search));
  const targets = [document.querySelector(".fb-tools"),anatomySteps,document.querySelector("#fb-lineage .rl-header")];
  for (const container of targets) {
    if (!container) continue;
    const link=document.createElement("a");
    link.href="#"+host.id;link.className="rr-shortcut";link.textContent=label;
    link.addEventListener("click",()=>requestAnimationFrame(writeLink));
    container.append(link);
  }
}
function scanLink(host) {
  const url=new URL(location.href);
  url.hash=host.id;
  history.replaceState(null,"",url);
  writeLink();
}
async function mountBeatScan() {
  const host=el("beat-scan");if(!host)return;
  try {
    const {createBeatScan}=await import("./beat-scan.js");
    beatScan=createBeatScan(host,{openFrame:openScanFrame,download,onChange:()=>scanLink(host)});
    wireScan(host,beatScan,"13-beat valve scan");
  } catch(error) {host.textContent="Could not open the beat scan. "+error.message;}
}
function mountPressurePlayback({formatPressure,sampleUnits}) {
  const bar = document.createElement("section");
  bar.id = "pr-playback";bar.hidden = true;bar.setAttribute("aria-label","Displayed pressure at replay cursor");
  bar.innerHTML = `<div><strong id="pr-live-channel"></strong><span id="pr-live-state"></span></div>
    <div class="pr-replay-values"><span>Original <b id="pr-live-original"></b></span><span>Retimed <b id="pr-live-adjusted"></b></span>
    <span>Difference <b id="pr-live-delta"></b></span></div>
    <div class="pr-time-rail" aria-hidden="true"><i></i><b></b></div>
    <button id="pr-slow" type="button" aria-pressed="false">Play pressure interval · 1/50×</button>`;
  el("anatomy").querySelector(".ra-tools").after(bar);
  const field = id => bar.querySelector("#pr-"+id);
  const rail = bar.querySelector(".pr-time-rail"), segment=rail.querySelector("i"), marker=rail.querySelector("b");
  const button=field("slow");
  let startNs,endNs;
  button.onclick=()=>{
    if (busy || bar.hidden || button.disabled) return;
    if (animation) {stop();writeLink();return;}
    seekMs(startNs/nsPerMs);
    button.setAttribute("aria-pressed","true");
    runPlayback(startNs,endNs,50);
  };
  return (selected,original,adjusted)=>{
    bar.hidden=!selected?.study || !selected.peak;
    if (bar.hidden) return;
    const {study,beat,channel,peak,report}=selected;
    const cardiac=study.heart.beats[beat-1].samples, cerebral=study.high.beats[beat-1].samples;
    const value=frame=>{
      if (!frame) return null;
      const index=frame.sourceMs/report.stepMs;
      return sampleUnits(channel==="brain" ? cerebral[index].bed_mmhg : cardiac[index].ao_mmhg);
    };
    const a=value(original), b=value(adjusted);
    const label=frame=>cardiac[frame.sourceMs/report.stepMs].aortic_open;
    field("live-channel").textContent=channel==="brain" ? "Cerebral bed pressure" : "Aortic pressure";
    field("live-original").textContent=a===null ? "—" : formatPressure(a)+" mmHg";
    field("live-adjusted").textContent=b===null ? "—" : formatPressure(b)+" mmHg";
    field("live-delta").textContent=a===null || b===null ? "—" : (b>a?"+":"")+formatPressure(b-a)+" mmHg";
    field("live-state").textContent=!original || !adjusted ? "Awaiting both frames" : label(original)!==label(adjusted)
      ? "Valve states differ" : label(original) ? "Both valves open" : "Both valves closed";
    startNs=Math.max(0,peak.startNs-8*nsPerMs);
    endNs=Math.min(report.beatEndNs,peak.endNs+8*nsPerMs);
    const percent=ns=>100*clamp((ns-startNs)/(endNs-startNs),0,1);
    segment.style.left=percent(peak.startNs)+"%";segment.style.width=(percent(peak.endNs)-percent(peak.startNs))+"%";
    marker.style.left=percent(cursorNs)+"%";
    button.disabled=busy || peak.absUnits===0;
    rail.hidden=peak.absUnits===0;
  };
}
async function mountPressureScan() {
  const host=el("pressure-residual");if(!host)return;
  try {
    const [{createPressureResidual},units]=await Promise.all([import("./pressure-residual.js"),import("./pressure-residual-data.js")]);
    pressurePlayback=mountPressurePlayback(units);
    pressureScan=createPressureResidual(host,{getStudies:()=>anatomy.studiesForReplay(heart),
      onReady:()=>{if (pair && location.hash==="#fb-anatomy") renderCursor();},
      openFrame:(beat,load,ns,view)=>openScanFrame(beat,load,ns,view,"pressure"),download,onChange:()=>scanLink(host)});
    wireScan(host,pressureScan,"Pressure residuals");
  } catch(error) {host.textContent="Could not open pressure residuals. "+error.message;}
}
async function mountReceiptRace() {
  const host=el("race");if(!host)return;
  try {
    const {createReceiptRace}=await import("./receipt-race.js");
    const compare=document.getElementById("ra-compare");
    compare.add(new Option("Recorded / retimed input","race"));
    const slow=document.createElement("button");
    slow.id="rr-slow";slow.type="button";slow.textContent="Slow replay · 1/50×";slow.hidden=true;
    slow.onclick=()=>{
      if(!inRaceAnatomy()||busy)return;
      if(animation){stop();writeLink();return;}
      const r=race.report, selected=Number(document.getElementById("ra-load").value);
      const load=r.exposure[selected].intervals.length?selected:r.witness?.load;
      if(!load)return;
      const intervals=r.exposure[load].intervals;
      const span=intervals.find(s=>s.startNs<=cursorNs && cursorNs<s.endNs)??intervals[0];
      showRaceAnatomy(Math.max(0,span.startNs-8*nsPerMs),load,document.getElementById("ra-view").value);
      runPlayback(cursorNs,Math.min(r.beatEndNs,span.endNs+8*nsPerMs),50);
    };
    anatomySteps.append(slow);
    if (host.hasAttribute("data-frame-lineage")) {
      const trace = document.createElement("button");
      trace.id = "rr-trace-frames";
      trace.type = "button";
      trace.textContent = "Trace these frames";
      trace.hidden = trace.disabled = true;
      trace.onclick = () => {
        if (busy || !inRaceAnatomy()) return;
        stop();
        race.openLineage(cursorNs,Number(document.getElementById("ra-load").value));
      };
      anatomySteps.append(trace);
    }
    race=createReceiptRace(host,{showAnatomy:showRaceAnatomy,getStudies:()=>anatomy.studiesForReplay(heart),download,onScanUpdate:(...args)=>{beatScan?.update(...args);pressureScan?.update(...args);},onLineageChange:open=>{
      const url = new URL(location.href);
      url.hash = open ? "fb-lineage" : "fb-race";
      history.replaceState(null,"",url);
      writeLink();
    },onChange:()=>{
      const url=new URL(location.href);url.hash="fb-race";history.replaceState(null,"",url);
      stop();renderCursor();controls();writeLink();
    }});
    await Promise.all([mountBeatScan(),mountPressureScan()]);
    compare.addEventListener("change",()=>{if(pair){stop();renderCursor();controls();writeLink();}});
    for(const container of [document.querySelector(".fb-tools"),anatomySteps]){
      const link=document.createElement("a");link.className="rr-shortcut";link.href="#fb-race";link.textContent="Receipt race ↓";
      link.addEventListener("click",()=>requestAnimationFrame(writeLink));
      container.append(link);
    }
  }catch(error){host.textContent="Could not open Receipt race. "+error.message;}
}
async function initialize() {
  const mounting=Promise.all([mountQueueMicroscope(),mountReceiptRace()]);
  const [cardiac,replay,file,status]=await Promise.all([sweepRequest("/api/loadstep/archive"),sweepRequest("/api/refresh/archive"),
    sweepRequest("/api/frame-budget/archive"),sweepRequest("/api/frame-budget/status").catch(()=>({live_configured:false}))]);
  await mounting;
  heart=cardiac;refresh=replay;connected=status.live_configured===true;
  const result=await check(file);
  clock=result.nextClock;
  for(const b of clock.beats)el("beat").add(new Option(b.beat,b.beat));
  let time=null;
  try {time=readLink();} catch(error){notice(error.message+" Showing the reference acquisition on beat 4.");}
  archiveFile=file;archiveResult=result;
  const query=new URLSearchParams(location.search);
  if (query.has("capture") || query.has("audit")) {
    const request={clock:query.get("capture"),audit:query.get("audit")};
    const validIds=query.getAll("capture").length===1 && query.getAll("audit").length<=1 &&
      /^[a-f0-9]{64}$/.test(request.clock) && (request.audit===null || /^[a-f0-9]{64}$/.test(request.audit));
    if (!validIds || !matches(file,request)) {
      if (validIds) {
        try {
          const auditHash=request.audit || sessionStorage.getItem(sessionPrefix+request.clock);
          const saved=JSON.parse(sessionStorage.getItem(studyKey(request.clock,auditHash)));
          if (saved && matches(saved,request)) {
            const stored=await check(saved);commit(saved,stored,"restored",time);writeLink();return;
          }
        } catch { /* The linked acquisition can still be supplied as a file. */ }
      }
      pendingCapture=request;pendingTime=time;root.dataset.ready="awaiting-study";el("request").hidden=false;
      el("origin").textContent="Linked QNX acquisition";
      el("request-open").disabled=!validIds;
      el("request-digest").textContent=validIds?"Receiver stdout "+request.clock+(request.audit?" · Audit stdout "+request.audit:""):"The acquisition digest in this link is invalid.";
      notice(validIds?"This tab needs the saved study JSON to open the linked QNX acquisition.":"Open a valid acquisition link or use the archived study.");return;
    }
  }
  commit(file,result,"archive",time);writeLink();
}
initialize().catch(error=>{notice("Could not verify the guest capture. "+error.message);root.dataset.ready="error";el("origin").textContent="Acquisition unavailable";});
