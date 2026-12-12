import {createPumpHeart} from "./pump-heart.js";
import {createDopplerProbe} from "./doppler-probe.js";
import {createSpectrumView,decodeIQ,signedSpectrum} from "./doppler-spectrum.js";

import {pressureReviewUrl} from "./rounds-session.js";
import {createDecisionView} from "./rounds-decision.js";
import {saveDecisionSheet} from "./decision-sheet.js";

const el = name => document.getElementById("rounds-" + name);
const stages = ["pump","doppler","freshness"];
const stageNames = {pump:"Cardiac pump",doppler:"Virtual Doppler",freshness:"Pressure replay",verify:"Session verification"};
const sourceNames = {recorded:"Recorded QNX session",live:"Fresh QNX session",file:"Verified session file",restored:"Reopened tab session"};
const tabs = stages.map(s=>el("tab-"+s));
const query = new URLSearchParams(location.search);
let stage = stages.includes(query.get("station")) ? query.get("station") : "pump";
let proof, source, heart, probe, playing = 0, beatMs = 298, slot = 53;
let plotBounds, spectralCase, guidedPlayback=false;
const reducedMotion=matchMedia("(prefers-reduced-motion: reduce)");
const initialSlot = query.get("slot");
if(initialSlot !== null && /^\d+$/.test(initialSlot)) slot = Math.min(104,Number(initialSlot));
const spectrum = createSpectrumView(el("spectrum"), t=>{stop(); seekBeat(t);});
const colors = {mint:"#89deca", amber:"#f3b575", blue:"#a6c2e3", grid:"#334751", text:"#bdcacb"};
const number = (v,d=0)=>v.toLocaleString("en-US",{minimumFractionDigits:d,maximumFractionDigits:d});
const nearest = (rows, t)=>rows.reduce((best,row)=>Math.abs(row.time_ms-t)<Math.abs(best.time_ms-t)?row:best,rows[0]);
const peak = (rows,key)=>rows.reduce((a,b)=>b[key]>a[key]?b:a);
const nsToMs = x=>number(x/1e6,3)+" ms";
const seq = n=>n==null?"No packet":"#"+n;
const jumps = ["baseline","stale","loss","recovery"];

function syncLocation(){
  const url=new URL(location.href);url.searchParams.set("station",stage);
  if(stage==="freshness")url.searchParams.set("slot",slot);else url.searchParams.delete("slot");
  if(url.href!==location.href)history.replaceState(null,"",url);
}
function text(name,value){el(name).textContent=value;}
function pairs(dl,fields){
  dl.replaceChildren();
  for(const [key,value] of fields){
    const dt=document.createElement("dt"),dd=document.createElement("dd");
    dt.textContent=key;dd.textContent=value;dl.append(dt,dd);
  }
}
function readings(fields){
  const root=el("readout");root.replaceChildren();
  for(const [key,value] of fields){
    const s=document.createElement("span"),b=document.createElement("b");
    s.textContent=key;b.textContent=value;s.append(b);root.append(s);
  }
}
function legends(fields){
  const root=el("legend");root.replaceChildren();
  for(const [key,color,dash] of fields){
    const s=document.createElement("span"),i=document.createElement("i");
    i.style.setProperty("--ink-color",color);if(dash)i.style.borderTopStyle="dashed";
    s.append(i,document.createTextNode(key));root.append(s);
  }
}
function metrics(fields){
  fields.forEach(([key,val,unit],i)=>{
    text("label-"+(i+1),key);const box=el("metric-"+(i+1));box.textContent=val;
    if(unit){const u=document.createElement("small");u.textContent=unit;box.append(u);}
  });
}
function clearPlayback(){cancelAnimationFrame(playing);playing=0;guidedPlayback=false;text("play","Play");el("play").setAttribute("aria-pressed","false");}
function stop(){if(playing)clearPlayback();}
function seekBeat(ms){
  if(!proof)return;
  beatMs=Math.min(proof.pump.period_ms,Math.max(0,Math.round(ms)));
  renderCursor();
}
function seekSlot(index,save=false){
  if(!proof)return;
  slot=Math.max(0,Math.min(proof.freshness.rows.length-1,Math.round(index)));
  renderCursor();if(save)syncLocation();
}

const decisionView=createDecisionView(index=>{stop();seekSlot(index,true);});
el("decision-export").addEventListener("click",()=>{if(proof && stage==="freshness")saveDecisionSheet(proof,slot);});

function renderCursor(){
  const slider=el("cursor"),chart=el("chart");
  if(stage==="freshness"){
    const f=proof.freshness,r=f.rows[slot],event=f.events.find(e=>e.slot===slot);
    slider.value=slot;text("time",number(r.source_ms/1000,3)+" s");
    text("slot-state",r.state);el("slot-state").dataset.state=({"SIGNAL LOST":"lost","STALE DATA":"stale"})[r.state]||"live";
    text("source-seq",seq(r.source_seq));text("wire-seq",seq(r.received_seq));text("accepted-seq",seq(r.accepted_seq));
    const note=event ? "QNX decision at "+number(event.t_ms,3)+" ms after receiver reset." :
      r.stage==="silence"?"Diagnostic query during a slot with no delivery.":r.stage==="replay"?"A previous baseline block was delivered again.":"A new acquisition reached the monitor.";
    text("event-note",note);
    readings([["Source at +20 ms",number(r.source[5]/10,1)+" mmHg"],
      ["Delivered at +20 ms",r.received ? number(r.received[5]/10,1)+" mmHg" : "No packet"],
      ["Receiver observation",number(r.t_ms,3)+" ms after reset"]]);
    for(const [i,id] of jumps.entries())el("jump-"+id).setAttribute("aria-pressed",String(slot===f.events[i].slot));
    slider.setAttribute("aria-valuetext","Source slot "+slot+", "+r.state);
    chart.setAttribute("aria-valuenow",slot);chart.setAttribute("aria-valuetext",slider.getAttribute("aria-valuetext"));
    el("lab").href=pressureReviewUrl(f,slot);
    decisionView.render(f,slot);drawTrace();return;
  }
  slider.value=beatMs;text("time",beatMs+" ms");slider.setAttribute("aria-valuetext",beatMs+" milliseconds into the modeled beat");
  if(stage==="pump"){
    const r=nearest(proof.pump.samples,beatMs);heart.seek(beatMs);
    readings([["LV volume",number(r.lv_ml,1)+" mL"],["LV pressure",number(r.lv_mmhg,1)+" mmHg"],["Aortic outflow",number(r.aortic_ml_s,1)+" mL/s"]]);
    chart.setAttribute("aria-valuenow",beatMs);chart.setAttribute("aria-valuetext",slider.getAttribute("aria-valuetext"));drawTrace();
  }else{
    const d=proof.doppler,r=d.frames[Math.min(d.frames.length-1,Math.floor(beatMs/d.frame_ms))];
    probe.seek(beatMs);spectrum.seek(beatMs);
    const axis=el("spectrum");axis.setAttribute("aria-valuenow",beatMs);axis.setAttribute("aria-valuetext",slider.getAttribute("aria-valuetext"));
    readings([["LVOT flow velocity",number(r.true_cm_s/100,2)+" m/s"],["Measured along beam",number(r.measured_cm_s/100,2)+" m/s"],["Measured shift",number(r.measured_hz)+" Hz"]]);
  }
}

// Pressure samples use the modeled beat or nominal source clock. A missing
// receiver block breaks the stroke for all ten samples in that slot.
function drawTrace(){
  if(!proof||stage==="doppler")return;
  const c=el("chart"),w=c.clientWidth,h=c.clientHeight;
  if(!w||!h)return;
  const scale=Math.min(2,window.devicePixelRatio||1),bw=Math.round(w*scale),bh=Math.round(h*scale);
  if(c.width!==bw||c.height!==bh){c.width=bw;c.height=bh;}
  const g=c.getContext("2d");g.setTransform(bw/w,0,0,bh/h,0,0);g.fillStyle="#0d1921";g.fillRect(0,0,w,h);
  const fresh=stage==="freshness", max=fresh?proof.freshness.rows.length*proof.freshness.slot_ms:proof.pump.period_ms;
  const left=42,right=w-13,top=26,bottom=h-26,range=160;
  const x=t=>left+(right-left)*t/max,y=v=>bottom-(bottom-top)*v/range;
  plotBounds={left,right,max};
  function line(ax,ay,bx,by,color,weight=1){
    g.beginPath();g.strokeStyle=color;g.lineWidth=weight;g.moveTo(ax,ay);g.lineTo(bx,by);g.stroke();
  }
  g.font="11px Consolas,monospace";g.textBaseline="middle";
  const tick=fresh?(w<450?1000:500):(w<390?200:100);
  for(let t=0;t<=max;t+=tick){
    line(x(t),top,x(t),bottom,colors.grid,.55);g.textAlign="center";g.fillStyle=colors.text;
    g.fillText(fresh?(t/1000).toFixed(1):String(t),x(t),bottom+12);
  }
  for(let v=0;v<=range;v+=40){
    line(left,y(v),right,y(v),colors.grid,.7);g.textAlign="right";g.fillStyle=colors.text;g.fillText(String(v),left-6,y(v));
  }
  g.fillStyle=colors.text;g.textAlign="right";g.fillText("mmHg",left-3,11);
  if(fresh){
    const f=proof.freshness;
    for(const [stageKey,label] of [["baseline","Baseline"],["replay","Replay"],["silence","Silence"],["recovery","Recovery"]]){
      const rows=f.rows.filter(r=>r.stage===stageKey),a=x(rows[0].source_ms),b=x(rows.at(-1).source_ms+f.slot_ms);
      g.fillStyle=stageKey==="silence"?"#593c2d":"#2c4544";g.fillRect(a+1,4,b-a-2,13);
      if(b-a>g.measureText(label).width+5){g.fillStyle="#dee7df";g.textAlign="center";g.fillText(label,(a+b)/2,11);}
    }
  }else{
    for(const event of proof.pump.events){
      if(!event.kind.startsWith("aortic_"))continue;
      const at=x(event.time_ms);line(at,top,at,bottom,"#537b77",.7);
      g.textAlign=event.kind==="aortic_open"?"right":"left";g.fillStyle="#96c9bc";
      g.fillText(event.kind==="aortic_open"?"Ao opens":"Ao closes",at+(event.kind==="aortic_open"?-3:3),12);
    }
  }
  function trace(key,color,dashed){
    g.strokeStyle=color;g.lineWidth=dashed?1.65:2.1;g.setLineDash(dashed?[4,3]:[]);g.beginPath();
    let first=true;
    function point(t,v){if(first){g.moveTo(x(t),y(v));first=false;}else g.lineTo(x(t),y(v));}
    if(fresh){
      for(const r of proof.freshness.rows){
        if(!r[key]){first=true;continue;}
        r[key].forEach((v,i)=>point(r.source_ms+proof.freshness.sample_ms*i,v/10));
      }
    }else for(const r of proof.pump.samples)point(r.time_ms,r[key]);
    g.stroke();g.setLineDash([]);
  }
  if(fresh){trace("received",colors.amber,false);trace("source",colors.mint,true);}
  else{trace("ao_mmhg",colors.amber,false);trace("lv_mmhg",colors.mint,false);}
  const at=x(fresh?proof.freshness.rows[slot].source_ms:beatMs);
  g.setLineDash([2,3]);line(at,top,at,bottom,"#f6dab5");g.setLineDash([]);
  g.fillStyle="#f6dab5";g.beginPath();g.moveTo(at-4,top-6);g.lineTo(at+4,top-6);g.lineTo(at,top);g.fill();
}

function showStation(next,save=false){
  if(!stages.includes(next))return;
  stop();stage=next;el("study").dataset.stage=stage;
  tabs.forEach(b=>{const active=b.dataset.stage===stage;b.setAttribute("aria-selected",String(active));b.tabIndex=active?0:-1;});
  el("panel").setAttribute("aria-labelledby","rounds-tab-"+stage);
  if(!proof)return;
  const fresh=stage==="freshness",dop=stage==="doppler",p=proof.pump,d=proof.doppler,f=proof.freshness;
  const c=proof[stage],r=c.receipt;
  el("decision").hidden=!fresh;
  el("anatomy").hidden=stage!=="pump";el("probe").hidden=!dop;el("packet").hidden=!fresh;
  el("chart").hidden=dop;el("spectrum").hidden=!dop;el("event-jumps").hidden=!fresh;el("beat-jumps").hidden=fresh;
  text("title",stageNames[stage]);text("origin",sourceNames[source]);text("next",stage==="pump"?"Next · Virtual Doppler":dop?"Next · Pressure replay":"Back to cardiac pump");
  const link=el("lab");link.textContent=stage==="pump"?"Open pump lab":dop?"Open Doppler lab":"Open this slot in pressure lab";
  link.href=stage==="pump"?"/pump":dop?"/doppler?angle=60&prf=8000":"/freshness";
  const slider=el("cursor");slider.max=fresh?f.rows.length-1:p.period_ms;slider.step="1";
  text("cursor-label",fresh?"Source clock":"Beat clock");slider.setAttribute("aria-label",fresh?"Source packet slot":"Modeled beat time, milliseconds");
  const ch=el("chart");ch.setAttribute("aria-label",fresh?"Pressure packet on the source clock":"Pressure cursor in milliseconds");ch.setAttribute("aria-valuemin",0);ch.setAttribute("aria-valuemax",slider.max);
  if(stage==="pump"){
    if(!heart)heart=createPumpHeart(el("anatomy"));heart.setCase(p);
    text("scene-label","Ventricular cutaway");text("scene-mode","Reference anatomy");text("plot-label","Left-heart pressures");text("plot-mode","Beat time · ms");
    metrics([["Stroke volume",number(p.summary.stroke_ml,2),"mL"],["Systemic resistance",p.resistance_pct,"%"],["Cardiac output",number(p.summary.cardiac_output_l_min,2),"L/min"]]);
    legends([["Left ventricle",colors.mint],["Aorta",colors.amber]]);
    text("linkage","MsgSend → MsgReceive → MsgReply. The pump worker integrated "+number(r.steps)+" steps at "+r.step_ms+" ms. All three stations share the baseline waveform fingerprint.");
  }else if(dop){
    if(!probe)probe=createDopplerProbe(el("probe"));probe.setCase(d);
    if(spectralCase!==d){const field=signedSpectrum(decodeIQ(d.iq_b64,d.iq_count),d.prf_hz);spectrum.setCase(d,field);spectralCase=d;}
    text("scene-label","Outflow sample gate");text("scene-mode","Reference anatomy");text("plot-label","Pulsed-wave spectrum");text("plot-mode","Beat time · s");
    metrics([["Beam angle",d.angle_deg,"°"],["Signed VTI",number(d.summary.measured_vti_cm,2),"cm"],["Projected volume",number(d.summary.apparent_sv_ml,2),"mL"]]);
    legends([["Spectral amplitude · −52 to 0 dB","#eee6ce"],["PRF "+number(d.prf_hz/1000)+" kHz",colors.mint]]);
    text("linkage","The Doppler worker reproduced the 100% pump model and returned "+number(d.iq_count)+" I/Q samples via MsgReply. The browser computed the spectrum.");
  }else{
    text("scene-label","Receiver decision");text("scene-mode","Isolated monitor");text("plot-label","Source and delivered pressure");text("plot-mode","Source time · s");
    metrics([["Replayed packets",f.metrics.replayed_packets,""],["Timeout",f.timeout_ms,"ms"],["Observed loss",number(f.metrics.loss_ms,1),"ms"]]);
    legends([["Source",colors.mint,true],["Delivered",colors.amber],["Gap · no delivery","#91775d"]]);
    text("linkage","The source used 100% and 145% pump beats. A "+r.timer_period_ms+" ms CLOCK_MONOTONIC timer sent QNX pulses throughout silence, allowing the monitor to declare loss.");
  }
  text("worker-label",fresh?"Monitor PID":"Caller → worker PID");
  text("worker",fresh?String(r.monitor_pid):r.caller_pid+" → "+r.worker_pid);
  text("cost-label",fresh?"Native timer activity":"Guest send to reply");
  text("cost",fresh?number(r.timer_count)+" pulses":nsToMs(r.roundtrip_ns));
  const hashes=[["Guest platform",f.receipt.platform+" "+f.receipt.release+" · "+f.receipt.arch],["Baseline pump waveform",p.receipt.waveform_sha256],["Station executable",fresh?r.monitor_sha256:r.guest_elf_sha256]];
  if(!fresh)hashes.push(["Worker computation",nsToMs(r.compute_ns)],["Guest send timestamp",r.send_ns+" ns"],["Guest reply timestamp",r.reply_ns+" ns"]);
  if(dop)hashes.push(["Doppler I/Q",r.iq_sha256]);
  if(fresh)hashes.push(["Raised resistance waveform",f.source_waveforms["145"]],["Receiver transcript",r.transcript_sha256],["Guest monitor reset",r.start_ns+" ns"],["Guest capture end",r.end_ns+" ns"]);
  pairs(el("hashes"),hashes);renderCursor();if(save)syncLocation();
  document.dispatchEvent(new CustomEvent("rounds:select",{detail:{stage}}));
}

for(const [i,b] of tabs.entries()){
  b.addEventListener("click",()=>showStation(stages[i],true));
  b.addEventListener("keydown",e=>{
    const target={ArrowLeft:(i+2)%3,ArrowRight:(i+1)%3,Home:0,End:2}[e.key];
    if(target===undefined)return;e.preventDefault();tabs[target].focus();showStation(stages[target],true);
  });
}
el("next").addEventListener("click",()=>showStation(stages[(stages.indexOf(stage)+1)%3],true));
function peakTime(){
  const sample=stage==="pump"?peak(proof.pump.samples,"aortic_ml_s"):peak(proof.doppler.frames,"true_cm_s");
  return sample.time_ms;
}
el("peak").addEventListener("click",()=>{stop();seekBeat(peakTime());});
jumps.forEach((id,i)=>el("jump-"+id).addEventListener("click",()=>{stop();seekSlot(proof.freshness.events[i].slot,true);}));
el("cursor").addEventListener("input",e=>{stop();if(stage==="freshness")seekSlot(e.target.valueAsNumber);else seekBeat(e.target.valueAsNumber);});
el("cursor").addEventListener("change",syncLocation);
el("chart").addEventListener("keydown",e=>{
  const fresh=stage==="freshness",index=fresh?slot:beatMs,step=(fresh?1:4)*(e.shiftKey?10:1);
  const dest={Home:0,End:Number(el("cursor").max),ArrowLeft:index-step,ArrowRight:index+step}[e.key];
  if(dest===undefined)return;e.preventDefault();stop();if(fresh)seekSlot(dest,true);else seekBeat(dest);
});
function pick(e){
  if(!plotBounds||!proof)return;stop();
  const at=e.clientX-el("chart").getBoundingClientRect().left;
  const t=(at-plotBounds.left)/(plotBounds.right-plotBounds.left)*plotBounds.max;
  if(stage==="freshness")seekSlot(Math.floor(t/proof.freshness.slot_ms));else seekBeat(t);
}
el("chart").addEventListener("pointerdown",e=>{el("chart").setPointerCapture(e.pointerId);pick(e);});
el("chart").addEventListener("pointermove",e=>{if(el("chart").hasPointerCapture(e.pointerId))pick(e);});
el("chart").addEventListener("pointerup",syncLocation);
function startPlayback(walkthrough=false){
  if(!proof)return;
  const fresh=stage==="freshness",length=fresh?proof.freshness.rows.length*proof.freshness.slot_ms:proof.pump.period_ms;
  const pos=fresh?slot*proof.freshness.slot_ms:beatMs;
  const atEnd=fresh?slot===proof.freshness.rows.length-1:pos>=length;
  const start=walkthrough || atEnd?0:pos;
  const end=walkthrough?length+peakTime():length;
  if(walkthrough){
    if(reducedMotion.matches){seekBeat(peakTime());return;}
    seekBeat(0);
  }
  guidedPlayback=walkthrough;
  const began=performance.now();text("play","Pause");el("play").setAttribute("aria-pressed","true");
  function tick(ts){
    const t=Math.min(end,start+Math.max(0,ts-began)*(fresh?1:.5));
    if(fresh){
      const next=Math.min(proof.freshness.rows.length-1,Math.floor(t/proof.freshness.slot_ms));
      if(next!==slot)seekSlot(next);
    }else seekBeat(walkthrough?t%length:t);
    if(t>=end){clearPlayback();syncLocation();return;}
    playing=requestAnimationFrame(tick);
  }
  playing=requestAnimationFrame(tick);
}
el("play").addEventListener("click",()=>{
  if(playing){stop();syncLocation();}else startPlayback();
});
document.addEventListener("rounds:tour-stop",()=>{if(guidedPlayback)stop();});
reducedMotion.addEventListener("change",()=>{
  if(reducedMotion.matches && guidedPlayback){stop();seekBeat(peakTime());}
});
document.addEventListener("visibilitychange",()=>{if(document.hidden)stop();});
new ResizeObserver(drawTrace).observe(el("chart"));
document.addEventListener("rounds:proof",e=>{
  const first=!proof;stop();
  for(const tab of tabs)delete tab.dataset.run;
  proof=e.detail.proof;source=e.detail.source;
  el("study").dataset.ready="true";el("empty").hidden=true;el("panel").hidden=false;el("progress").hidden=true;
  if(!first)slot=Math.min(slot,proof.freshness.rows.length-1);
  const position=e.detail.position;
  if(position && stages.includes(position.stage) && Number.isFinite(position.cursor)){
    stage=position.stage;
    const cursor=Math.max(0,Math.round(position.cursor));
    if(stage==="freshness")slot=Math.min(cursor,proof.freshness.rows.length-1);
    else beatMs=Math.min(cursor,proof[stage].period_ms);
  }
  showStation(stage);
});
document.addEventListener("rounds:progress",e=>{
  const {stage:s,state}=e.detail,bar=el("progress");
  if(state==="cleared"){
    bar.hidden=true;
    for(const tab of tabs)delete tab.dataset.run;
    return;
  }
  if(stages.includes(s))el("tab-"+s).dataset.run=state;
  bar.hidden=false;bar.dataset.state=state;
  const activity=s==="verify"?"Verification":stageNames[s];
  bar.textContent=(state==="running"?"In progress · ":state==="error"?"Stopped · ":"Completed · ")+activity+
    (proof?" · Displaying the last verified session.":"");
});
document.addEventListener("rounds:goto",e=>{
  const {stage:s,event}=e.detail;if(!proof || !stages.includes(s))return;
  if(s==="freshness" && jumps.includes(event))slot=proof.freshness.events[jumps.indexOf(event)].slot;
  showStation(s,true);
  if(e.detail.walkthrough && s!=="freshness")startPlayback(true);
});
const fs=el("fullscreen");
if(document.fullscreenEnabled && el("study").requestFullscreen){
  fs.hidden=false;
  fs.addEventListener("click",async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await el("study").requestFullscreen();}catch{fs.hidden=true;}});
  document.addEventListener("fullscreenchange",()=>{fs.textContent=document.fullscreenElement?"Exit full screen":"Full screen";});
}
showStation(stage);
