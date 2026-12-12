import {sweepRequest,loadSweepSources,sweepTarget} from "./rule-sweep-control.js";
import {verifySweepWitness} from "./rule-sweep-witness-data.js";
import {createLoadMapEvidence} from "./load-map-evidence.js";
import {computeLoadMap} from "./load-map-data.js";
import {assertDistinct} from "./native-pair.js";

const sameCell=(cell,rule)=>cell.direction===rule.direction && cell.thresholdMmhg===rule.thresholdMmhg && cell.holdMs===rule.holdMs;
export function createSweepWitness(host){
  host.classList.add("rs-instrument");
  host.innerHTML=`<div class="rs-section-head"><h2>Direct cell check</h2><div>
    <button type="button" id="sw-direct-run" disabled>Check selected rule on QNX</button>
    <button type="button" id="sw-direct-open">Open paired proof</button><button type="button" id="sw-direct-save" disabled>Save paired proof</button>
    <input type="file" id="sw-direct-file" accept=".json,application/json" hidden></div></div>
    <p id="sw-direct-status" role="status">Choose a verified rule.</p><p id="sw-direct-note" role="status"></p>`;
  const get=id=>host.querySelector("#sw-direct-"+id);
  const run=get("run"),open=get("open"),save=get("save"),input=get("file"),status=get("status"),note=get("note");
  let grid,sweep,cell,active,connected=false,running=false,revision=0,action=0,referenceTask;
  const results=new WeakMap(),seen=[];
  function reference(){
    referenceTask??=sweepRequest("/api/rule-sweep/witness").catch(error=>{referenceTask=null;throw error;});
    return referenceTask;
  }
  function controls(){
    run.disabled=!cell || !connected || sweepTarget.busy || running;
    run.title=connected?"Send this exact threshold and hold to two QNX workers.":"Connect a QNX guest for a direct cell check.";
    open.disabled=!cell || running;save.disabled=!active || running;
  }
  function display(proof,mode){
    active=proof;results.set(cell,{proof,mode});
    for(const item of proof.proofs){
      const r=item.receipt;
      if(!seen.some(old=>old.caller_pid===r.caller_pid && old.send_ns===r.send_ns))seen.push(r);
    }
    host.dataset.source=mode;
    const [a,b]=proof.proofs;
    const title={recorded:"Recorded direct check",live:"Live direct check",opened:"Reopened direct check"}[mode];
    status.textContent=title+" · "+a.hits.length+" / "+b.hits.length+" stops · "+cell.unequal+" unequal samples · all windows match";
    const workerText=proof.proofs.map(p=>p.step_pct+"% PID "+p.receipt.worker_pid+" · "+(p.receipt.roundtrip_ns/1e6).toFixed(3)+" ms").join("   /   ");
    get("clocks").textContent=workerText;controls();
  }
  const clock=document.createElement("p");clock.id="sw-direct-clocks";status.after(clock);
  async function setCell(nextGrid,nextSweep,nextCell){
    if(nextCell===cell && nextGrid===grid && nextSweep===sweep)return;
    grid=nextGrid;sweep=nextSweep;cell=nextCell;const id=++revision;++action;
    active=null;host.dataset.source="none";note.textContent="";clock.textContent="";
    const cached=results.get(cell);
    if(cached){display(cached.proof,cached.mode);return;}
    status.textContent="Two direct scans can check this cell at its selected hold.";
    controls();
    if(cell.direction!=="absolute" || cell.thresholdMmhg!==6 || cell.holdMs!==40)return;
    try{
      const [proof,{sources,archive}]=await Promise.all([reference(),loadSweepSources()]);
      if(id!==revision)return;
      await verifySweepWitness(sources,sweep,grid,proof,archive);
      if(id===revision)display(proof,"recorded");
    }catch(error){if(id===revision)note.textContent="Recorded direct check unavailable. "+error.message;}
  }
  run.onclick=async()=>{
    if(run.disabled || !sweepTarget.take())return;
    running=true;controls();
    const id=++action,rule={direction:cell.direction,thresholdMmhg:cell.thresholdMmhg,holdMs:cell.holdMs};
    try{
      const {sources,archive}=await loadSweepSources(),map=computeLoadMap(sources,rule),proofs=[];
      for(const load of [75,145]){
        if(id!==action)return;
        note.textContent="Requesting "+load+"% on QNX with a "+rule.holdMs+" ms hold…";
        const proof=await sweepRequest("/api/breakpoint/run",{step_pct:load,rule});
        if(id!==action)return;
        if(proof.mode!=="live")throw Error("Expected a fresh QNX transaction.");
        for(const old of seen)assertDistinct(proof.receipt,old);
        proofs.push(proof);
      }
      const file=await createLoadMapEvidence(map,proofs,archive);
      if(id!==action)return;
      await verifySweepWitness(sources,sweep,grid,file,archive);
      if(id===action){++revision;display(file,"live");note.textContent="";}
    }catch(error){if(id===action)note.textContent="Direct check failed. "+error.message;}
    finally{running=false;sweepTarget.release();controls();}
  };
  open.onclick=()=>input.click();
  input.onchange=async()=>{
    const selected=input.files[0];input.value="";if(!selected || !cell || running)return;
    const id=++action;
    try{
      if(selected.size>2*1024*1024)throw Error("Choose a paired proof no larger than 2 MiB.");
      const file=JSON.parse(await selected.text());
      if(id!==action)return;
      if(!file.rule || !sameCell(cell,file.rule))throw Error("Select the same direction, threshold and hold as the paired proof.");
      const {sources,archive}=await loadSweepSources();
      if(id!==action)return;
      await verifySweepWitness(sources,sweep,grid,file,archive);
      if(id===action){++revision;display(file,"opened");note.textContent="";}
    }catch(error){if(id===action)note.textContent="Could not open paired proof. "+error.message;}
  };
  save.onclick=()=>{
    if(!active || save.disabled)return;
    const a=document.createElement("a"),url=URL.createObjectURL(new Blob([JSON.stringify(active,null,2)+"\n"],{type:"application/json"}));
    a.href=url;a.download="rule-sweep-cell-"+cell.thresholdMmhg+"-"+cell.holdMs+".json";a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
  };
  sweepTarget.watch(controls);
  sweepRequest("/api/breakpoint/status").then(s=>{connected=s.live_configured===true;controls();}).catch(controls);
  controls();
  return {setCell,proofFor(selected){return results.get(selected)?.proof;}};
}
