const fields=["time_ms","lv_ml","lv_mmhg","la_mmhg","ao_mmhg","mitral_ml_s","aortic_ml_s","mitral_open","aortic_open"];
const ms=ns=>(Number(ns)/1e6).toFixed(3);

function validRun(run){
  const proof=run.receipt;
  return Number.isInteger(proof.caller_pid) && Number.isInteger(proof.worker_pid)
    && proof.caller_pid!==proof.worker_pid && /^[0-9]+$/.test(proof.send_ns)
    && /^[0-9a-f]{64}$/.test(proof.waveform_sha256)
    && Array.isArray(run.samples) && run.samples.length>0 && run.samples.length===proof.sample_count
    && run.samples.every(row=>row && fields.every(key=>typeof row[key]===(key.endsWith("_open")?"boolean":"number")
      && (key.endsWith("_open") || Number.isFinite(row[key]))))
    && Array.isArray(run.events) && run.events.length===4 && run.events.every(e=>e && Number.isFinite(e.time_ms))
    && run.summary && Number.isFinite(run.summary.stroke_ml);
}

export function comparePumpRuns(first,second){
  const a=first?.receipt,b=second?.receipt;
  if(!a || !b || first.mode!=="live" || second.mode!=="live" || first.backend!=="qnx" || second.backend!=="qnx"
    || first.resistance_pct!==second.resistance_pct || a.guest_elf_sha256!==b.guest_elf_sha256
    || !/^[0-9a-f]{64}$/.test(a.guest_elf_sha256) || !/^[0-9a-f]{64}$/.test(a.waveform_sha256)
    || ![first,second].every(validRun)
    || (a.caller_pid===b.caller_pid && a.send_ns===b.send_ns)) return "invalid";
  const sameSamples=first.samples.length===second.samples.length && first.samples.every((row,i)=>
    fields.every(k=>row[k]===second.samples[i][k]));
  const sameEvents=first.events.length===second.events.length && first.events.every((e,i)=>
    e.kind===second.events[i].kind && e.time_ms===second.events[i].time_ms);
  const keys=Object.keys(first.summary);
  const sameSummary=keys.length===Object.keys(second.summary).length && keys.every(k=>first.summary[k]===second.summary[k]);
  return sameSamples && sameEvents && sameSummary && first.period_ms===second.period_ms
    && a.waveform_sha256===b.waveform_sha256?"match":"difference";
}

export function createRepeatCheck(host){
  host.classList.add("repeat-check");
  host.innerHTML=`<button type="button" id="repeat-pump" hidden>Repeat on QNX</button>
    <output aria-live="polite"></output><button type="button" id="save-pump-repeat" hidden>Save both receipts</button>`;
  const run=host.querySelector("#repeat-pump"), save=host.querySelector("#save-pump-repeat"), out=host.querySelector("output");
  let current,available=false,version=0,busy=false,proof=null;
  function controls(){
    run.hidden=!available || current?.mode!=="live";run.disabled=busy;
    save.hidden=!proof;
  }
  run.addEventListener("click",async()=>{
    if(run.hidden||busy)return;
    const original=current,selected=version;busy=true;proof=null;out.textContent="Waiting for the second QNX run…";controls();
    try {
      const r=await fetch("/api/pump/run",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({resistance_pct:original.resistance_pct})});
      const second=await r.json();
      if(!r.ok)throw new Error(second.error||"The target could not repeat the run.");
      if(selected!==version)return;
      const result=comparePumpRuns(original,second);
      if(result==="invalid")throw new Error("The replies do not identify two runs of the same setting and executable.");
      proof={schema:"ecg-pump-repeat/v1",comparison:result,first:original,second};
      out.textContent=(result==="match"?original.samples.length+" matching samples":"Native results differ")
        +" · IPC "+ms(original.receipt.roundtrip_ns)+" / "+ms(second.receipt.roundtrip_ns)+" ms";
      out.dataset.verdict=result;
    }catch(error){if(selected===version)out.textContent=error.message;}
    finally{busy=false;controls();}
  });
  save.addEventListener("click",()=>{
    if(!proof)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(proof,null,2)+"\n"],{type:"application/json"}));
    const link=document.createElement("a");link.href=url;link.download="qnx-pump-repeat-"+proof.first.resistance_pct+".json";link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  });
  return {setCase(next,live){
    if(next!==current || live!==available){version++;proof=null;out.textContent="";delete out.dataset.verdict;}
    current=next;available=Boolean(live);controls();
  }};
}
