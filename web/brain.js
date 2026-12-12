import {createBrainScene} from "./brain-scene.js";
import {createBrainPlot} from "./brain-plots.js";

const el=id=>document.getElementById("brain-"+id);
const study=el("study"),phaseNames={baseline:"Baseline",step:"Challenge",recovery:"Recovery"};
const sides=["low","high"];
const scene=createBrainScene(el("anatomy"));
let pair,side="low",beatIndex=7,sampleIndex=80,playing=false,anim=0,reveal=true;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const otherSide=()=>side==="low"?"high":"low";
const current=()=>pair[side].beats[beatIndex];
const plots=[
  createBrainPlot(el("pressure-chart"),["ao_mmhg","bed_mmhg","bed_mmhg"],pickSample),
  createBrainPlot(el("flow-chart"),["inflow_ml_s","runoff_ml_s","runoff_ml_s"],pickSample)
];
scene.setReveal(reveal);
function pickSample(index){if(pair){pause();seek(index);}}
function seek(index){
  const beat=current();
  sampleIndex=clamp(Math.round(index),0,beat.samples.length-1);
  const s=beat.samples[sampleIndex],time=s.time_ms;
  el("time").value=String(time);el("clock").textContent=time+" ms";
  el("time").setAttribute("aria-valuetext",time+" milliseconds into beat "+(beatIndex+1));
  study.dataset.timeMs=String(time);
  el("ao").textContent=s.ao_mmhg.toFixed(2);
  el("bed").textContent=s.bed_mmhg.toFixed(2);
  el("inflow").textContent=s.inflow_ml_s.toFixed(2);
  el("runoff").textContent=s.runoff_ml_s.toFixed(2);
  for(const plot of plots)plot.seek(sampleIndex);
  scene.update({inflow:s.inflow_ml_s,outflow:s.runoff_ml_s,pressure:s.bed_mmhg,phase:time/pair[side].period_ms});
}
function sampleAt(time){
  const samples=current().samples,delta=samples[1].time_ms-samples[0].time_ms;
  return clamp(Math.round(time/delta),0,samples.length-1);
}
function pause(){
  cancelAnimationFrame(anim);anim=0;playing=false;
  el("play").textContent="Play beat";el("play").setAttribute("aria-pressed","false");
  study.dataset.playback="paused";
}
function play(){
  if(!pair)return;if(playing){pause();return;}
  const last=current().samples.length-1;
  if(sampleIndex===last)seek(0);
  const start=current().samples[sampleIndex].time_ms,period=pair[side].period_ms,began=performance.now();
  playing=true;el("play").textContent="Pause beat";el("play").setAttribute("aria-pressed","true");
  study.dataset.playback="playing";
  function frame(now){
    const time=start+(now-began)*.5,index=sampleAt(time);
    if(index!==sampleIndex)seek(index);
    if(time>=period){pause();return;}
    anim=requestAnimationFrame(frame);
  }
  anim=requestAnimationFrame(frame);
}
function drawProtocol(){
  const row=el("protocol");row.replaceChildren();
  const beats=pair[side].beats;
  const peak=Math.max(...sides.flatMap(k=>pair[k].beats.map(b=>b.summary.pulse_bed_mmhg)));
  for(const [i,beat] of beats.entries()){
    const value=beat.summary.pulse_bed_mmhg,button=document.createElement("button");
    button.type="button";button.textContent=String(i+1).padStart(2,"0");
    button.title="Beat "+(i+1)+" · "+phaseNames[beat.phase]+" · "+value.toFixed(2)+" mmHg";
    button.setAttribute("aria-label",button.title);button.setAttribute("aria-pressed",String(i===beatIndex));
    button.style.setProperty("--amplitude",Math.max(1,19*value/peak)+"px");
    button.addEventListener("click",()=>selectBeat(i,sampleIndex));
    row.append(button);
  }
  const phases=el("phases");phases.replaceChildren();
  for(let i=0;i<beats.length;){
    const start=i,phase=beats[i].phase;
    while(i<beats.length && beats[i].phase===phase)i++;
    const label=document.createElement("span");label.textContent=phaseNames[phase];label.style.gridColumn="span "+(i-start);phases.append(label);
  }
}
function selectBeat(index,sample){
  pause();beatIndex=index;study.dataset.beat=String(index+1);el("beat").value=String(index+1);
  const beat=current(),other=pair[otherSide()].beats[index];
  for(const plot of plots)plot.setBeat(beat,other);
  el("time").max=String(pair[side].period_ms);el("time").step=String(beat.samples[1].time_ms-beat.samples[0].time_ms);
  el("pulse").textContent="Beat "+(index+1)+" · "+beat.summary.pulse_bed_mmhg.toFixed(2)+" mmHg selected / "+other.summary.pulse_bed_mmhg.toFixed(2)+" other";
  for(const [i,button] of Array.from(el("protocol").children).entries())button.setAttribute("aria-pressed",String(i===index));
  seek(sample);
}
function selectCompliance(key){
  side=key;
  for(const k of sides)el(k).setAttribute("aria-pressed",String(side===k));
  study.dataset.complianceMilli=String(pair[side].compliance_milli);
  drawProtocol();selectBeat(beatIndex,sampleIndex);
}
function showEvidence(){
  const receipts=el("receipts"),evidence=el("evidence");
  receipts.replaceChildren();evidence.replaceChildren();
  for(const k of sides){
    const run=pair[k],r=run.receipt,name=(run.compliance_milli/1000).toFixed(2)+" mL/mmHg";
    const card=document.createElement("div"),b=document.createElement("b"),line=document.createElement("span");
    b.textContent=name+" · "+(run.mode==="live"?"Live QNX run":"Recorded QNX run");
    line.textContent="Caller "+r.caller_pid+" → worker "+r.worker_pid+" · "+(r.compute_ns/1e6).toFixed(3)+" ms compute · "+(r.roundtrip_ns/1e6).toFixed(3)+" ms round trip";
    card.append(b,line);receipts.append(card);
    const group=document.createElement("section"),heading=document.createElement("h3"),dl=document.createElement("dl");
    heading.textContent=name;
    for(const [label,value] of [
      ["Native samples",r.sample_count],["Send / reply (guest ns)",r.send_ns+" / "+r.reply_ns],
      ["Upstream cardiac experiment SHA-256",run.source_waveform_sha256],["Cerebral waveform SHA-256",r.waveform_sha256],["Guest executable SHA-256",r.guest_elf_sha256]
    ]){
      const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=label;dd.textContent=String(value);dl.append(dt,dd);
    }
    group.append(heading,dl);evidence.append(group);
  }
  const r=pair.low;
  el("model").textContent="The QNX worker drives one passive resistance–compliance–resistance bed from the synthetic aortic root. Proximal and distal resistances are "+r.rp+" and "+r.rd+" mmHg·s/mL. Outlet pressure is fixed at "+r.outlet_mmhg+" mmHg. Both compliance runs share the same cardiac source. The bed state carries across beats; regional perfusion and autoregulation are outside this model.";
}
document.addEventListener("brain:pair",event=>{
  const {low,high,position}=event.detail;
  const initial=!pair;
  const previousTime=initial?320:current().samples[sampleIndex].time_ms;
  pair={low,high};el("workspace").hidden=false;
  el("beat").replaceChildren();
  for(const [index,beat] of low.beats.entries()){
    el("beat").add(new Option(String(index+1).padStart(2,"0")+" · "+phaseNames[beat.phase]+" · "+beat.resistance_pct+"%",String(index+1)));
  }
  if(position){
    if(Number.isInteger(position.beat))beatIndex=clamp(position.beat-1,0,low.beats.length-1);
    if([80,320].includes(position.compliance_milli))side=position.compliance_milli===80?"low":"high";
  }
  beatIndex=clamp(beatIndex,0,low.beats.length-1);
  sampleIndex=sampleAt(Number.isFinite(position?.time_ms)?position.time_ms:previousTime);
  selectCompliance(side);showEvidence();study.dataset.ready="true";
});
for(const k of sides)el(k).addEventListener("click",()=>{if(pair)selectCompliance(k);});
el("beat").addEventListener("change",()=>{if(pair)selectBeat(Number(el("beat").value)-1,sampleIndex);});
el("time").addEventListener("input",()=>{if(pair)pickSample(sampleAt(el("time").valueAsNumber));});
el("play").addEventListener("click",play);
el("reveal").addEventListener("click",()=>{reveal=!reveal;scene.setReveal(reveal);el("reveal").setAttribute("aria-pressed",String(reveal));});
el("reset").addEventListener("click",()=>scene.reset());
document.addEventListener("visibilitychange",()=>{if(document.hidden)pause();});
matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change",e=>{if(e.matches)pause();});
window.addEventListener("pagehide",pause);
