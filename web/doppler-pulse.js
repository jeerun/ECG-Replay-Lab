import {analyzePair} from "/doppler-pulse-core.js";

const el = name => document.getElementById("pulse-" + name);
const highColor = "#8de5cb", lowColor = "#edb572", grid = "#344850", secondary = "#b1c6c5";
const tau = 2 * Math.PI;
const intervalControl = el("index"), strip = el("beat");
const tapButtons = [...document.querySelectorAll("[data-tap]")];
const number = (x, digits = 0) => Math.abs(x) < .5 * 10 ** -digits ? (0).toFixed(digits) : x.toFixed(digits).replace("-", "−");
const signed = (x, digits = 0) => (x >= .5 * 10 ** -digits ? "+" : "") + number(x, digits);
let analysis, selected = 0, tap = 4, rest = 0, plotArea, bookmarkTimer;

function surface(canvas) {
  const width = canvas.clientWidth, height = canvas.clientHeight;
  if (!width || !height) return null;
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(width * scale), h = Math.round(height * scale);
  if (canvas.width !== w || canvas.height !== h) {canvas.width = w; canvas.height = h;}
  const ctx = canvas.getContext("2d");
  ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  return {ctx, width, height};
}

function line(ctx, a, b, stroke, weight = 1, dash = []) {
  ctx.strokeStyle = stroke; ctx.lineWidth = weight; ctx.setLineDash(dash);
  ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke(); ctx.setLineDash([]);
}
function dot(ctx, p, radius, fill) {
  ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(...p, radius, 0, tau); ctx.fill();
}
function ring(ctx, p, radius, stroke, weight = 1) {
  ctx.strokeStyle = stroke; ctx.lineWidth = weight;
  ctx.beginPath(); ctx.arc(...p, radius, 0, tau); ctx.stroke();
}
function label(ctx, value, x, y, color = secondary, align = "center", size = 11, bold = false) {
  ctx.font = (bold ? "600 " : "") + size + "px Consolas, monospace";
  ctx.textBaseline = "middle"; ctx.textAlign = align; ctx.fillStyle = color; ctx.fillText(value, x, y);
}

function drawDial(ctx, center, radius, samples, steps, activeStep, color, fast) {
  const [cx, cy] = center;
  const at = (r, angle) => [cx + r * Math.cos(angle), cy - r * Math.sin(angle)];
  const actual = ([i, q]) => [cx + i * radius / 32768, cy - q * radius / 32768];
  const theta = ([i, q]) => Math.atan2(q, i);
  const title = fast ? "8 kHz" : "2 kHz";
  label(ctx, title, cx, 16, color, "center", 13, true);
  ring(ctx, center, radius, grid);
  line(ctx, [cx-radius-4,cy], [cx+radius+4,cy], grid);
  line(ctx, [cx,cy-radius-4], [cx,cy+radius+4], grid);
  label(ctx, "I", cx+radius+7, cy+9, secondary, "center", 9);
  label(ctx, "Q", cx+9, cy-radius-4, secondary, "center", 9);
  for (let i = 0; i < 24; i++) {
    const angle = i * tau / 24;
    line(ctx, at(radius - (i % 3 === 0 ? 4 : 2),angle), at(radius,angle), grid);
  }
  // Positions on the outer trace use the raw I and Q amplitudes. Nested arcs
  // show phase only; a separate radius keeps each signed increment visible.
  const start = actual(samples[0]);
  for (const pair of samples) dot(ctx, actual(pair), 2.5, "#79918e");
  line(ctx, center, start, "#acbaba", 1.2, [3,4]);
  ring(ctx, start, 4.2, "#e2e9de", 1.1);
  const end = activeStep === null ? null : actual(samples[activeStep]);
  if (end) {
    line(ctx, center, end, color, 1.6);
    dot(ctx, end, 2.6, color);
  }
  for (let i = 0; i < steps.length; i++) {
    const from = theta(samples[i]), delta = steps[i], to = from + delta;
    const r = radius * (fast ? .27 + i * .17 : .65);
    const reached = activeStep !== null && i < activeStep;
    ctx.globalAlpha = reached ? 1 : .42;
    ctx.strokeStyle = color; ctx.lineWidth = reached ? 2.4 : 1.4;
    ctx.beginPath(); ctx.arc(cx, cy, r, -from, -to, delta > 0); ctx.stroke();
    if (Math.abs(delta) * r > 14) {
      const angle = from + .58 * delta;
      const prev = at(r, angle-Math.sign(delta)*5/r);
      const tip = at(r,angle), dx = (tip[0]-prev[0])*.45, dy = (tip[1]-prev[1])*.45;
      line(ctx, [prev[0]-dy,prev[1]+dx], tip, color, 1.6);
      line(ctx, [prev[0]+dy,prev[1]-dx], tip, color, 1.6);
    }
    // Identify the sample reached after each phase step on its own lane.
    const endpoint = at(r,to);
    dot(ctx, endpoint, radius < 62 ? 5.4 : 6.5, reached ? color : "#345250");
    label(ctx, fast ? String(i+1) : "E", endpoint[0], endpoint[1]+.5, reached ? "#0e2829" : "#eff6ef", "center", radius < 62 ? 8 : 10, true);
    ctx.globalAlpha = 1;
  }
  dot(ctx, center, 2, "#c5d3ce");
  const caption = fast ? "Sample "+tap+" / 4" : tap !== 0 && tap !== 4 ? "No sample at this time"  : tap === 0 ? "Start · 0 µs" : "End · 500 µs";
  label(ctx, caption, cx, cy+radius+18, secondary, "center", radius < 62 ? 9 : 10);
}

function phasors(row) {
  const s = surface(el("phasors"));
  if (!s) return;
  const {ctx,width,height} = s;
  const radius = Math.min((width/2-27)/2, (height-64)/2);
  const cy = (height+1)/2;
  line(ctx, [width/2,25], [width/2,height-18], "#273b41", 1);
  drawDial(ctx, [width*.25,cy], radius, row.highSamples, row.highSteps, tap, highColor, true);
  drawDial(ctx, [width*.75,cy], radius, row.lowSamples, [row.lowStep], tap === 0 ? 0 : tap === 4 ? 1 : null, lowColor, false);
  el("phasors").setAttribute("aria-label", "Sample "+tap+" at "+tap*125+" microseconds. High-rate I and Q "+row.highSamples[tap].join(", ")+". "+
    (tap === 0 || tap === 4 ? "Slow acquisition measures the same endpoint." : "The slow acquisition has no pulse here."));
}

function phasePlot(row) {
  const s = surface(el("phase"));
  if (!s) return;
  const {ctx,width,height} = s;
  const compact = width < 420;
  const left = compact ? 32 : 44, right = width-(compact ? 46 : 60), top = 28, bottom = height-27;
  const x = i => left + (right-left)*i/4;
  const y = turns => top + (2.08-turns)/2.66*(bottom-top);
  const high = [0];
  for (const radians of row.highSteps) high.push(high.at(-1)+radians/tau);
  const low = row.lowStep/tau;
  label(ctx,"turns",left,12,secondary,"left",10);
  for (const t of [-.5,0,.5,1,1.5,2]) {
    line(ctx, [left,y(t)], [right,y(t)], t === 0 ? "#627579" : grid, t === 0 ? 1 : .6);
    label(ctx, number(t,1),left-5,y(t),secondary,"right",10);
  }
  for (let i=0; i<5; i++) {
    line(ctx, [x(i),top], [x(i),bottom], grid, .6);
    label(ctx, String(i*125),x(i),bottom+14,secondary,"center",10);
  }
  label(ctx, "µs",right+21,bottom+14,secondary,"left",10);
  for (let i=1;i<5;i++) line(ctx,[x(i-1),y(high[i-1])],[x(i),y(high[i])],highColor,2.5);
  // Only endpoints exist at the slow rate. The dashed connector represents
  // the endpoint estimate; intermediate slow-rate samples are absent.
  line(ctx,[x(0),y(0)],[x(4),y(low)],lowColor,1.8,[5,5]);
  for (let i=0;i<5;i++) {
    dot(ctx,[x(i),y(high[i])],3.5,highColor);
    if (i===tap) ring(ctx,[x(i),y(high[i])],6.7,"#f2f5e9",1.1);
  }
  for (const [i,value] of [[0,0],[4,low]]) {
    ring(ctx,[x(i),y(value)],4.7,lowColor,1.8);
  }
  if (row.turns) {
    const bx=right+9, y0=y(low), y1=y(high[4]);
    line(ctx,[bx,y0],[bx,y1],"#c5d0c8",1);
    line(ctx,[bx-4,y0],[bx,y0],"#c5d0c8",1); line(ctx,[bx-4,y1],[bx,y1],"#c5d0c8",1);
    label(ctx,signed(row.turns),bx+4,(y0+y1)/2,"#e7eee1","left",12,true);
  }
  el("phase").setAttribute("aria-label","High-rate cumulative phase "+number(high[4],3)+" turns; slow endpoint estimate "+
    number(low,3)+" turns. Difference "+row.turns+" whole turns.");
}
function beatPlot() {
  if (!analysis) return;
  const s = surface(strip);
  if (!s) return;
  const {ctx,width,height} = s;
  const left=32,right=width-22,top=8,bottom=height-23, n=analysis.rows.length;
  plotArea={left,right};
  const x=i=>left+i/n*(right-left);
  const y=t=>bottom-(bottom-top)*t/2;
  for(const t of [0,1,2]){
    line(ctx,[left,y(t)],[right,y(t)],"#bdccc5",.7);
    label(ctx,String(t),left-8,y(t),"#49625e","right",9);
  }
  ctx.beginPath();ctx.moveTo(x(0), y(0));
  let previous=0;
  for(const row of analysis.rows){
    if(row.turns !== previous){
      ctx.lineTo(x(row.index), y(previous));ctx.lineTo(x(row.index),y(row.turns));
      previous=row.turns;
    }
  }
  ctx.lineTo(right,y(previous));ctx.lineTo(right,y(0));ctx.closePath();ctx.fillStyle="#b6d3c2";ctx.fill();
  ctx.lineWidth=1.4;ctx.strokeStyle="#4c796c";ctx.stroke();
  const times=width < 440 ? [0,200,400,600,840] : [0,100,200,300,400,500,600,700,840];
  for(const time of times) label(ctx,String(time)+(time===840 ? " ms" : ""),x(time*2),bottom+13,"#49625e","center",9);
  const at=x(selected+.5),value=y(analysis.rows[selected].turns);
  line(ctx,[at,top-3],[at,bottom+3],"#a14e23",1.4);
  dot(ctx,[at,value],3.5,"#a14e23");
}
function updateTap() {
  const row=analysis.rows[selected];
  tapButtons.forEach((b,i)=>b.setAttribute("aria-pressed",String(tap===i)));
  el("tap-time").textContent=tap*125+" µs";
  for(const [i,tr] of [...el("samples").tBodies[0].rows].entries()) tr.dataset.current=String(tap===i);
  phasors(row);phasePlot(row);
}
function samples(row) {
  const body=el("samples").tBodies[0];body.replaceChildren();
  for(let i=0;i<5;i++){
    const tr=body.insertRow(), slow=i===0 ? row.lowSamples[0] : i===4 ? row.lowSamples[1] : ["—","—"];
    for(const value of [i*125+" µs",...row.highSamples[i],...slow]) tr.insertCell().textContent=value;
  }
}
function receipts(low,high,source) {
  el("source-type").textContent=({recorded:"Bundled pair",file:"Imported pair",live:"Live pair"})[source] || "Verified pair";
  const table=el("receipts").tBodies[0];table.replaceChildren();
  for(const c of [high,low]){
    const r=c.receipt,tr=table.insertRow();
    for(const value of [c.prf_hz/1000+" kHz",r.caller_pid,r.worker_pid,number(r.roundtrip_ns/1e6,3)+" ms",c.iq_count.toLocaleString("en-US")]) tr.insertCell().textContent=value;
  }
  const dl=el("digests");dl.replaceChildren();
  for(const [name,hash] of [["Source beat SHA-256",high.source_waveform_sha256],["QNX executable SHA-256",high.receipt.guest_elf_sha256],
    ["8 kHz I/Q SHA-256",high.receipt.iq_sha256],["2 kHz I/Q SHA-256",low.receipt.iq_sha256]]){
    const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=name;dd.textContent=hash;dl.append(dt,dd);
  }
}
function seek(index) {
  if(!analysis || !Number.isFinite(index)) return;
  selected=Math.min(analysis.rows.length-1, Math.max(0,Math.round(index)));
  const row=analysis.rows[selected], n=analysis.rows.length;
  el("study").dataset.index=String(selected);
  el("time").textContent=number(row.startMs,1)+"–"+number(row.endMs,1)+" ms";
  el("number").textContent="Interval "+(selected+1).toLocaleString("en-US")+" / "+n.toLocaleString("en-US");
  el("high-hz").textContent=signed(row.highHz,1)+" Hz";el("low-hz").textContent=signed(row.lowHz,1)+" Hz";
  el("high-velocity").textContent=signed(row.highVelocity,3)+" m/s";el("low-velocity").textContent=signed(row.lowVelocity,3)+" m/s";
  el("turns").textContent=String(row.turns);
  el("turns").parentElement.dataset.fold=String(row.turns!==0);
  el("prev").disabled=selected===0;el("next").disabled=selected===n-1;
  intervalControl.value=selected;strip.setAttribute("aria-valuenow",selected);
  const text="Interval "+(selected+1)+" of "+n+", "+el("time").textContent+", missed turns "+row.turns;
  intervalControl.setAttribute("aria-valuetext",text);strip.setAttribute("aria-valuetext",text);
  samples(row);updateTap();beatPlot();
  clearTimeout(bookmarkTimer);
  bookmarkTimer=setTimeout(()=>{
    const url=new URL(location.href);
    if(url.searchParams.get("pulse")!==String(selected)){
      url.searchParams.set("pulse",String(selected));
      history.replaceState(null,"",url);
    }
  },160);
  document.dispatchEvent(new CustomEvent("pulse:cursor",{detail:{index:selected}}));
}
const incoming = new URLSearchParams(location.search).get("pulse");
const linkedIndex = incoming !== null && /^\d+$/.test(incoming) ? Number(incoming) : null;
document.addEventListener("pulse:case",event=>{
  const {low,high,source,index,analysis:supplied}=event.detail;
  try {
    const next=supplied ?? analyzePair(low,high);
    const initialIndex=Number.isInteger(index) && index>=0 && index<next.rows.length ? index
      : analysis ? selected : Number.isInteger(linkedIndex) && linkedIndex<next.rows.length ? linkedIndex : next.peak;
    analysis=next;rest=analysis.rows.findIndex(r=>r.highHz===0 && r.lowHz===0);
    intervalControl.max=analysis.rows.length-1;strip.setAttribute("aria-valuemax",String(analysis.rows.length-1));
    intervalControl.disabled=false;el("rest").disabled=rest<0;el("first").disabled=analysis.firstFold<0;el("peak").disabled=false;
    const folded=analysis.rows.filter(r=>r.turns!==0).length;
    el("counts").textContent=folded.toLocaleString("en-US")+" / "+analysis.rows.length.toLocaleString("en-US")+" intervals folded";
    receipts(low,high,source);el("view-error").hidden=true;el("inspection").hidden=false;el("study").dataset.state="ready";
    seek(initialIndex);
  } catch(error) {
    el("view-error").textContent="Pulse inspection unavailable. "+error.message;
    el("view-error").hidden=false;
  }
});
intervalControl.addEventListener("input",()=>seek(intervalControl.valueAsNumber));
el("prev").addEventListener("click",()=>seek(selected-1));
el("next").addEventListener("click",()=>seek(selected+1));
el("first").addEventListener("click",()=>seek(analysis.firstFold));
el("peak").addEventListener("click",()=>seek(analysis.peak));
el("rest").addEventListener("click",()=>seek(rest));
tapButtons.forEach((b,i)=>b.addEventListener("click",()=>{tap=i;updateTap();}));
strip.addEventListener("keydown",event=>{
  if(!analysis)return;
  const delta=event.shiftKey?10:1;
  const target={ArrowLeft:selected-delta,ArrowRight:selected+delta,ArrowDown:selected-delta,ArrowUp:selected+delta,Home:0,End:analysis.rows.length-1}[event.key];
  if(target!==undefined){event.preventDefault();seek(target);}
});
function pick(event){
  if(!plotArea || !analysis)return;
  const px=event.clientX-strip.getBoundingClientRect().left;
  seek(Math.floor((px-plotArea.left)/(plotArea.right-plotArea.left)*analysis.rows.length));
}
strip.addEventListener("pointerdown",event=>{strip.setPointerCapture(event.pointerId);pick(event);});
strip.addEventListener("pointermove",event=>{if(strip.hasPointerCapture(event.pointerId))pick(event);});
new ResizeObserver(()=>{if(analysis){phasors(analysis.rows[selected]);phasePlot(analysis.rows[selected]);beatPlot();}})
  .observe(el("inspection"));
