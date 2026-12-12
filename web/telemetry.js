"use strict";
// Observations remain in the monitor's clock domain. Calipers snap to displayed samples.
const telemetry = document.getElementById("bench-preview") ? (() => {
  const node = id => document.getElementById(id);
  const put = (id, value) => { if (node(id).textContent !== value) node(id).textContent = value; };
  let last, frozen = null, calipers = [], lastFrame = -1000, journalKey = "";
  let previewVisible = true;
  new IntersectionObserver(entries => {previewVisible=entries[0].isIntersecting;}).observe(node("bench-preview"));
  const fmt = n => n.toLocaleString("en-US",{maximumFractionDigits:1});
  const runClock = ms => String(Math.floor(ms/60000)).padStart(2,"0")+":"+
    (Math.floor(ms/1000)%60).toString().padStart(2,"0")+"."+Math.floor(ms%1000/100);
  function updateTool() {
    node("freeze").disabled = !last?.packets.length;
    node("freeze").textContent = frozen ? "Resume traces" : "Freeze traces";
    node("freeze").setAttribute("aria-pressed",String(Boolean(frozen)));
    node("clear-calipers").hidden = !calipers.length;
    document.querySelector(".channels").classList.toggle("frozen",Boolean(frozen));
    const messages = ["Click two points on either trace.", "Select the second point.", ""];
    const delta = calipers.length === 2 ? "Δt "+fmt(Math.abs(calipers[1]-calipers[0]))+" ms · Click to measure again." : messages[calipers.length];
    put("caliper-readout",frozen ? "Waveform frozen at +"+(frozen.elapsed_ms/1000).toFixed(2)+" s · "+delta+" Receiver active." :
      "Freeze the traces to place two time calipers.");
  }
  node("freeze").addEventListener("click",()=>{
    frozen = frozen ? null : last;
    calipers=[];updateTool();drawScopes();
  });
  node("clear-calipers").addEventListener("click",()=>{calipers=[];updateTool();drawScopes();});
  for (const id of ["basic-wave","monitor-wave"]) node(id).addEventListener("click",event=>{
    if (!frozen) return;
    const bounds=event.currentTarget.getBoundingClientRect(),ms=frozen.elapsed_ms-4000+(event.clientX-bounds.left)*4000/bounds.width;
    let best=null, dist=Infinity;
    for (const p of frozen.packets) {
      for(let i=0;i<p.samples.length;i++) {
        const t=p.at_ms-(9-i)*4,delta=Math.abs(ms-t);
        if(delta<dist && t>=frozen.elapsed_ms-4000) {dist=delta;best=t;}
      }
    }
    if (dist>18 || best===null) {put("caliper-readout","No delivered sample at that point. Select a point on the waveform.");return;}
    if(calipers.length===2) calipers=[];
    calipers.push(best);updateTool();drawScopes();
  });
  function markCalipers(ctx,x,w,h) {
    if (!frozen) return;
    ctx.save();
    if(calipers.length===2) {
      const [a,b]=calipers.map(x);
      ctx.fillStyle="rgba(255,201,116,.12)";ctx.fillRect(Math.min(a,b),0,Math.abs(a-b),h);
    }
    calipers.forEach((at,i)=>{
      const px=x(at);ctx.strokeStyle="#ffca83";ctx.lineWidth=1;ctx.setLineDash([4,3]);
      ctx.beginPath();ctx.moveTo(px,0);ctx.lineTo(px,h);ctx.stroke();
      ctx.fillStyle="#ffca83";ctx.font="bold 12px Consolas";ctx.fillText(i?"B":"A",Math.min(w-13,px+3),15);
    });
    ctx.restore();
  }
  function chart(id,rows,end,minTop,scaleUnit,nominal,color) {
    const canvas=node(id),w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w || !h) return;
    const dpr=Math.min(devicePixelRatio||1,2);
    if(canvas.width!==Math.round(w*dpr) || canvas.height!==Math.round(h*dpr)){
      canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
    }
    const ctx=canvas.getContext("2d");ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,w,h);
    const limit=Math.max(minTop, ...rows.map(row=>row[1]*1.10));
    const rrZoom = id === "rr-chart" && rows.length > 0;
    const low = rrZoom ? Math.floor((Math.min(...rows.map(row=>row[1]))-8)/10)*10 : 0;
    const max = rrZoom ? Math.ceil((Math.max(...rows.map(row=>row[1]))+8)/10)*10 : Math.ceil(limit/minTop)*minTop;
    const start=end-8000;
    const left=6,right=w-54,top=8,bottom=h-9;
    const x=ms=>left+(ms-start)/8000*(right-left),y=v=>bottom-(bottom-top)*(v-low)/(max-low);
    ctx.font="11px Consolas, monospace";ctx.textAlign="left";
    for(const v of [low,(max+low)/2,max]){
      ctx.strokeStyle="#253841";ctx.lineWidth=.8;ctx.beginPath();ctx.moveTo(left,y(v));ctx.lineTo(right,y(v));ctx.stroke();
      ctx.fillStyle="#a8b7bf";ctx.fillText(fmt(v/scaleUnit)+(scaleUnit===1?" ms":" s"),right+5,y(v)+3);
    }
    if(nominal!==null){ctx.strokeStyle="#728a97";ctx.setLineDash([3,4]);ctx.beginPath();ctx.moveTo(left,y(nominal));ctx.lineTo(right,y(nominal));ctx.stroke();ctx.setLineDash([]);}
    ctx.strokeStyle=color;ctx.lineWidth=1.8;ctx.lineJoin="round";ctx.beginPath();
    let prev=null;
    for(const [ms,v] of rows){if(prev===null || ms-prev>(id==="rr-chart"?1500:100)){ctx.moveTo(x(ms),y(v));ctx.lineTo(x(ms)+2,y(v));}else ctx.lineTo(x(ms),y(v));prev=ms;}
    ctx.stroke();
    if (rrZoom) {
      ctx.fillStyle=color;
      for (const [ms,v] of rows) {ctx.beginPath();ctx.arc(x(ms),y(v),2.2,0,2*Math.PI);ctx.fill();}
    }
  }
  function observe(d) {
    if(last && d.run_id!==last.run_id){frozen=null;calipers=[];}
    last=d;updateTool();
    put("session-id","SESSION "+d.run_id.slice(0,8).toUpperCase());put("session-time",runClock(d.elapsed_ms));
    const end=d.elapsed_ms, intervals=[],ages=[];
    d.packets.forEach((p,i)=>{
      if(p.at_ms<end-8000)return;
      if(i) intervals.push([p.at_ms,p.at_ms-d.packets[i-1].at_ms]);
      ages.push([p.at_ms,p.at_ms-p.original_at_ms]);
    });
    chart("cadence-chart",intervals,end,80,1,40,"#77d8f3");
    chart("age-chart",ages,end,2000,1000,null,"#ffba76");
    const rr=(d.waveform_history||[]).filter(p=>p.at_ms>=end-8000).map(p=>[p.at_ms,p.rr_ms]);
    chart("rr-chart",rr,end,1000,1,null,"#b3a3ff");
    put("rr-now",d.waveform?.rr_ms!=null?fmt(d.waveform.rr_ms)+" ms":"--");
    put("amp-now",d.waveform?.peak_to_peak!=null?fmt(d.waveform.peak_to_peak)+" source units":"--");
    const p=d.packets.at(-1);
    put("rail-seq",p?"#"+p.seq:"--");put("rail-high",d.high_water==null?"--":"#"+d.high_water);
    put("rail-original",p?"+"+(p.original_at_ms/1000).toFixed(3)+" s":"--");
    put("rail-arrival",p?"+"+(p.at_ms/1000).toFixed(3)+" s":"--");
    const events=d.transitions.slice(-5).reverse(), key=d.run_id+":"+events.map(e=>e.at_ms).join();
    if(key!==journalKey){
      journalKey=key;
      const items=events.map(e=>{
        const li=document.createElement("li"),tm=document.createElement("time"),label=document.createElement("strong");
        tm.textContent=runClock(e.at_ms);label.textContent=e.state;li.dataset.state=e.state;li.append(tm,label);return li;
      });
      node("journal").replaceChildren(...items);
    }
    if(previewVisible && performance.now()-lastFrame>=300 && !document.getElementById("station").hidden){
      lastFrame=performance.now();
      node("bench-preview").contentWindow?.postMessage({type:"ecg.observation",observation:{...d,packets:d.packets.slice(-110)}},location.origin);
    }
    const stopped = d.state==="SIGNAL LOST";
    put("cadence-now",stopped?"No arrival":intervals.length?fmt(intervals.at(-1)[1])+" ms":"--");
    put("age-now",stopped?"No arrival":ages.length?fmt(ages.at(-1)[1])+" ms":"--");
    const native=d.platform==="QNX", diag=d.diagnostics;
    put("receiver-summary",d.backend+" · PID "+(d.monitor_pid??"--"));
    put("diag-pid",String(d.monitor_pid??"--"));put("diag-packets",diag?diag.packet_count.toLocaleString():"--");
    put("diag-timer-name",native?"QNX timer pulses":"Host timer wakeups");
    put("diag-ticks",diag?diag.timer_count.toLocaleString():"--");
    put("diag-gap",diag?.max_tick_gap_ns!=null?fmt(diag.max_tick_gap_ns/1e6)+" ms":"--");
    put("diag-path",native?"The guest bridge sends each packet with MsgSend. The monitor receives packets and CLOCK_MONOTONIC timer pulses on the same channel with MsgReceive. MsgReply returns its observations.":
      "The host adapter timestamps receipt and wakes a local timer worker. Both backends run the same compiled freshness policy.");
    put("diag-config","Timer period "+(diag?.timer_period_ms??"--")+" ms · silence timeout "+d.timeout_ms+" ms · receiver clock resolution "+(d.clock_resolution_ns??"--")+" ns");
  }
  return {observe,markCalipers,get frozen(){return frozen;}};
})() : null;

// Play the recorded circulation cine only while the preview is in use.
{
  const card=document.querySelector(".circulation-shortcut");
  const cine=document.getElementById("circulation-preview");
  if(card && cine){
    const motion=matchMedia("(prefers-reduced-motion: reduce)");
    const update=()=>{
      if(!document.hidden && !motion.matches && (card.matches(":hover") || card.matches(":focus-visible")))cine.play().catch(()=>{});
      else cine.pause();
    };
    for(const name of ["pointerenter","pointerleave","focus","blur"])card.addEventListener(name,update);
    motion.addEventListener("change",update);
    document.addEventListener("visibilitychange",update);
  }
}

// Receiver transitions identify events. Display refreshes, the frozen trace
// and the synthetic BPM never decide whether the signal is usable.
function mountSignalAlert(root) {
  root.innerHTML = `
    <div class="signal-card" role="group" aria-labelledby="signal-title" hidden>
      <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
        <path d="M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3Z"/>
        <path d="M12 9v5m0 3v.1"/>
      </svg>
      <div class="signal-message">
        <strong id="signal-title"></strong> <span class="signal-time"></span>
        <p id="signal-detail"></p>
      </div>
      <button type="button" id="signal-ack" aria-describedby="signal-title signal-detail">Acknowledge</button>
    </div>
    <span class="signal-announce" role="alert" aria-atomic="true"></span>
    <span class="signal-announce" role="status" aria-atomic="true"></span>`;

  const card = root.querySelector(".signal-card");
  const title = root.querySelector("#signal-title");
  const detail = root.querySelector("#signal-detail");
  const stamp = root.querySelector(".signal-time");
  const button = root.querySelector("#signal-ack");
  const urgent = root.querySelector('[role="alert"]');
  const update = root.querySelector('[role="status"]');
  const storageKey = "ecg.signal.acknowledged";
  let eventId, acknowledged, previousRun, lastAction;
  // Retain a single acknowledgment when moving between bench and dashboard
  // in this tab. The active receiver state remains visible after acknowledgment.
  try { acknowledged = sessionStorage.getItem(storageKey); } catch {}

  function showAcknowledgment() {
    const done = eventId === acknowledged;
    card.dataset.acknowledged = String(done);
    button.setAttribute("aria-disabled", String(done));
    button.textContent = done ? "Acknowledged" : "Acknowledge";
  }

  button.addEventListener("click", () => {
    if (!eventId || eventId === acknowledged) return;
    acknowledged = eventId;
    try { sessionStorage.setItem(storageKey, eventId); } catch {}
    showAcknowledgment();
    update.textContent = "Acknowledged. The simulation fault is still active.";
  });

  return observation => {
    const state = !observation?.error && observation?.state;
    const lost = state === "SIGNAL LOST";
    if (!lost && state !== "STALE DATA") {
      if (!eventId) return;
      const recovered = state === "LIVE" && previousRun === observation.run_id;
      card.hidden = true;
      eventId = null;
      urgent.textContent = "";
      update.textContent = recovered ? "Fresh simulated ECG packets resumed." : "";
      return;
    }

    const edge = observation.transitions.at(-1);
    const onset = edge?.state === state ? edge.at_ms : null;
    const id = [observation.run_id, state, onset].join("/");
    const finished = ["PASS", "FAIL"].includes(observation.verdict);
    const action = finished ? "Final snapshot. Select Live for a new run."
      : observation.running ? "Plan running. Check Event review."
      : "Select Live to resume fresh data.";
    if (eventId === id && lastAction === action) return;

    const changed = eventId !== id;
    eventId = id;
    previousRun = observation.run_id;
    lastAction = action;
    card.dataset.level = lost ? "urgent" : "warning";
    title.textContent = lost ? "Urgent · Signal lost" : "Warning · Stale data";
    stamp.textContent = "Simulated ECG" + (Number.isFinite(onset) ? " · +" + (onset / 1000).toFixed(3) + " s" : "");
    const reason = lost ? "No packet arrived within " + observation.timeout_ms + " ms."
      : "Acquisition" + (Number.isFinite(edge?.trigger_seq) ? " #" + edge.trigger_seq : "") + " repeated. Current value withheld.";
    detail.textContent = reason + " " + action;
    showAcknowledgment();
    card.hidden = false;
    if (!changed || eventId === acknowledged) return;
    urgent.textContent = "";
    update.textContent = "";
    const message = title.textContent + ". " + stamp.textContent + ". " + detail.textContent;
    if (lost) urgent.textContent = message;
    else update.textContent = message;
  };
}
