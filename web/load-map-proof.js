import {verifyNativeBreakpoint} from "./studio-native-breakpoint.js";
import {assertDistinct} from "./native-pair.js";
import {createLoadMapEvidence,openLoadMapEvidence} from "./load-map-evidence.js";

const loads=[75,145];
async function request(path,body){
  const options={cache:"no-store"};
  if(body)Object.assign(options,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const response=await fetch(path,options),result=await response.json();
  if(!response.ok)throw Error(result.error || "HTTP "+response.status);
  return result;
}

export function createLoadProof(host,{onRestore}){
  host.innerHTML=`<div class="lp-head"><h2>QNX cross-check</h2><div>
    <button type="button" id="lm-run" disabled>Run both on QNX</button>
    <button type="button" id="lm-proof-open">Open proof</button><button type="button" id="lm-proof-save" disabled>Save proof</button>
    <input id="lm-proof-file" type="file" accept=".json,application/json" hidden></div></div>
    <p id="lm-proof-status" role="status"></p><div id="lm-proof-receipts"></div>
    <p id="lm-proof-message" role="status"></p>`;
  const get=id=>host.querySelector("#"+id),status=get("lm-proof-status"),note=get("lm-proof-message");
  const run=get("lm-run"),save=get("lm-proof-save"),open=get("lm-proof-open"),input=get("lm-proof-file");
  let map,active,archiveRevision=0,actionRevision=0,running=false,connected=false,archiveTask;
  const seen=[];
  function archive(){
    archiveTask??=request("/api/breakpoint/archive").catch(err=>{archiveTask=null;throw err;});
    return archiveTask;
  }
  function controls(){
    run.disabled=!map || !connected || running;
    run.title=connected?"Request a new scanner transaction for each resistance protocol.":"Connect a QNX guest to run both scans.";
    save.disabled=!active || running;open.disabled=!map || running;
  }
  function clear(text){
    active=null;status.textContent=text;host.dataset.source="none";
    get("lm-proof-receipts").replaceChildren();controls();
  }
  function display(file,source){
    active=file;host.dataset.source=source;
    if(source!=="recorded")note.textContent="";
    const label={recorded:"Recorded QNX",live:"Live QNX",opened:"Reopened "+file.mode+" QNX"}[source];
    status.textContent=label+" · both window lists match the host map";
    const container=get("lm-proof-receipts");container.replaceChildren();
    for(const proof of file.proofs){
      const r=proof.receipt;
      if(proof.mode==="live" && !seen.some(prior=>prior.send_ns===r.send_ns && prior.caller_pid===r.caller_pid))seen.push(r);
      const row=document.createElement("details"),title=document.createElement("summary"),info=document.createElement("dl");
      title.textContent=proof.step_pct+"% · "+proof.hits.length+" stops · "+(r.roundtrip_ns/1e6).toFixed(3)+" ms round trip";
      for(const [name,value] of [["Caller → worker","PID "+r.caller_pid+" → "+r.worker_pid],
        ["Pressure pairs",proof.sample_count+" · "+proof.pair_fnv64],["Send / receive (ns)",r.send_ns+" / "+r.receive_ns],
        ["Done / reply (ns)",r.done_ns+" / "+r.reply_ns],["Worker SHA-256",r.guest_elf_sha256],["Stdout SHA-256",proof.stdout_sha256]]){
        const dt=document.createElement("dt"),dd=document.createElement("dd");
        dt.textContent=name;dd.textContent=value;info.append(dt,dd);
      }
      row.append(title,info);container.append(row);
    }
    controls();
  }
  async function setMap(next){
    if(next===map)return;
    map=next;++actionRevision;const ticket=++archiveRevision;
    note.textContent="";
    clear("Checking the recorded QNX scans…");
    try{
      const ref=await archive();if(ticket!==archiveRevision)return;
      const candidates=loads.map(load=>ref.cases.find(c=>c.step_pct===load &&
        Object.keys(next.rule).every(key=>c.rule[key]===next.rule[key])));
      if(!candidates.every(Boolean)){clear("No recorded pair for the applied rule.");return;}
      const file=await createLoadMapEvidence(next,candidates,ref);
      if(ticket===archiveRevision)display(file,"recorded");
    }catch(err){if(ticket===archiveRevision)clear("Recorded check failed. "+err.message);}
  }
  run.onclick=async()=>{
    if(run.disabled)return;
    const current=map,ticket=++actionRevision;
    running=true;controls();
    try{
      const ref=await archive(),proofs=[];
      for(const load of loads){
        if(ticket!==actionRevision)return;
        note.textContent="Scanning "+load+"% on QNX…";
        const proof=await request("/api/breakpoint/run",{step_pct:load,rule:current.rule});
        if(ticket!==actionRevision)return;
        if(proof.mode!=="live")throw Error("The scanner did not return a fresh QNX transaction.");
        const side=current.loads[load];
        const check=await verifyNativeBreakpoint(side.pair,load,side.scan,proof,ref);
        if(ticket!==actionRevision)return;
        if(!check.matched)throw Error(load+"% · "+check.firstMismatch);
        for(const prior of seen)assertDistinct(proof.receipt,prior);
        seen.push(proof.receipt);proofs.push(proof);
      }
      const file=await createLoadMapEvidence(current,proofs,ref);
      if(ticket===actionRevision){++archiveRevision;display(file,"live");}
    }catch(err){if(ticket===actionRevision)note.textContent="Paired run failed. "+err.message;}
    finally{running=false;controls();}
  };
  open.onclick=()=>input.click();
  input.onchange=async()=>{
    const f=input.files[0];input.value="";if(!f || !map || running)return;
    const ticket=++actionRevision;
    try{
      if(f.size>2*1024*1024)throw Error("Choose a paired proof of 2 MiB or less.");
      const file=JSON.parse(await f.text());
      const restored=await openLoadMapEvidence(map.loads,file,await archive());
      if(ticket!==actionRevision)return;
      onRestore(restored.map);++archiveRevision;
      display(file,"opened");
    }catch(err){if(ticket===actionRevision)note.textContent="Could not open the proof. "+err.message;}
  };
  save.onclick=()=>{
    if(!active || save.disabled)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(active,null,2)+"\n"],{type:"application/json"}));
    const link=document.createElement("a");link.href=url;link.download="qnx-load-map-proof.json";
    link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
  };
  request("/api/breakpoint/status").then(s=>{connected=s.live_configured===true;controls();}).catch(controls);
  controls();
  return {setMap};
}
