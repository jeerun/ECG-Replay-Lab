// Recorded playback only. Receiver observations live on one QNX monotonic clock.
const $ = id => document.getElementById(id);
const put = (id, text) => {if ($(id).textContent !== text) $(id).textContent = text;};
const tone = state => ({"LIVE":"#9bf0cc","STALE DATA":"#ffcc82","SIGNAL LOST":"#ffac99"})[state] || "#b8c8cd";
const nsMillis = 1000000n;
const msText = ms => new Intl.NumberFormat("en-US", {maximumFractionDigits: 1}).format(ms) + " ms";

async function file(name) {
  const response = await fetch("/api/policy/" + name, {cache:"no-store"});
  if (!response.ok) throw Error("The " + name + " capture could not be opened.");
  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return {data: JSON.parse(new TextDecoder().decode(bytes)),
          hash: Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2,"0")).join("")};
}
function latestIndex(rows, ms) {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid].ms <= ms) lo = mid + 1; else hi = mid;
  }
  return lo - 1;
}
function evidence(atlasFile, traceFile, receiptFile) {
  const a = atlasFile.data, t = traceFile.data, r = receiptFile.data;
  if (!a.baseline_verified || !r.ledger_complete || !t.complete || t.overflow ||
      a.run_id !== r.run_id || a.run_id !== t.run_id || a.sources.trace_sha256 !== traceFile.hash ||
      a.sources.receipt_sha256 !== receiptFile.hash || t.receipt_sha256 !== receiptFile.hash)
    throw Error("The native replay atlas, receipt and trace do not match.");
  const origin = BigInt(t.start_ns);
  // Always subtract the two exact guest timestamps before converting a duration.
  const relative = stamp => Number(BigInt(stamp) - origin) / Number(nsMillis);
  const packets = [], ticks = [];
  for (const [index, row] of t.events.entries()) {
    const event = {index, ms: relative(row[1]), ns: row[1]};
    if (row[0] === "T") ticks.push(event);
    else {
      const i = packets.length;
      const samples = r.sample_blocks[r.sample_block_indices[i]];
      if (row[0] !== "P" || !Array.isArray(samples) || samples.length !== 10)
        throw Error("A captured source block is missing.");
      packets.push({...event, seq: row[2], samples, mode: r.ledger[i][1]});
    }
  }
  if (packets.length !== a.packet_count || ticks.length !== a.timer_count ||
      !a.windows.length || r.sample_rate_hz !== 250) throw Error("The capture is incomplete.");
  const transitions = a.transitions.map(e => ({...e, ms: relative(e.at_ns)}));
  const decode = vector => vector.map(i => transitions[i]);
  const ranges = a.ranges.map(range => ({...range, states:decode(range.vector)}));
  const windows = a.windows.map(w => ({...w, before:packets[w.last_packet_index], after:packets[w.next_packet_index]}));
  return {a, t, r, duration:relative(t.end_ns), packets, ticks, base:decode(a.observed), ranges, windows};
}
function lossWithin(states, w) {
  return states.find(event => event.state === "SIGNAL LOST" &&
    event.event_index > w.before.index && event.event_index < w.after.index);
}

function lcd(surface, d, frame, trial) {
  const ctx = surface.ctx, width = 1024, base = d.a.baseline_timeout_ms;
  const state = trial ? frame.trialState : frame.baseState, timeout = trial ? frame.setting : base;
  const tint = trial ? "#a3d5ff" : "#a1ead5", band = trial ? "#133346" : "#133932";
  ctx.fillStyle = "#071b22";ctx.fillRect(0,0,width,576);
  ctx.fillStyle = band;ctx.fillRect(0,0,width,67);
  ctx.textBaseline = "middle";ctx.textAlign = "left";
  ctx.font = "600 35px Segoe UI, Arial";ctx.fillStyle = "#f0f7f6";
  ctx.fillText(trial ? "B   Policy replay" : "A   Recorded QNX",30,34);
  ctx.textAlign = "right";ctx.font = "600 26px Consolas, monospace";ctx.fillStyle = tint;
  ctx.fillText("TIMEOUT   " + timeout + " ms",994,35);
  ctx.textAlign = "left";ctx.font = "bold 71px Segoe UI, Arial";ctx.fillStyle = tone(state);
  ctx.fillText(state,31,126);
  ctx.font = "26px Segoe UI, Arial";ctx.fillStyle = "#bcd3d3";
  ctx.fillText(state === "SIGNAL LOST" ? "Silence detected on receiver pulse" :
               state === "STALE DATA" ? "Repeated acquisition sequence" :
               state === "LIVE" ? "Acquisition advancing" : "Awaiting first delivery",34,190);
  const left = 32, right = 992, top = 228, bottom = 397, windowMs = 1400, start = frame.ms-windowMs;
  const x = ms => left+(ms-start)*(right-left)/windowMs;
  const y = sample => bottom-34-sample*.129;
  ctx.save();ctx.beginPath();ctx.rect(left,top,right-left,bottom-top);ctx.clip();
  ctx.fillStyle = "#0a2229";ctx.fillRect(left,top,right-left,bottom-top);
  const gapStart = x(frame.w.before.ms), gapEnd = x(frame.w.after.ms);
  ctx.fillStyle = "#2c3031";ctx.fillRect(gapStart,top,gapEnd-gapStart,bottom-top);
  ctx.lineWidth = 1;ctx.strokeStyle = "#294148";ctx.beginPath();
  for (let i = Math.ceil(start/100); i*100 <= frame.ms; i++) {ctx.moveTo(x(i*100),top);ctx.lineTo(x(i*100),bottom);}
  for (let sample=-250; sample<=1000; sample+=250) {ctx.moveTo(left,y(sample));ctx.lineTo(right,y(sample));}
  ctx.stroke();ctx.strokeStyle = tint;ctx.lineWidth = 4;ctx.lineJoin = "round";
  ctx.beginPath();
  // A block is displayed when delivered. Its ten recorded samples use the 250 Hz
  // source spacing, right-aligned to its arrival. Silence remains empty.
  let previous = null;
  for (const p of d.packets) {
    if (p.ms > frame.ms) break;
    if (p.ms < start) continue;
    for (let i=0; i<p.samples.length; i++) {
      const px = x(p.ms-(9-i)*4), py = y(p.samples[i]);
      if (i===0 && (!previous || p.ms-previous.ms>56 || p.mode!==previous.mode)) ctx.moveTo(px,py);
      else ctx.lineTo(px,py);
    }
    previous=p;
  }
  ctx.stroke();ctx.restore();
  ctx.fillStyle = "#b6cacd";ctx.font = "23px Consolas, monospace";ctx.textAlign="left";
  ctx.fillText("SILENCE AGE",33,435);ctx.fillStyle = "#f3f9fb";ctx.font = "bold 34px Consolas, monospace";
  ctx.fillText(frame.age == null ? "—" : Math.floor(frame.age)+" ms",211,434);
  ctx.fillStyle="#2b4249";ctx.fillRect(482,427,505,12);
  ctx.fillStyle=tone(state);ctx.fillRect(482,427,505*Math.min(1,(frame.age||0)/timeout),12);
  ctx.fillStyle=band;ctx.fillRect(0,491,width,85);
  ctx.font="27px Consolas, monospace";ctx.fillStyle="#e6f3f3";
  ctx.fillText(frame.packet ? "PACKET   #"+frame.packet.seq : "AWAITING PACKET",32,535);
  ctx.textAlign="right";ctx.fillText("PULSE   "+frame.seenTicks+" / "+d.ticks.length,992,535);
  surface.texture.needsUpdate=true;
}

export async function startPolicyBench(rig, faces) {
  const files = await Promise.all(["atlas","trace","receipt"].map(file));
  const d = evidence(...files), a = d.a, params = new URLSearchParams(location.search);
  let windowIndex = Number(params.get("gap") || 0);
  if (!Number.isInteger(windowIndex) || !d.windows[windowIndex]) windowIndex = 0;
  const requested = Number(params.get("timeout"));
  let setting = params.has("timeout") && Number.isInteger(requested) ? requested : 180;
  setting = Math.max(a.min_timeout_ms, Math.min(a.max_timeout_ms, setting));
  let w, selectedRange, detectLimit, missLimit, clipStart, clipEnd, ms = 0, play = false, animation = null;
  let originWall = 0, originRecording = 0, rate = Number($("gap-speed").value);
  let lastPaint = 0;
  const scrub = $("gap-scrub"), raster = $("pulse-raster");
  d.windows.forEach((win,index) => {
    if (!index) $("gap-select").replaceChildren();
    $("gap-select").add(new Option(win.label+" · "+msText(win.after.ms-win.before.ms),String(index)));
  });
  function stopped() {
    play = false;
    if (animation !== null) cancelAnimationFrame(animation);
    animation = null;
    put("gap-play", ms>=clipEnd ? "↺ Replay" : "▶ Play");
    $("gap-play").setAttribute("aria-pressed","false");
  }
  function frameAt(cursor) {
    const pIndex = latestIndex(d.packets,cursor), seenTicks = latestIndex(d.ticks,cursor)+1;
    const packet = d.packets[pIndex];
    const stage = a.inputs.find(s => cursor >= s.start_ms && cursor < s.end_ms) || a.inputs.at(-1);
    return {ms:cursor,setting,w,packet,seenTicks,age:packet ? cursor-packet.ms : null,stage,
      baseState:d.base[latestIndex(d.base,cursor)]?.state ?? "WAITING",
      trialState:selectedRange.states[latestIndex(selectedRange.states,cursor)]?.state ?? "WAITING"};
  }
  function rasterAt(cursor) {
    const bounds = raster.getBoundingClientRect(), ratio = Math.min(2,window.devicePixelRatio||1);
    if (!bounds.width || !bounds.height) return;
    const cw = Math.round(bounds.width*ratio), ch = Math.round(bounds.height*ratio);
    if (raster.width!==cw || raster.height!==ch) {raster.width=cw;raster.height=ch;}
    const c = raster.getContext("2d");
    const x = time => (time-clipStart)/(clipEnd-clipStart)*bounds.width;
    const W = bounds.width, H = bounds.height;
    c.setTransform(ratio,0,0,ratio,0,0);
    c.fillStyle="#11252d";c.fillRect(0,0,W,H);
    c.fillStyle="#34373a";c.fillRect(x(w.before.ms),0,x(w.after.ms)-x(w.before.ms),H);
    for (const [rows,y,factor,color] of [[d.packets,0,.47,"#8de1bf"],[d.ticks,.54,.43,"#82b8d9"]]) {
      c.fillStyle=color;
      for (const row of rows) {
        if(row.ms<clipStart || row.ms>clipEnd) continue;
        c.fillRect(Math.round(x(row.ms)),H*y,rows===d.packets ? 2 : 1,H*factor);
      }
    }
    c.fillStyle="#f7f6df";c.fillRect(Math.min(W-2,Math.max(0,x(cursor)-1)),0,2,H);
  }
  function paint(cursor) {
    ms = Math.max(clipStart,Math.min(clipEnd,cursor));
    const frame = frameAt(ms);
    const age = frame.age==null ? "—" : msText(Math.floor(frame.age));
    for (const [id,value] of [["observed-status",frame.baseState],["trial-status",frame.trialState]]) {
      put(id,value);$(id).style.color=tone(value);
    }
    put("age-reading",age);
    put("delivery-reading",frame.packet ? "Last packet #"+frame.packet.seq : "Awaiting first packet");
    put("pulse-reading","Pulse "+frame.seenTicks+" / "+d.ticks.length);
    put("input-reading","Stage "+(frame.stage.stage+1)+" · "+frame.stage.mode);
    put("gap-clock","+"+(ms/1000).toFixed(3)+" s");
    scrub.value=String(ms);
    scrub.setAttribute("aria-valuetext", "+"+(ms/1000).toFixed(3)+" seconds. Recorded "+frame.baseState+". Policy "+frame.trialState+".");
    rig?.setMode(frame.stage.mode);
    faces.forEach((face,i)=>lcd(face,d,frame,Boolean(i)));
    rasterAt(ms);
  }
  function onFrame(wall) {
    if (!play) return;
    const at = originRecording+(wall-originWall)*rate;
    if (wall-lastPaint>=40 || at>=clipEnd) {
      paint(at);lastPaint=wall;
      if (at>=clipEnd) {stopped();return;}
    }
    animation=requestAnimationFrame(onFrame);
  }
  function start() {
    if (ms>=clipEnd) paint(clipStart);
    originRecording=ms;originWall=performance.now();play=true;
    put("gap-play","Ⅱ Pause");$("gap-play").setAttribute("aria-pressed","true");
    animation=requestAnimationFrame(onFrame);
  }
  function lastPulse() {
    // Event indices preserve tie order when a tick shares the next packet's clock stamp.
    return d.ticks.findLast(t=>t.index>w.before.index && t.index<w.after.index);
  }
  function anchor() {
    return lossWithin(selectedRange.states,w) || lossWithin(d.base,w) || lastPulse();
  }
  function setPolicy(value,seek=false) {
    setting=value;selectedRange=d.ranges.find(r=>r.min_ms<=setting && setting<=r.max_ms);
    if (!selectedRange) throw Error("This timeout has no native replay.");
    put("observed-limit",a.baseline_timeout_ms+" ms loss timeout");
    put("trial-limit",setting+" ms loss timeout");
    const hit=lossWithin(selectedRange.states,w), baseHit=lossWithin(d.base,w);
    put("seek-pulse",hit ? "Seek trial loss pulse" : baseHit ? "Seek observed loss pulse" : "Seek last gap pulse");
    $("seek-pulse").disabled=!anchor();
    for(const [id,target] of [["threshold-detect",detectLimit],["threshold-miss",missLimit]]) {
      $(id).disabled=target==null;
      $(id).setAttribute("aria-pressed",String(target===setting));
    }
    rig?.setPolicyTimeouts(a.baseline_timeout_ms,setting);
    const q=new URLSearchParams({timeout:String(setting),gap:String(windowIndex)});
    for(const id of ["policy-return","policy-details"]) $(id).href="/policy?"+q;
    const navPolicy=document.querySelector('nav a[href^="/policy"]');
    if(navPolicy) navPolicy.href="/policy?"+q;
    history.replaceState(null,"","/simulation?mode=policy&"+q);
    if(seek) {stopped();paint(anchor()?.ms ?? w.before.ms);}
    else paint(ms);
  }
  function selectWindow(index) {
    windowIndex=index;w=d.windows[index];
    const pad=Math.max(230,Math.min(380,(w.after.ms-w.before.ms)*.4));
    clipStart=Math.max(0,w.before.ms-pad);clipEnd=Math.min(d.duration,w.after.ms+pad);
    scrub.min=String(clipStart);scrub.max=String(clipEnd);
    detectLimit=null;missLimit=null;
    for(const r of d.ranges) if(lossWithin(r.states,w)) detectLimit=r.max_ms;
    if(detectLimit!==null && detectLimit<a.max_timeout_ms) missLimit=detectLimit+1;
    put("threshold-detect",detectLimit===null ? "No detection" : "Last detecting · "+detectLimit+" ms");
    put("threshold-miss",missLimit===null ? "No miss" : "First missing · "+missLimit+" ms");
    $("gap-select").value=String(index);
    setPolicy(setting,true);
  }
  $("gap-play").addEventListener("click",()=>play ? stopped() : start());
  $("gap-speed").addEventListener("change",()=>{
    const restart=play;stopped();rate=Number($("gap-speed").value);if(restart)start();
  });
  $("gap-select").addEventListener("change",()=>selectWindow(Number($("gap-select").value)));
  $("seek-pulse").addEventListener("click",()=>{
    stopped();const point=anchor();if(point)paint(point.ms);
    put("policy-announce","At receiver pulse. "+$("observed-status").textContent+" recorded. "+$("trial-status").textContent+" in replay.");
  });
  for(const [id,boundary] of [["threshold-detect",()=>detectLimit],["threshold-miss",()=>missLimit]]) {
    $(id).addEventListener("click",()=>{
      const at=lossWithin(d.ranges.find(r=>r.min_ms<=detectLimit && detectLimit<=r.max_ms)?.states || [],w);
      stopped();setPolicy(boundary());if(at)paint(at.ms);
      put("policy-announce","Trial timeout "+setting+" milliseconds. "+$("trial-status").textContent+".");
    });
  }
  scrub.addEventListener("input",()=>{stopped();paint(Number(scrub.value));});
  $("pulse-raster").addEventListener("pointerdown",e=>{
    const bounds=raster.getBoundingClientRect();
    stopped();paint(clipStart+(e.clientX-bounds.left)/bounds.width*(clipEnd-clipStart));
  });
  new ResizeObserver(()=>rasterAt(ms)).observe(raster);
  document.addEventListener("visibilitychange",()=>{if(document.hidden && play)stopped();});
  for(const id of ["gap-play","gap-speed","gap-select","gap-scrub"]) $(id).disabled=false;
  put("backend",a.backend+" · recorded");
  put("policy-provenance",d.packets.length+" packets · "+d.ticks.length+" captured timer pulses · 250 Hz synthetic ECG");
  selectWindow(windowIndex);
}
