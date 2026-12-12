import {createReceiverClock, projectReceiverBeat, inspectReceiverClock, receiverClockCsv, receiverClockTrace} from "./receiver-clock-data.js";
import {createReceiverAnatomy} from "./receiver-anatomy.js";
import {sweepRequest} from "./rule-sweep-control.js";

const root = document.getElementById("receiver-clock");
const el = name => document.getElementById("rc-"+name);
const colors = {75:"#84dfc9",145:"#f7b991",pulse:"#9dc9ed",dim:"#adc4c0",wall:"#30464d",cursor:"#ffe4a9"};
const state = {run:"stall",beat:4,timeMs:487,view:"detail"};
const anatomy = createReceiverAnatomy(el("anatomy"), {seek:ms=>seek(ms),setRun:id=>selectRun(id),togglePlayback:()=>play()});
let heart, audit, clock, bundle, projection, connected = false, busy = false;
let linkedCapture = null, archiveDigest;
let animation = 0, viewStart = 396, dragging = false, chartBox;
const chart = el("chart");
const loads = [75,145];
const fmt = (n, places=3) => Number(n.toFixed(places)).toString();
const ms = n => n == null ? "—" : fmt(n)+" ms";
const bound = (n,lo,hi) => Math.min(hi,Math.max(lo,n));
const controls = ["play","beat","window","time","closure","gap","stall","csv","trace","save","open"];

function notice(text) {
  el("message").textContent = text;
  el("message").hidden = !text;
}
function enableControls() {
  for (const name of controls) el(name).disabled = !projection || busy;
  for (const button of el("runs").querySelectorAll("button")) button.disabled = !projection || busy;
  el("run").disabled = !clock || busy || !connected;
  el("run").title = connected ? "Acquire two new pulse schedules on the guest" : "Configure a QNX guest for a new acquisition";
}
function stop() {
  cancelAnimationFrame(animation);
  animation = 0;
  anatomy.setPlaying(false);
  el("play").textContent = "▶ Play";
  el("play").setAttribute("aria-pressed","false");
}
function play() {
  if (animation) { stop(); reflectLink(); return; }
  if (state.timeMs >= clock.beatMs) seek(0);
  const originTime = state.timeMs, start = performance.now();
  // Four times slower than the model clock makes individual arrivals visible during playback.
  function step(now) {
    const next = Math.min(clock.beatMs, Math.max(originTime, Math.floor(originTime+(now-start)/4)));
    if (next !== state.timeMs) seek(next, true);
    if (next >= clock.beatMs) { stop(); reflectLink(); }
    else animation = requestAnimationFrame(step);
  }
  anatomy.setPlaying(true);
  el("play").textContent = "Ⅱ Pause";
  el("play").setAttribute("aria-pressed","true");
  animation = requestAnimationFrame(step);
}
function reflectLink() {
  const p = new URLSearchParams({run:state.run,beat:state.beat,ms:state.timeMs,view:state.view});
  if (linkedCapture) p.set("capture",linkedCapture);
  history.replaceState(null,"",location.pathname+"?"+p+location.hash);
}
function readLink() {
  const p = new URLSearchParams(location.search);
  const take = (key,check,fallback) => {
    if (!p.has(key)) return fallback;
    const values = p.getAll(key);
    if (values.length !== 1 || !check(values[0])) throw Error("Invalid replay link.");
    return values[0];
  };
  const beat = Number(take("beat",v=>/^\d+$/.test(v) && Number(v)>=1 && Number(v)<=clock.beats.length,4));
  const timeMs = Number(take("ms",v=>/^\d+(\.\d{1,9})?$/.test(v) && Number(v)<=clock.beatMs,487));
  const run = take("run",v=>clock.runs.some(r=>r.id===v),"stall");
  const view = take("view",v=>v==="detail" || v==="beat","detail");
  Object.assign(state,{run,beat,timeMs,view});
}
function seek(value, fromPlayback=false) {
  if (!projection || !Number.isFinite(value)) return;
  if (!fromPlayback) stop();
  state.timeMs = bound(value,0,clock.beatMs);
  renderCursor();
  if (!fromPlayback) reflectLink();
}
function selectRun(id) {
  if (busy || !clock?.runs.some(run=>run.id===id)) return;
  stop();state.run = id;selectProjection();reflectLink();
}
function selectProjection() {
  projection = projectReceiverBeat(clock,state.run,state.beat);
  for (const button of el("runs").querySelectorAll("button")) {
    button.setAttribute("aria-pressed",String(button.dataset.run===state.run));
    const other = button.dataset.run===state.run ? projection : projectReceiverBeat(clock,button.dataset.run,state.beat);
    el("max-"+button.dataset.run).textContent = ms(other.maxGapMs)+" in-beat max";
  }
  el("beat").value = state.beat;
  el("window").value = state.view;
  for (const [label,hash] of [["Probe source",clock.sourceSha256],["QNX executable",clock.binarySha256],["Capture stdout",clock.stdoutSha256]]) {
    let term = Array.from(el("hashes").children).find(n=>n.tagName==="DT" && n.textContent===label);
    if (!term) {
      term = document.createElement("dt");term.textContent=label;el("hashes").append(term,document.createElement("dd"));
    }
    term.nextElementSibling.textContent=hash;
  }
  const r = projection.run, stalled = clock.runs.find(v=>v.id==="stall");
  el("pid").textContent = clock.guestSystem+" · PID "+r.pid+" · CLOCK_MONOTONIC";
  el("stall-proof").textContent = stalled?.stall ? "The stalled receiver slept from "+ms(stalled.stall.startMs)+" to "+ms(stalled.stall.endMs)+" on the aligned clock. Other measurements use the same 16 ms deadline spacing." : "";
  el("full-gap").textContent="Across all 64 receipts, the longest reference interval was "+fmt(clock.runs[0].maxGapMs,6)+" ms and the longest stalled interval was "+fmt(clock.runs[1].maxGapMs,6)+" ms.";
  el("gate").textContent="node tools/receiver_clock.mjs"+(root.dataset.source==="archive"?"":" --capture display-clock.json")+" --run "+state.run+" --max-gap-ms 32";
  el("gap").disabled = !projection.maxGap || busy;
  renderCursor();
}
function setStatus(text,kind) {
  root.dataset.source=kind;el("origin").textContent=text;
}
function present(result, source, kind) {
  clock = result;bundle=source;
  const labels = {archive:"Archived QNX acquisition",opened:"Opened QNX acquisition",live:"Live QNX acquisition"};
  setStatus(labels[kind],kind);
  const queueNav = document.querySelector('nav a[href="/paint-queue"]');
  if (queueNav) queueNav.textContent = result.stdoutSha256 === archiveDigest ? "Renderer queue" : "Renderer queue (archive)";
  selectProjection();enableControls();renderCursor();
}
function basis() {
  if (state.view==="beat") return {lo:0,hi:clock.beatMs};
  const span=176;
  if (state.timeMs<viewStart || state.timeMs>viewStart+span) {
    viewStart=bound(Math.floor((state.timeMs-span/2)/4)*4,0,clock.beatMs-span);
  }
  return {lo:viewStart,hi:viewStart+span};
}
function drawScope() {
  if (!projection) return;
  const width=chart.clientWidth,height=chart.clientHeight;
  if (!width || !height) return;
  const ratio=Math.min(window.devicePixelRatio || 1,2);
  if(chart.width!==Math.round(width*ratio) || chart.height!==Math.round(height*ratio)) {
    chart.width=Math.round(width*ratio);chart.height=Math.round(height*ratio);
  }
  const c=chart.getContext("2d");
  c.setTransform(ratio,0,0,ratio,0,0);
  const left=width<440 ? 52 : 72, right=width-12, top=22, bottom=height-11;
  const {lo,hi}=basis(), x=t=>left+(t-lo)/(hi-lo)*(right-left);
  chartBox={left,right,lo,hi};
  const y=k=>top+k*(bottom-top);
  function line(x1,y1,x2,y2,ink,w=1) {
    c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.lineWidth=w;c.strokeStyle=ink;c.stroke();
  }
  function label(text,tx,ty,ink,align="left") {
    c.fillStyle=ink;c.textAlign=align;c.fillText(text,tx,ty);
  }
  c.fillStyle="#101f25";c.fillRect(0,0,width,height);
  c.font="10px Consolas, monospace";c.textBaseline="middle";
  for(const [a,b,bg] of [[0,.45,"#13262b"],[.47,.61,"#14292d"],[.63,.77,"#19272a"],[.79,1,"#15272e"]]) {
    c.fillStyle=bg;c.fillRect(left,y(a),right-left,y(b)-y(a));
  }
  const sleep=projection.run.stall;
  if (sleep && sleep.endMs>=lo && sleep.startMs<=hi) {
    const a=x(Math.max(lo,sleep.startMs)),b=x(Math.min(hi,sleep.endMs));
    c.fillStyle="rgba(201,141,92,.16)";c.fillRect(a,top,b-a,bottom-top);
    c.setLineDash([2,3]);
    for(const t of [sleep.startMs,sleep.endMs])if(t>=lo && t<=hi)line(x(t),top,x(t),bottom,"#aa8566");
    c.setLineDash([]);
  }
  const spacing=state.view==="beat" ? (width<500?200:100) : (width<500?32:16);
  for(let t=Math.ceil(lo/spacing)*spacing;t<=hi;t+=spacing) {
    line(x(t),top,x(t),bottom,colors.wall);
    label(String(t),x(t),11,colors.dim,"center");
  }
  label("ms",left-7,11,colors.dim,"right");
  const vals=projection.source.samples.filter(p=>p.timeMs>=lo && p.timeMs<=hi);
  for(const t of [lo,hi]) {
    const point=inspectReceiverClock(projection,t);
    if (point.held) vals.push(point.held);
  }
  const bounds=vals.flatMap(p=>[p.pressure75,p.pressure145]);
  const low=Math.floor((Math.min(...bounds)-1)/5)*5,high=Math.ceil((Math.max(...bounds)+1)/5)*5;
  const py=p=>y(.41)-(p-low)/(high-low)*(y(.41)-y(.07));
  label("Ao",left-7,y(.09),"#d6e5dc","right");
  label("mmHg",left-7,y(.16),colors.dim,"right");
  for(const n of [low,high]) {
    line(left,py(n),right,py(n),"#34474a");label(String(n),left+3,py(n)-5,"#91a5a3");
  }
  label("75%",left-7,y(.52),colors[75],"right");label("valve",left-7,y(.58),colors.dim,"right");
  label("145%",left-7,y(.68),colors[145],"right");label("valve",left-7,y(.74),colors.dim,"right");
  label("Due",left-7,y(.84),colors.dim,"right");label("Recv",left-7,y(.97),colors.pulse,"right");
  const rail=projection.receipts, source=projection.source.samples;
  c.save();c.beginPath();c.rect(left,top,right-left,bottom-top);c.clip();
  function trace(data,getX,getY,ink,steps,style) {
    c.beginPath();let first=true,previous;
    for(const row of data) {
      const px=x(getX(row)),v=getY(row);
      if(first){c.moveTo(px,v);first=false;}
      else {if(steps)c.lineTo(px,previous);c.lineTo(px,v);}
      previous=v;
    }
    if(steps && !first && getX(data.at(-1))<hi)c.lineTo(x(hi),previous);
    c.strokeStyle=ink;c.lineWidth=style?1.25:1.9;c.setLineDash(style?[3,3]:[]);c.stroke();c.setLineDash([]);
  }
  for(const load of loads) {
    const center=load===75?.54:.70;
    const vy=open=>y(center)+(open?-1:1)*5;
    const receiptSample=r=>source[r.sourceMs/clock.stepMs];
    trace(source,r=>r.timeMs,r=>py(r["pressure"+load]),colors[load],false,false);
    c.globalAlpha=.8;
    trace(rail,r=>r.modelMs,r=>py(receiptSample(r)["pressure"+load]),colors[load],true,true);
    c.globalAlpha=1;
    trace(source,r=>r.timeMs,r=>vy(r["open"+load])-2.5,colors[load],true,false);
    trace(rail,r=>r.modelMs,r=>vy(receiptSample(r)["open"+load])+2.5,"#eef2da",true,true);
  }
  for (const r of rail) {
    if (Math.max(r.modelMs,r.deadlineMs)<lo || Math.min(r.modelMs,r.deadlineMs)>hi) continue;
    line(x(r.deadlineMs),y(.84),x(r.modelMs),y(.97),"#7799aa",1);
    c.fillStyle="#c3cfc9";c.fillRect(x(r.deadlineMs)-1.3,y(.84)-1.3,2.6,2.6);
    c.beginPath();c.arc(x(r.modelMs),y(.97),2,0,Math.PI*2);c.fillStyle=colors.pulse;c.fill();
  }
  line(x(state.timeMs),top,x(state.timeMs),bottom,colors.cursor,1.35);
  c.beginPath();c.moveTo(x(state.timeMs)-4,top);c.lineTo(x(state.timeMs)+4,top);c.lineTo(x(state.timeMs),top+5);c.closePath();c.fillStyle=colors.cursor;c.fill();
  c.restore();
}

function drawValve(canvas, open, color) {
  const key=open===null?"awaiting":String(open);
  if(canvas.dataset.phase===key)return;
  canvas.dataset.phase=key;
  const c=canvas.getContext("2d"),s=120;
  canvas.width=s;canvas.height=s;c.clearRect(0,0,s,s);
  c.save();c.translate(s/2,s/2);
  if(open===null) {
    c.strokeStyle="#56706e";c.setLineDash([4,5]);c.lineWidth=2;c.beginPath();c.arc(0,0,40,0,2*Math.PI);c.stroke();c.restore();return;
  }
  const outer=c.createRadialGradient(-8,-9,9,0,0,48);
  outer.addColorStop(0,"#493e38");outer.addColorStop(.64,"#69534b");outer.addColorStop(.83,"#3e3431");outer.addColorStop(.92,"#ad8979");outer.addColorStop(1,"#504039");
  c.fillStyle=outer;c.beginPath();c.arc(0,0,46,0,2*Math.PI);c.fill();
  c.lineWidth=1.4;c.strokeStyle=color;c.globalAlpha=.6;c.stroke();c.globalAlpha=1;
  c.fillStyle="#101d20";c.beginPath();c.arc(0,0,37.5,0,2*Math.PI);c.fill();
  for (let i=0;i<3;i++) {
    c.save();c.rotate((i*2*Math.PI)/3);
    const tissue=c.createLinearGradient(-12,-36,15,7);
    tissue.addColorStop(0,"#ac8c7a");tissue.addColorStop(.5,"#846e61");tissue.addColorStop(1,"#514742");
    c.beginPath();c.moveTo(-32.0,-18.5);c.arc(0,0,37,7*Math.PI/6,11*Math.PI/6);
    if(open)c.quadraticCurveTo(0,-15,-32,-18.5);
    else{c.quadraticCurveTo(19,-3,0,0);c.quadraticCurveTo(-17,-3,-32,-18.5);}
    c.fillStyle=tissue;c.fill();c.strokeStyle="#d7bda2";c.lineWidth=1.35;c.stroke();
    for (let j=-2;j<=2;j++) {
      c.beginPath();c.moveTo(j*8,-32+Math.abs(j)*2);
      c.quadraticCurveTo(j*7,-26,j*(open?6.8:4.4),open?-22.5-Math.abs(j)*.55:-8-Math.abs(j)*1.7);
      c.strokeStyle="rgba(244,222,197,.15)";c.lineWidth=.8;c.stroke();
    }
    c.restore();
  }
  c.restore();
}
function renderCell(kind,row,load,diff) {
  const cell=el(kind+load),open=row?row["open"+load]:null;
  drawValve(cell.querySelector("canvas"),open,colors[load]);
  cell.querySelector("strong").textContent=open===null?"No frame":open?"Open":"Closed";
  cell.querySelector("small").textContent=row?row["pressure"+load].toFixed(2)+" mmHg":"—";
  cell.dataset.mismatch=String(diff);
}
function renderCursor() {
  const p=inspectReceiverClock(projection,state.timeMs);
  const diff=loads.filter(load=>p.held && p.held["open"+load]!==p.actual["open"+load]);
  root.dataset.run=state.run;root.dataset.beat=state.beat;root.dataset.ms=state.timeMs;
  el("time").value=state.timeMs;el("time-value").textContent=ms(state.timeMs);
  el("time").setAttribute("aria-valuetext","Beat "+state.beat+", "+ms(state.timeMs));
  chart.setAttribute("aria-valuenow",String(state.timeMs));
  chart.setAttribute("aria-valuetext","Beat "+state.beat+", "+ms(state.timeMs)+", "+(p.held?"display sample "+ms(p.held.timeMs):"waiting for first pulse"));
  el("age").textContent=ms(p.ageMs);
  el("age-detail").textContent=p.held?"Held row "+ms(p.held.timeMs)+" · native row "+ms(p.actual.timeMs):"Awaiting the first pulse of this beat";
  for (const load of loads) {renderCell("actual",p.actual,load,false);renderCell("held",p.held,load,diff.includes(load));}
  const verdict=el("verdict");
  const value=!p.held?"Waiting for first frame":diff.length?"Held valve state differs at "+diff.join("% and ")+"% load.":"Both displayed valve states match the native row.";
  if(verdict.textContent!==value)verdict.textContent=value;
  verdict.dataset.mismatch=String(diff.length>0);
  const r=p.receipt;
  el("slot").textContent=r?String(r.slot).padStart(2,"0"):"—";
  el("due").textContent=ms(r?.deadlineMs);el("received").textContent=r?fmt(r.modelMs,6)+" ms":"—";
  el("late").textContent=ms(r?.latenessMs);el("interval").textContent=r?.gapMs==null?"—":fmt(r.gapMs,6)+" ms";el("sample").textContent=ms(r?.sourceMs);
  el("prev").disabled=busy || !previousReceipt();
  el("next").disabled=busy || !p.nextReceipt;
  drawScope();
  anatomy.update({heart,beat:state.beat,timeMs:state.timeMs,heldMs:p.held?.timeMs??null,run:state.run,playing:Boolean(animation)});
}
function previousReceipt() {
  return projection.receipts.findLast(r=>r.modelMs<state.timeMs);
}
function jumpGap(gap) {
  if (!gap)return;
  const inside = Math.floor(((gap.startMs+gap.endMs)/2)/clock.stepMs)*clock.stepMs;
  seek(inside>=gap.startMs?inside:gap.startMs);
}
function save(filename,blob) {
  const url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function replace(getSource,kind) {
  if(busy || !projection)return;
  stop();busy=true;enableControls();renderCursor();
  notice(kind==="live"?"Collecting two pulse trains on QNX…":"Verifying the clock capture…");
  try {
    const source=await getSource(),result=await createReceiverClock(heart,audit,source);
    if(kind==="live" && result.stdoutSha256===clock.stdoutSha256)throw Error("The guest returned the same acquisition.");
    if (linkedCapture && linkedCapture !== result.stdoutSha256) {
      try {
        sessionStorage.setItem("ecg.receiver-clock.handoff.v1",JSON.stringify(source));
        linkedCapture = result.stdoutSha256;
      } catch { linkedCapture = null; }
      reflectLink();
    }
    present(result,source,kind);notice("");
  }catch(e){notice("Could not load this acquisition. "+e.message);}
  finally {busy=false;enableControls();renderCursor();}
}
el("run").onclick=()=>replace(()=>sweepRequest("/api/display-clock/run",{}),"live");
el("open").onclick=()=>el("file").click();
el("file").onchange=()=>{
  const file=el("file").files[0];el("file").value="";
  if(file)replace(async()=>{
    if(file.size>256*1024)throw Error("Choose a capture smaller than 256 KiB.");
    return JSON.parse(await file.text());
  },"opened");
};
el("save").onclick=()=>save("display-clock.json",new Blob([JSON.stringify(bundle)+"\n"],{type:"application/json"}));
el("csv").onclick=()=>save("receiver-clock-"+state.run+"-beat-"+state.beat+".csv",new Blob([receiverClockCsv(projection)],{type:"text/csv;charset=utf-8"}));
el("trace").onclick=()=>save("receiver-clock.trace.json",new Blob([JSON.stringify(receiverClockTrace(clock))+"\n"],{type:"application/json"}));
el("play").onclick=play;
el("time").oninput=()=>seek(Number(el("time").value));
el("beat").onchange=()=>{stop();state.beat=Number(el("beat").value);selectProjection();reflectLink();};
el("window").onchange=()=>{state.view=el("window").value;drawScope();reflectLink();};
for(const button of el("runs").querySelectorAll("button"))button.onclick=()=>selectRun(button.dataset.run);
el("prev").onclick=()=>{const r=previousReceipt();if(r)seek(r.modelMs);};
el("next").onclick=()=>{const r=inspectReceiverClock(projection,state.timeMs).nextReceipt;if(r)seek(r.modelMs);};
el("closure").onclick=()=>seek(projection.source.gapTimes[0]??Math.ceil(Math.min(projection.source.close75,projection.source.close145)/clock.stepMs)*clock.stepMs);
el("gap").onclick=()=>jumpGap(projection.maxGap);
el("stall").onclick=()=>{selectRun("stall");jumpGap(projection.run.stall);};
function seekChart(event) {
  if (!chartBox || busy)return;
  const {left,right,lo,hi}=chartBox;
  const x=bound(event.clientX-chart.getBoundingClientRect().left,left,right);
  seek(Math.round(lo+(x-left)/(right-left)*(hi-lo)));
}
chart.onpointerdown=event=>{
  if(!projection || busy || event.button!==0)return;
  dragging=true;chart.setPointerCapture(event.pointerId);seekChart(event);
};
chart.onpointermove=event=>{if(dragging)seekChart(event);};
chart.onlostpointercapture=()=>{dragging=false;};
chart.onkeydown=event=>{
  if(!projection || busy)return;
  const step=event.shiftKey?clock.stepMs:1;
  const keys={ArrowLeft:Math.ceil(state.timeMs/step)*step-step,ArrowRight:Math.floor(state.timeMs/step)*step+step,Home:0,End:clock.beatMs};
  if(Object.hasOwn(keys,event.key)){event.preventDefault();seek(keys[event.key]);}
  else if(event.key===" "){event.preventDefault();play();}
};
document.addEventListener("visibilitychange",()=>{if(document.hidden && animation){stop();reflectLink();}});
new ResizeObserver(()=>drawScope()).observe(chart);

async function initialize() {
  const [recording,verification,source,status]=await Promise.all([
    sweepRequest("/api/loadstep/archive"),sweepRequest("/api/refresh/archive"),sweepRequest("/api/display-clock/archive"),
    sweepRequest("/api/display-clock/status").catch(()=>({live_configured:false}))
  ]);
  heart=recording;audit=verification;connected=status.live_configured===true;
  const requested = new URLSearchParams(location.search).getAll("capture");
  let selected = source;
  archiveDigest = source.stdout_sha256;
  if (requested.length) {
    if (requested.length!==1 || !/^[a-f0-9]{64}$/.test(requested[0])) throw Error("Invalid capture identifier.");
    linkedCapture = requested[0];
    if (linkedCapture !== archiveDigest) {
      const cached = sessionStorage.getItem("ecg.receiver-clock.handoff.v1");
      if (!cached || cached.length > 256*1024) throw Error("The requested capture is unavailable in this tab.");
      selected = JSON.parse(cached);
    }
  }
  clock=await createReceiverClock(heart,audit,selected);
  if (linkedCapture && clock.stdoutSha256 !== linkedCapture) throw Error("The saved clock differs from the requested capture.");
  for(const row of clock.beats) {
    const option=document.createElement("option");option.value=row.beat;option.textContent=row.beat;el("beat").append(option);
  }
  try{readLink();}catch(e){notice(e.message+" Showing the stalled receiver at beat 4, 487 ms.");}
  present(clock,selected,clock.stdoutSha256===archiveDigest?"archive":"opened");root.dataset.ready="true";
}
initialize().catch(e=>{
  notice("Could not verify the source acquisitions. "+e.message);
  if (new URLSearchParams(location.search).has("capture")) {
    const link = document.createElement("a"); link.href="/receiver-clock";link.textContent="Open archived receiver clock";
    el("message").append(" ",link);
  }
  el("origin").textContent="Acquisition unavailable";root.dataset.ready="error";
});
