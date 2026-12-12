import {encodeSection, measuredContours} from "./section-input.js";

const ms = ns => (Number(ns) / 1e6).toFixed(3);
const microseconds = (end, start) => Number(BigInt(end) - BigInt(start)) / 1000;
const format = value => Number(value).toLocaleString("en-US");
const presetName = view => view === "four-chamber" ? "Four chamber" : "Short axis";
const summary = p => presetName(p.view) + " · " + p.depth + "% · " + p.time_ms + " ms · AV " + p.av_delay_ms + " ms";
const poseUrl = c => "/physiology?scene=heart&view=section&plane=" + (c.view === "short-axis" ? "short" : "long")
  + "&depth=" + c.depth + "&beat=" + c.time_ms + "&av=" + c.av_delay_ms;

async function read(url, options) {
  const response = await fetch(url, options);
  if (!response.ok) {
    const body = await response.json().catch(()=>({}));
    throw new Error(body.error || "The section service is unavailable.");
  }
  return response.json();
}

function compareContours(expected, native, archive) {
  let perimeter = 0, bounds = 0, segmentDelta = 0;
  let coverage = expected.length === native.length;
  for (const p of expected) {
    const q = native[p.id];
    if (!q || q.name !== p.name || Boolean(p.bounds) !== Boolean(q.bounds)) { coverage = false; continue; }
    perimeter = Math.max(perimeter, Math.abs(p.perimeter-q.perimeter));
    segmentDelta = Math.max(segmentDelta, Math.abs(p.segments-q.segments));
    if (q.bounds) for(let i=0;i<4;i++) bounds=Math.max(bounds, Math.abs(p.bounds[i]-q.bounds[i]));
  }
  return {perimeter,bounds,segmentDelta,match:coverage && perimeter<=archive.perimeter_error_limit_world && bounds<=archive.bound_error_limit_world};
}

export async function setupSectionQnx(host,getRequest) {
  host.classList.add("section-native");
  host.innerHTML=`<div class="native-head"><h2>QNX section worker</h2><span data-slot="mode">Connecting</span></div>
    <p data-slot="summary"></p><button type="button" id="qnx-compute" disabled>Compute on QNX</button>
    <div class="native-note" data-slot="status" role="status"></div>
    <div data-slot="receipt" hidden><h3 data-slot="result"></h3><p data-slot="pose"></p>
      <dl class="native-metrics"><div><dt>Receiver compute</dt><dd data-slot="compute"></dd></div>
      <div><dt>Send / reply total</dt><dd data-slot="roundtrip"></dd></div></dl>
      <details class="ipc-view"><summary>Inspect IPC timings</summary><label>Surface <select data-slot="surface"></select></label>
      <div class="ipc-bar" aria-hidden="true"><i></i><i></i><i></i></div><dl class="ipc-times"></dl>
      <small data-slot="pid"></small><small data-slot="accuracy"></small></details>
      <button class="native-export" type="button" data-slot="export">Save receipt</button></div>
    <details class="native-records"><summary>Recorded QNX checks</summary>
      <label>Frame <select data-slot="cases"></select></label>
      <button type="button" data-slot="inspect">Inspect recorded check</button>
      <a data-slot="open">Open recorded pose ↗</a>
      <div class="native-links"><a href="/api/sections/archive">All checks</a> · <a href="/api/sections/transcript">Guest transcript</a></div></details>`;
  const slot=name=>host.querySelector('[data-slot="'+name+'"]');
  const run=host.querySelector("#qnx-compute");
  const controls=host.querySelector(".native-records");
  let archive,live=false,ready=false,shown;
  function updateTiming(){
    if (!shown) return;
    const row=shown.receipt.parts[Number(slot("surface").value)];
    if(!row) return;
    const durations=[microseconds(row.recv_ns,row.send_ns),microseconds(row.done_ns,row.recv_ns),microseconds(row.return_ns,row.done_ns)];
    const total=durations.reduce((a,b)=>a+b,0);
    const timing=host.querySelector(".ipc-times");timing.replaceChildren();
    ["Caller → receiver","Compute","Reply → caller"].forEach((name,i)=>{
      const bar=host.querySelectorAll(".ipc-bar i")[i];
      bar.style.width=(total?100*durations[i]/total:0)+"%";
      const div=document.createElement("div"), label=document.createElement("dt"),value=document.createElement("dd");
      label.textContent=name;value.textContent=durations[i].toFixed(1)+" µs";div.append(label,value);timing.append(div);
    });
  }
  function show(receipt,pose,mode,geometry){
    shown={receipt,pose,mode,geometry};
    slot("receipt").hidden=false;
    slot("result").textContent=(mode==="live"?"Live guest":"Recorded guest")+" · "+(geometry.match?"contours agree":"inspect difference");
    slot("pose").textContent=summary(pose)+" · "+format(receipt.segments)+" cut segments";
    slot("compute").textContent=ms(receipt.worker_compute_ns)+" ms";
    slot("roundtrip").textContent=ms(receipt.roundtrip_ns)+" ms";
    const select=slot("surface");select.replaceChildren();
    const ordered=receipt.parts.slice().sort((a,b)=>microseconds(b.done_ns,b.recv_ns)-microseconds(a.done_ns,a.recv_ns));
    for(const p of ordered)select.add(new Option(p.name,String(p.id)));
    slot("pid").textContent="Caller PID "+receipt.caller_pid+" → receiver PID "+receipt.worker_pid+" · "+receipt.parts.length+" messages";
    slot("accuracy").textContent="Max perimeter difference "+geometry.perimeter.toExponential(2)+" model units · max segment count difference "+geometry.segmentDelta+".";
    updateTiming();
  }
  slot("surface").addEventListener("change",updateTiming);
  slot("export").addEventListener("click",()=>{
    if(!shown)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(shown,null,2)+"\n"],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download="qnx-section-"+shown.mode+"-"+shown.pose.time_ms+"ms.json";a.click();
    setTimeout(()=>URL.revokeObjectURL(url),5000);
  });
  const caseAt=()=>archive.cases[Number(slot("cases").value)];
  slot("cases").addEventListener("change",()=>slot("open").href=poseUrl(caseAt()));
  slot("inspect").addEventListener("click",()=>{
    if (!ready) return;
    const c=caseAt();
    show(c,c,"recorded",{perimeter:c.max_perimeter_error_world,bounds:c.max_bounds_error_world,
      segmentDelta:c.segment_count_delta_max,match:c.max_perimeter_error_world<=archive.perimeter_error_limit_world && c.max_bounds_error_world<=archive.bound_error_limit_world});
    slot("status").textContent="Archived target receipt for the selected recorded pose.";
  });
  run.addEventListener("click",async()=>{
    if(!live || !ready)return;
    run.disabled=true;controls.hidden=true;slot("receipt").hidden=true;
    try {
      const {heartGroup,parts,result,timeMs,avDelayMs}=getRequest();
      const pose={view:result.view,depth:result.depth,time_ms:timeMs,av_delay_ms:avDelayMs};
      const known=archive.cases.find(c=>c.view===pose.view && c.depth===pose.depth && c.time_ms===timeMs && c.av_delay_ms===avDelayMs);
      const expected=measuredContours(result.paths,parts);
      const bytes=encodeSection(heartGroup,parts,result,known?.id || 0);
      slot("status").textContent="Frozen at "+timeMs+" ms. Waiting for the QNX receiver…";
      const digest=crypto.subtle.digest("SHA-256",bytes);
      const receipt=await read("/api/sections/live",{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:bytes});
      const hash=Array.from(new Uint8Array(await digest),v=>v.toString(16).padStart(2,"0")).join("");
      if(receipt.input_sha256!==hash)throw new Error("Input fingerprint differs from the receipt.");
      show(receipt,pose,"live",compareContours(expected,receipt.parts,archive));
      slot("status").textContent="Last request verified · "+format(receipt.triangles)+" input triangles";
    }catch(error){slot("status").textContent=error.message;}
    finally{run.disabled=false;controls.hidden=false;}
  });
  try {
    const [info,data]=await Promise.all([read("/api/sections/status"),read("/api/sections/archive")]);
    live=info.live_configured;archive=data;ready=true;
    slot("mode").textContent=live?"Target configured":"Offline capture";
    slot("summary").textContent=data.guest_system+" · "+format(data.ipc_messages)+" recorded IPC requests";
    run.hidden=!live;run.disabled=!live;
    const cases=slot("cases");data.cases.forEach((c,i)=>cases.add(new Option(summary(c),String(i))));
    const qs=new URLSearchParams(location.search);
    const key=qs.get("plane")==="short"?"short-axis":"four-chamber";
    const found=data.cases.findIndex(c=>c.view===key && c.depth===Number(qs.get("depth") || 0) && c.time_ms===Number(qs.get("beat") || 233) && c.av_delay_ms===Number(qs.get("av") || 90));
    cases.selectedIndex=Math.max(0,found);
    slot("open").href=poseUrl(caseAt());controls.open=!live;
  }catch(error){
    slot("mode").textContent="Unavailable";slot("status").textContent=error.message;controls.hidden=true;run.hidden=true;
  }
}
