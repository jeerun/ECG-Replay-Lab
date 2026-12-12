import {createPolicyWindow} from "./policy-window.js";
import {createWindowAnatomy} from "./policy-window-anatomy.js";
import {inspectPolicyWindow} from "./policy-window-data.js";
import {inspectPolicyTrial} from "./policy-trial-data.js";
import {getTrialSources, policyTrialId, downloadTrialJson, capturePolicyProofs, openPolicyTrace} from "./policy-trial.js";
import {FRAME_COSTS_US} from "./frame-budget-data.js";
import {sweepRequest} from "./rule-sweep-control.js";

const initial=new URLSearchParams(location.search);
const trialKey="ecg.policy-trial.last.v1";
const sweepKey="ecg.policy-window.last.v1";
let wantedSweep=initial.get("sweep"), wantedSeed=initial.get("seed");
let active=null, seed=null, connected=false, busy=false;

const ui=createPolicyWindow(document.getElementById("policy-window"),{
  onChange:()=>{
    pair.update(active?.checked,ui.position);
    writeLink();
  },
  onInspect:inspect,
  onOpen:file=>load("Opened",async()=>{
    if (file.size>8*1024*1024) throw Error("Choose a file of at most 8 MiB.");
    return JSON.parse(await file.text());
  }),
  onCapture:()=>load("Live",capture),
  onArchive:()=>load("Archived",()=>sweepRequest("/api/policy-window/archive"),true),
  onSave:()=>{if (active) downloadTrialJson("policy-window.json",active.file);},
  onExport:decision=>{if (active) downloadTrialJson("policy-window-decision.json",decision);}
});
const pairHost=document.getElementById("pw-pair");
const pair=createWindowAnatomy(pairHost,{onChange:writeLink});
if (pairHost.hasAttribute("data-interval-timeline")) {
  const open=document.getElementById("pw-open");
  open.textContent="Open file…";
  open.title="Open a receiver trial, paint cost sweep or exported valve trace";
}
ui.restore(initial);
pair.restore(initial);

function status(message,error=false) {
  ui.setStatus(message,{busy,live:connected && Boolean(active || seed),error});
}

async function fingerprint(file) {
  // The individually verified transcripts already bind all native inputs and worker selections.
  const ids=[file.study.clock.stdout_sha256,file.study.audit.stdout_sha256,file.run,file.atNs,
    ...file.points.flatMap(p=>[p.costUs,p.proofs.fifo.stdout_sha256,p.proofs.latest.stdout_sha256])];
  const bytes=new TextEncoder().encode(JSON.stringify(ids));
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  return Array.from(digest,b=>b.toString(16).padStart(2,"0")).join("");
}

function writeLink() {
  if (!active && !seed) return;
  const params=new URLSearchParams();
  ui.link(params);
  if (active) pair.link(params);
  if (active && !active.archived) params.set("sweep",active.id);
  if (seed) params.set("seed",policyTrialId(seed));
  const url=new URL(location.href);
  url.search=params;
  history.replaceState(null,"",url);
}

function retain(key,file) {
  try {sessionStorage.setItem(key,JSON.stringify(file));return true;} catch {return false;}
}

async function restoreTrace(trace) {
  if (!active) throw Error("Open the matching QNX sweep before loading this valve trace.");
  const {verifyValveTrace}=await import("./policy-trace-import.js");
  const checked=verifyValveTrace(active.checked,trace);
  const {leftCostUs,rightCostUs,policy,beat,load}=checked.selection;
  const params=new URLSearchParams({costUs:leftCostUs,policy,pairNeighbor:rightCostUs,pairBeat:beat,
    pairLoad:load,pairCursorNs:checked.replayCursorNs,pairView:"valve",pairOpen:1,pairZoom:1});
  ui.restore(params);
  pair.restore(params);
  pair.update(active.checked,ui.position);
  const url=new URL(location.href);
  url.hash="pw-pair";history.replaceState(null,"",url);
  pairHost.scrollIntoView({block:"start"});
  return "Verified trace · "+checked.intervalCount+" disagreement intervals · cursor "+
    checked.replayCursorNs.toLocaleString("en-US")+" ns.";
}

async function load(origin,get,discardLink=false) {
  if (busy) return;
  busy=true;status("Checking the receiver study and QNX worker receipts…");
  try {
    const [file,inputs]=await Promise.all([get(),getTrialSources()]);
    let message;
    if (file?.otherData?.schema==="ecg-valve-timeline/v1" && pairHost.hasAttribute("data-interval-timeline")) {
      message=await restoreTrace(file);
    } else if (file?.schema==="ecg-policy-trial/v1") {
      await inspectPolicyTrial(file,inputs);
      if (!discardLink && (wantedSweep || (wantedSeed && wantedSeed!==policyTrialId(file))))
        throw Error("Open the file that matches the receiver and native proofs in this link.");
      seed=file;active=null;ui.update(null);pair.update(null);
      retain(trialKey,file);
      message="Verified "+file.run+" receiver · "+file.costUs/1000+" ms trial. "+
        (connected ? "Run the sweep on QNX to check five costs on these same reads." : "Connect a QNX guest to sweep this trial, or open a saved sweep.");
    } else {
      const checked=await inspectPolicyWindow(file,inputs),id=await fingerprint(file);
      if (!discardLink && (wantedSeed || (wantedSweep && wantedSweep!==id)))
        throw Error("Open the saved sweep matching this link.");
      active={file,checked,id,archived:origin==="Archived"};seed=null;
      ui.update(checked);
      pair.update(checked,ui.position);
      const retained=active.archived || retain(sweepKey,file);
      message=origin+" QNX sweep · "+file.run+" receiver · "+checked.points.length+" verified costs · read at "+
        file.atNs.toLocaleString("en-US")+" ns."+(retained?"":" Save this sweep to reopen it after reload.");
    }
    wantedSweep=null;wantedSeed=null;
    writeLink();busy=false;status(message);
  } catch(error) {
    busy=false;
    status((active?"Current sweep retained. ":seed?"Current trial retained. ":"")+error.message,true);
  }
}

async function capture() {
  const source=seed || active?.file;
  if (!connected || !source) throw Error("Open a verified receiver study and connect a QNX guest.");
  let costs;
  if (seed) {
    const index=FRAME_COSTS_US.indexOf(seed.costUs);
    const start=Math.max(0,Math.min(FRAME_COSTS_US.length-5,index-2));
    costs=FRAME_COSTS_US.slice(start,start+5);
  } else costs=source.points.map(p=>p.costUs);
  const {study,run,atNs}=source,points=[];
  for (const [index,costUs] of costs.entries()) {
    const proofs=await capturePolicyProofs(study,run,costUs,atNs,policy=>{
      status("Running cost "+(index+1)+"/"+costs.length+" on QNX · "+(costUs/1000).toFixed(2)+
        " ms · "+(policy==="fifo"?"FIFO":"Keep latest")+"…");
    });
    points.push({costUs,proofs});
  }
  return {schema:"ecg-policy-window/v1",study,run,atNs,points};
}

function inspect({costUs,policy,metric,cursorNs,beat,load,view}) {
  if (busy || !active) return;
  const point=active.checked.points.find(p=>p.costUs===costUs);
  if (!point) return;
  try {
    if (view==="lineage") {openPolicyTrace(point.file,policy,beat,load,cursorNs);return;}
    const cached=retain(trialKey,point.file);
    if (!cached && !active.archived) throw Error("This tab could not retain the selected trial for anatomical replay.");
    const {channel,pressureLimit,ageLimitNs}=ui.state;
    const params=new URLSearchParams({case:policyTrialId(point.file),sweep:active.archived?"archive":active.id,
      costUs,policy,metric,channel,pressureLimit,ageLimitNs,cursorNs,beat,load,view});
    location.assign("/policy-trial?"+params+"#pt-anatomy");
  } catch(error) {status(error.message,true);}
}

async function initialize() {
  try {connected=(await sweepRequest("/api/frame-budget/status")).live_configured===true;} catch {}
  if (!wantedSweep && !wantedSeed) {
    await load("Archived",()=>sweepRequest("/api/policy-window/archive"));
    return;
  }
  let saved;
  try {saved=JSON.parse(sessionStorage.getItem(wantedSeed?trialKey:sweepKey));} catch {}
  if (saved) {await load("Restored",()=>saved);return;}
  status("Open the saved "+(wantedSeed?"trial":"sweep")+" for this link, or choose the archived sweep.");
}
initialize().catch(error=>status(error.message,true));
