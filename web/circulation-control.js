import {acquireCirculation, arms, checkCirculationStudy, circulationStudy, defaultPosition, recordedStudy, rememberCirculation} from "./circulation-data.js";

import {bindTimingProfile} from "./qnx-profile-control.js";

const field=id=>document.getElementById("circulation-"+id);
const host=field("acquisition");
host.innerHTML=`<div class="ca-bar"><div class="ca-source"><b id="circulation-source">Opening QNX recordings</b>
<span id="circulation-status" role="status" aria-live="polite"></span></div><div class="ca-actions">
<label for="circulation-step">Afterload</label><select id="circulation-step" disabled>
<option value="75">75%</option><option value="145" selected>145%</option></select>
<button type="button" id="circulation-run" disabled>Run on QNX</button>
<button type="button" id="circulation-recorded" disabled>Open recording</button>
<button type="button" id="circulation-open" disabled>Open study</button>
<input type="file" id="circulation-file" accept=".json,application/json" hidden>
<button type="button" id="circulation-save" disabled>Save study</button></div></div>`;

const tabKey="ecgReplayLab.circulation.v1";
const seen=new Set();
let archives, active, pinnedReference, profileController, configured=false, busy=false;

function message(status,copy) {
  host.dataset.status=status;
  field("status").textContent=copy;
}
function controls() {
  for(const id of ["step","recorded","open"])field(id).disabled=busy || !archives;
  field("run").disabled=busy || !archives || !configured;
  field("run").title=configured ? "Acquire the cardiac experiment and both cerebral responses on QNX."
    : "Connect a QNX guest to acquire a new study.";
  field("save").disabled=busy || !active;
  profileController?.notify();
}
async function get(path,body) {
  const options={cache:"no-store"};
  if(body)Object.assign(options,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const response=await fetch(path,options);
  const data=await response.json().catch(()=>null);
  if(!response.ok || !data)throw Error(data?.error || "The local service returned HTTP "+response.status+".");
  return data;
}
function position() {
  const d=field("study").dataset;
  return {beat:Number(d.beat),time_ms:Number(d.timeMs),compliance_milli:Number(d.complianceMilli)};
}
function present(study,source,label) {
  active=study;
  rememberCirculation(study,seen);
  field("step").value=String(study.heart.step_pct);
  field("source").textContent=label;
  host.dataset.source=source;
  document.dispatchEvent(new CustomEvent("circulation:study",{detail:{
    heart:study.heart,low:study.low,high:study.high,position:study.position,source
  }}));
  message("ready","Matched all "+study.heart.receipt.sample_count.toLocaleString("en-US")+" aortic pressure samples.");
  controls();
}
async function perform(operation, onError) {
  if(busy)return;
  busy=true;controls();
  try {await operation();}
  catch(error){
    if(active)field("step").value=String(active.heart.step_pct);
    message("error",error.message+(active?" The displayed study is still available.":""));
    onError?.(error);
  }
  finally{busy=false;controls();}
}
function useRecording(step,cursor) {
  const study=checkCirculationStudy(recordedStudy(archives,step,cursor),archives);
  present(study,"recorded","Recorded QNX study");
}
field("step").addEventListener("change",()=>perform(()=>useRecording(Number(field("step").value),position())));
field("recorded").addEventListener("click",()=>perform(()=>useRecording(active.heart.step_pct,position())));

function acquireOne(step, onStage) {
  return acquireCirculation(archives,step,async(arm,expected)=>{
    onStage(arm, expected);
    if(arm==="heart"){
      return get("/api/loadstep/run",{step_pct:step});
    }
    return get("/api/brain/run",{step_pct:step,compliance_milli:expected.compliance_milli});
  },seen,position);
}
field("run").addEventListener("click",()=>perform(async()=>{
  const study=await acquireOne(active.heart.step_pct, (arm, expected) => {
    message("loading", arm==="heart" ? "1 / 3 · Running the cardiac afterload protocol on QNX…" :
      (arm==="low"?"2 / 3":"3 / 3")+" · Running the cerebral bed at "+(expected.compliance_milli/1000).toFixed(2)+" mL/mmHg…");
  });
  present(study,"live","Fresh QNX study");
}));
field("open").addEventListener("click",()=>field("file").click());
field("file").addEventListener("change",()=>perform(async()=>{
  const input=field("file"), file=input.files[0];input.value="";if(!file)return;
  message("loading","Checking native waveforms, settings and timing receipts…");
  if(file.size>4*1024*1024)throw Error("Choose a circulation study JSON up to 4 MiB.");
  let value;
  try{value=JSON.parse(await file.text());}catch{throw Error("This file could not be read as JSON.");}
  const study=checkCirculationStudy(value,archives);
  present(study,"file","Opened "+study.heart.mode+" study · "+file.name);
}));
field("save").addEventListener("click",()=>perform(()=>{
  const study=checkCirculationStudy(circulationStudy(active.heart,active.low,active.high,position()),archives);
  const url=URL.createObjectURL(new Blob([JSON.stringify(study)],{type:"application/json"}));
  const anchor=document.createElement("a");
  anchor.href=url;anchor.download="circulation-"+study.heart.step_pct+"-"+study.heart.receipt.worker_pid+".json";
  anchor.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}));

function emitComparison(type, detail) {
  document.dispatchEvent(new CustomEvent("circulation:comparison-" + type, {detail}));
}
document.addEventListener("circulation:pin-reference", () => {
  if (active) pinnedReference=circulationStudy(active.heart, active.low, active.high, position());
});
document.addEventListener("circulation:clear-reference", () => { pinnedReference=null; });

function changeComparison(load) {
  if (busy || !archives) {
    emitComparison("error", "Wait for the current acquisition to finish.");
    return;
  }
  perform(async () => {
    const [reference, candidate]=await load();
    const {compareTiming}=await import("./qnx-compare-data.js");
    compareTiming(reference, candidate, 250);
    rememberCirculation(reference, seen);
    pinnedReference=reference;
    present(candidate, "file", "Opened QNX timing candidate");
    emitComparison("example", {reference, candidate});
  }, error => emitComparison("error", error.message));
}
document.addEventListener("circulation:open-comparison-example", () => {
  changeComparison(async () => {
    const files=await Promise.all([get("/api/timing/reference"), get("/api/timing/repeat")]);
    return files.map(file => checkCirculationStudy(file, archives));
  });
});
document.addEventListener("circulation:swap-comparison", () => {
  changeComparison(() => {
    if (!active || !pinnedReference) throw Error("Choose a reference and a candidate before swapping.");
    const cursor=position();
    return [active, pinnedReference].map(run => circulationStudy(run.heart, run.low, run.high, cursor));
  });
});

function compactStudy(study, cursor) {
  return {step:study.heart.step_pct, position:cursor, mode:study.heart.mode,
    receipts:Object.fromEntries(arms.map(arm => [arm,study[arm].receipt]))};
}
function unpackStudy(memo) {
  const refs=recordedStudy(archives,memo.step,memo.position);
  const runs=arms.map(arm=>({...refs[arm],mode:memo.mode,receipt:memo.receipts[arm]}));
  return checkCirculationStudy(circulationStudy(...runs,memo.position),archives);
}

// A verified run has exactly the reference sample body. Retain only native receipts,
// settings and cursor in tab storage so the full three-run JSON remains a portable export.
window.addEventListener("pagehide",()=>{
  if(!active)return;
  try {
    const memo={...compactStudy(active, position()), opened:host.dataset.source==="file"};
    if (pinnedReference) memo.reference=compactStudy(pinnedReference, pinnedReference.position);
    sessionStorage.setItem(tabKey,JSON.stringify(memo));
  }catch{try{sessionStorage.removeItem(tabKey);}catch{}}
});
function restore() {
  const memo=JSON.parse(sessionStorage.getItem(tabKey));
  if(!memo)return false;
  const study=unpackStudy(memo);
  const source=memo.opened || memo.mode==="live" ? "file" : "recorded";
  present(study,source,source==="recorded"?"Recorded QNX study":"Reopened "+study.heart.mode+" study");
  if (arms.includes(memo.studioArm)) document.getElementById("qt-row-"+memo.studioArm)?.click();
  if (memo.reference) {
    try {
      pinnedReference=unpackStudy(memo.reference);
      rememberCirculation(pinnedReference, seen);
      emitComparison("reference", {reference:pinnedReference});
    } catch {
      pinnedReference=null;
      emitComparison("error", "The saved reference could not be verified. Pin a new reference.");
    }
  }
  return true;
}
profileController = bindTimingProfile({
  archives:() => archives, currentStep:() => active?.heart.step_pct, connected:() => configured,
  busy:() => busy, exclusive:perform, acquire:acquireOne, readExample:() => get("/api/timing/profile"),
  inspect(study, run, arm) {
    present(study, "file", "Opened timing profile · run " + run);
    const row = document.getElementById("qt-row-" + arm);
    row.click();
    row.focus({preventScroll:true});
    document.getElementById("qnx-timeline").scrollIntoView({block:"start"});
  }
});
async function start(){
  Promise.all([get("/api/loadstep/status"),get("/api/brain/status")]).then(status=>{
    configured=status.every(s=>s.live_configured===true);controls();
  }).catch(()=>{});
  try {
    const [heart,brain]=await Promise.all([get("/api/loadstep/archive"),get("/api/brain/archive")]);
    archives={heart,brain};
    for(const load of [75,145])checkCirculationStudy(recordedStudy(archives,load),archives);
    let reopened=false;
    try {reopened=restore();}catch{try{sessionStorage.removeItem(tabKey);}catch{}}
    if (!reopened) useRecording(145,defaultPosition);
    profileController.initialize();
  }catch(error){archives=null;message("error",error.message);controls();}
}
start();
