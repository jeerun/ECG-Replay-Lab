import {createCirculationScene} from "./circulation-scene.js";
import {createCirculationPlot} from "./circulation-plots.js";
import {circulationLandmarks} from "./circulation-data.js";

const el=suffix=>document.getElementById("circulation-"+suffix);
const scene=createCirculationScene(el("anatomy"));
const root=el("study");
const palette={ejection:"#ffd0b5",root:"#f0bb77",brain:"#8ce1ca",runoff:"#b3b9e4"};
const phases={baseline:"Baseline",step:"Challenge",recovery:"Recovery"};
const plots={
  ejection:createCirculationPlot(el("ejection-chart"),inspectSample),
  pressure:createCirculationPlot(el("pressure-chart"),inspectSample),
  flow:createCirculationPlot(el("flow-chart"),inspectSample)
};
const clamp=(value,min,max)=>Math.max(min,Math.min(value,max));
let cutting=false,sectionView,sectionLoad,priorView="both";
let study,beatIndex=7,sampleIndex=80,side="low",reveal=true,marks,raf=0,playback=null;
const heartBeat=()=>study.heart.beats[beatIndex];
const brainBeat=()=>study[side].beats[beatIndex];
const period=()=>study.heart.period_ms;
const sampleMs=()=>study[side].receipt.cerebral_step_ms;
const series=(beat,key,color,dashed=false)=>({values:beat.samples.map(sample=>sample[key]),color,dashed});
const currentTime=()=>heartBeat().samples[sampleIndex].time_ms;
const toSample=time=>clamp(Math.round(time/sampleMs()),0,heartBeat().samples.length-1);

function drawSample(index){
  sampleIndex=clamp(index,0,heartBeat().samples.length-1);
  const heart=heartBeat().samples[sampleIndex],brain=brainBeat().samples[sampleIndex];
  const ms=heart.time_ms;
  el("time").value=String(ms);el("clock").textContent=ms+" ms";
  el("time").setAttribute("aria-valuetext",ms+" milliseconds into beat "+(beatIndex+1));
  root.dataset.timeMs=String(ms);
  for(const [id,value] of [["outflow",heart.aortic_ml_s],["ao",heart.ao_mmhg],["bed",brain.bed_mmhg],
        ["inflow",brain.inflow_ml_s],["runoff",brain.runoff_ml_s]]){
    el(id).textContent=value.toFixed(id==="outflow"?1:2);
  }
  if(cutting){
    el("section-outflow").textContent=heart.aortic_ml_s.toFixed(1);
    el("section-bed").textContent=brain.bed_mmhg.toFixed(2);
    el("section-runoff").textContent=brain.runoff_ml_s.toFixed(2);
  }
  const valve=el("valve");
  valve.textContent=heart.aortic_open?"Aortic open":"Aortic closed";valve.dataset.open=String(heart.aortic_open);
  for(const [id,target] of [["open-valve",marks.openSampleMs],["root-peak",marks.aoPeakMs],["bed-peak",marks.bedPeakMs]]){
    el(id).dataset.current=String(ms===target);
  }
  for(const plot of Object.values(plots))plot.seek(sampleIndex);
  scene.update({heart,brain,phase:ms/period(),beat:beatIndex+1,period_ms:period(),events:heartBeat().events,
                heartBeat:heartBeat(),brainBeat:brainBeat()});
}
function configureBeat(index) {
  beatIndex=index;
  const heart=heartBeat(),brain=brainBeat(),other=study[side==="low"?"high":"low"].beats[index];
  marks=circulationLandmarks(heart,brain);
  if(playback!=="replay")resetReplayLabel();
  root.dataset.beat=String(index+1);
  root.dataset.complianceMilli=String(study[side].compliance_milli);
  el("beat").value=String(index+1);
  el("time").max=String(period());el("time").step=String(sampleMs());
  el("delay").textContent=marks.peakLagMs+" ms";
  el("pulse").textContent=brain.summary.pulse_bed_mmhg.toFixed(2)+" mmHg";
  for(const key of ["low","high"])el(key).setAttribute("aria-pressed",String(key===side));
  const open=el("open-valve"),aoPeak=el("root-peak"),bedPeak=el("bed-peak");
  open.querySelector("b").textContent=marks.openMs+" ms";
  open.title="Native valve opening at "+marks.openMs+" ms. Inspect the first sample at or after opening, "+marks.openSampleMs+" ms.";
  open.setAttribute("aria-label",open.title);
  aoPeak.querySelector("b").textContent=marks.aoPeakMs+" ms";bedPeak.querySelector("b").textContent=marks.bedPeakMs+" ms";
  plots.ejection.setBeat(heart.samples,[series(heart,"aortic_ml_s",palette.ejection)],[{time:marks.openMs,color:palette.ejection}]);
  plots.pressure.setBeat(heart.samples,[series(heart,"ao_mmhg",palette.root),series(brain,"bed_mmhg",palette.brain,true)],
    [{time:marks.aoPeakMs,color:palette.root},{time:marks.bedPeakMs,color:palette.brain}],[series(other,"bed_mmhg")]);
  plots.flow.setBeat(heart.samples,[series(brain,"inflow_ml_s",palette.brain),series(brain,"runoff_ml_s",palette.runoff,true)],[],
    [series(other,"inflow_ml_s"),series(other,"runoff_ml_s")]);
}
function resetReplayLabel(){
  const boundary=marks && marks.bedPeakMs<marks.openSampleMs;
  el("replay").textContent=boundary?"Inspect earlier bed peak":"Replay ejection to peak";
  el("replay").title=boundary?"This beat's maximum bed pressure precedes aortic opening. Jump to its native pressure maximum.":
                              "Play at ⅛ speed from the first open-valve sample through the cerebral pressure maximum.";
}
function pause(){
  cancelAnimationFrame(raf);raf=0;playback=null;
  el("play").textContent="Play protocol";el("play").setAttribute("aria-pressed","false");
  resetReplayLabel();el("replay").setAttribute("aria-pressed","false");
  root.dataset.playback="paused";
}
function inspectSample(index){
  if(!study)return;pause();drawSample(index);
}
function absoluteTime(){return beatIndex*period()+currentTime();}
function setAbsoluteTime(time) {
  const end=study.heart.beats.length*period();
  const at=clamp(time,0,end);
  const index=Math.min(study.heart.beats.length-1,Math.floor(at/period()));
  const i=Math.round((at-index*period())/sampleMs());
  const changed=index!==beatIndex;
  if(changed)configureBeat(index);
  if(changed || sampleIndex!==i || root.dataset.timeMs!==String(i*sampleMs()))drawSample(i);
}
function play(kind) {
  if(!study)return;
  if(playback===kind){pause();return;}
  pause();
  let end=study.heart.beats.length*period(),rate=Number(el("speed").value);
  if(kind==="replay"){
    if(marks.bedPeakMs<marks.openSampleMs){drawSample(toSample(marks.bedPeakMs));return;}
    drawSample(toSample(marks.openSampleMs));
    end=beatIndex*period()+marks.bedPeakMs;
    rate=.125;
    el("replay").textContent="Pause replay";el("replay").setAttribute("aria-pressed","true");
  } else {
    if(absoluteTime()>=end)setAbsoluteTime(0);
    el("play").textContent="Pause protocol";el("play").setAttribute("aria-pressed","true");
  }
  const start=absoluteTime(),began=performance.now();
  playback=kind;root.dataset.playback=kind;
  function tick(now){
    const next=Math.min(end,start+(now-began)*rate);
    setAbsoluteTime(next);
    if(next>=end){pause();return;}
    raf=requestAnimationFrame(tick);
  }
  raf=requestAnimationFrame(tick);
}
function showReceipts(){
  const cards=el("receipts"),clocks=el("clocks");
  cards.replaceChildren();clocks.replaceChildren();
  for(const [arm,label] of [["heart","Cardiac source"],["low","Cerebral · C 0.08"],["high","Cerebral · C 0.32"]]){
    const run=study[arm],r=run.receipt;
    const card=document.createElement("div"),name=document.createElement("b"),values=document.createElement("span");
    name.textContent=label+" · "+(run.mode==="live"?"Live QNX":"Recorded QNX");
    values.textContent="Worker "+r.worker_pid+" · "+(r.compute_ns/1e6).toFixed(3)+" ms compute · "+(r.roundtrip_ns/1e6).toFixed(3)+" ms IPC";
    card.append(name,values);cards.append(card);
    const info=document.createElement("div"),head=document.createElement("h3"),dl=document.createElement("dl");head.textContent=label;
    for(const [title,value] of [["Caller → worker",r.caller_pid+" → "+r.worker_pid],["Send / receive (ns)",r.send_ns+" / "+r.receive_ns],
          ["Done / reply (ns)",r.done_ns+" / "+r.reply_ns],["Native samples",r.sample_count],["Waveform SHA-256",r.waveform_sha256],
          ...(run.source_waveform_sha256?[["Cardiac input SHA-256",run.source_waveform_sha256]]:[]),["Executable SHA-256",r.guest_elf_sha256]]){
      const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=title;dd.textContent=String(value);dl.append(dt,dd);
    }
    info.append(head,dl);clocks.append(info);
  }
}
document.addEventListener("circulation:study",event=>{
  const {heart,low,high,position}=event.detail;
  const prior=study?currentTime():320;
  pause();study={heart,low,high};
  el("workspace").hidden=false;el("beat").replaceChildren();
  for(const [i,beat] of heart.beats.entries()){
    el("beat").add(new Option(String(i+1).padStart(2,"0")+" · "+phases[beat.phase],String(i+1)));
  }
  const chosen=position?.compliance_milli;
  if(chosen===320 || chosen===80)side=chosen===320?"high":"low";
  const index=Number.isInteger(position?.beat)?position.beat-1:beatIndex;
  configureBeat(clamp(index,0,heart.beats.length-1));
  drawSample(toSample(Number.isFinite(position?.time_ms)?position.time_ms:prior));
  showReceipts();root.dataset.ready="true";
});
for(const key of ["low","high"])el(key).addEventListener("click",()=>{
  if(!study)return;
  pause();side=key;configureBeat(beatIndex);drawSample(sampleIndex);
});
el("beat").addEventListener("change",()=>{if(study){pause();configureBeat(Number(el("beat").value)-1);drawSample(sampleIndex);}});
el("time").addEventListener("input",()=>{if(study)inspectSample(toSample(el("time").valueAsNumber));});
el("play").addEventListener("click",()=>play("protocol"));
el("replay").addEventListener("click",()=>play("replay"));
const full=el("full");
full.hidden=!document.fullscreenEnabled;
full.addEventListener("click",async()=>{
  try{
    if(document.fullscreenElement===root)await document.exitFullscreen();
    else await root.requestFullscreen();
  }catch{
    full.title="Full screen is unavailable in this window.";
  }
});
document.addEventListener("keydown",event=>{
  if(event.key==="Escape" && document.fullscreenElement===root){
    event.preventDefault();
    document.exitFullscreen().catch(()=>{});
  }
});
document.addEventListener("fullscreenchange",()=>{
  const expanded=document.fullscreenElement===root;
  full.textContent=expanded?"Exit full screen":"Full screen";
  full.setAttribute("aria-pressed",String(expanded));
});
el("speed").addEventListener("change",()=>{if(playback==="protocol"){pause();play("protocol");}});
for(const [id,key] of [["open-valve","openSampleMs"],["root-peak","aoPeakMs"],["bed-peak","bedPeakMs"]]){
  el(id).addEventListener("click",()=>{if(study)inspectSample(toSample(marks[key]));});
}
el("reveal").addEventListener("click",()=>{reveal=!reveal;el("reveal").setAttribute("aria-pressed",String(reveal));scene.setReveal(reveal);});
el("view").addEventListener("change",()=>scene.setView(el("view").value));
el("reset").addEventListener("click",()=>{el("view").value="both";scene.reset();});
function movePlane(){
  if(!cutting)return;
  const axis=el("section-axis").value,offset=Number(el("section-offset").value);
  const distance=(offset>0?"+":"")+offset+" mm";
  el("section-readout").textContent=distance;
  el("section-offset").setAttribute("aria-valuetext",distance);
  const panel=el("section-workspace");
  panel.dataset.axis=axis;panel.dataset.offsetMm=String(offset);
  // Both views use the same coordinate system and millimetre offset.
  scene.setSection({axis,offset});
  sectionView?.setPlane(axis,offset);
}
async function toggleSection(){
  cutting=!cutting;
  el("section").setAttribute("aria-pressed",String(cutting));
  const panel=el("section-workspace");
  panel.hidden=!cutting;el("scopes").hidden=cutting;
  el("view").disabled=cutting;el("reset").disabled=cutting;
  if(!cutting){
    scene.setSection(null);el("view").value=priorView;el("section").focus({preventScroll:true});return;
  }
  priorView=el("view").value;el("view").value="brain";
  movePlane();drawSample(sampleIndex);
  if(sectionView)return;
  const host=el("section-plane");
  host.textContent="Loading section geometry…";
  try {
    sectionLoad??=import("./circulation-section.js");
    const {createBrainSection}=await sectionLoad;
    if(!sectionView){host.replaceChildren();sectionView=createBrainSection(host);}
    movePlane();
  }catch{
    sectionLoad=null;host.textContent="Section geometry could not be opened. Close and reopen the section to retry.";
  }
}
el("section").addEventListener("click",toggleSection);
el("section-close").addEventListener("click",toggleSection);
el("section-axis").addEventListener("change",movePlane);
el("section-offset").addEventListener("input",movePlane);
scene.setReveal(true);
document.addEventListener("visibilitychange",()=>{if(document.hidden)pause();});
window.addEventListener("pagehide",pause);
