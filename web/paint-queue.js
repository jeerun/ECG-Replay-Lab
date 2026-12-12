import {createReceiverClock} from "./receiver-clock-data.js";
import {projectPaintQueue, inspectPaintQueue, paintQueueCsv, verifyPaintTarget} from "./paint-queue-data.js";
import {createReceiverAnatomy} from "./receiver-anatomy.js";
import {sweepRequest} from "./rule-sweep-control.js";

const el = id => document.getElementById("pq-" + id);
const root = document.getElementById("paint-queue");
const defaultState = {run:"stall",beat:4,cost:8,ms:520,policy:"fifo",slot:30,window:"detail"};
const state = {...defaultState};
const policies = ["fifo","latest"], name = {fifo:"FIFO",latest:"Keep latest"};
const format = (n, digits=3) => Number(n.toFixed(digits)).toString();
const stamp = (n,digits) => n == null ? "—" : format(n,digits) + " ms";
const clamp = (n,min,max) => Math.min(max,Math.max(min,n));
let heart, refresh, clock, study, proof, schedules, connected=false, busy=false, animation=0, winStart=444, plot;
let archivedClockHash, handoffHash=null;
const anatomy = createReceiverAnatomy(el("anatomy"),{
  seek, setRun:id=>select("run",id), togglePlayback:play, receiverTitle:"Presented frame", anchor:"#pq-anatomy",
  policyPicker:{label:"Paint policy",options:policies.map(id=>[id,name[id]]),change:id=>select("policy",id)}
});
el("display-policies").innerHTML = policies.map(id =>
  `<div class="pq-policy-card" data-policy="${id}" id="pq-card-${id}"><div class="pq-field-head"><strong>${name[id]}</strong><output id="pq-${id}-sample">—</output></div>
  <div class="pq-valves" id="pq-${id}-valves"></div><p id="pq-${id}-queue"></p></div>`).join("");
function notice(message) {
  el("message").textContent=message; el("message").hidden=!message;
}
function configure() {
  for(const id of ["run","cost","beat","policy","window","play","time","slot","save","open","csv","export-trace"]) el(id).disabled=busy || !schedules;
  el("live").disabled=el("audit-file-button").disabled=busy || !connected || !schedules;
  el("live").title=connected?"On the guest, record both receiver runs and audit 16 paint schedules.":"Connect a QNX guest to acquire a fresh clock.";
}
function link() {
  if(!schedules)return;
  const params=new URLSearchParams({run:state.run,beat:state.beat,cost:state.cost,ms:state.ms,policy:state.policy});
  if(state.slot!==30)params.set("slot",state.slot);
  if(state.window!=="detail")params.set("window",state.window);
  history.replaceState(null,"",location.pathname+"?"+params+location.hash);
}
function readLink() {
  const p=new URLSearchParams(location.search);
  const values={};
  for(const [key,value] of Object.entries(defaultState)) {
    if(!p.has(key))continue;
    const raw=p.get(key);
    if(p.getAll(key).length!==1 || !raw)throw Error("Invalid queue setup.");
    if(typeof value==="number") {
      if(!/^\d+(?:\.\d{1,6})?$/.test(raw))throw Error("Invalid numeric setting.");
      values[key]=Number(raw);
    } else values[key]=raw;
  }
  const s={...defaultState,...values};
  if(!["reference","stall"].includes(s.run) || !policies.includes(s.policy) || ![4,8,12,16].includes(s.cost) ||
    !Number.isInteger(s.beat) || s.beat<1 || s.beat>13 || s.ms<0 || s.ms>840 || !Number.isInteger(s.slot) ||
    s.slot<0 || s.slot>63 || !["detail","beat"].includes(s.window))throw Error("Queue setup outside the recording.");
  Object.assign(state,s);
}
function stop() {
  cancelAnimationFrame(animation); animation=0; anatomy.setPlaying(false);
  el("play").textContent="▶ Play";el("play").setAttribute("aria-pressed","false");
}
function play() {
  if(!schedules || busy)return;
  if(animation){stop(); link(); return;}
  if(state.ms>=clock.beatMs)seek(0);
  const start=performance.now(),cursor=state.ms;
  function tick(now) {
    const t=clamp(Math.floor(cursor+(now-start)/4),cursor,clock.beatMs);
    if(t!==state.ms){state.ms=t; renderCursor();}
    if(t>=clock.beatMs){stop(); link();}
    else animation=requestAnimationFrame(tick);
  }
  anatomy.setPlaying(true);el("play").textContent="Ⅱ Pause";el("play").setAttribute("aria-pressed","true");
  animation=requestAnimationFrame(tick);
}
function seek(value) {
  if(!schedules || busy || !Number.isFinite(value))return;
  stop();state.ms=clamp(value,0,clock.beatMs);renderCursor();link();
}
function select(key,value) {
  if(!schedules || busy)return;
  stop();state[key]=value;project();link();
}
function project() {
  schedules=Object.fromEntries(policies.map(policy=>[policy,projectPaintQueue(clock,state.run,state.beat,state.cost,policy)]));
  for(const key of ["run","cost","beat","policy","window","slot"])el(key).value=String(state[key]);
  const selected=schedules[state.policy];
  el("counts").textContent="Within this beat · "+policies.map(key=>{
    const s=schedules[key].summary;
    return `${name[key]}: ${s.presented} presented, ${s.replaced} replaced, peak ${s.peakPending} waiting`;
  }).join(" · ")+".";
  el("identity").textContent="QNX receiver PID "+selected.run.pid+" · fixed "+state.cost+" ms paint";
  renderCursor();
}
function valves(target,row,reference=row) {
  const code=row?[row.open75,row.open145,reference.open75,reference.open145].map(Number).join(""):"empty";
  if(target.dataset.code===String(code))return;
  target.dataset.code=code;
  target.replaceChildren(...[75,145].map(load=>{
    const cell=document.createElement("span"),mark=document.createElement("i");
    cell.className="pq-valve";cell.dataset.state=row?(row["open"+load]?"open":"closed"):"empty";
    if(row && row["open"+load]!==reference["open"+load]) {cell.dataset.diff="true"; cell.title="Valve state differs from the native source";}
    cell.append(mark,load+"% "+(row?(row["open"+load]?"open":"closed"):"—"));return cell;
  }));
}
function outcome(job) {return job.finishMs??job.replacedMs;}
function renderJob() {
  const j=schedules.fifo.jobs.find(row=>row.slot===state.slot);
  el("payload").textContent=stamp(j.sourceMs);
  el("arrival").textContent=stamp(j.receiveMs,6);
  el("lag").textContent=stamp(j.receiveMs-j.sourceMs,6);
  for(const id of policies) {
    const job=schedules[id].jobs.find(row=>row.slot===state.slot),t=outcome(job);
    el(id+"-fate").textContent=job.replacedMs!==null?"Replaced by #"+job.bySlot+" · "+stamp(t,6):"Presented · "+stamp(t,6);
    el(id+"-jump").disabled=busy || t==null || t>clock.beatMs;
    el(id+"-jump").title=t>clock.beatMs?"Outside this 840 ms beat":"Inspect the policy at this exact timestamp.";
  }
}
function paintTimes() {
  return schedules[state.policy].completed.map(job=>job.finishMs).filter(t=>t<=clock.beatMs);
}
function renderCursor() {
  if(!schedules)return;
  const cursors=Object.fromEntries(policies.map(key=>[key,inspectPaintQueue(schedules[key],state.ms)]));
  const active=cursors[state.policy],selected=schedules[state.policy];
  for(const key of ["run","beat","cost","ms","policy","slot"])root.dataset[key]=state[key];
  el("time").value=Math.floor(state.ms);el("ms").textContent=stamp(state.ms,6);
  el("native-ms").textContent=stamp(active.actual.timeMs);
  valves(el("native-valves"),active.actual);
  for(const key of policies) {
    const frame=cursors[key];
    el("card-"+key).dataset.selected=String(key===state.policy);
    el(key+"-sample").textContent=frame.held ? stamp(frame.heldMs) : "Awaiting paint";
    valves(el(key+"-valves"),frame.held,frame.actual);
    el(key+"-queue").textContent=(frame.held?"Frame age "+stamp(frame.ageMs):"No completed frame")+
      " · "+(frame.painting?"painting #"+frame.painting.slot:"painter idle")+" · "+frame.pending.length+" waiting";
  }
  const gap=selected.coverage,status=gap.status;
  let line=status==="no-source-gap"?"This beat has no sampled closing split.":
    (status==="observed"?name[state.policy]+" presents the "+stamp(gap.first.sourceMs)+" closing sample at "+stamp(gap.first.shownMs,6)+" ("+stamp(gap.first.lagMs,6)+" later).":
    name[state.policy]+" never presents a native closing-split sample within this beat.");
  const mismatch=[75,145].filter(load=>active.recovery[load]);
  if(mismatch.length){
    const load=mismatch[0],match=active.recovery[load].atMs;
    line+=" "+load+"% valve differs now"+(match===null?" through beat end.":" and matches again at "+stamp(match,6)+".");
  }
  const nextMatch=mismatch.map(load=>active.recovery[load].atMs).filter(t=>t!==null).sort((a,b)=>a-b)[0];
  el("match").disabled=busy || nextMatch===undefined;
  el("match").title=nextMatch===undefined?"No pending recovery in this beat.":"Jump to the first return to a matching valve state at "+stamp(nextMatch,6);
  el("match").onclick=()=>{if(nextMatch!==undefined)seek(nextMatch);};
  el("observation").textContent=line;
  const times=paintTimes();
  el("prev").disabled=busy || !times.some(t=>t<state.ms);
  el("next").disabled=busy || !times.some(t=>t>state.ms);
  el("gap").disabled=busy || !gap.sourceTimes.length;
  el("trace").setAttribute("aria-valuenow",String(state.ms));
  el("trace").setAttribute("aria-valuetext",stamp(state.ms,6)+", "+name[state.policy]+" shows "+stamp(active.heldMs));
  const replay=new URLSearchParams({run:state.run,beat:state.beat,ms:state.ms,view:state.window});
  if(handoffHash)replay.set("capture",handoffHash);
  el("receiver").href="/receiver-clock?"+replay;
  renderJob();drawTrace();
  anatomy.update({heart,beat:state.beat,timeMs:state.ms,heldMs:active.heldMs,policyFrames:{fifo:cursors.fifo.heldMs,latest:cursors.latest.heldMs},run:state.run,policy:state.policy});
}
function traceBounds() {
  if(state.window==="beat")return [0,clock.beatMs];
  const span=136;
  if(state.ms<winStart || state.ms>winStart+span)winStart=clamp(Math.floor((state.ms-span/2)/4)*4,0,clock.beatMs-span);
  return [winStart,winStart+span];
}
function drawTrace() {
  if(!schedules)return;
  const canvas=el("trace"),c=canvas.getContext("2d"),w=canvas.clientWidth,h=canvas.clientHeight;
  if(!c || !w || !h)return;
  const dpr=Math.min(2,devicePixelRatio||1);
  if(canvas.width!==Math.round(w*dpr) || canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
  c.setTransform(dpr,0,0,dpr,0,0);c.fillStyle="#101f25";c.fillRect(0,0,w,h);
  const [lo,hi]=traceBounds(),left=w<450?65:92,right=w-12,x=t=>left+(t-lo)*(right-left)/(hi-lo);
  const y=t=>21+(h-34)*t;
  const labels = (txt,px,py,color,align="left")=>{c.fillStyle=color;c.textAlign=align;c.fillText(txt,px,py);};
  const line=(x1,y1,x2,y2,color,width=1)=>{c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.strokeStyle=color;c.lineWidth=width;c.stroke();};
  c.font="10px Consolas, monospace";c.textBaseline="middle";
  const band=(a,b,color)=>{c.fillStyle=color;c.fillRect(left,y(a),right-left,y(b)-y(a));};
  band(0,.25,"#182b30");band(.28,.52,"#162c2d");band(.55,.79,"#282b2a");band(.82,1,"#17282e");
  const alignTick=state.window==="detail"?(w<500?32:16):(w<500?200:100);
  for(let t=Math.ceil(lo/alignTick)*alignTick;t<=hi;t+=alignTick) {
    line(x(t),y(0),x(t),y(1),"#34484e"); labels(String(t),x(t),11,"#b0c2bd","center");
  }
  labels("ms",left-9,11,"#bed0c9","right");
  const sleep=schedules.fifo.run.stall;
  if(sleep && sleep.endMs>=lo && sleep.startMs<=hi) {
    const a=x(Math.max(lo,sleep.startMs)),b=x(Math.min(hi,sleep.endMs));
    c.fillStyle="rgba(176,139,99,.17)";c.fillRect(a,y(0),b-a,y(.25)-y(0));
    if(b-a>64)labels("Receiver sleep",(a+b)/2,y(.125),"#d3b493","center");
  }
  labels("Deadline",left-7,y(.035),"#bfd3d1","right");labels("QNX read",left-7,y(.215),"#b6d2e6","right");
  labels("FIFO",left-7,y(.335),"#a8dece","right");labels("display",left-7,y(.455),"#b2c7c3","right");
  labels("Keep latest",left-7,y(.605),"#f0bea2","right");labels("display",left-7,y(.725),"#b2c7c3","right");
  labels("Native 75%",left-7,y(.868),"#c7dcd6","right");labels("145%",left-7,y(.955),"#dbc4b0","right");
  c.save();c.beginPath();c.rect(left,y(0),right-left,y(1)-y(0));c.clip();
  for(const j of schedules.fifo.jobs) {
    if(j.receiveMs<lo || j.sourceMs>hi)continue;
    const marked=j.slot===state.slot;
    line(x(j.sourceMs),y(.035),x(j.receiveMs),y(.215),marked?"#e7c68a":"#688b98",marked?1.8:1);
    c.fillStyle=marked?"#ffe8b9":"#bdcdca";c.fillRect(x(j.sourceMs)-2,y(.035)-2,4,4);
    c.fillStyle=marked?"#ffe8b9":"#a4cde7";c.beginPath();c.arc(x(j.receiveMs),y(.215),marked?3:2.3,0,Math.PI*2);c.fill();
  }
  for(const [index,id] of policies.entries()) {
    const offset=.27*index,serviceY=y(.335+offset),displayY=y(.455+offset);
    const color=id==="fifo"?"#7ab9a9":"#c4977c",ink=id==="fifo"?"#a8ddcf":"#eac1a2";
    const projection=schedules[id],completed=projection.completed;
    for (const j of projection.jobs) {
      if(j.startMs!==null && j.finishMs>=lo && j.startMs<=hi) {
        const start=x(j.startMs),end=x(j.finishMs),bw=Math.max(1,end-start-1);
        c.fillStyle=j.slot===state.slot?"#efd7a7":color;c.fillRect(start,serviceY-8,bw,16);
        if(bw>20)labels("#"+j.slot,(start+end)/2,serviceY,"#142b2e","center");
      }
      if(j.replacedMs!==null && j.replacedMs>=lo && j.replacedMs<=hi) {
        const xx=x(j.replacedMs);
        line(xx-3,serviceY-15,xx+3,serviceY-9,"#ffab8b",2);
        line(xx+3,serviceY-15,xx-3,serviceY-9,"#ffab8b",2);
      }
    }
    for(let k=0;k<completed.length;k++){
      const j=completed[k],end=completed[k+1]?.finishMs??clock.beatMs;
      if(j.finishMs>hi || end<lo)continue;
      const start=x(j.finishMs),endX=x(Math.min(hi,end));
      line(start,displayY,endX,displayY,ink,j.slot===state.slot?3:1.4);
      line(start,displayY-4,start,displayY+4,ink);
      if(endX-start>29)labels(String(j.sourceMs),Math.max(left+11,(start+endX)/2),displayY-7,ink,"center");
    }
  }
  const rows=schedules.fifo.source.samples;
  for(const [load,center,color] of [[75,.865,"#b7d3c5"],[145,.96,"#cdb49f"]]) {
    c.beginPath();
    for(let i=0;i<rows.length;i++){
      const px=x(rows[i].timeMs),py=y(center)+(rows[i]["open"+load]?-3:3);
      if(i) {c.lineTo(px,y(center)+(rows[i-1]["open"+load]?-3:3));c.lineTo(px,py);} else c.moveTo(px,py);
    }
    c.strokeStyle=color;c.lineWidth=1.4;c.stroke();
  }
  for(const t of schedules.fifo.coverage.sourceTimes) {
    if(t>=lo && t<=hi) {
      c.fillStyle="#f2c787";c.fillRect(x(t)-2,y(.875)-3,4,6);
      if(w>500)labels("Closing sample "+t,x(t)+4,y(.84),"#eed6b0");
    }
  }
  line(x(state.ms),y(0),x(state.ms),y(1),"#f8e3b1",1.25);
  c.fillStyle="#f8e3b1";c.beginPath();c.moveTo(x(state.ms)-4,y(0));c.lineTo(x(state.ms)+4,y(0));c.lineTo(x(state.ms),y(0)+5);c.fill();c.restore();
  plot={lo,hi,left,right,sets:policies.map((id,i)=>({id,y:y(.335+.27*i)}))};
}
function download(filename,text,type) {
  const link=document.createElement("a"),url=URL.createObjectURL(new Blob([text],{type}));
  link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function checked(file) {
  if(!file || file.schema!=="ecg-paint-queue-study/v1" || Object.keys(file).length!==3 || !file.clock || !file.audit)
    throw Error("Choose a complete renderer queue study.");
  const next=await createReceiverClock(heart,refresh,file.clock),audit=await verifyPaintTarget(next,file.audit);
  return {next,audit};
}
function present(file,result,kind) {
  clock=result.next;proof=result.audit;study=file;root.dataset.source=kind;
  if(kind==="archive")archivedClockHash=clock.stdoutSha256;
  const sameArchive=clock.stdoutSha256===archivedClockHash;
  handoffHash=null;
  if(!sameArchive) {
    try {
      sessionStorage.setItem("ecg.receiver-clock.handoff.v1",JSON.stringify(file.clock));
      handoffHash=clock.stdoutSha256;
    } catch { /* Session storage can be unavailable in restricted browsers. */ }
  }
  el("receiver").textContent=sameArchive || handoffHash ? "Receiver clock ↗" : "Receiver clock (archive) ↗";
  const label={archive:"Archived QNX audit",opened:"Opened QNX audit",live:"Live QNX audit",audited:"Saved clock audited on QNX"};
  el("origin").textContent=label[kind];
  el("proof-status").textContent=proof.guestSystem+" · audit PID "+proof.pid+" · "+proof.jobs+" decisions across "+proof.schedules+" schedules verified.";
  el("digests").replaceChildren(...[["Clock stdout",proof.clockSha256],["Audit stdout",proof.stdoutSha256],["Audit source",proof.auditorSha256]].flatMap(([key,value])=>{
    const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=key;dd.textContent=value;return [dt,dd];
  }));
  project();configure();
}
async function replace(get,kind) {
  if(busy || !schedules)return;
  stop();busy=true;configure();renderCursor();
  notice(kind==="live"?"Capturing two pulse trains and auditing the paint schedules on QNX…":kind==="audited"?"Checking this clock and running both policies on QNX…":"Checking the capture and guest audit…");
  try {
    const file=await get(),result=await checked(file);
    if(kind==="live" && result.next.stdoutSha256===clock.stdoutSha256)throw Error("A fresh acquisition was requested.");
    present(file,result,kind);notice("");
  } catch(err){notice("Could not replace the active study. "+err.message);}
  finally{busy=false;configure();renderCursor();}
}
for(const key of ["beat","cost","run","policy","window","slot"])el(key).onchange=()=>{
  const value=el(key).value;
  select(key,["beat","cost","slot"].includes(key)?Number(value):value);
};
el("time").oninput=()=>seek(Number(el("time").value));
el("play").onclick=play;
el("gap").onclick=()=>{
  const first=schedules.fifo.coverage.first,t=schedules.fifo.coverage.sourceTimes[0];
  if(t===undefined)return;
  const j=schedules.fifo.jobs.find(job=>job.sourceMs===t);
  if(j){state.slot=j.slot;el("slot").value=j.slot;}
  seek(first?.shownMs??t);
};
el("prev").onclick=()=>{const t=paintTimes().findLast(t=>t<state.ms);if(t!==undefined)seek(t);};
el("next").onclick=()=>{const t=paintTimes().find(t=>t>state.ms);if(t!==undefined)seek(t);};
for(const key of policies)el(key+"-jump").onclick=()=>{
  const job=schedules[key].jobs.find(j=>j.slot===state.slot);select("policy",key);seek(outcome(job));
};
const trace=el("trace");
trace.onpointerdown=event=>{
  if(!plot || busy || event.button!==0)return;
  const frame=trace.getBoundingClientRect(),tx=clamp(event.clientX-frame.left,plot.left,plot.right),ty=event.clientY-frame.top;
  const t=clamp(plot.lo+(tx-plot.left)*(plot.hi-plot.lo)/(plot.right-plot.left),0,clock.beatMs);
  const lane=plot.sets.find(row=>Math.abs(ty-row.y)<=9);
  if(lane) {
    const paint=schedules[lane.id].jobs.find(j=>j.startMs!==null && j.startMs<=t && t<j.finishMs);
    if(paint){state.slot=paint.slot;select("policy",lane.id);}
  }
  seek(Math.round(t*1e3)/1e3);
};
trace.onkeydown=event=>{
  const step=event.shiftKey?4:1;
  const keys={ArrowLeft:Math.ceil(state.ms/step)*step-step,ArrowRight:Math.floor(state.ms/step)*step+step,Home:0,End:840};
  if(Object.hasOwn(keys,event.key)){event.preventDefault();seek(keys[event.key]);}
  if(event.key===" "){event.preventDefault();play();}
};
new ResizeObserver(drawTrace).observe(trace);
document.addEventListener("visibilitychange",()=>{if(document.hidden && animation){stop();link();}});
el("save").onclick=()=>download("paint-queue-study.json",JSON.stringify(study)+"\n","application/json");
el("export-trace").onclick=async()=>{
  try {
    const {paintQueueTrace}=await import("./paint-queue-trace.js");
    const result=paintQueueTrace(clock,{runId:state.run,beat:state.beat,costMs:state.cost,audit:proof});
    download("paint-queue.trace.json",JSON.stringify(result)+"\n","application/json");
  } catch(error) {notice("Could not export the trace. "+error.message);}
};
el("csv").onclick=()=>download("paint-queue-"+state.run+"-"+state.policy+"-"+state.cost+"ms.csv",paintQueueCsv(schedules[state.policy]),"text/csv;charset=utf-8");
el("live").onclick=()=>replace(()=>sweepRequest("/api/paint-queue/run",{}),"live");
el("open").onclick=()=>el("file").click();
el("audit-file-button").onclick=()=>el("clock-file").click();
async function readFile(file) {
  if(file.size>1024*1024)throw Error("Choose a capture no larger than 1 MiB.");
  return JSON.parse(await file.text());
}
for(const [id,kind] of [["file","opened"],["clock-file","audited"]])el(id).onchange=()=>{
  const local=el(id).files[0];el(id).value="";if(!local)return;
  replace(async()=>{
    const data=await readFile(local);
    if(kind==="opened")return data;
    const archived=await createReceiverClock(heart,refresh,data);
    const fresh=await sweepRequest("/api/paint-queue/audit",data);
    if(fresh?.clock?.stdout_sha256!==archived.stdoutSha256)throw Error("Audit used a different clock acquisition.");
    return fresh;
  },kind);
};
async function initialize() {
  const [cardiac,target,file,status]=await Promise.all([sweepRequest("/api/loadstep/archive"),sweepRequest("/api/refresh/archive"),
    sweepRequest("/api/paint-queue/archive"),sweepRequest("/api/paint-queue/status").catch(()=>({live_configured:false}))]);
  heart=cardiac;refresh=target;connected=status.live_configured===true;
  const result=await checked(file);
  for(const b of result.next.beats)el("beat").add(new Option(b.beat,b.beat));
  for(const j of result.next.runs[0].receipts)el("slot").add(new Option("#"+j.slot+" · "+j.deadlineMs+" ms",j.slot));
  try{readLink();}catch(error){notice(error.message+" Showing beat 4 at 520 ms.");}
  present(file,result,"archive");root.dataset.ready="true";
}
initialize().catch(error=>{notice("Could not verify the guest capture. "+error.message);root.dataset.ready="error";el("origin").textContent="Acquisition unavailable";});

