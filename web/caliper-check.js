export function createCaliperCheck(host) {
  const button=document.createElement("button"), status=document.createElement("output");
  button.type="button";button.textContent="Verify line on QNX";button.hidden=true;
  status.setAttribute("aria-live","polite");
  const save=document.createElement("button"), archive=document.createElement("a");
  save.type="button";save.textContent="Save live receipt";save.hidden=true;
  archive.href="/api/sections/caliper/proof";archive.download="qnx-caliper-checks.json";
  archive.textContent="Recorded QNX checks";host.append(button,status,save,archive);
  let liveReceipt=null;
  save.addEventListener("click",()=>{
    if(!liveReceipt)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(liveReceipt,null,2)+"\n"],{type:"application/json"}));
    const link=document.createElement("a");link.href=url;link.download="qnx-caliper-line.json";link.click();
    setTimeout(()=>URL.revokeObjectURL(url),5000);
  });
  let draft, busy=false, available=false, version=0;
  function update(){
    button.hidden=!available;
    button.disabled=busy || !draft || draft.restResult?.status!=="ok" || draft.contractionResult?.status!=="ok";
  }
  fetch("/api/sections/status").then(r=>r.ok?r.json():null).then(info=>{
    available=Boolean(info?.live_configured);update();
  }).catch(()=>update());
  button.addEventListener("click",async()=>{
    if(button.disabled)return;
    const selected=draft, revision=version;
    liveReceipt=null;save.hidden=true;
    busy=true;update();status.textContent="Checking both poses on QNX…";
    try{
      const r=await fetch("/api/sections/caliper",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({depth:selected.depth,surface:selected.surface,points:selected.points})});
      const result=await r.json();
      if(!r.ok)throw new Error(result.error||"The target could not check this line.");
      if(revision!==version)return;
      if(result.backend!=="qnx" || result.phases?.length!==2)throw new Error("Incomplete QNX response.");
      const values=[selected.restResult,selected.contractionResult], [rest,contraction]=result.phases;
      liveReceipt={schema:"ecg-caliper-live/v1",depth:selected.depth,surface:selected.surface,
        points:selected.points,browser:values,target:result,tolerance_mm:0.02,comparison:"unresolved"};
      save.hidden=false;
      if(!result.phases.every((p,i)=>p.time_ms===[0,365][i] && p.status==="ok" && Number.isFinite(p.covered_mm))){
        status.textContent="QNX could not resolve a unique crossing in both poses.";return;
      }
      const match=result.phases.every((p,i)=>p.crossings===values[i].crossings.length && Math.abs(p.covered_mm-values[i].coveredMm)<=0.02);
      liveReceipt.comparison=match?"match":"difference";
      status.dataset.match=String(match);
      status.textContent=(match?"QNX match":"QNX differs")+" · Rest "+rest.covered_mm.toFixed(2)+" mm · Contraction "+contraction.covered_mm.toFixed(2)+" mm";
    }catch(error){if(revision===version)status.textContent=error.message;}
    finally{busy=false;update();}
  });
  return next=>{
    if (next===draft) return;
    const unchanged=next && draft && next.depth===draft.depth && next.surface===draft.surface &&
      next.points.every((p,i)=>p.every((val,j)=>val===draft.points[i][j]));
    draft=next;
    if(!unchanged){version++;liveReceipt=null;save.hidden=true;status.textContent="";delete status.dataset.match;}
    update();
  };
}
