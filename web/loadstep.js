import {createTracerModel} from "./loadstep-tracer.js";
import {createLoadScene} from "./loadstep-scene.js";
import {createLoadPlots,sampleBeat} from "./loadstep-plots.js";

const el=name=>document.getElementById("ls-"+name);
const settings=[75,145];
const phases={baseline:"Baseline",step:"Challenge",recovery:"Recovery"};
const jumps={baseline:2,step:3,final:7,release:8};
const query=new URLSearchParams(location.search);
const target=Number(query.get("step"))===75?75:145;
const reduced=matchMedia("(prefers-reduced-motion: reduce)");
const defaultCursor=()=>reduced.matches?3*840+300:0;
let archive=new Map(),active,beat,scene,liveConfigured=false,requestVersion=0,livePending=false;
let tracer=null,tracerEnabled=false;
let time=0,frame=0,startTime=0,startClock=0,previousPaint=0;

function status(message,error=false){
  el("status").textContent=message;el("status").dataset.error=String(error);
}
function controls(){
  for(const pct of settings){
    const button=el("setting-"+pct);
    button.disabled=!archive.has(pct);
    button.setAttribute("aria-pressed",String((active?.step_pct??target)===pct));
  }
  el("run").disabled=!liveConfigured||livePending||!active;
  el("run").textContent=livePending?"Running on QNX…":"Run on QNX";
  el("run").title=liveConfigured?"Acquire the selected 13-beat sequence":"Connect a QNX target to acquire a new sequence";
  el("play").disabled=!active;el("seek").disabled=!active;
}
async function request(path,body){
  const options={cache:"no-store"};
  if(body!==undefined)Object.assign(options,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const response=await fetch(path,options);
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data)throw Error(data?.error||"Local service returned HTTP "+response.status+".");
  return data;
}
function checkRun(run,pct,mode){
  const proof=run?.receipt;
  const source=mode==="live"?archive.get(pct)?.receipt:null;
  if(run?.schema!=="ecg-loadstep/v1"||run.backend!=="qnx"||run.mode!==mode||run.step_pct!==pct||
     run.period_ms!==840||run.beats?.length!==13||proof?.ipc_messages!==1||
     !/^[0-9a-f]{64}$/.test(proof?.waveform_sha256)||!/^[0-9a-f]{64}$/.test(proof?.guest_elf_sha256)||
     !run.beats.every((b,i)=>b.index===i && b.period_ms===run.period_ms &&
       b.phase===(i<3?"baseline":i<8?"step":"recovery") && b.resistance_pct===(i>=3&&i<8?pct:100) &&
       b.samples?.length===211 && b.events?.length===4 && Number.isFinite(b.summary?.cycle_outflow_ml))){
    throw Error("The native reply is missing the requested 13-beat sequence.");
  }
  if(source && (source.waveform_sha256!==proof.waveform_sha256 || source.guest_elf_sha256!==proof.guest_elf_sha256))
    throw Error("The new waveform or guest executable differs from its archived reference.");
  if(source && (proof.send_ns===source.send_ns && proof.worker_pid===source.worker_pid))
    throw Error("The reply repeats the archived execution receipt.");
}
const plots=createLoadPlots(el("loop"),el("trend"),jumpBeat);

function setUnit(name,value,unit){
  const root=el(name);
  if(!root.firstChild){
    root.replaceChildren(document.createTextNode(""),Object.assign(document.createElement("small"),{textContent:" "+unit}));
  }else if(root.childNodes.length===1){
    root.append(Object.assign(document.createElement("small"),{textContent:" "+unit}));
  }
  root.firstChild.nodeValue=value;
}
function msFromNs(ns){return (Number(ns)/1e6).toFixed(3)+" ms";}
function receipt(run){
  const r=run.receipt;
  el("worker").textContent=r.caller_pid+" → "+r.worker_pid;
  el("ipc").textContent=msFromNs(r.roundtrip_ns);el("compute").textContent=msFromNs(r.compute_ns);
  el("warmup").textContent=r.warmup_cycles+" beats";
  el("clocks").textContent=r.send_ns+" / "+r.reply_ns;
  el("elf").textContent=r.guest_elf_sha256;el("hash").textContent=r.waveform_sha256;
}
function draw(at){
  if(!active)return;
  const period=active.period_ms,total=active.beats.length*period;
  time=Math.min(total,Math.max(0,at));
  const index=Math.min(active.beats.length-1,Math.floor(time/period));
  const local=time-index*period,current=active.beats[index],base=active.beats[2];
  if(beat!==current){
    beat=current;scene.setBeat(beat,base,active.beats);
    el("app").dataset.beat=String(index+1);el("app").dataset.phase=beat.phase;
    el("beat").textContent="Beat "+String(index+1).padStart(2,"0")+" / "+active.beats.length;el("phase").textContent=phases[beat.phase];
    setUnit("rval",String(beat.resistance_pct),"%");setUnit("ejected",beat.summary.cycle_outflow_ml.toFixed(2),"mL");
    const difference=beat.summary.cycle_outflow_ml-base.summary.cycle_outflow_ml;
    el("delta").textContent=(Math.abs(difference)<.005?"0.00":(difference>0?"+":"−")+Math.abs(difference).toFixed(2))+" mL vs baseline";
    for(const [name,beatIndex] of Object.entries(jumps)){el("jump-"+name).setAttribute("aria-pressed",String(index===beatIndex));}
  }
  const point=sampleBeat(beat,local);
  const dye=tracerEnabled?tracer.at(time):null;
  scene.setTracer(dye?.active?dye.concentration:null);
  el("tracer-reading").textContent=dye ? (dye.active?dye.remainingPct.toFixed(2)+"%":"Before injection") : "—";
  scene.seek(local);plots.frame(beat,point);
  setUnit("lvp",point.pressure.toFixed(1),"mmHg");setUnit("lvv",point.lv.toFixed(1),"mL");
  el("loop-time").textContent=local.toFixed(local%1===0?0:1)+" ms";
  el("valve-phase").textContent=point.aortic?"Ejection · aortic valve open":point.mitral?"Filling · mitral valve open":"Both valves closed";
  el("flow").textContent=point.aortic?"Aortic "+point.outflow.toFixed(1)+" mL/s":point.mitral?"Mitral "+point.inflow.toFixed(1)+" mL/s":"Valve flow 0.0 mL/s";
  el("clock").textContent=(time/1000).toFixed(3);el("seek").value=String(time);
  el("seek").setAttribute("aria-valuetext","Beat "+(index+1)+", "+local.toFixed(0)+" milliseconds into the beat");
}
function stop(){
  if(frame)cancelAnimationFrame(frame);frame=0;
  el("play").textContent=time>=active?.period_ms*13?"Replay run":"Play run";el("play").setAttribute("aria-pressed","false");
}
function play(){
  if(!active||frame)return;
  if(time>=active.period_ms*active.beats.length)draw(0);
  startTime=time;startClock=performance.now();previousPaint=0;
  el("play").textContent="Pause";el("play").setAttribute("aria-pressed","true");
  function tick(now){
    if(previousPaint===0||now-previousPaint>=1000/40){
      draw(startTime+(now-startClock)*Number(el("speed").value));previousPaint=now;
    }
    if(time>=active.period_ms*active.beats.length){stop();return;}
    frame=requestAnimationFrame(tick);
  }
  frame=requestAnimationFrame(tick);
}
function jumpBeat(index){
  if(!active)return;
  const local=time-beat.index*active.period_ms;
  stop();draw(index*active.period_ms+Math.min(active.period_ms-.25,local));
}
function update(run,at,autoplay){
  stop();active=run;beat=null;
  tracer=createTracerModel(run);tracerEnabled=false;tracerButton();
  const app=el("app");
  app.dataset.source=run.mode;app.dataset.step=String(run.step_pct);
  el("workspace").hidden=false;
  if(!scene)scene=createLoadScene(el("anatomy"));
  plots.setRun(run);el("seek").max=String(run.period_ms*run.beats.length);
  el("duration").textContent=(run.period_ms*run.beats.length/1000).toFixed(3);
  receipt(run);draw(at);stop();
  el("source").textContent=run.mode==="live"?"Fresh QNX execution":"Recorded QNX execution";
  status("Worker PID "+run.receipt.worker_pid+" · "+msFromNs(run.receipt.roundtrip_ns)+" for one IPC"+(run.mode==="live"?" · waveform matched":""));
  app.dataset.ready="true";controls();
  if(autoplay&&!reduced.matches&&!document.hidden)play();
}

function tracerButton(){
  el("tracer").textContent=tracerEnabled?"Clear tracer":"Inject tracer";
  el("tracer").setAttribute("aria-pressed",String(tracerEnabled));
  el("app").dataset.tracer=tracerEnabled?"on":"off";
}
el("tracer").addEventListener("click",()=>{
  if(!active)return;
  tracerEnabled=!tracerEnabled;tracerButton();
  if(!tracerEnabled){draw(time);return;}
  stop();draw(tracer.injectionMs);if(!reduced.matches&&!document.hidden)play();
});

for(const pct of settings){
  el("setting-"+pct).addEventListener("click",()=>{
    if(!archive.has(pct))return;
    ++requestVersion;
    update(archive.get(pct),time,false);
  });
}
el("play").addEventListener("click",()=>frame?stop():play());
el("speed").addEventListener("change",()=>{if(frame){stop();play();}});
el("seek").addEventListener("input",()=>{stop();draw(el("seek").valueAsNumber);});
for(const [name,index] of Object.entries(jumps)){el("jump-"+name).addEventListener("click",()=>jumpBeat(index));}
document.addEventListener("visibilitychange",()=>{if(document.hidden)stop();});
reduced.addEventListener("change",()=>{if(reduced.matches)stop();});
window.addEventListener("pagehide",stop);
el("save").addEventListener("click",()=>{
  if(!active)return;
  const link=document.createElement("a"),url=URL.createObjectURL(new Blob([JSON.stringify(active,null,2)+"\n"],{type:"application/json"}));
  link.href=url;link.download="qnx-afterload-"+active.step_pct+"pct-"+active.receipt.worker_pid+".json";link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
});
el("run").addEventListener("click",async()=>{
  if(!active||!liveConfigured||livePending)return;
  const version=++requestVersion,pct=active.step_pct;
  livePending=true;controls();stop();status("Solving the 13-beat experiment on QNX…");
  try{
    const result=await request("/api/loadstep/run",{step_pct:pct});
    if(version!==requestVersion)return;
    checkRun(result,pct,"live");
    if(active.mode==="live" && result.receipt.send_ns===active.receipt.send_ns && result.receipt.worker_pid===active.receipt.worker_pid)
      throw Error("The target returned the previous execution receipt.");
    update(result,time,false);
  }catch(error){if(version===requestVersion)status(error.message+" The displayed run is still available.",true);}
  finally{livePending=false;controls();}
});
function focusHeart(on){
  el("anatomy").closest(".ls-sim").dataset.focus=on?"heart":"both";
  el("loop-panel").hidden=on;
  el("focus").textContent=on?"Show both panels":"Enlarge heart";
  el("focus").setAttribute("aria-pressed",String(on));
}
el("focus").addEventListener("click",()=>focusHeart(!el("loop-panel").hidden));
document.addEventListener("keydown",event=>{
  if(event.key==="Escape" && el("loop-panel").hidden){focusHeart(false);el("focus").focus({preventScroll:true});}
});
const full=el("full");
if(document.fullscreenEnabled && el("app").requestFullscreen){
  full.hidden=false;
  full.addEventListener("click",async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await el("app").requestFullscreen();}catch{full.hidden=true;}});
  document.addEventListener("fullscreenchange",()=>{full.textContent=document.fullscreenElement?"Exit full screen":"Full screen";});
}

async function open(){
  request("/api/loadstep/status").then(value=>{liveConfigured=value.live_configured===true;controls();}).catch(()=>{});
  try{
    const data=await request("/api/loadstep/archive");
    if(data.schema!=="ecg-loadstep-archive/v1")throw Error("This archive is not an afterload experiment.");
    const records=new Map(data.cases.map(run=>[run.step_pct,run]));
    for(const pct of settings)checkRun(records.get(pct),pct,"recorded");
    archive=records;
    const selected=Number(query.get("beat")),hasBeat=Number.isInteger(selected)&&selected>=1&&selected<=13;
    const ms=Number(query.get("ms")),local=Number.isFinite(ms)?Math.max(0,Math.min(840,ms)):0;
    const cursor=hasBeat?(selected-1)*840+Math.min(selected===13?840:839.75,local):defaultCursor();
    update(archive.get(target),cursor,!hasBeat);
  }catch(error){el("source").textContent="Recordings unavailable";status(error.message,true);controls();}
}
open();

