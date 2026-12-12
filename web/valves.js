import {createPumpHeart} from "./pump-heart.js";
import {compareBeat, strongestBeat, valveReading, createValveTimeline} from "./valve-timing.js";

const el = name => document.getElementById("valve-"+name);
const sides = ["low","high"];
const phaseNames = {baseline:"Baseline", step:"Challenge", recovery:"Recovery"};
const tick = value => Math.round(value*4)/4;
const fmtMs = value => value.toFixed(2)+" ms";
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let runs, beatIndex = 0, cursor = 0, comparison, frame = 0, playback = "", closeup = false;

function makeCard(side) {
  const card=document.createElement("section"), lower=side==="low", pct=lower?75:145;
  card.className="vt-card";
  card.setAttribute("aria-labelledby","valve-"+side+"-name");
  card.innerHTML=`<header>
    <div class="vt-condition"><h2 id="valve-${side}-name">${pct}% challenge</h2><small id="valve-${side}-applied"></small></div>
    <div class="vt-valve"><small>Aortic valve</small><strong id="valve-${side}-state">—</strong></div></header>
    <div class="vt-heart" id="valve-${side}-heart" role="img" aria-label="${pct}% challenge, ventricular cutaway"></div>
    <dl class="vt-vitals">
      <div><dt>Aortic opens</dt><dd><span id="valve-${side}-open"></span> <small>ms</small></dd></div>
      <div><dt>Forward flow</dt><dd><span id="valve-${side}-flow"></span> <small>mL/s</small></dd></div>
      <div><dt>LV pressure</dt><dd><span id="valve-${side}-pressure"></span> <small>mmHg</small></dd></div>
      <div><dt>LV volume</dt><dd><span id="valve-${side}-volume"></span> <small>mL</small></dd></div>
    </dl>`;
  el("pair").append(card);
  const host=el(side+"-heart");
  return createPumpHeart(host,null,{zoom:1.04,tissueTexture:true,aorticOnly:true,aorticFocus:()=>closeup});
}
const hearts = new Map(sides.map(side=>[side,makeCard(side)]));
const timeline = createValveTimeline(el("timeline"),time=>{
  if(!runs)return;
  stop();seek(time);syncUrl();
});

function updateZoom() {
  const anatomical = sides.every(side=>el(side+"-heart").dataset.render==="anatomy");
  if(!anatomical && closeup){
    closeup=false;
    for(const heart of hearts.values())heart.seek(cursor);
  }
  el("zoom").disabled=!anatomical;
  el("zoom").textContent=closeup?"Whole hearts":"Valve close-up";
  el("zoom").setAttribute("aria-pressed",String(closeup));
  el("study").dataset.view=closeup?"valves":"hearts";
}
const observer = new MutationObserver(updateZoom);
for(const side of sides) observer.observe(el(side+"-heart"),{attributes:true,attributeFilter:["data-render"]});
el("zoom").addEventListener("click",()=>{
  closeup=!closeup;updateZoom();
  for(const heart of hearts.values())heart.seek(cursor);
});
function updateControls() {
  el("play").textContent=playback==="beat"?"Pause beat":"Play beat";
  el("replay").textContent=playback==="window"?"Pause replay":"Replay opening";
  el("play").setAttribute("aria-pressed",String(playback==="beat"));
  el("replay").setAttribute("aria-pressed",String(playback==="window"));
  el("study").dataset.playback=playback || "paused";
}
function stop() {
  if(frame)cancelAnimationFrame(frame);
  frame=0; playback=""; updateControls();
}
function syncUrl(){
  if(!runs)return;
  const url=new URL(location.href);
  url.searchParams.set("beat",String(beatIndex+1));
  url.searchParams.set("ms",String(cursor));
  history.replaceState(null,"",url);
}
function seek(time) {
  cursor=tick(Math.max(0,Math.min(comparison.periodMs,time)));
  el("time").value=String(cursor);
  el("time").setAttribute("aria-valuetext",fmtMs(cursor)+" into beat "+(beatIndex+1));
  el("clock").textContent=fmtMs(cursor);
  for(const side of sides){
    const beat=runs[side].beats[beatIndex];
    const reading=valveReading(beat,cursor);
    const state=el(side+"-state");
    state.textContent=reading.open?"Open":"Closed";state.dataset.open=String(reading.open);
    el(side+"-flow").textContent=reading.flow.toFixed(1);
    el(side+"-pressure").textContent=reading.pressure.toFixed(1);
    el(side+"-volume").textContent=reading.volume.toFixed(1);
    hearts.get(side).seek(cursor);
  }
  timeline.seek(cursor);
}
function setBeat(index, time) {
  stop();beatIndex=index;
  const low=runs.low.beats[index],high=runs.high.beats[index];
  comparison=compareBeat(low,high);
  el("study").dataset.beat=String(index+1);el("study").dataset.phase=low.phase;
  el("beat").value=String(index+1);
  el("time").max=String(comparison.periodMs);
  for(const side of sides){
    const beat=runs[side].beats[index];
    el(side+"-applied").textContent=beat.resistance_pct+"% applied · "+phaseNames[beat.phase];
    el(side+"-open").textContent=comparison[side].openMs.toFixed(2);
    hearts.get(side).setCase(beat);
  }
  timeline.setBeat(low,high);
  el("gap").textContent=fmtMs(Math.abs(comparison.gapMs));
  el("order").textContent=comparison.gapMs>0?"75% opens first":comparison.gapMs<0?"145% opens first":"Simultaneous";
  el("midpoint").textContent=comparison.gapMs===0?"Shared opening":"Inside gap";
  el("window").textContent=fmtMs(comparison.windowStartMs)+" – "+fmtMs(comparison.windowEndMs)+" · replay 1/50×";
  seek(time===undefined ? comparison.midpointMs : time);
}
function play(mode) {
  if(!runs)return;
  if(playback===mode){stop();syncUrl();return;}
  stop();
  const windowOnly=mode==="window";
  const start=windowOnly?comparison.windowStartMs:0;
  const end=windowOnly?comparison.windowEndMs:comparison.periodMs;
  const speed=windowOnly?0.02:0.5;
  const began=performance.now();
  playback=mode;updateControls();seek(start);
  function animate(now) {
    const time=start+Math.max(0,now-began)*speed;
    if(time>=end){
      stop();seek(windowOnly?comparison.midpointMs:end);syncUrl();return;
    }
    seek(time);frame=requestAnimationFrame(animate);
  }
  frame=requestAnimationFrame(animate);
}
function showProof() {
  el("receipts").replaceChildren();el("fingerprints").replaceChildren();
  for(const side of sides){
    const run=runs[side],r=run.receipt;
    const receipt=document.createElement("div"), title=document.createElement("b"), line=document.createElement("span");
    receipt.className="vt-receipt";title.textContent=run.step_pct+"% challenge · "+(run.mode==="live"?"Live-run receipt":"Archived receipt");
    line.textContent="Caller "+r.caller_pid+" → worker "+r.worker_pid+" · IPC "+(r.roundtrip_ns/1e6).toFixed(3)+" ms";
    receipt.append(title,line);el("receipts").append(receipt);
    const column=document.createElement("div"),heading=document.createElement("h3"),dl=document.createElement("dl");
    heading.textContent=run.step_pct+"% challenge";
    for(const [key,value] of [
      ["Native samples",r.sample_count],["Send / reply (guest ns)",r.send_ns+" / "+r.reply_ns],
      ["Worker computation",(r.compute_ns/1e6).toFixed(3)+" ms"],
      ["Waveform SHA-256",r.waveform_sha256],["Executable SHA-256",r.guest_elf_sha256]
    ]){
      const dt=document.createElement("dt"),dd=document.createElement("dd");
      dt.textContent=key;dd.textContent=String(value);dl.append(dt,dd);
    }
    column.append(heading,dl);el("fingerprints").append(column);
  }
}
function initialPosition(detail) {
  if(detail.position)return {beat:detail.position.beat,ms:detail.position.time_ms};
  if(runs)return {beat:beatIndex+1,ms:cursor};
  const query=new URLSearchParams(location.search);
  return {beat:query.has("beat")?Number(query.get("beat")):undefined,ms:query.has("ms")?Number(query.get("ms")):undefined};
}
document.addEventListener("valves:pair",event=>{
  const detail=event.detail;
  const position=initialPosition(detail);
  runs={low:detail.low,high:detail.high};
  const count=runs.low.beats.length;
  const defaultIndex=strongestBeat(runs.low,runs.high);
  const index=Number.isInteger(position.beat)&&position.beat>=1&&position.beat<=count?position.beat-1:defaultIndex;
  el("beat").replaceChildren();
  runs.low.beats.forEach((beat,i)=>el("beat").add(new Option(String(i+1).padStart(2,"0")+" · "+phaseNames[beat.phase],String(i+1))));
  el("workspace").hidden=false;
  setBeat(index,Number.isFinite(position.ms)?position.ms:undefined);showProof();updateZoom();
  el("study").dataset.ready="true";
});
el("beat").addEventListener("change",()=>{if(runs){setBeat(Number(el("beat").value)-1);syncUrl();}});
el("largest").addEventListener("click",()=>{if(runs){setBeat(strongestBeat(runs.low,runs.high));syncUrl();}});
el("midpoint").addEventListener("click",()=>{if(runs){stop();seek(comparison.midpointMs);syncUrl();}});
el("time").addEventListener("input",()=>{if(runs){stop();seek(el("time").valueAsNumber);}});
el("time").addEventListener("change",syncUrl);
el("play").addEventListener("click",()=>play("beat"));el("replay").addEventListener("click",()=>play("window"));
document.addEventListener("visibilitychange",()=>{if(document.hidden)stop();});
reduced.addEventListener("change",()=>{if(reduced.matches)stop();});
window.addEventListener("pagehide",stop);
const full=el("full"),study=el("study");
if(document.fullscreenEnabled && study.requestFullscreen){
  full.hidden=false;full.addEventListener("click",async()=>{
    try{if(document.fullscreenElement)await document.exitFullscreen();else await study.requestFullscreen();}
    catch{full.hidden=true;}
  });
  document.addEventListener("fullscreenchange",()=>{full.textContent=document.fullscreenElement?"Exit full screen":"Full screen";});
}
