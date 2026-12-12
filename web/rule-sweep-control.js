import {prepareLoadMap} from "./load-map-data.js";
import {SWEEP_THRESHOLDS,SWEEP_SCHEMA,verifyRuleSweep} from "./rule-sweep-data.js";
import {scanBreakpoints} from "./studio-breakpoint-data.js";
import {verifyNativeBreakpoint} from "./studio-native-breakpoint.js";
import {assertDistinct} from "./native-pair.js";

const directions=["absolute","above","below"];
const requests=SWEEP_THRESHOLDS.length*2;
export async function sweepRequest(path,body){
  const options={cache:"no-store"};
  if(body)Object.assign(options,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const res=await fetch(path,options);
  const result=await res.json();
  if(!res.ok)throw Error(result.error || "HTTP "+res.status);
  return result;
}
const targetEvents=new EventTarget();
let targetInUse=false;
export const sweepTarget={
  watch(fn){targetEvents.addEventListener("change",fn);},
  get busy(){return targetInUse;},
  take(){
    if(targetInUse)return false;
    targetInUse=true;targetEvents.dispatchEvent(new Event("change"));return true;
  },
  release(){targetInUse=false;targetEvents.dispatchEvent(new Event("change"));}
};
let baseTask;
export function loadSweepSources(){
  baseTask??=Promise.all([sweepRequest("/api/loadstep/archive"),sweepRequest("/api/brain/archive"),sweepRequest("/api/breakpoint/archive")])
    .then(([heart,brain,archive])=>({sources:prepareLoadMap({heart,brain}),archive}))
    .catch(error=>{baseTask=null;throw error;});
  return baseTask;
}
export function createSweepControl(host,{onGrid,caseReturn}){
  host.classList.add("rs-instrument");
  host.innerHTML=`<div class="rs-section-head"><h2>QNX acquisition</h2><div>
    <label>Direction <select id="sw-direction"><option value="absolute">Absolute |ΔP|</option><option value="above">Positive ΔP</option><option value="below">Negative ΔP</option></select></label>
    <button id="sw-run" type="button" disabled>Run 18 scans on QNX</button><button id="sw-cancel" type="button" hidden>Cancel sweep</button>
    <button id="sw-proof-open" type="button">Open proof</button><button id="sw-proof-save" type="button" disabled>Save proof</button>
    <button id="sw-retry" type="button" hidden>Retry recording</button>
    <input type="file" id="sw-proof-file" accept=".json,application/json" hidden></div></div>
    <p id="sw-worker-status" role="status">Opening QNX evidence…</p><progress id="sw-progress" aria-label="Completed QNX scans" value="0" max="18" hidden></progress>
    <p id="sw-worker-note" role="status"></p>`;
  const get=id=>host.querySelector("#sw-"+id);
  const direction=get("direction"),run=get("run"),cancel=get("cancel"),open=get("proof-open"),save=get("proof-save");
  const input=get("proof-file"),status=get("worker-status"),note=get("worker-note"),progress=get("progress"),retry=get("retry");
  const initial=new URLSearchParams(location.search).get("direction");
  if(directions.includes(initial))direction.value=initial;
  const recorded=new Map(),available=new Map(),seen=[];
  let current,operation=null,loading=false,ticket=0,connected=false;
  async function recordedView(dir){
    if(!recorded.has(dir)){
      const task=Promise.all([loadSweepSources(),sweepRequest("/api/rule-sweep/"+dir)]).then(async ([{sources,archive},file])=>{
        if(file.direction!==dir)throw Error("The bundled sweep has a different direction.");
        return {file,grid:await verifyRuleSweep(sources,file,archive),source:"recorded"};
      }).catch(error=>{recorded.delete(dir);throw error;});
      recorded.set(dir,task);
    }
    return recorded.get(dir);
  }
  function controls(){
    const busy=operation!==null;
    direction.disabled=busy;run.disabled=sweepTarget.busy || busy || loading || !connected || !current;
    run.title=connected?"Run nine thresholds in order at both loads.":"Connect a QNX guest for a new acquisition.";
    cancel.hidden=!busy;cancel.disabled=Boolean(operation?.cancelled);
    open.disabled=busy || loading;save.disabled=!current || busy || loading;
    progress.hidden=!busy;
  }
  function remember(receipt){
    if(!seen.some(prior=>prior.caller_pid===receipt.caller_pid && prior.send_ns===receipt.send_ns))seen.push(receipt);
  }
  function publish(view){
    onGrid(view.grid,view.file);
    current=view;available.set(view.file.direction,view);
    for(const p of view.file.proofs)remember(p.receipt);
    direction.value=view.file.direction;host.dataset.source=view.source;
    const label={recorded:"Recorded QNX sweep",opened:"Reopened QNX sweep",live:"Live QNX sweep"}[view.source];
    status.textContent=label+" · 18 verified replies · 99 reconstructed rules";
    retry.hidden=true;
  }
  async function selectDirection(){
    const dir=direction.value,id=++ticket;
    loading=true;retry.hidden=true;note.textContent="Checking the "+dir+" sweep…";controls();
    try{
      const view=available.get(dir) || await recordedView(dir);
      if(id!==ticket)return;
      publish(view);note.textContent="";
    }catch(error){
      if(id!==ticket)return;
      if(current)direction.value=current.file.direction;
      else status.textContent="No verified sweep is open.";
      retry.hidden=false;retry.dataset.direction=dir;note.textContent="Recording check failed. "+error.message;
    }finally{if(id===ticket){loading=false;controls();}}
  }
  direction.onchange=selectDirection;
  retry.onclick=()=>{direction.value=retry.dataset.direction;selectDirection();};
  function stop(){
    if(!operation)return;
    operation.cancelled=true;
    note.textContent="Cancelling the sweep. Waiting for any outstanding request.";
    controls();
  }
  cancel.onclick=stop;
  window.addEventListener("pagehide",()=>{if(operation)operation.cancelled=true;});
  run.onclick=async()=>{
    if(run.disabled || !sweepTarget.take())return;
    const job={cancelled:false},dir=direction.value,proofs=[];
    operation=job;progress.value=0;controls();
    try{
      const {sources,archive}=await loadSweepSources();
      const reference=await recordedView(dir);
      for(const p of reference.file.proofs)remember(p.receipt);
      for(const thresholdMmhg of SWEEP_THRESHOLDS){
        for(const step of [75,145]){
          if(job.cancelled)return;
          const rule={direction:dir,thresholdMmhg,holdMs:0};
          note.textContent="Request "+(proofs.length+1)+"/"+requests+" · "+step+"% · "+thresholdMmhg+" mmHg";
          const proof=await sweepRequest("/api/breakpoint/run",{step_pct:step,rule});
          if(job.cancelled)return;
          if(proof.mode!=="live")throw Error("The target returned an archived transaction.");
          const pair=sources[step].pair;
          const check=await verifyNativeBreakpoint(pair,step,scanBreakpoints(pair,rule),proof,archive);
          if(!check.matched)throw Error(check.firstMismatch);
          for(const prior of seen)assertDistinct(proof.receipt,prior);
          remember(proof.receipt);proofs.push(proof);progress.value=proofs.length;
        }
      }
      const file={schema:SWEEP_SCHEMA,direction:dir,proofs};
      const grid=await verifyRuleSweep(sources,file,archive);
      if(!job.cancelled){publish({file,grid,source:"live"});note.textContent="";}
    }catch(error){note.textContent="Sweep stopped after "+proofs.length+" verified replies. "+error.message;}
    finally{
      if(job.cancelled)note.textContent="Cancelled after "+proofs.length+"/"+requests+" verified replies. Previous grid retained.";
      operation=null;sweepTarget.release();controls();
    }
  };
  open.onclick=()=>input.click();
  input.onchange=async()=>{
    const file=input.files[0];input.value="";if(!file || operation)return;
    const id=++ticket;loading=true;controls();note.textContent="Checking the saved sweep…";
    try{
      if(file.size>4*1024*1024)throw Error("Choose a sweep no larger than 4 MiB.");
      const [{sources,archive},text]=await Promise.all([loadSweepSources(),file.text()]);
      const parsed=JSON.parse(text),grid=await verifyRuleSweep(sources,parsed,archive);
      if(ticket!==id)return;
      publish({file:parsed,grid,source:"opened"});note.textContent="";
    }catch(error){if(ticket===id)note.textContent="Could not open sweep. "+error.message;}
    finally{if(ticket===id){loading=false;controls();}}
  };
  save.onclick=()=>{
    if(!current || save.disabled)return;
    const link=document.createElement("a"),url=URL.createObjectURL(new Blob([JSON.stringify(current.file,null,2)+"\n"],{type:"application/json"}));
    link.href=url;link.download="rule-sweep-"+current.file.direction+".json";link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  };
  sweepRequest("/api/breakpoint/status").then(s=>{connected=s.live_configured===true;controls();}).catch(controls);
  sweepTarget.watch(controls);
  async function initialize(){
    if(!caseReturn){await selectDirection();return;}
    const source=caseReturn.input?.sweep,id=++ticket;
    loading=true;controls();
    try{
      if(!source || source.direction!==direction.value)throw Error("The case sweep is unavailable in this tab.");
      const {sources,archive}=await loadSweepSources();
      const grid=await verifyRuleSweep(sources,source,archive);
      if(id!==ticket)return;
      publish({grid,file:source,source:"opened"});
    }catch(error){
      if(id!==ticket)return;
      const fallbackTicket=ticket+1;
      await selectDirection();
      if(ticket!==fallbackTicket)return;
      note.textContent="Could not restore the case sweep. "+error.message+(current?" Showing the bundled recording.":"");
    }finally{if(id===ticket){loading=false;controls();}}
  }
  initialize();
}
