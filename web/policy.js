"use strict";
const byId = id => document.getElementById(id);
const nf = new Intl.NumberFormat("en-US", {maximumFractionDigits:3});
const format = value => Number.isFinite(value) ? nf.format(value) : "—";
const formatMs = value => Number.isFinite(value) ? format(value)+" ms" : "—";
const nsPattern = /^\d+$/;
const text = (id,value) => {byId(id).textContent=value;};
let session=null, selected=0, timeout=500, fullView=false;
const palette={
  LIVE:{fill:"#284d42",stroke:"#8fd6af",name:"Live"},
  "STALE DATA":{fill:"#5a452a",stroke:"#f0c68b",name:"Stale data"},
  "SIGNAL LOST":{fill:"#673f3a",stroke:"#ffb1a1",name:"Signal lost"},
  WAITING:{fill:"#33464e",stroke:"#acbdc5",name:"Waiting"}
};
function node(type,content) {
  const el=document.createElement(type);
  if (content!==undefined) el.textContent=content;
  return el;
}
async function json(path) {
  const result=await fetch(path,{cache:"no-store"});
  if (!result.ok) throw new Error("The receiver evidence is unavailable (HTTP "+result.status+").");
  return result.json();
}
function prepare(atlas,trace) {
  if (!atlas.baseline_verified || !trace.complete || trace.overflow || atlas.run_id!==trace.run_id)
    throw new Error("The receiver trace and verified replay atlas must belong to the same complete capture.");
  if (!nsPattern.test(atlas.start_ns) || !nsPattern.test(atlas.end_ns) || !Array.isArray(trace.events) ||
      !Array.isArray(atlas.transitions) || !Array.isArray(atlas.observed) || !Array.isArray(atlas.windows) ||
      !Array.isArray(atlas.ranges) || !atlas.ranges.length)
    throw new Error("The receiver evidence has missing timing data.");
  const origin=BigInt(atlas.start_ns);
  const ms=stamp=>Number(BigInt(stamp)-origin)/1e6;
  const packets=[],ticks=[];
  for (const [index,row] of trace.events.entries()) {
    if (!Array.isArray(row) || !nsPattern.test(row[1])) throw new Error("The trace contains an invalid event timestamp.");
    const item={index,ns:row[1],ms:ms(row[1])};
    if (row[0]==="P") {item.seq=row[2];packets.push(item);}
    else if (row[0]==="T") ticks.push(item);
    else throw new Error("The trace contains an unknown event.");
  }
  if (packets.length!==atlas.packet_count || ticks.length!==atlas.timer_count)
    throw new Error("The receiver event counts differ between the trace and its atlas.");
  const transitions=atlas.transitions.map(t=>({...t,ms:ms(t.at_ns)}));
  const decode=vector=>{
    if (!Array.isArray(vector) || vector.some(i=>!Number.isInteger(i) || !transitions[i]))
      throw new Error("A replay state vector is unavailable.");
    return vector.map(i=>transitions[i]);
  };
  const runs=atlas.ranges.map(r=>({lo:r.min_ms,hi:r.max_ms,states:decode(r.vector)})).sort((a,b)=>a.lo-b.lo);
  const win=atlas.windows.map((w,i)=>{
    const last=packets[w.last_packet_index],next=packets[w.next_packet_index];
    if (!last || !next || last.ns!==w.last_arrival_ns || next.ns!==w.next_arrival_ns || next.index<=last.index)
      throw new Error("A silence window does not match the captured packet arrivals.");
    const finalTick=ticks.findLast(t=>t.index>last.index && t.index<next.index);
    return {...w,last,next,finalTick,firstMs:last.ms,lastMs:next.ms,duration:next.ms-last.ms,
      title:w.label || "Silence "+(i+1)};
  });
  return {atlas,trace,origin,duration:ms(atlas.end_ns),packets,ticks,runs,win,observed:decode(atlas.observed)};
}
function rangeFor(setting) {
  return session.runs.find(r=>setting>=r.lo && setting<=r.hi);
}
function findLoss(states,w) {
  return states.find(t=>t.state==="SIGNAL LOST" && t.event_index>w.last.index && t.event_index<w.next.index);
}
function boundaryFor(w) {
  let lastDetected=null,missed=null;
  for (const r of session.runs) {
    if (findLoss(r.states,w)) lastDetected=r.hi;
  }
  if (lastDetected!==null && lastDetected<session.atlas.max_timeout_ms) {
    const adjacent=rangeFor(lastDetected+1);
    if (adjacent && !findLoss(adjacent.states,w)) missed=lastDetected+1;
  }
  return {detected:lastDetected,missed};
}
function statusAfter(states,event) {
  let found=null;
  for (const t of states) {
    if (t.event_index>event.index) break;
    found=t;
  }
  return found?.state;
}
function selectSetting(value,announce=false) {
  if (!session) return;
  const a=session.atlas;
  const proposed=Math.min(a.max_timeout_ms,Math.max(a.min_timeout_ms,Math.round(value)));
  if (!rangeFor(proposed)) return;
  timeout=proposed;
  byId("timeout-slider").value=String(timeout);
  render();
  if (announce) text("announce","Trial timeout set to "+formatMs(timeout)+". "+byId("scope-description").textContent);
}
function focusWindow(i) {
  if (!session?.win[i]) return;
  selected=i;fullView=false;render();
}
function setScale(full) {if(session){fullView=full;render();}}
function entryList(id,rows) {
  const list=byId(id);list.replaceChildren();
  for (const [label,value] of rows) {
    const row=node("div");row.append(node("dt",label),node("dd",value));list.append(row);
  }
}
function makeWindowButtons() {
  const host=byId("gap-options");host.replaceChildren();
  if (!session.win.length) {host.append(node("p","No bounded silence windows in this recording."));return;}
  for (const [i,w] of session.win.entries()) {
    const button=node("button");button.type="button";button.className="gap-choice";
    const duration=node("span",formatMs(w.duration));duration.className="gap-duration";
    const times=node("small","Packet #"+w.last.seq+" → #"+w.next.seq);
    button.append(node("strong",w.title),duration,times);
    button.addEventListener("click",()=>focusWindow(i));
    host.append(button);
  }
}
function tableRow(label,values) {
  const row=node("tr"),key=node("th",label);
  key.scope="row";row.append(key);
  for(const value of values) {
    const cell=node("td",typeof value==="string" ? value : value.text);
    if (typeof value==="object" && value.tone) cell.className=value.tone;
    if (values.length===1) cell.colSpan=2;
    row.append(cell);
  }
  byId("gap-table").tBodies[0].append(row);
}
function verdict(loss) {
  return loss ? {text:"Detected on timer pulse",tone:"chart-lost"} :
                {text:"Delivery resumed before loss",tone:"chart-ok"};
}
function nsDelay(after,before) {return Number(BigInt(after)-BigInt(before))/1e6;}
function writeWindow(w,trial) {
  const body=byId("gap-table").tBodies[0];body.replaceChildren();
  if (!w) {tableRow("Silence window",["Unavailable"]);return;}
  const {atlas,observed}=session,base=atlas.baseline_timeout_ms;
  const a=findLoss(observed,w),b=findLoss(trial,w);
  tableRow("Result",[verdict(a),verdict(b)]);
  tableRow("Last packet arrival",["#"+w.last.seq+" · "+w.last.ns+" ns"]);
  tableRow("Threshold clock",[base,timeout].map(ms=>String(BigInt(w.last.ns)+BigInt(ms)*1000000n)+" ns"));
  tableRow("First loss pulse",[a,b].map(event=>event ? event.at_ns+" ns" : "—"));
  tableRow("Loss after last packet",[a,b].map(event=>event ? formatMs(nsDelay(event.at_ns,w.last.ns)) : "—"));
  tableRow("Final pulse before next packet",[w.finalTick ? w.finalTick.ns+" ns" : "No pulse in window"]);
  tableRow("Next packet arrival",["#"+w.next.seq+" · "+w.next.ns+" ns"]);
  tableRow("State after next packet",[observed,trial].map(states=>statusAfter(states,w.next) || "Unrecorded"));
}
function writeBoundary(w) {
  const a=byId("edge-detect"),b=byId("edge-miss"), edge=w ? boundaryFor(w) : {detected:null,missed:null};
  a.disabled=edge.detected===null;b.disabled=edge.missed===null;
  a.querySelector("strong").textContent=formatMs(edge.detected);
  b.querySelector("strong").textContent=formatMs(edge.missed);
  a.setAttribute("aria-pressed",String(timeout===edge.detected));b.setAttribute("aria-pressed",String(timeout===edge.missed));
  text("boundary-note",!w ? "No bounded silence window is available." : edge.detected===null ?
    "No timeout in the replay sweep detected loss in this window." : edge.missed===null ?
    "Loss was still detected at the highest tested timeout." : w.finalTick ?
    "The final pulse before packet #"+w.next.seq+" arrived "+nsDelay(w.finalTick.ns,w.last.ns).toFixed(6)+" ms after packet #"+w.last.seq+"." :
    "Compare the two adjacent native replays for "+w.title.toLowerCase()+".");
}
function render() {
  const a=session.atlas,w=session.win[selected],r=rangeFor(timeout);
  if (!r) return;
  text("trial-ms",format(timeout));byId("decrement").disabled=timeout<=a.min_timeout_ms;
  byId("increment").disabled=timeout>=a.max_timeout_ms;byId("use-observed").disabled=timeout===a.baseline_timeout_ms;
  text("selected-gap-label",w ? w.title+" · "+formatMs(w.duration) : "Unavailable");
  byId("focus-gap").disabled=!w;byId("full-run").disabled=false;
  byId("focus-gap").setAttribute("aria-pressed",String(!fullView && !!w));
  byId("full-run").setAttribute("aria-pressed",String(fullView || !w));
  [...byId("gap-options").querySelectorAll("button")].forEach((btn,i)=>btn.setAttribute("aria-pressed",String(i===selected)));
  text("scope-title",fullView || !w ? "Full capture" : w.title+" · gap detail");
  text("scope-description",w ? w.title+". Recorded "+formatMs(a.baseline_timeout_ms)+", "+verdict(findLoss(session.observed,w)).text+
    ". Trial "+formatMs(timeout)+", "+verdict(findLoss(r.states,w)).text+"." : "Full capture. No silence window is available.");
  byId("policy-trace").setAttribute("aria-describedby","scope-description");
  const query=new URLSearchParams({timeout:String(timeout),gap:String(selected)});
  const jump=byId("open-3d");jump.href="/simulation?mode=policy&"+query;jump.hidden=false;
  if (location.search!=="?"+query) history.replaceState(null,"",location.pathname+"?"+query);
  writeWindow(w,r.states);writeBoundary(w);drawTrace();
}
function showBundle(loaded) {
  session=loaded;
  const query=new URLSearchParams(location.search),gapParam=query.get("gap"),trialParam=query.get("timeout");
  selected=gapParam!==null && /^\d+$/.test(gapParam) && session.win[Number(gapParam)] ? Number(gapParam) : 0;
  fullView=!session.win.length;
  const a=session.atlas,slider=byId("timeout-slider"),w=session.win[selected];
  // Start with a tested setting on the other side of the short silence, where available.
  const detected=w ? boundaryFor(w).detected : null;
  let initial=a.baseline_timeout_ms;
  if (w && !findLoss(session.observed,w) && detected!==null)
    initial=Math.max(a.min_timeout_ms,Math.min(detected,Math.round(detected/2/10)*10));
  text("platform",a.backend || a.platform || "Recorded receiver");
  text("run-id","Run "+a.run_id);
  text("observed-ms",formatMs(a.baseline_timeout_ms));text("limit-low",formatMs(a.min_timeout_ms));text("limit-high",formatMs(a.max_timeout_ms));
  slider.min=a.min_timeout_ms;slider.max=a.max_timeout_ms;slider.disabled=false;
  const count=a.max_timeout_ms-a.min_timeout_ms+1;
  entryList("capture-facts",[["Native receiver",a.platform || a.backend || "Unavailable"],["Packet arrivals",format(session.packets.length)],
    ["Timer pulses",format(session.ticks.length)],["Timer period",formatMs(a.timer_period_ms)],
    ["Timeout settings",format(count)],["Recorded baseline",a.baseline_verified ? "Verified" : "Unavailable"]]);
  if (trialParam!==null && /^\d+$/.test(trialParam) && rangeFor(Number(trialParam))) initial=Number(trialParam);
  makeWindowButtons();selectSetting(initial);
  json("/api/policy/target-proof").then(proof=>{
    if (proof?.run_id!==a.run_id) return;
    byId("proof-download").hidden=false;
    if (proof.timeout_settings===count && proof.guest_output_sha256 && proof.guest_output_sha256===proof.host_output_sha256) {
      const row=node("div");row.append(node("dt","QNX / host replay"),node("dd","Transcripts match"));byId("capture-facts").append(row);
    }
  }).catch(()=>{});
}
async function openLab() {
  byId("load-error").hidden=true;byId("policy-lab").setAttribute("aria-busy","true");
  try {
    const [atlas,trace]=await Promise.all([json("/api/policy/atlas"),json("/api/policy/trace")]);
    showBundle(prepare(atlas,trace));
  } catch(error) {
    text("platform","Capture unavailable");text("scope-title","Receiver evidence unavailable");
    text("error-text",error.message || "Could not read the receiver trace.");byId("load-error").hidden=false;
  } finally {byId("policy-lab").setAttribute("aria-busy","false");}
}

function traceExtent(w) {
  if (fullView || !w) return [0,session.duration];
  const pad=Math.max(90,Math.min(220,w.duration*.23));
  return [Math.max(0,w.firstMs-pad),Math.min(session.duration,w.lastMs+pad)];
}
function tickStep(raw) {
  const magnitude=10**Math.floor(Math.log10(raw)),base=raw/magnitude;
  return (base<=1?1:base<=2?2:base<=5?5:10)*magnitude;
}
function drawTrace() {
  if (!session) return;
  const canvas=byId("policy-trace"),box=canvas.getBoundingClientRect();
  const width=box.width,height=box.height;
  if (width<5 || height<5) return;
  const dpr=Math.min(3,window.devicePixelRatio || 1);
  canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
  const ctx=canvas.getContext("2d");if(!ctx)return;
  ctx.setTransform(dpr,0,0,dpr,0,0);
  const w=session.win[selected],r=rangeFor(timeout),[start,end]=traceExtent(w);
  if (!(end>start) || !r) return;
  const compact=width<580,left=compact?80:129,right=width-(compact?10:21);
  const x=ms=>left+(ms-start)/(end-start)*(right-left);
  const top=26,bottom=height-28,work=bottom-top;
  const recordedY=top+.14*work,trialY=top+.405*work,packetY=top+.69*work,tickY=top+.88*work;
  const laneH=Math.min(36,.19*work);
  ctx.fillStyle="#0a1820";ctx.fillRect(0,0,width,height);
  ctx.fillStyle="#0e2029";ctx.fillRect(0,0,left-8,height);
  // Both bands and the two event rasters use this one absolute receiver-time projection.
  ctx.font="10px Consolas,monospace";ctx.textBaseline="middle";
  const step=tickStep((end-start)/Math.max(2,(right-left)/(compact?74:96)));
  for(let time=Math.ceil(start/step)*step;time<=end+step*1e-8;time+=step){
    const px=x(time);ctx.strokeStyle="#29404b";ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(px,top-2);ctx.lineTo(px,bottom+2);ctx.stroke();
    ctx.fillStyle="#9eb5c0";ctx.textAlign="center";
    ctx.fillText((time/1000).toFixed(step<100?2:1)+" s",Math.max(left+17,Math.min(right-15,px)),height-13);
  }
  const windows=session.win.filter(g=>g.lastMs>=start && g.firstMs<=end);
  for(const gap of windows) {
    const x0=Math.max(left,x(gap.firstMs)),x1=Math.min(right,x(gap.lastMs));
    const foreground=gap===w?"#c8b48f":"#647d88";
    ctx.fillStyle=gap===w?"rgba(210,185,138,.063)":"rgba(167,190,200,.045)";
    ctx.fillRect(x0,top-3,x1-x0,bottom-top+5);
    ctx.strokeStyle=foreground;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x0,20);ctx.lineTo(x0,16);ctx.lineTo(x1,16);ctx.lineTo(x1,20);ctx.stroke();
    const label=gap.title+" · "+formatMs(gap.duration);
    ctx.fillStyle=foreground;ctx.textAlign="center";ctx.font="10px Consolas,monospace";
    if (x1-x0>ctx.measureText(label).width+5) ctx.fillText(label,(x0+x1)/2,8);
    for(const px of [x0,x1]) {ctx.setLineDash([2,4]);ctx.beginPath();ctx.moveTo(px,22);ctx.lineTo(px,bottom);ctx.stroke();}
    ctx.setLineDash([]);
  }
  function laneLabel(title,sub,y,color) {
    ctx.textAlign="left";ctx.fillStyle=color;ctx.font="600 "+(compact?11:12)+"px Segoe UI,Arial,sans-serif";
    ctx.fillText(title,compact?6:16,y-5);ctx.fillStyle="#a2b8c2";ctx.font=(compact?9:10)+"px Consolas,monospace";
    ctx.fillText(sub,compact?6:16,y+9);
  }
  function hline(y) {ctx.strokeStyle="#2c414c";ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();}
  function stateLane(states,y) {
    const upper=y-laneH/2;
    hline(upper);hline(upper+laneH);
    for(const [i,state] of states.entries()){
      const begin=state.ms,finish=states[i+1]?.ms ?? session.duration;
      if (finish<start || begin>end)continue;
      const x0=Math.max(left,x(begin)),x1=Math.min(right,x(finish)),sw=x1-x0;
      if(sw<=0)continue;
      const tone=palette[state.state] || palette.WAITING;
      ctx.fillStyle=tone.fill;ctx.fillRect(x0,upper,sw,laneH);ctx.fillStyle=tone.stroke;
      ctx.fillRect(x0,upper,sw,2);ctx.fillRect(x0,upper,1,laneH);
      if(state.state==="SIGNAL LOST") {
        ctx.save();ctx.beginPath();ctx.rect(x0,upper,sw,laneH);ctx.clip();ctx.strokeStyle="rgba(255,191,175,.23)";ctx.lineWidth=.8;
        ctx.beginPath();for(let px=x0-laneH;px<x1;px+=8){ctx.moveTo(px,upper+laneH);ctx.lineTo(px+laneH,upper);}ctx.stroke();ctx.restore();
      }
      ctx.font="600 "+(compact?9:11)+"px Segoe UI,Arial,sans-serif";ctx.fillStyle=tone.stroke;ctx.textAlign="center";
      const label=tone.name.toUpperCase();
      if(sw>ctx.measureText(label).width+11)ctx.fillText(label,(x0+x1)/2,y+1);
    }
  }
  laneLabel("Recorded",formatMs(session.atlas.baseline_timeout_ms),recordedY,"#b7e5cc");
  laneLabel("Policy replay",formatMs(timeout),trialY,"#b0d9ef");
  laneLabel("Packets","arrival",packetY,"#d5e5eb");
  laneLabel("Timer pulses","receiver",tickY,"#b6cdd9");
  stateLane(session.observed,recordedY);stateLane(r.states,trialY);
  function raster(events,y,h,color) {
    hline(y+h/2);
    ctx.strokeStyle=color;ctx.lineWidth=1;ctx.beginPath();let count=0;
    for(const e of events) if (e.ms>=start && e.ms<=end){
      const px=x(e.ms);ctx.moveTo(px,y-h/2);ctx.lineTo(px,y+h/2);count++;
    }
    ctx.stroke();return count;
  }
  const n=raster(session.packets,packetY,15,"#b8e0da"),m=raster(session.ticks,tickY,9,"rgba(155,193,217,.73)");
  if (!fullView && w) {
    for(const event of [w.last,w.next]){
      const px=x(event.ms);ctx.fillStyle="#f2d59f";ctx.beginPath();ctx.moveTo(px,packetY-9);ctx.lineTo(px-3,packetY-13);ctx.lineTo(px+3,packetY-13);ctx.fill();
    }
    if(w.finalTick){
      const px=x(w.finalTick.ms);ctx.fillStyle="#f2d59f";ctx.fillRect(px-1,tickY-6,2,12);
    }
    const loss=findLoss(r.states,w);
    if(loss) {
      const px=x(loss.ms);ctx.fillStyle="#f7aa98";ctx.beginPath();ctx.moveTo(px,trialY+laneH/2+2);
      ctx.lineTo(px-3,trialY+laneH/2+7);ctx.lineTo(px+3,trialY+laneH/2+7);ctx.fill();
    }
  }
  text("trace-range","Receiver time  +"+(start/1000).toFixed(3)+" – +"+(end/1000).toFixed(3)+" s");
  text("trace-count",format(n)+" arrivals · "+format(m)+" pulses in view");
}
byId("retry").addEventListener("click",openLab);
byId("full-run").addEventListener("click",()=>setScale(true));
byId("focus-gap").addEventListener("click",()=>setScale(false));
byId("timeout-slider").addEventListener("input",e=>selectSetting(Number(e.target.value)));
byId("decrement").addEventListener("click",()=>selectSetting(timeout-1,true));
byId("increment").addEventListener("click",()=>selectSetting(timeout+1,true));
byId("use-observed").addEventListener("click",()=>selectSetting(session.atlas.baseline_timeout_ms,true));
byId("edge-detect").addEventListener("click",()=>selectSetting(boundaryFor(session.win[selected]).detected,true));
byId("edge-miss").addEventListener("click",()=>selectSetting(boundaryFor(session.win[selected]).missed,true));
new ResizeObserver(drawTrace).observe(byId("policy-trace"));
openLab();

