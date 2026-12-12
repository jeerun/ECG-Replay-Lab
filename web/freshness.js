import {readRoundsMemo,matchesRound} from "./rounds-session.js";
import {createPumpHeart} from "./pump-heart.js";
import {createCaptureFiles} from "./freshness-files.js";
import {createClockDetail} from "./freshness-clock.js";
import {createPacketInspector} from "./freshness-inspect.js";

const $=id=>document.getElementById(id);
const chart=$("fr-chart"), inspector=createPacketInspector($("packet-inspect"));
const files=createCaptureFiles($("fr-files"),{loadFile});
let selectedOrigin="recorded";
const clockDetail=createClockDetail($("fr-clock-details"),seek);
const stageName={baseline:"Fresh baseline",replay:"Replayed beat",silence:"No delivery",recovery:"Fresh recovery"};
const stages=Object.keys(stageName);
const stateName={"LIVE":"live","STALE DATA":"stale","SIGNAL LOST":"lost"};
let active=null, recorded=null, slot=0, jumps=[], sources=[], heart=null, heartCase=null, modelLoadFailed=false;
let plot=null, playing=false, requestFrame=0, anchor=0, anchorGuest=0;
let liveConfigured=false, targetKnown=false, task=0, pending=null, targetMessage="", targetError=false;
const params=new URLSearchParams(location.search);
let requestedRound=params.get("rounds");
const selectedParam=params.get("slot");
const firstSlot=selectedParam!==null && /^\d+$/.test(selectedParam)?Number(selectedParam):null;
const clip=(value,max)=>Math.max(0,Math.min(value,max));
const seconds=ms=>(ms/1000).toFixed(3)+" s";
const seqText=n=>Number.isInteger(n)?"#"+n:"—";
async function request(path,options={}){
  const result=await fetch(path,{cache:"no-store",...options});
  const data=await result.json().catch(()=>null);
  if(!result.ok || !data)throw Error(data?.error||"The study service did not return a record.");
  return data;
}
function validCase(c,mode){
  return c?.schema==="ecg-freshness/v1" && c.backend==="qnx" && c.mode===mode && c.rows?.length===105 &&
    c.slot_ms===40 && c.sample_ms===4 && c.receipt?.monitor_pid>0 && c.metrics && c.source_waveforms &&
    Array.isArray(c.events) && c.events.length===4 && c.events.every(e=>stateName[e.state] && Number.isFinite(e.t_ms) && Number.isInteger(e.slot) && e.slot>=0 && e.slot<c.rows.length) &&
    c.rows.every((r,i)=>r.slot===i && stages.includes(r.stage) && stateName[r.state] && Number.isFinite(r.t_ms) &&
      Number.isFinite(r.source_phase_ms) && Number.isInteger(r.source_resistance_pct) && Number.isInteger(r.accepted_seq) &&
      Array.isArray(r.source) && r.source.length===10 && r.source.every(Number.isFinite) &&
      (r.received_seq===null?r.received===null:Array.isArray(r.received)&&r.received.length===10&&r.received.every(Number.isFinite)));
}
function controls(){
  $("fr-origin").dataset.origin=active?selectedOrigin:"";
  const originNames={rounds:"Bench rounds · verified capture",file:"Verified file",live:"Fresh QNX capture",recorded:"Recorded on QNX 8"};
  $("fr-origin").textContent=active?originNames[selectedOrigin]:"No capture loaded";
  $("fr-run").disabled=Boolean(pending)||!liveConfigured;
  $("fr-run").textContent=pending==="target"?"Running on QNX…":"Run on QNX";
  $("fr-archive").disabled=!recorded||active===recorded&&!pending;
  $("fr-export").disabled=!active;
  $("fr-scrub").disabled=!active;$("fr-play").disabled=!active;$("fr-start").disabled=!active;
  $("fr-mode").disabled=!active;$("fr-speed").disabled=!active;
  const message=$("fr-notice");
  message.textContent=targetMessage||(targetKnown&&!liveConfigured?"Offline review · connect a QNX target for a fresh run.":"");
  message.hidden=!message.textContent;message.dataset.error=String(targetError);
}
function syncUrl(){
  const url=new URL(location.href);url.searchParams.set("slot",String(slot));
  if(requestedRound===null)url.searchParams.delete("rounds");
  history.replaceState(null,"",url);
}
function setRoundNav(){
  const link=$("fr-rounds-back");
  link.hidden=requestedRound===null;$("fr-pump-nav").hidden=!link.hidden;
  if(!link.hidden) {
    link.href=selectedOrigin==="rounds" && active
      ? "/rounds?"+new URLSearchParams({station:"freshness",slot,rounds:requestedRound})
      : "/rounds";
  }
}
function stop(){
  if(requestFrame)cancelAnimationFrame(requestFrame);
  requestFrame=0;playing=false;$("fr-play").textContent="Play";$("fr-play").setAttribute("aria-pressed","false");
}
function seek(index,updateUrl=true){
  if(!active||!Number.isInteger(index))return;
  stop();slot=clip(index,active.rows.length-1);render();
  if(updateUrl)syncUrl();
}
function frame(now){
  if(!playing||!active)return;
  const current=anchorGuest+(now-anchor)*Number($("fr-speed").value);
  const previous=slot;
  while(slot+1<active.rows.length&&active.rows[slot+1].t_ms<=current)slot++;
  if(slot!==previous)render();
  if(slot===active.rows.length-1){stop();syncUrl();return;}
  requestFrame=requestAnimationFrame(frame);
}
function start(fromBeginning=false){
  if(!active)return;
  stop();
  if(fromBeginning||slot===active.rows.length-1){slot=0;render();}
  anchor=performance.now();anchorGuest=active.rows[slot].t_ms;playing=true;
  $("fr-play").textContent="Pause";$("fr-play").setAttribute("aria-pressed","true");requestFrame=requestAnimationFrame(frame);
}
function showReceipt(c){
  const p=c.receipt;
  $("fr-platform").textContent=p.platform+" "+p.release+" · "+p.arch+" · monotonic timer";
  $("fr-period").textContent=p.timer_period_ms+" ms";$("fr-pulses").textContent=p.timer_count;
  const resolution=p.clock_resolution_ns/1e6;
  $("fr-count").textContent=p.packet_count;
  $("fr-detect").textContent=c.metrics.replay_ms<resolution?"< "+resolution+" ms":c.metrics.replay_ms.toFixed(2)+" ms";
  $("fr-resolution").textContent="Reported clock resolution "+resolution+" ms.";
  $("fr-loss").textContent=c.metrics.loss_ms.toFixed(1)+" ms";
  $("fr-pid").textContent=p.monitor_pid;
}
function showJumps(c){
  const target=$("fr-jumps");target.replaceChildren();
  const silence=c.rows.find(r=>r.stage==="silence");
  jumps=[
    ["baseline","Baseline",c.events[0].slot,c.events[0].t_ms],
    ["replay","Replay detected",c.events[1].slot,c.events[1].t_ms],
    ["silence","Delivery stops",silence.slot,null],
    ["loss","Loss timer",c.events[2].slot,c.events[2].t_ms],
    ["recovery","Fresh recovery",c.events[3].slot,c.events[3].t_ms]
  ];
  for(const [kind,name,index,guestMs] of jumps){
    const b=document.createElement("button");b.type="button";b.dataset.jump=kind;b.textContent=name;
    const t=document.createElement("small");t.textContent=(guestMs===null?silence.source_ms:guestMs).toFixed(0)+(guestMs===null?" ms source":" ms QNX");
    b.title=guestMs===null?"Generated source time":"QNX decision time since reset";
    b.append(t);b.addEventListener("click",()=>seek(index));target.append(b);
  }
}
function apply(c,preferred,origin=c.mode){
  if(origin!=="rounds")requestedRound=null;
  selectedOrigin=origin;files.setCase(c,recorded);
  stop();active=c;showJumps(c);showReceipt(c);inspector.setCase(c,origin);clockDetail.setCase(c);plot=null;
  $("fr-scrub").max=String(c.rows.length-1);chart.setAttribute("aria-valuemax",String(c.rows.length-1));
  slot=clip(preferred??(c.rows.find(r=>r.stage==="replay").slot+8),c.rows.length-1);
  heartCase=null;controls();render();
}
function showHeart(row){
  const protectedView=$("fr-mode").value==="accepted";
  const id=protectedView?row.accepted_seq:row.received_seq, original=id===null?null:active.rows[id-1];
  const held=Boolean(protectedView && original && (row.state!=="LIVE" || row.received_seq===null));
  const replayed=Boolean(!protectedView && row.received_seq!==null && row.received_seq!==row.source_seq);
  const label=$("fr-heart-label"),empty=$("fr-empty");
  label.dataset.held=String(held||replayed);
  label.textContent=original?(held?"HELD · last accepted":replayed?"REPLAY · delivered frame":protectedView?"ACCEPTED FRAME":"DELIVERED FRAME"):"NO DELIVERED PACKET";
  const pump=original && sources.find(c=>c.resistance_pct===original.source_resistance_pct && c.receipt.waveform_sha256===active.source_waveforms[String(c.resistance_pct)]);
  empty.hidden=Boolean(pump && heart && original);
  empty.textContent=!original?"No delivered frame":modelLoadFailed?"Model unavailable":sources.length?"Matching model unavailable":"Loading source model…";
  if(!original){$("fr-heart-caption").textContent="No packet available for this source slot.";return;}
  const phase=original.source_phase_ms+(original.source.length-1)*active.sample_ms;
  $("fr-heart-caption").textContent=seqText(id)+" · "+original.source_resistance_pct+"% resistance · "+phase+" ms phase";
  if(pump && heart){if(heartCase!==pump){heart.setCase(pump);heartCase=pump;}heart.seek(phase);}
}
function render(){
  if(!active)return;
  const row=active.rows[slot];
  document.querySelector(".fr-status").dataset.verdict=stateName[row.state];
  $("fr-state").textContent=row.state;$("fr-trans").textContent=stageName[row.stage];$("fr-identity").textContent=seqText(row.received_seq);
  $("fr-accepted").textContent=seqText(row.accepted_seq);$("fr-source-load").textContent="Bench load "+row.source_resistance_pct+"%";
  $("fr-cut").textContent="Frame "+seconds(row.source_ms+active.slot_ms-active.sample_ms)+" · QNX observed "+seconds(row.t_ms);
  $("fr-time").textContent=seconds(row.source_ms);$("fr-scrub").value=String(slot);
  const description=stageName[row.stage]+", slot "+slot+", "+row.source_ms+" ms source time, "+row.state;
  $("fr-scrub").setAttribute("aria-valuetext",description);chart.setAttribute("aria-valuenow",String(slot));chart.setAttribute("aria-valuetext",description);
  $("fr-prev").disabled=slot===0;$("fr-next").disabled=slot===active.rows.length-1;
  const jump=jumps.findLast(j=>j[2]<=slot);
  for(const b of $("fr-jumps").children)b.setAttribute("aria-pressed",String(b.dataset.jump===jump?.[0]));
  setRoundNav();showHeart(row);draw();inspector.seek(slot);clockDetail.seek(slot);
}
const lanes=[
  {label:"Bench source",color:"#c2b5ed",data:r=>r.source},
  {label:"Delivered",color:"#80e9d7",data:r=>r.received},
  {label:"Accepted only",color:"#f1c98e",data:r=>r.state==="LIVE" && r.received_seq===r.accepted_seq?r.received:null}
];
function buildPlot(){
  if(!active)return null;
  const w=chart.clientWidth,h=chart.clientHeight;if(!w||!h)return null;
  const dpr=Math.min(devicePixelRatio||1,2),canvas=document.createElement("canvas");
  chart.width=canvas.width=Math.round(w*dpr);chart.height=canvas.height=Math.round(h*dpr);
  const ctx=canvas.getContext("2d");ctx.scale(canvas.width/w,canvas.height/h);
  const left=w<500?37:45,right=w-10,top=26,bottom=h-24,laneH=(bottom-top)/lanes.length;
  const end=active.rows.length*active.slot_ms,px=t=>left+(right-left)*t/end;
  const ymax=Math.max(150,Math.ceil(Math.max(...active.rows.map(r=>Math.max(...r.source,...r.received||[])/10))/50)*50);
  const py=(v,lane)=>top+lane*laneH+17+(1-v/ymax)*(laneH-24);
  ctx.fillStyle="#102126";ctx.fillRect(0,0,w,h);
  ctx.font="10px Consolas, monospace";ctx.textBaseline="middle";
  let from=0;
  for(let i=1;i<=active.rows.length;i++){
    if(i<active.rows.length && active.rows[i].stage===active.rows[from].stage)continue;
    const stage=active.rows[from].stage,x1=px(active.rows[from].source_ms),x2=px(i*active.slot_ms);
    ctx.fillStyle={baseline:"#1a3236",replay:"#473a28",silence:"#323237",recovery:"#1c3835"}[stage];
    ctx.fillRect(x1,3,x2-x1-1,17);
    ctx.fillStyle={baseline:"#c4ded6",replay:"#f3cf91",silence:"#c6cbd2",recovery:"#aee0ce"}[stage];
    ctx.textAlign="center";ctx.fillText({baseline:"BASELINE",replay:"REPLAY",silence:"GAP",recovery:"RECOVERY"}[stage],(x1+x2)/2,12);
    from=i;
  }
  const timeStep=w<520?1000:500;
  for(let t=0;t<=end;t+=timeStep){
    const x=px(t);ctx.strokeStyle="#284146";ctx.lineWidth=.65;ctx.beginPath();ctx.moveTo(x,top);ctx.lineTo(x,bottom);ctx.stroke();
    ctx.textAlign="center";ctx.fillStyle="#aec5c2";ctx.fillText((t/1000).toFixed(1),x,h-12);
  }
  ctx.textAlign="right";ctx.fillStyle="#a9bfbf";ctx.fillText("s",w-3,h-12);
  for(const [index,lane] of lanes.entries()){
    const yTop=top+index*laneH;
    if(index){ctx.strokeStyle="#4a6366";ctx.lineWidth=.8;ctx.beginPath();ctx.moveTo(0,yTop);ctx.lineTo(w,yTop);ctx.stroke();}
    ctx.font='600 11px "Segoe UI", sans-serif';ctx.fillStyle=lane.color;ctx.textAlign="left";ctx.fillText(lane.label,5,yTop+9);
    ctx.font="9px Consolas, monospace";ctx.textAlign="right";
    for(const tick of [0,100]){
      const y=py(tick,index);ctx.fillStyle="#acc2bf";ctx.fillText(String(tick),left-6,y);
      ctx.strokeStyle="#2d4448";ctx.lineWidth=.65;ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();
    }
    ctx.strokeStyle=lane.color;ctx.lineWidth=w<520?1.45:1.7;ctx.lineJoin="round";ctx.beginPath();
    let drawing=false;
    for(const row of active.rows){
      const values=lane.data(row);if(!values){drawing=false;continue;}
      for(const [i,v] of values.entries()){
        const x=px(row.source_ms+i*active.sample_ms),y=py(v/10,index);
        if(drawing)ctx.lineTo(x,y);else ctx.moveTo(x,y);drawing=true;
      }
    }
    ctx.stroke();
    if(index>0){
      const gapStart=active.rows.find(r=>index===1?!r.received:r.stage==="replay").source_ms;
      const gapEnd=active.rows.find(r=>r.stage==="recovery").source_ms;
      ctx.font='10px "Segoe UI",sans-serif';ctx.textAlign="center";ctx.fillStyle="#a3b9b6";
      ctx.fillText(index===1?"No delivery":"Samples withheld",(px(gapStart)+px(gapEnd))/2,yTop+laneH*.55);
    }
  }
  return {canvas,w,h,dpr,left,right,px,py,laneH,top};
}
function draw(){
  if(!plot)plot=buildPlot();if(!plot)return;
  const {canvas,w,h,left,right,px,py,laneH,top}=plot,ctx=chart.getContext("2d"),row=active.rows[slot];
  ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(canvas,0,0);
  ctx.setTransform(chart.width/w,0,0,chart.height/h,0,0);
  const x=px(row.source_ms+active.slot_ms-active.sample_ms);
  ctx.strokeStyle="#e4e7cf";ctx.lineWidth=1;ctx.setLineDash([2,2]);ctx.beginPath();ctx.moveTo(x,20);ctx.lineTo(x,h-22);ctx.stroke();ctx.setLineDash([]);
  ctx.fillStyle="#e4e7cf";ctx.beginPath();ctx.moveTo(x-3,20);ctx.lineTo(x+3,20);ctx.lineTo(x,24);ctx.fill();
  for(const [i,lane] of lanes.entries()){
    const v=lane.data(row)?.at(-1),available=Number.isFinite(v);
    if(available){
      ctx.fillStyle=lane.color;ctx.beginPath();ctx.arc(x,py(v/10,i),3.1,0,2*Math.PI);ctx.fill();
    }
    ctx.font='11px Consolas,monospace';ctx.textAlign="right";ctx.textBaseline="middle";ctx.fillStyle=lane.color;
    ctx.fillText(available?(v/10).toFixed(1)+" mmHg":"—",right,top+i*laneH+9);
  }
}
new ResizeObserver(()=>{plot=null;if(active)draw();}).observe(chart);
function pick(e){
  if(!plot||!active)return;
  const left=e.clientX-chart.getBoundingClientRect().left;
  seek(clip(Math.floor((left-plot.left)/(plot.right-plot.left)*active.rows.length),active.rows.length-1));
}
chart.addEventListener("pointerdown",e=>{chart.setPointerCapture(e.pointerId);pick(e);});
chart.addEventListener("pointermove",e=>{if(chart.hasPointerCapture(e.pointerId))pick(e);});
chart.addEventListener("keydown",e=>{
  if(!active)return;
  const destination={ArrowLeft:slot-1,ArrowRight:slot+1,Home:0,End:active.rows.length-1}[e.key];
  if(destination!==undefined){e.preventDefault();seek(destination);}
});
$("fr-play").addEventListener("click",()=>{if(playing){stop();syncUrl();}else start();});
$("fr-start").addEventListener("click",()=>start(true));
$("fr-prev").addEventListener("click",()=>seek(slot-1));$("fr-next").addEventListener("click",()=>seek(slot+1));
$("fr-scrub").addEventListener("input",e=>seek(Number(e.target.value)));
$("fr-speed").addEventListener("change",()=>{if(playing)start();});
$("fr-mode").addEventListener("change",()=>{if(active)showHeart(active.rows[slot]);});
$("packet-inspect").addEventListener("freshness:seek",event=>seek(event.detail?.slot));
document.addEventListener("visibilitychange",()=>{if(document.hidden&&playing){stop();syncUrl();}});
$("fr-export").addEventListener("click",()=>{
  if(!active)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(active)],{type:"application/json"}));
  const link=document.createElement("a");link.href=url;link.download="pressure-freshness-"+active.mode+"-"+active.receipt.monitor_pid+".json";link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
});
$("fr-archive").addEventListener("click",()=>{
  if(!recorded)return;
  task++;pending=null;targetMessage="";targetError=false;apply(recorded,slot);syncUrl();
});
$("fr-run").addEventListener("click",async()=>{
  if(!liveConfigured||pending)return;
  const requestId=++task;pending="target";targetError=false;stop();
  targetMessage=active?"Capturing an independent QNX run. The previous recording is available for review.":"Capturing an independent QNX run…";controls();
  try{
    const c=await request("/api/freshness/run",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
    if(requestId!==task)return;
    if(!validCase(c,"live"))throw Error("The target returned an incomplete receiver record.");
    pending=null;targetMessage="";apply(c,slot);syncUrl();
  }catch(error){if(requestId===task){pending=null;targetError=true;targetMessage=error.message;controls();}}
});
async function loadFile(file){
  if(!file)return false;
  const requestId=++task;pending="file";stop();targetError=false;targetMessage="Checking the saved capture against its native exchanges…";controls();
  try{
    if(file.size>4*1024*1024)throw Error("Choose a capture of 4 MiB or less.");
    const body=await file.text();
    const c=await request("/api/freshness/inspect",{method:"POST",headers:{"Content-Type":"application/json"},body});
    if(requestId!==task)return false;
    if(!["recorded","live"].includes(c.mode)||!validCase(c,c.mode))throw Error("The checked file contains an incomplete receiver record.");
    pending=null;targetMessage="";apply(c,slot,"file");syncUrl();return true;
  }catch(error){
    if(requestId!==task)return false;
    pending=null;targetError=true;targetMessage=error.message;controls();throw error;
  }
}
async function openRoundsReview(digest){
  const requestId=++task;
  pending="rounds";targetMessage="Checking the Bench rounds receiver transcript…";controls();
  try {
    const saved=readRoundsMemo()?.proof;
    const proof=matchesRound(saved,digest)?saved:await request("/api/rounds/recording");
    if(!matchesRound(proof,digest))throw Error("This Bench rounds case is unavailable in this tab. Open its saved session in Bench rounds or choose Open recording.");
    const checked=await request("/api/freshness/inspect",{
      method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(proof.freshness)
    });
    if(requestId!==task)return;
    if(!validCase(checked,"live") || checked.receipt.transcript_sha256!==digest)throw Error("The receiver transcript differs from the requested case.");
    if(selectedParam!==null && (!Number.isInteger(firstSlot) || firstSlot<0 || firstSlot>=checked.rows.length))throw Error("This packet slot is outside the requested capture. Return to Bench rounds and select an observation.");
    pending=null;targetMessage="";targetError=false;apply(checked,firstSlot,"rounds");
  } catch(error) {
    if(requestId!==task)return;
    pending=null;targetError=true;targetMessage=error.message;controls();
  }
}
async function init(){
  setRoundNav();controls();
  const review=requestedRound===null?null:openRoundsReview(requestedRound);
  const status=request("/api/sections/status").then(s=>{liveConfigured=Boolean(s.live_configured);}).catch(()=>{}).finally(()=>{targetKnown=true;controls();});
  const anatomy=request("/api/pump/archive").then(archive=>{
    sources=archive.cases;heart=createPumpHeart($("fr-heart"));if(active)showHeart(active.rows[slot]);
  }).catch(()=>{modelLoadFailed=true;if(active)showHeart(active.rows[slot]);});
  try{
    const c=await request("/api/freshness/archive");if(!validCase(c,"recorded"))throw Error("The archived receiver record is incomplete.");
    recorded=c;if(!active && requestedRound===null)apply(c,firstSlot);else{files.setCase(active,recorded);controls();}
  }catch(error){if(!active&&!pending && requestedRound===null){targetMessage=error.message;targetError=true;controls();}}
  await Promise.allSettled([status,anatomy,review]);
}
init();
