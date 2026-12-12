import {strokeWorkJoules} from "./pump-report.js";
import {createPumpHeart} from "./pump-heart.js";
import {createRepeatCheck} from "./pump-repeat.js";
import {createPumpSounds} from "./pump-sounds.js";

const $=id=>document.getElementById(id);
const clip=(n,a,b)=>Math.max(a,Math.min(b,n));
const nsMs=ns=>(Number(ns)/1e6).toFixed(3)+" ms";
const events={mitral_close:["Mitral closes","MC"],aortic_open:["Aortic opens","AO"],aortic_close:["Aortic closes","AC"],mitral_open:["Mitral opens","MO"]};
const colors={lv_mmhg:"#f3a78f",ao_mmhg:"#8cded5",la_mmhg:"#e8ca86"};
const params=new URLSearchParams(location.search);
const timeline=$("beat-cursor"),presetButtons=[...document.querySelectorAll("[data-resistance]")];
const speed=$("speed"), message=$("load-message"), resistanceControl=$("pump-resistance");
const repeat=createRepeatCheck($("pump-repeat")),sounds=createPumpSounds($("pump-sounds"));
let heart;
try{heart=createPumpHeart($("pump-heart"));}catch{$("pump-heart").textContent="Anatomy view unavailable.";}
let records=[],baseline=null,active=null,source=null,archiveMeta=null,live=false,targetKnown=false,archivePending=true;
let solving=false,generation=0,loadError="",runError="",selected=100;
let time=Number(params.get("time")??315), playing=false, requestFrame=0, prevWall=null;
if(!Number.isFinite(time))time=315;
let lockedEvent=Object.hasOwn(events,params.get("event"))?params.get("event"):null;
let referenceCursor=null;
const sampleKeys=["lv_ml","lv_mmhg","ao_mmhg","la_mmhg","aortic_ml_s","mitral_ml_s"];
const metrics=[["stroke_ml","Stroke volume","mL",1],["edv_ml","End-diastolic volume","mL",1],["esv_ml","End-systolic volume","mL",1],["ao_sys_mmhg","Peak aortic pressure","mmHg",1],["cardiac_output_l_min","Cardiac output","L/min",2]];
const plots={
  pressure:{canvas:$("pressure-trace"),layer:null},pv:{canvas:$("pv-loop"),layer:null}
};
const num=(n,d=1)=>Number.isFinite(n)?n.toFixed(d):"—";
function shapeOk(c){
  return c?.backend==="qnx" && Number.isInteger(c.resistance_pct) && c.period_ms>0 && c.samples?.length>=2
    && c.samples.every((s,i,rows)=>Number.isFinite(s.time_ms) && (!i||s.time_ms>rows[i-1].time_ms) &&
      sampleKeys.every(key=>Number.isFinite(s[key])) && typeof s.mitral_open==="boolean" && typeof s.aortic_open==="boolean")
    && c.samples[0].time_ms===0 && c.samples.at(-1).time_ms===c.period_ms
    && c.events?.length===4 && new Set(c.events.map(e=>e.kind)).size===4
    && c.events.every(e=>events[e.kind] && e.time_ms>=0 && e.time_ms<=c.period_ms)
    && metrics.every(([key])=>Number.isFinite(c.summary?.[key])) && c.receipt && c.receipt.caller_pid!==c.receipt.worker_pid;
}
async function read(path,options={}){
  const r=await fetch(path,{cache:"no-store",...options});
  const body=await r.json().catch(()=>null);
  if(!r.ok||!body)throw Error(body?.error||"Could not reach the study service.");
  return body;
}
function setUiState(){
  const difference=Boolean(active && selected!==active.resistance_pct);
  resistanceControl.disabled=!live||solving;
  $("run-pump").disabled=!live||solving;$("run-pump").textContent=solving?"Solving…":"Run on QNX";
  $("set-value").textContent=selected+"%";resistanceControl.value=String(selected);
  resistanceControl.setAttribute("aria-valuetext",selected+" percent of reference systemic resistance");
  for(const b of presetButtons){const v=Number(b.dataset.resistance);b.disabled=!records.some(c=>c.resistance_pct===v);b.setAttribute("aria-pressed",String(Boolean(active && active.resistance_pct===v && !difference)));}
  const mode=$("source-mode");mode.dataset.source=source||(!archivePending?"error":"");
  mode.textContent=active?(source==="live"?"Live QNX result":"Recorded on QNX 8")+" · "+active.resistance_pct+"%":(archivePending?"Opening target records…":"No beat loaded");
  if(archivePending&&!active)message.textContent="Loading recorded QNX beats…";
  else if(runError)message.textContent=runError;
  else if(solving)message.textContent="QNX is solving "+selected+"%. The displayed beat stays at "+(active?active.resistance_pct+"%.":"its last state.");
  else if(difference)message.textContent="Displayed "+active.resistance_pct+"%. Run "+selected+"% on QNX to apply.";
  else if(loadError)message.textContent=loadError;
  else if(!targetKnown)message.textContent="Checking target configuration…";
  else if(source==="live")message.textContent="QNX worker PID "+active.receipt.worker_pid+" returned "+active.samples.length+" samples in "+nsMs(active.receipt.roundtrip_ns)+" guest IPC.";
  else message.textContent=live?"Target configured · adjust resistance to request a new QNX beat.":"Offline · three recorded QNX beats available.";
  message.dataset.error=String(Boolean(runError||loadError));
  for(const element of [$("pump-play"),$("step-back"),$("step-forward"),timeline,$("pump-report"),$("pump-json")])element.disabled=!active;
  repeat.setCase(!difference&&!solving?active:null,live);
}
function renderReceipts(){
  const r=active.receipt;
  $("stroke-work").textContent=strokeWorkJoules(active.samples).toFixed(3);
  $("caller").textContent="PID "+r.caller_pid;$("worker").textContent="PID "+r.worker_pid;
  $("compute").textContent=nsMs(r.compute_ns);
  $("ipc-detail").textContent=r.ipc_messages+" synchronous "+(r.ipc_messages===1?"request":"requests")+" · "+nsMs(r.roundtrip_ns)+" send / reply on guest";
  $("active-column").textContent=active.resistance_pct+"% run";
  const rows=metrics.map(([key,label,unit,d])=>{
    const tr=document.createElement("tr"),th=document.createElement("th"),small=document.createElement("small");
    th.scope="row";small.textContent=unit;th.append(label,small);tr.append(th);
    const a=active.summary[key],b=baseline?.summary[key];
    for(const value of [num(b,d),num(a,d),Number.isFinite(b)?(a>b?"+":"")+num(a-b,d):"—"]){
      const td=document.createElement("td");td.textContent=value;tr.append(td);
    }
    return tr;
  });
  $("metrics").replaceChildren(...rows);
  const buttons=active.events.map(ev=>{
    const b=document.createElement("button");b.type="button";b.dataset.event=ev.kind;b.dataset.time=ev.time_ms;
    const small=document.createElement("small");small.textContent=ev.time_ms+" ms";
    b.title="Keep this event aligned across resistance changes";
    b.append(events[ev.kind][0],small);b.addEventListener("click",()=>seek(ev.time_ms,ev.kind));return b;
  });
  $("events").replaceChildren(...buttons);
}
function apply(c,kind){
  active=c;source=kind;selected=c.resistance_pct;runError="";
  setPlaying(false);sounds.setCase(c);heart?.setCase(c);time=clip(time,0,c.period_ms);
  timeline.max=String(c.period_ms);$("period-read").textContent=c.period_ms;
  for(const p of Object.values(plots))p.canvas.setAttribute("aria-valuemax",String(c.period_ms));
  renderReceipts();alignEvent();invalidatePlots();setUiState();frame();
}
function alignEvent(){
  referenceCursor=null;
  $("alignment").hidden=!lockedEvent;
  if(!lockedEvent || !active || !baseline)return;
  time=active.events.find(event=>event.kind===lockedEvent).time_ms;
  const reference=baseline.events.find(event=>event.kind===lockedEvent).time_ms;
  const delta=time-reference;
  referenceCursor=snapshot(reference,baseline);
  const shift=delta===0?"same onset":Math.abs(delta)+" ms "+(delta>0?"later":"earlier");
  $("event-offset").textContent=events[lockedEvent][0]+" · 100% reference "+reference+" ms → "+active.resistance_pct+"% run "+time+" ms · "+shift;
}
function snapshot(t,run=active){
  const rows=run.samples;
  let lo=0,hi=rows.length-1;
  while(lo+1<hi){const m=(lo+hi)>>1;if(rows[m].time_ms>t)hi=m;else lo=m;}
  const left=rows[lo],right=rows[hi],f=clip((t-left.time_ms)/(right.time_ms-left.time_ms),0,1);
  const s={time_ms:t};for(const key of sampleKeys)s[key]=left[key]+(right[key]-left[key])*f;
  // Native event edges can fall between published 4 ms waveform samples.
  let last=run.events.at(-1).kind;
  for(const e of run.events){if(e.time_ms>t)break;last=e.kind;}
  s.mitral_open=last==="mitral_open";s.aortic_open=last==="aortic_open";
  if(!s.mitral_open)s.mitral_ml_s=0;
  if(!s.aortic_open)s.aortic_ml_s=0;
  s.phase={mitral_open:"Ventricular filling",mitral_close:"Isovolumetric contraction",aortic_open:"Ventricular ejection",aortic_close:"Isovolumetric relaxation"}[last];
  return s;
}
function invalidatePlots(){for(const p of Object.values(plots))p.layer=null;}
function chartLayer(type){
  const p=plots[type],el=p.canvas,ratio=Math.min(2,devicePixelRatio||1);
  const width=el.clientWidth,height=el.clientHeight;
  if(!width||!height||!active)return;
  const w=Math.round(width*ratio),h=Math.round(height*ratio);
  if(p.layer&&p.layer.width===w&&p.layer.height===h)return;
  el.width=w;el.height=h;
  const layer=document.createElement("canvas");layer.width=w;layer.height=h;
  const ctx=layer.getContext("2d");ctx.scale(ratio,ratio);p.layer=layer;
  const isPv=type==="pv",pad={l:isPv?34:35,r:12,t:isPv?15:16,b:23},rw=width-pad.l-pad.r,rh=height-pad.t-pad.b;
  // Preserve the same plot scales when switching between the archived conditions.
  const runs=[...records,active];
  const highestPressure=Math.max(...runs.flatMap(c=>c.samples.map(s=>Math.max(s.lv_mmhg,s.ao_mmhg,s.la_mmhg))));
  const yt=highestPressure>145?40:30, ymax=Math.ceil((highestPressure+5)/yt)*yt;
  const allVolume=runs.flatMap(c=>c.samples.map(s=>s.lv_ml));
  const xmin=isPv?Math.floor((Math.min(...allVolume)-2)/20)*20:0,
    xmax=isPv?Math.ceil((Math.max(...allVolume)+2)/20)*20:active.period_ms;
  const x=n=>pad.l+(n-xmin)/(xmax-xmin)*rw,y=n=>pad.t+(1-n/ymax)*rh;
  p.axis={x,y,pad,rw,rh,width,height,xmin,xmax};
  ctx.font="10px Consolas, monospace";ctx.fillStyle="#adc0bb";ctx.lineWidth=.65;
  for(let v=0;v<=ymax;v+=yt){
    ctx.strokeStyle="#31474b";ctx.beginPath();ctx.moveTo(pad.l,y(v));ctx.lineTo(width-pad.r,y(v));ctx.stroke();
    ctx.textAlign="right";ctx.textBaseline="middle";ctx.fillText(v,pad.l-5,y(v));
  }
  const tick=isPv?(rw<220?40:20):200;
  for(let v=Math.ceil(xmin/tick)*tick;v<=xmax;v+=tick){
    if(!isPv && v===800 && width<320)continue;
    ctx.strokeStyle="#293e43";ctx.beginPath();ctx.moveTo(x(v),pad.t);ctx.lineTo(x(v),height-pad.b);ctx.stroke();
    ctx.textAlign="center";ctx.textBaseline="top";ctx.fillText(String(v),x(v),height-pad.b+4);
  }
  ctx.textAlign="right";ctx.textBaseline="bottom";ctx.fillText(isPv?"mL":"ms",width-1,height-1);
  if(isPv){ctx.textAlign="left";ctx.textBaseline="top";ctx.fillText("mmHg",3,0);}
  function line(rows,xx,yy,stroke,dashed=false,shade=false){
    ctx.beginPath();rows.forEach((s,i)=>i?ctx.lineTo(x(s[xx]),y(s[yy])):ctx.moveTo(x(s[xx]),y(s[yy])));
    if(shade){ctx.closePath();ctx.fillStyle="rgba(243,167,143,.08)";ctx.fill();}
    ctx.lineWidth=dashed?1.65:1.9;ctx.lineJoin="round";ctx.strokeStyle=stroke;ctx.setLineDash(dashed?[4,4]:[]);ctx.stroke();ctx.setLineDash([]);
  }
  if(isPv){
    if($("compare-loop").checked && baseline && active.resistance_pct!==baseline.resistance_pct)line(baseline.samples,"lv_ml","lv_mmhg","#c1dad1",true);
    line(active.samples,"lv_ml","lv_mmhg",colors.lv_mmhg,false,true);
  }else{
    for(const event of active.events){
      ctx.setLineDash([2,4]);ctx.strokeStyle="#5b6b67";ctx.beginPath();ctx.moveTo(x(event.time_ms),pad.t);ctx.lineTo(x(event.time_ms),height-pad.b);ctx.stroke();ctx.setLineDash([]);
      ctx.fillStyle="#b6c6b8";ctx.textAlign="center";ctx.textBaseline="top";ctx.fillText(events[event.kind][1],x(event.time_ms),0);
    }
    for(const [key,color] of Object.entries(colors))line(active.samples,"time_ms",key,color);
  }
}
function draw(type,s){
  chartLayer(type);
  const p=plots[type];if(!p.layer)return;
  const {canvas,layer,axis:{x,y,pad,height}}=p,ctx=canvas.getContext("2d"),ratio=canvas.width/p.axis.width;
  ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(layer,0,0);
  ctx.setTransform(ratio,0,0,ratio,0,0);
  const dot=(a,b,color,r=3)=>{ctx.beginPath();ctx.arc(a,b,r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();ctx.lineWidth=1.25;ctx.strokeStyle="#152328";ctx.stroke();};
  if(type==="pressure"){
    const xp=x(time);ctx.strokeStyle="#d4e4d8";ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(xp,pad.t);ctx.lineTo(xp,height-pad.b);ctx.stroke();
    for(const [key,color] of Object.entries(colors))dot(xp,y(s[key]),color);
  }else{
    if(referenceCursor && active.resistance_pct!==100 && $("compare-loop").checked){
      ctx.beginPath();ctx.arc(x(referenceCursor.lv_ml),y(referenceCursor.lv_mmhg),5,0,Math.PI*2);
      ctx.strokeStyle="#c1dad1";ctx.lineWidth=2;ctx.stroke();
    }
    const px=x(s.lv_ml),py=y(s.lv_mmhg);ctx.beginPath();ctx.arc(px,py,6,0,Math.PI*2);ctx.fillStyle="#f0c4a541";ctx.fill();dot(px,py,"#ffe4ba",3.8);
  }
}
function frame(){
  if(!active)return;
  const s=snapshot(time);
  heart?.seek(time);sounds.update(time,playing,Number(speed.value));
  $("time-read").textContent=playing?Math.round(time):Number(time.toFixed(2));
  timeline.value=String(time);$("phase-label").textContent=s.phase;$("phase-dot").dataset.phase=s.aortic_open?"ejection":s.mitral_open?"filling":"closed";
  for(const [id,key] of [["read-lv","lv_mmhg"],["read-ao","ao_mmhg"],["read-la","la_mmhg"],["read-vol","lv_ml"],["read-mi","mitral_ml_s"],["read-out","aortic_ml_s"]])$(id).textContent=num(s[key],id==="read-vol"?1:0);
  for(const [name,opened,tag] of [["mitral",s.mitral_open,"mi"],["aortic",s.aortic_open,"ao"]]){
    $(name+"-state").textContent=opened?"Open":"Closed";$(name+"-dot").className="valve-dot "+tag+(opened?" open":"");
  }
  $("flow-title").textContent=s.aortic_open?"Aortic outflow":s.mitral_open?"Mitral inflow":"Both closed";
  $("flow-read").textContent=num(s.aortic_open?s.aortic_ml_s:s.mitral_open?s.mitral_ml_s:0,0);
  for(const b of $("events").children)b.setAttribute("aria-pressed",String(b.dataset.event===lockedEvent));
  for(const [name,p] of Object.entries(plots)){
    p.canvas.setAttribute("aria-valuenow",String(Math.round(time)));p.canvas.setAttribute("aria-valuetext",Math.round(time)+" ms, "+s.phase);
    draw(name,s);
  }
}
function tick(wall){
  if(!playing)return;
  if(prevWall!==null)time=(time+Math.max(0,wall-prevWall)*Number(speed.value))%active.period_ms;
  prevWall=wall;frame();requestFrame=requestAnimationFrame(tick);
}
function setPlaying(value){
  cancelAnimationFrame(requestFrame);playing=Boolean(value&&active);prevWall=null;sounds.reset();
  $("pump-play").textContent=playing?"Pause beat":"Play beat";$("pump-play").setAttribute("aria-pressed",String(playing));
  if(playing){lockedEvent=null;alignEvent();updateQuery();requestFrame=requestAnimationFrame(tick);}
}
function seek(t,event=null){
  if(!active||!Number.isFinite(t))return;
  setPlaying(false);lockedEvent=event;time=clip(t,0,active.period_ms);alignEvent();frame();updateQuery();
}
function updateQuery(){
  if(!active)return;
  const query=new URLSearchParams(location.search);
  if(lockedEvent)query.set("event",lockedEvent);else query.delete("event");
  query.delete("play");query.set("resistance",String(active.resistance_pct));query.set("time",String(Number(time.toFixed(2))));
  history.replaceState(null,"",location.pathname+"?"+query);
}
$("release-event").addEventListener("click",()=>seek(time));
$("pump-play").addEventListener("click",()=>{setPlaying(!playing);if(!playing){frame();updateQuery();}});
function step(dir){
  if(!active)return;
  const rows=active.samples, next=dir>0?rows.find(r=>r.time_ms>time+1e-5):rows.findLast(r=>r.time_ms<time-1e-5);
  seek(next?.time_ms??(dir>0?active.period_ms:0));
}
$("step-back").addEventListener("click",()=>step(-1));$("step-forward").addEventListener("click",()=>step(1));
timeline.addEventListener("input",()=>seek(Number(timeline.value)));
speed.addEventListener("change",()=>{sounds.reset();prevWall=null;});
document.addEventListener("visibilitychange",()=>{if(document.hidden){setPlaying(false);if(active)frame();}});
$("compare-loop").addEventListener("change",()=>{plots.pv.layer=null;frame();});
for(const [type,p] of Object.entries(plots)){
  new ResizeObserver(()=>{p.layer=null;if(active)draw(type,snapshot(time));}).observe(p.canvas);
  function pointer(event){
    if(!p.axis||!active)return;
    const box=p.canvas.getBoundingClientRect(),xp=event.clientX-box.left,yp=event.clientY-box.top,{pad,rw,x,y}=p.axis;
    if(type==="pressure")seek(Math.round(clip((xp-pad.l)/rw,0,1)*active.period_ms*4)/4);
    else{
      let d=Infinity,t=0;
      for(const s of active.samples){const v=(x(s.lv_ml)-xp)**2+(y(s.lv_mmhg)-yp)**2;if(v<d){d=v;t=s.time_ms;}}
      seek(t);
    }
  }
  p.canvas.addEventListener("pointerdown",e=>{p.canvas.setPointerCapture(e.pointerId);pointer(e);});
  p.canvas.addEventListener("pointermove",e=>{if(p.canvas.hasPointerCapture(e.pointerId))pointer(e);});
  p.canvas.addEventListener("keydown",e=>{
    if(e.key==="ArrowRight"||e.key==="ArrowUp"){e.preventDefault();step(1);}
    if(e.key==="ArrowLeft"||e.key==="ArrowDown"){e.preventDefault();step(-1);}
    if(e.key==="Home"||e.key==="End"){e.preventDefault();seek(e.key==="Home"?0:active?.period_ms);}
  });
}
for(const id of ["cut","surface"])$(id+"-view").addEventListener("click",()=>{
  const cut=id==="cut";heart?.setMode(cut?"section":"surface");
  $("cut-view").setAttribute("aria-pressed",String(cut));$("surface-view").setAttribute("aria-pressed",String(!cut));
});
$("reset-camera").addEventListener("click",()=>heart?.reset());
presetButtons.forEach(b=>b.addEventListener("click",()=>{
  const c=records.find(r=>r.resistance_pct===Number(b.dataset.resistance));if(!c)return;
  generation++;solving=false;apply(c,"recorded");updateQuery();
}));
resistanceControl.addEventListener("input",()=>{generation++;solving=false;selected=Number(resistanceControl.value);runError="";setUiState();});
$("run-pump").addEventListener("click",async()=>{
  if(!live||solving)return;
  const seq=++generation,target=selected;solving=true;runError="";setUiState();
  try{
    const result=await read("/api/pump/run",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({resistance_pct:target})});
    if(seq!==generation)return;
    if(!shapeOk(result)||result.mode!=="live"||result.resistance_pct!==target)throw Error("Target returned an incomplete or different beat.");
    solving=false;apply(result,"live");updateQuery();
  }catch(e){if(seq===generation){solving=false;runError=e.message;setUiState();}}
});
$("pump-json").addEventListener("click",()=>{
  if(!active)return;
  const uri=URL.createObjectURL(new Blob([JSON.stringify({schema:"ecg-pump-study/v1",mode:source,guest_system:archiveMeta?.guest_system,case:active},null,2)],{type:"application/json"}));
  const link=document.createElement("a");link.href=uri;link.download="pump-"+source+"-"+active.resistance_pct+"pct.json";link.click();
  setTimeout(()=>URL.revokeObjectURL(uri),3000);
});
$("pump-report").addEventListener("click",()=>{if(active)document.dispatchEvent(new CustomEvent("pump:report",{detail:{case:active,baseline,cursor:snapshot(time),referenceCursor,eventKind:lockedEvent,source}}));});
async function start(){
  const status=read("/api/sections/status").then(s=>{live=Boolean(s.live_configured);}).catch(()=>{live=false;}).finally(()=>{targetKnown=true;setUiState();});
  try{
    archiveMeta=await read("/api/pump/archive");
    records=archiveMeta.cases;
    if(!Array.isArray(records)||![75,100,145].every(r=>records.some(c=>c.resistance_pct===r&&shapeOk(c))))throw Error("Incomplete recorded QNX study.");
    baseline=records.find(c=>c.resistance_pct===100);archivePending=false;
    const chosen=records.find(c=>c.resistance_pct===Number(params.get("resistance")))||baseline;
    apply(chosen,"recorded");
    if(params.get("play")==="1"&&!matchMedia("(prefers-reduced-motion: reduce)").matches)setPlaying(true);
  }catch(e){records=[];archivePending=false;loadError=e.message;setUiState();}
  await status;
}
start();
