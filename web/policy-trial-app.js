import {createPolicyTrial, getTrialSources as getSources, policyTrialId as identity, downloadTrialJson as download,
  capturePolicyProofs, openPolicyTrace} from "./policy-trial.js";
import {sweepRequest as request} from "./rule-sweep-control.js";
import {inspectPolicyTrial,policyTrialDecision} from "./policy-trial-data.js";
import {createReceiverClock} from "./receiver-clock-data.js";
import {createFrameBudget,verifyFrameBudgetTarget} from "./frame-budget-data.js";
import {inspectReceiptRace} from "./receipt-race-data.js";
import {createReceiverAnatomy} from "./receiver-anatomy.js";
import {pressureUnits} from "./pressure-residual-data.js";

const root=document.getElementById("policy-trial");
const viewer=document.getElementById("pt-anatomy");
const storedCase="ecg.policy-trial.last.v1";
const initial=new URL(location.href);
let requested=initial.searchParams.get("case"), active=null, locked=false, live=false;
let archive, animation=0, advancing=false, publishing=false;
const ui=createPolicyTrial(root,{
  onOpenCase:file=>replaceCase("Opened",async()=>{
    if (file.size>8*1024*1024) throw Error("Choose a case of at most 8 MiB.");
    return JSON.parse(await file.text());
  }),
  onArchive:()=>replaceCase("Archived",getArchive,true),
  onCapture:()=>replaceCase("Live",capture),
  onSaveCase:()=>{if (active) download("policy-trial-case.json",active.file);},
  onExport:()=>{if (active) {
    const {channel,pressureLimit,ageLimitNs}=ui.state;
    download("policy-trial-decision.json",policyTrialDecision(active.trial.report,channel,pressureUnits(pressureLimit),ageLimitNs));
  }},
  onInspect:inspect,
  onChange:()=>{if (!publishing && active) {
    if (!advancing) stop();
    syncAnatomy();
    if (!advancing) writeLink();
  }}
});
ui.restore(initial.searchParams);

const anatomy=createReceiverAnatomy(viewer,{
  comparison:"trial",anchor:"#pt-anatomy",getStudies:()=>active.trial.studies,
  seek:ms=>ui.setCursor(Math.max(active.trial.report.startNs,Math.min(active.trial.report.endNs-1,Math.round(ms*1e6)))),
  togglePlayback:play
});
const byId=id=>document.getElementById(id);
byId("ra-load").addEventListener("change",event=>ui.setLoad(Number(event.target.value)));
byId("ra-view").addEventListener("change",writeLink);
byId("ra-plane").addEventListener("input",writeLink);
byId("ra-toggle").addEventListener("click",()=>{if (!anatomyOpen()) stop();writeLink();});
document.addEventListener("visibilitychange",()=>{if (document.hidden && animation) {stop();writeLink();}});

function status(message,error=false) {ui.setStatus(message,{live,busy:locked,error});}
function getArchive(){
  archive??=request("/api/policy-trial/archive").catch(error=>{archive=null;throw error;});
  return archive;
}
async function capture(){
  if (!live) throw Error("Connect a QNX guest to capture a trial.");
  const run=active?.file.run ?? "reference",costUs=active?.file.costUs ?? 19000;
  const study=await request("/api/frame-budget/run",{});
  if (active && study.clock.stdout_sha256===active.file.study.clock.stdout_sha256) throw Error("The receiver returned the previous capture.");
  const {heart,refresh}=await getSources();
  const clock=await createReceiverClock(heart,refresh,study.clock), sweep=createFrameBudget(clock);
  const audit=await verifyFrameBudgetTarget(sweep,study.audit);
  const report=inspectReceiptRace(sweep,{runId:run,beat:4,policy:"latest",costUs},audit);
  if (!report.candidate) throw Error("The new capture has no read after the tagged frame. Capture again.");
  const proofs=await capturePolicyProofs(study,run,costUs,report.atNs,policy=>
    status("Checking "+(policy==="fifo"?"FIFO":"Keep latest")+" on the QNX replay worker…"));
  return {schema:"ecg-policy-trial/v1",study,run,costUs,atNs:report.atNs,proofs};
}
async function replaceCase(origin,get,ignoreRequested=false){
  if (locked) return;
  stop();locked=true; status(origin==="Live"?"Capturing a fresh QNX receiver clock…":"Checking the receiver study and both QNX receipts…");
  try {
    const [file,inputs]=await Promise.all([get(),getSources()]);
    const trial=await inspectPolicyTrial(file,inputs),id=identity(file);
    if (requested && !ignoreRequested && requested!==id) throw Error("Open the case whose clock and proof hashes match this link.");
    const first=!active;
    active={file,trial,inputs,id,archived:origin==="Archived"};requested=null;
    publishing=true;
    try {ui.update(trial);} finally {publishing=false;}
    if (first) {
      const view=initial.searchParams.get("view"),plane=initial.searchParams.get("plane");
      if (["valve","section","heart"].includes(view)) byId("ra-view").value=view;
      if (plane!==null && /^-?\d{1,2}$/.test(plane) && Math.abs(Number(plane))<=30) byId("ra-plane").value=plane;
    }
    let hint="";
    if (!active.archived) {
      try {sessionStorage.setItem(storedCase,JSON.stringify(file));}
      catch {hint=" Save the case to reopen this capture after reload.";}
    }
    syncAnatomy();writeLink();locked=false;
    status(origin+" QNX case · "+file.run+" receiver · "+Number((file.costUs/1000).toFixed(3))+" ms paint."+hint);
  } catch(error) {
    locked=false;status((active ? "Current case retained. " : "")+error.message,true);
  }
}
function anatomyOpen(){return byId("ra-toggle").getAttribute("aria-expanded")==="true";}
function syncAnatomy(){
  if (!active) return;
  const {cursorNs,beat,load}=ui.state;
  const {trial,file,inputs}=active;
  const frames=trial.at(cursorNs,beat,load);
  byId("ra-load").value=String(load);
  byId("ra-time").min=Math.ceil(trial.report.startNs/1e6);byId("ra-time").max=Math.floor((trial.report.endNs-1)/1e6);
  anatomy.update({heart:inputs.heart,beat,timeMs:cursorNs/1e6,heldMs:frames.latest.sourceMs,run:file.run,
    comparisonFrames:[{label:"FIFO · #"+frames.fifo.slot,ms:frames.fifo.sourceMs},
      {label:"Keep latest · #"+frames.latest.slot,ms:frames.latest.sourceMs}]});
}
function writeLink(){
  if (!active) return;
  const url=new URL(location.href);
  const params=new URLSearchParams();ui.link(params);
  if (!active.archived) params.set("case",active.id);
  const sweepLink=byId("policy-window-link");
  if (sweepLink) {
    const back=new URLSearchParams();
    for (const key of ["channel","pressureLimit","ageLimitNs"]) back.set(key,params.get(key));
    back.set("costUs",active.file.costUs);
    const fromSweep=initial.searchParams.get("sweep");
    if (fromSweep && initial.searchParams.get("case")===active.id) {
      params.set("sweep",fromSweep);
      if (fromSweep!=="archive") back.set("sweep",fromSweep);
      for (const key of ["metric","policy"]) {
        const value=initial.searchParams.get(key);
        if (value){params.set(key,value);back.set(key,value);}
      }
    } else if (!active.archived) back.set("seed",active.id);
    sweepLink.href="/policy-window?"+back;
  }
  if (anatomyOpen()){
    url.hash="pt-anatomy";params.set("view",byId("ra-view").value);
    if(byId("ra-view").value==="section")params.set("plane",byId("ra-plane").value);
  } else if (url.hash==="#pt-anatomy") url.hash="";
  url.search=params;history.replaceState(null,"",url);
}
function stop(){
  if (animation) cancelAnimationFrame(animation);
  animation=0;anatomy.setPlaying(false);
}
function play(){
  if (locked || !active) return;
  if (animation){stop();writeLink();return;}
  const {startNs,endNs}=active.trial.report;
  const from=ui.state.cursorNs>=endNs-1?startNs:ui.state.cursorNs;
  const origin=performance.now();
  anatomy.setPlaying(true);
  const tick=now=>{
    const ns=Math.min(endNs-1,from+Math.floor((now-origin)*1e6/4));
    advancing=true;
    try {ui.setCursor(ns);} finally {advancing=false;}
    if (ns>=endNs-1){stop();writeLink();} else animation=requestAnimationFrame(tick);
  };
  animation=requestAnimationFrame(tick);
}
function inspect(policy,beat,load,cursorNs,view){
  if (locked || !active) return;
  stop();
  if (view!=="lineage"){
    const select=byId("ra-view");select.value=view;select.dispatchEvent(new Event("change"));
    if (!anatomyOpen()) byId("ra-toggle").click();
    syncAnatomy();writeLink();viewer.scrollIntoView({block:"start"});return;
  }
  try {openPolicyTrace(active.file,policy,beat,load,cursorNs);}
  catch(error) {status(error.message,true);}
}
async function initialize(){
  try {live=(await request("/api/frame-budget/status")).live_configured===true;} catch {}
  if (!requested){await replaceCase("Archived",getArchive);return;}
  try {
    const stored=JSON.parse(sessionStorage.getItem(storedCase));
    if (stored && identity(stored)===requested){await replaceCase("Restored",()=>stored);return;}
  } catch {}
  if (initial.searchParams.get("sweep")==="archive") {
    await replaceCase("Sweep",async()=>{
      const sweep=await request("/api/policy-window/archive");
      for (const point of sweep.points) {
        const file={schema:"ecg-policy-trial/v1",study:sweep.study,run:sweep.run,atNs:sweep.atNs,...point};
        if (identity(file)===requested) return file;
      }
      throw Error("This link does not match a bundled cost. Open the saved case.");
    });
    return;
  }
  status("Open the saved QNX case for this link, or choose the archived case.");
}
initialize().catch(error=>status("Could not open the policy trial. "+error.message,true));

