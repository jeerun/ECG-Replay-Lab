const protocols=[75,145];
const ink={75:"#8ee1cb",145:"#f6be8a"};

function viewport(load) {
  return `<article class="twin-bed" data-load="${load}">
    <header><h3>${load}% resistance</h3><span id="twin-phase${load}"></span></header>
    <div class="twin-field">
      <div class="twin-anatomy" id="twin-${load}"></div>
      <figure class="twin-pv"><figcaption>LV pressure–volume</figcaption><canvas id="twin-loop${load}" role="img"></canvas></figure>
    </div>
    <dl class="twin-values"><div><dt>Aortic P <small>mmHg</small></dt><dd id="twin-ao${load}">—</dd></div>
      <div><dt>Cerebral bed P <small>mmHg</small></dt><dd id="twin-bed${load}">—</dd></div>
      <div><dt>Aortic valve</dt><dd id="twin-valve${load}">—</dd><small id="twin-close${load}"></small></div></dl>
    <p class="twin-reference" id="twin-reference${load}" hidden></p>
  </article>`;
}

function loopChart(canvas,samples,index,axis,load) {
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w || !h)return;
  const ratio=Math.min(2,devicePixelRatio||1);
  if(canvas.width!==Math.round(w*ratio) || canvas.height!==Math.round(h*ratio)){
    canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
  }
  const ctx=canvas.getContext("2d");
  if(!ctx)return;
  ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,h);
  const x=v=>5+(w-12)*(v-axis.lo)/(axis.hi-axis.lo);
  const y=p=>4+(h-10)*(1-p/axis.top);
  ctx.strokeStyle="#49606a";ctx.lineWidth=.7;ctx.beginPath();ctx.moveTo(4,3);ctx.lineTo(4,h-5);ctx.lineTo(w-3,h-5);ctx.stroke();
  function path(last,color,width){
    ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=width;
    for(let i=0;i<=last;i++){
      const row=samples[i];if(i)ctx.lineTo(x(row.lv_ml),y(row.lv_mmhg));else ctx.moveTo(x(row.lv_ml),y(row.lv_mmhg));
    }
    ctx.stroke();
  }
  path(samples.length-1,"#789098",1.3);path(index,ink[load],1.8);
  const p=samples[index];ctx.beginPath();ctx.arc(x(p.lv_ml),y(p.lv_mmhg),2.8,0,Math.PI*2);
  ctx.fillStyle="#fff0ce";ctx.fill();
  canvas.setAttribute("aria-label",load+"% load. Ventricular volume "+p.lv_ml.toFixed(2)+" mL and pressure "+p.lv_mmhg.toFixed(2)+" mmHg at "+p.time_ms+" ms. Both charts share axes.");
}

export function createTwinReplay(host,seek,{backHref="#case-delta",backLabel="Rule change debugger ↑",refreshLink=null,onRefreshLink=null}={}) {
  host.innerHTML=`<div class="twin-head"><div><h2>Two-load anatomy replay</h2><p>Linked 3D cameras · QNX heart and cerebral pressure on a shared 4 ms clock.</p></div>
    <button id="twin-start" type="button" aria-expanded="false" aria-controls="twin-desk">Open paired 3D view</button></div>
    <div id="twin-desk" hidden><div class="twin-toolbar">
    <label>View <select id="twin-view"><option value="both">Heart and brain</option><option value="heart">Aortic valve cutaway</option><option value="section">Coronal brain section</option></select></label>
    <label id="twin-cut" hidden>Plane <input type="range" id="twin-plane" aria-label="Coronal section offset" min="-30" max="30" step="1" value="10"><output id="twin-offset" for="twin-plane">+10 mm</output></label>
    <button id="twin-gap" type="button" disabled>Valve closing gap</button><span id="twin-beat"></span></div>
    <div class="twin-pair">${protocols.map(viewport).join("")}</div>
    <div class="twin-transport"><button id="twin-play" type="button">Play beat</button><label>Speed <select id="twin-speed"><option value="0.125">⅛×</option><option value="0.25" selected>¼×</option><option value="0.5">½×</option><option value="1">1×</option></select></label>
    <input id="twin-time" type="range" aria-label="Shared native sample time" min="0" max="840" step="4" value="0"><output id="twin-clock" for="twin-time"></output></div>
    <div class="twin-foot"><span id="twin-axes"></span><a id="twin-refresh" hidden>Display refresh ↗</a><a id="twin-back"></a></div>
    <p id="twin-status" role="status"></p></div>`;
  const el=name=>host.querySelector("#twin-"+name);
  el("back").href=backHref;el("back").textContent=backLabel;el("refresh").hidden=!refreshLink;
  if(onRefreshLink)el("refresh").addEventListener("click",onRefreshLink);
  let displayed={enabled:false,sampleMs:null};
  let map,position,axis,axisBeat,scenes=null,opened=false,epoch=0,frame=0,playing=false,driving=false,lastPaint=0;
  function pause(){
    playing=false;cancelAnimationFrame(frame);frame=0;
    el("play").textContent="Play beat";el("play").setAttribute("aria-pressed","false");
  }
  let mirroring=false,gapTime=null;
  function mirror(side,pose){
    if(mirroring || !scenes?.[1-side])return;
    mirroring=true;
    try{scenes[1-side].applyPose(pose);}finally{mirroring=false;}
  }
  function camera(refocus=true){
    const mode=el("view").value,cut=mode==="section",offset=Number(el("plane").value);
    el("cut").hidden=!cut;el("offset").textContent=(offset>0?"+":"")+offset+" mm";
    if(!scenes)return;
    mirroring=true;
    try{
      for(const scene of scenes){
        if(cut)scene.setSection({axis:"coronal",offset},{animate:false,refocus});
        else {scene.setView(mode,{animate:false});scene.setReveal(true);}
      }
    }finally{mirroring=false;}
  }
  function paint(){
    if(!map || !position || !opened)return;
    const {beat,timeMs}=position;
    const sampleMs=displayed.enabled?displayed.sampleMs:timeMs;
    const index=sampleMs===null?null:sampleMs/map.stepMs;
    host.dataset.renderMs=sampleMs===null?"":sampleMs;
    host.dataset.framePending=String(sampleMs===null);
    if(refreshLink)el("refresh").href=refreshLink(position);
    el("beat").textContent="Beat "+beat+" / "+map.beats.length;
    el("clock").textContent=displayed.enabled?timeMs+" ms · "+(sampleMs===null?"awaiting frame":"frame "+sampleMs+" ms"):timeMs+" ms";
    el("time").value=timeMs;
    el("time").setAttribute("aria-valuetext","Beat "+beat+", "+timeMs+" milliseconds");
    if(axisBeat!==beat){
      const beats=protocols.flatMap(load=>map.loads[load].study.heart.beats[beat-1].samples);
      axis={lo:Math.floor(Math.min(...beats.map(row=>row.lv_ml))/10)*10,hi:Math.ceil(Math.max(...beats.map(row=>row.lv_ml))/10)*10,
        top:Math.max(20,Math.ceil(Math.max(...beats.map(row=>row.lv_mmhg))/20)*20)};
      if(axis.hi<=axis.lo)axis.hi=axis.lo+10;
      el("axes").textContent="Shared loop axes · "+axis.lo+"–"+axis.hi+" mL / 0–"+axis.top+" mmHg · High cerebral compliance";
      const heartBeats=protocols.map(load=>map.loads[load].study.heart.beats[beat-1]);
      const closes=heartBeats.map(b=>b.events.find(e=>e.kind==="aortic_close")?.time_ms);
      for(const [i,load] of protocols.entries())el("close"+load).textContent=Number.isFinite(closes[i])?"Closes "+closes[i]+" ms":"";
      const early=Math.min(...closes),late=Math.max(...closes);
      gapTime=heartBeats[0].samples.find((s,i)=>s.time_ms>=early && s.time_ms<=late &&
        s.aortic_open!==heartBeats[1].samples[i].aortic_open)?.time_ms ?? null;
      el("gap").disabled=gapTime===null;
      el("gap").textContent=gapTime===null?"No sampled closing gap":"Valve closing gap · "+gapTime+" ms";
      el("gap").title=gapTime===null?"The native 4 ms samples have no valve-state difference at closure.":
        "Inspect both valve states between the native closing events at "+early+" and "+late+" ms.";
      axisBeat=beat;
    }
    for(const [side,load] of protocols.entries()){
      const study=map.loads[load].study,heartBeat=study.heart.beats[beat-1],brainBeat=study.high.beats[beat-1];
      const ref=el("reference"+load);ref.hidden=!displayed.enabled;
      if(displayed.enabled){
        const native=heartBeat.samples[timeMs/map.stepMs],held=index===null?null:heartBeat.samples[index];
        ref.dataset.different=String(Boolean(held && native.aortic_open!==held.aortic_open));
        ref.textContent=held?"Display "+(held.aortic_open?"open":"closed")+" · Native "+(native.aortic_open?"open":"closed")+
          " at "+timeMs+" ms":"Native "+(native.aortic_open?"open":"closed")+" at "+timeMs+" ms · No display frame";
      }
      if(index===null){
        for(const key of ["ao","bed","valve"])el(key+load).textContent="—";
        continue;
      }
      const heart=heartBeat.samples[index],brain=brainBeat.samples[index];
      el("ao"+load).textContent=heart.ao_mmhg.toFixed(2);el("bed"+load).textContent=brain.bed_mmhg.toFixed(2);
      el("valve"+load).textContent=heart.aortic_open?"Open":"Closed";
      const beatInfo=map.beats[beat-1];
      el("phase"+load).textContent=beatInfo.phase+" · R "+beatInfo["resistance"+load]+"%";
      loopChart(el("loop"+load),heartBeat.samples,index,axis,load);
      scenes?.[side].update({heart,brain,heartBeat,brainBeat,beat,phase:sampleMs/map.periodMs,period_ms:map.periodMs,events:heartBeat.events});
    }
  }
  function update(next,display={enabled:false,sampleMs:null}){
    if(!map || !Number.isInteger(next?.beat) || next.beat<1 || next.beat>map.beats.length ||
       !Number.isInteger(next.timeMs) || next.timeMs<0 || next.timeMs>map.periodMs || next.timeMs%map.stepMs!==0)return;
    if(display.enabled && display.sampleMs!==null &&
       (!Number.isInteger(display.sampleMs) || display.sampleMs<0 || display.sampleMs>next.timeMs || display.sampleMs%map.stepMs!==0))return;
    if(!driving)pause();
    displayed=display;
    position={beat:next.beat,timeMs:next.timeMs};
    host.dataset.beat=next.beat;host.dataset.ms=next.timeMs;
    paint();
  }
  function move(ms){
    if(!position)return;
    driving=true;
    try{seek(position.beat,ms);}finally{driving=false;}
  }
  function play(){
    if(playing){pause();return;}
    if(!map || !position)return;
    if(position.timeMs===map.periodMs)move(0);
    const start=performance.now(),origin=position.timeMs,speed=Number(el("speed").value);
    playing=true;lastPaint=-Infinity;el("play").textContent="Pause";el("play").setAttribute("aria-pressed","true");
    function tick(stamp){
      if(!playing)return;
      const t=Math.min(map.periodMs,Math.floor((origin+(stamp-start)*speed)/map.stepMs)*map.stepMs);
      if((stamp-lastPaint>=65 || t===map.periodMs) && t!==position.timeMs){move(t);lastPaint=stamp;}
      if(t===map.periodMs){pause();return;}
      frame=requestAnimationFrame(tick);
    }
    frame=requestAnimationFrame(tick);
  }
  function close(){
    pause();opened=false;epoch++;el("desk").hidden=true;
    el("start").textContent="Open paired 3D view";el("start").setAttribute("aria-expanded","false");
    if(scenes){for(const scene of scenes)scene.dispose();scenes=null;}
    for(const load of protocols){const surface=el(String(load));surface.replaceChildren();delete surface.dataset.anatomy;}
    host.dataset.open="false";
  }
  async function open(){
    if(!map || opened)return;
    opened=true;const id=++epoch;
    el("desk").hidden=false;host.dataset.open="true";
    el("start").textContent="Close 3D view";el("start").setAttribute("aria-expanded","true");
    el("status").textContent="Loading anatomical surfaces…";paint();
    try{
      const {createStudioScene}=await import("./studio-scene.js");
      if(!opened || id!==epoch)return;
      scenes=[];
      for(const [side,load] of protocols.entries()){
        scenes.push(createStudioScene(el(String(load)),{onManualCamera:pause,onPose:pose=>mirror(side,pose)}));
      }
      camera();paint();el("status").textContent="";
    }catch(error){if(id===epoch)el("status").textContent="Anatomical view unavailable. "+error.message;}
  }
  el("start").onclick=()=>{if(opened)close();else open();};
  el("gap").onclick=()=>{if(gapTime!==null){pause();el("view").value="heart";camera();move(gapTime);}};
  el("play").onclick=play;el("speed").onchange=pause;
  el("time").oninput=()=>{pause();move(Number(el("time").value));};
  el("view").onchange=()=>{pause();camera();};el("plane").oninput=()=>camera(false);
  for(const load of protocols){
    el(String(load)).addEventListener("keydown",event=>{
      if(event.key==="0"){event.preventDefault();event.stopPropagation();pause();camera();}
    },true);
  }
  document.addEventListener("visibilitychange",()=>{if(document.hidden)pause();});
  window.addEventListener("pagehide",pause);
  new ResizeObserver(()=>{if(opened)paint();}).observe(host);
  function clear(){close();map=null;position=null;host.hidden=true;delete host.dataset.beat;delete host.dataset.ms;}
  return {update,open,clear,cutaway(){el("view").value="heart";camera();},setCase(next){pause();displayed={enabled:false,sampleMs:null};map=next;position=null;axisBeat=null;host.hidden=false;
    el("time").max=map.periodMs;el("time").step=map.stepMs;}};
}
