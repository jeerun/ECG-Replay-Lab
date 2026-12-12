// BEGIN ECG CADENCE COMPARISON
"use strict";

// A and B are normalized recorder views. Every subtraction below is between
// two adjacent rows from ONE receiver. Absolute timestamps never cross runs.
function compareCadenceRuns(a, b = null) {
  const modes = {LIVE: "Live", REPLAY: "Replay", DISCONNECT: "Disconnect"};
  const numericStage = value => Number.isInteger(value) && value >= 0 && value < 16;
  const isActive = mode => mode === "LIVE" || mode === "REPLAY";
  const ms = ns => Number(ns / 1_000_000n) + Number(ns % 1_000_000n) / 1e6;
  function timestamp(value) {
    if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,19})$/.test(value)) return null;
    const ns = BigInt(value);
    return ns <= 18_446_744_073_709_551_615n ? ns : null;
  }

  function summarize(run) {
    const stages = new Map();
    if (!run) return stages;
    const complete = run.ledger_complete === true;
    const allowance = Number.isFinite(run.timing_allowance_ms) && run.timing_allowance_ms >= 0 ?
      run.timing_allowance_ms : null;
    function getStage(stage) {
      if (!stages.has(stage)) stages.set(stage, {
        stage, modes: new Set(), packetCount: 0, gaps: [], occurrences: 0,
        outOfOrder: false, invalidClock: false, checks: []
      });
      return stages.get(stage);
    }
    // A packetless stage can have a recorded check. Its mode is unknown.
    for (const c of run.checks || []) {
      const m = /^Stage (\d+) (.+)$/.exec(c.check);
      if (!m) continue;
      const stage = Number(m[1]) - 1;
      if (!numericStage(stage)) continue;
      const s = getStage(stage);
      if (m[2] === "received data at the planned cadence") s.checks.push(c.passed);
    }
    for (const cadence of run.cadence || []) {
      if (numericStage(cadence.stage)) getStage(cadence.stage);
    }

    let previous = null, highestStage = -1;
    for (const [index, packet] of (run.packets || []).entries()) {
      if (!numericStage(packet.stage)) {
        previous = null;
        continue;
      }
      const s = getStage(packet.stage);
      if (!previous || previous.stage !== s.stage) {
        s.occurrences++;
        if (s.stage < highestStage) {
          s.outOfOrder = true;
          getStage(highestStage).outOfOrder = true;
        }
        highestStage = Math.max(highestStage, s.stage);
      }
      s.packetCount++;
      s.modes.add(packet.mode);
      const now = timestamp(packet.arrival_ns);
      if (now === null) s.invalidClock = true;
      if (complete && previous && previous.stage === s.stage && previous.mode === packet.mode &&
          isActive(packet.mode) && now !== null && previous.ns !== null) {
        if (now < previous.ns) s.invalidClock = true;
        else {
          const ns = now - previous.ns;
          s.gaps.push({
            ordinal: s.gaps.length + 1, gapNs: ns.toString(), ms: ms(ns),
            beforeIndex: previous.index, afterIndex: index,
            beforeSeq: previous.seq, afterSeq: packet.seq,
            beforeNs: previous.ns.toString(), afterNs: packet.arrival_ns
          });
        }
      }
      previous = {index, stage: s.stage, mode: packet.mode, seq: packet.seq, ns: now};
    }

    const summaries = new Map();
    for (const s of stages.values()) {
      const mode = s.modes.size === 1 ? [...s.modes][0] : null;
      let reason = "";
      if (!s.packetCount) reason = "No packets observed in this stage.";
      else if (!complete) reason = "Partial ledger. Consecutive deliveries cannot be verified.";
      else if (!isActive(mode)) reason = "The stage has mixed or unsupported input modes.";
      else if (s.occurrences !== 1 || s.outOfOrder) reason = "The stage repeats or occurs out of order.";
      else if (s.invalidClock) reason = "Exact ordered receiver timestamps are unavailable.";
      else if (!s.gaps.length) reason = "At least two packets are needed for an interval.";
      const gaps = reason ? [] : s.gaps;
      const count = gaps.length;
      let sum = 0n, maximum = -1n, longest = null, p95Ms = null;
      const ordered = [];
      for (const gap of gaps) {
        const n = BigInt(gap.gapNs);
        ordered.push(n);
        sum += n;
        if (n > maximum) {
          maximum = n;
          longest = gap;
        }
      }
      if (count) {
        ordered.sort((x, y) => x === y ? 0 : x < y ? -1 : 1);
        p95Ms = ms(ordered[Math.ceil(0.95 * count) - 1]);
      }
      const check = s.checks.length === 1 && typeof s.checks[0] === "boolean" ?
        (s.checks[0] ? "PASS" : "FAIL") : null;
      let meanPolicy = null, maxPolicy = null;
      if (check !== null && count) {
        const n = BigInt(count);
        meanPolicy = sum >= n * 34_000_000n && sum <= n * 46_000_000n ? "PASS" : "FAIL";
        if (allowance !== null && Number.isSafeInteger(Math.floor(allowance * 1e6))) {
          maxPolicy = maximum <= BigInt(Math.floor(allowance * 1e6)) ? "PASS" : "FAIL";
        }
      }
      summaries.set(s.stage, {
        stage: s.stage, mode, packetCount: s.packetCount, count,
        meanMs: count ? ms(sum) / count : null, p95Ms, maxMs: longest?.ms ?? null,
        gaps, longest, check, meanPolicy, maxPolicy, allowanceMs: allowance, complete, reason
      });
    }
    return summaries;
  }

  const left = summarize(a), right = summarize(b);
  const ids = [...new Set([...left.keys(), ...right.keys()])].sort((x, y) => x - y);
  const stages = ids.map(stage => {
    const A = left.get(stage) ?? null, B = right.get(stage) ?? null;
    const mode = A && B ? A.mode === B.mode ? A.mode : null : (A ?? B).mode;
    const label = "Stage " + (stage + 1) + (modes[mode] ? " · " + modes[mode] : "");
    let reason = "";
    if (!b) reason = "Select a second recording to compare.";
    else if (a?.run_id && a.run_id === b.run_id) reason = "Both snapshots belong to the same run.";
    else if (!A || !B) reason = "Stage is missing from one recording.";
    else if (A.reason || B.reason) reason = A.reason || B.reason;
    else if (A.mode !== B.mode) reason = "The two stages use different input modes.";
    const comparable = !reason;
    const delta = comparable ? {
      count: B.count - A.count, meanMs: B.meanMs - A.meanMs,
      p95Ms: B.p95Ms - A.p95Ms, maxMs: B.maxMs - A.maxMs
    } : null;
    return {key: "stage:" + stage, stage, mode, label, comparable, reason, a: A, b: B, delta};
  });
  return {stages, reason: stages.length ? "" : "No numbered scenario stages were recorded."};
}
// END ECG CADENCE COMPARISON

// BEGIN ECG STAGE EVIDENCE
function stageComparisonEvidence(subject, reference, stageNumber) {
  const comparison = compareCadenceRuns(subject, reference);
  const stage = comparison.stages.find(entry => entry.stage === stageNumber);
  if (!stage) throw new Error("Select a recorded stage to export.");

  function intervalEvidence(gap) {
    if (!gap) return null;
    return {
      ordinal: gap.ordinal,
      from_packet_index: gap.beforeIndex, to_packet_index: gap.afterIndex,
      from_seq: gap.beforeSeq, to_seq: gap.afterSeq,
      from_ns: gap.beforeNs, to_ns: gap.afterNs,
      gap_ns: gap.gapNs
    };
  }
  function runEvidence(recording, side) {
    const summary = side ? {
      mode: side.mode, coverage_note: side.reason || null,
      packet_count: side.packetCount, interval_count: side.count,
      summary_ms: { mean: side.meanMs, p95: side.p95Ms, max: side.maxMs },
      recorded_cadence_check: side.check,
      mean_acceptance_band_ms: side.check == null ? null : [34, 46],
      longest_interval_limit_ms: side.check == null ? null : side.allowanceMs,
      longest: intervalEvidence(side.longest),
      intervals: side.gaps.map(intervalEvidence)
    } : null;
    return {
      run_id: recording.run_id, backend: recording.backend,
      recorded_verdict: recording.verdict, ledger_complete: recording.ledger_complete,
      clock_resolution_ns: recording.clock_resolution_ns ?? null,
      stage_evidence: summary
    };
  }
  return {
    schema: "ecg-replay-lab/cadence-comparison/v1",
    stage_number: stageNumber === null ? null : stageNumber + 1,
    comparable: stage.comparable, reason: stage.reason || null,
    method: {
      interval: "Adjacent retained deliveries within the same stage and source mode",
      alignment: "Within-stage interval ordinal", packet_indices: "Zero-based in each recording",
      clock: "Receiver monotonic nanoseconds, local to each run", p95: "Nearest rank"
    },
    subject: runEvidence(subject, stage.a), reference: runEvidence(reference, stage.b),
    delta_reference_minus_subject_ms: stage.delta ? {
      mean: stage.delta.meanMs, p95: stage.delta.p95Ms, max: stage.delta.maxMs
    } : null
  };
}

function exportStageComparison(subject, reference, stageNumber) {
  const evidence = stageComparisonEvidence(subject, reference, stageNumber);
  const content = new Blob([JSON.stringify(evidence, null, 2), "\n"], {type: "application/json"});
  const url = URL.createObjectURL(content);
  const link = document.createElement("a");
  link.href = url;
  link.download = "ecg-cadence-stage-" + (evidence.stage_number ?? "manual") + ".json";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// END ECG STAGE EVIDENCE

const $ = id => document.getElementById(id);
const display = (id, value) => {
  if ($(id).textContent !== value) $(id).textContent = value;
};
const finite = Number.isFinite;
const integer = (x, length) => Number.isInteger(x) && x >= 0 && x < length;
const fmt = (x, digits = 2) => finite(x) ? x.toLocaleString("en-US", {maximumFractionDigits: digits}) : "Unavailable";
const msValue = (x, digits = 3) => finite(x) ? fmt(x,digits)+" ms" : "Unavailable";
const stamp = x => finite(x) ? "+" + (x / 1000).toFixed(3) + " s" : "Unavailable";
const seq = x => x == null ? "Unknown" : "#" + x;
const MAX_BYTES = 4 * 1024 * 1024;
const WAVE_MS = 4000;
const COLORS = {LIVE:"#82d5aa", "STALE DATA":"#eab278", "SIGNAL LOST":"#ed998b", WAITING:"#8b9fa9"};
let model = null, cursor = 0, selectedPacket = -1, selectedEvent = -1;
let request = null, lastSource = "pass", animation = 0, playing = false, lastTick = 0;
let dragging = false, lastPair = "", lastRender = 0;
let representatives = new Map(), markers = [], otherLane = false;
let sampleLimit = 1000, firstWaveMs = null;
let compareView=new URLSearchParams(location.search).get("view")==="compare";
let subjectSnapshot=null, referenceSnapshot=null, subjectPoint=null, drillSide=null;
let referenceManual=false, referenceRequest=null, referencePending="";
let comparison=null, stageKey=null, selectedStage=null;

function tone(state) {
  return ({LIVE:"fresh", PASS:"fresh", "STALE DATA":"repeat", "SIGNAL LOST":"fault", FAIL:"fault"})[state] || "";
}
function tag(id, name, color) {
  display(id, name);
  $(id).dataset.tone = color;
}
function info(message) {
  display("notice", message);
  $("notice").hidden = !message;
}
function element(tagName, value, className) {
  const node = document.createElement(tagName);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}
function latestAt(rows, ms) {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid].at_ms <= ms) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
function firstAt(rows, ms) {
  let lo = 0, hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (rows[mid].at_ms < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
function interval(ms) {
  if (!finite(ms)) return "Unavailable";
  if (ms === 0) return "Same tick";
  const quantum = model.clock_resolution_ns / 1e6;
  if (quantum > 0 && ms < quantum) return "< " + fmt(quantum, 6) + " ms";
  if (ms < .001) return "< 0.001 ms";
  return fmt(ms, 3) + " ms";
}
function exactGap(newer, older) {
  if (typeof newer !== "string" || typeof older !== "string") return null;
  try { return Number(BigInt(newer) - BigInt(older)) / 1e6; }
  catch { return null; }
}
function lastArrivalThrough(event) {
  if (typeof event.at_ns!=="string") return latestAt(model.packets,event.at_ms);
  const ns=BigInt(event.at_ns);
  let lo=0, hi=model.packets.length;
  while(lo<hi) {
    const mid=(lo+hi)>>>1;
    if(BigInt(model.packets[mid].arrival_ns)<=ns) lo=mid+1;
    else hi=mid;
  }
  return lo-1;
}
function samplesAt(index) {
  const p = model.packets[index];
  if (!p) return null;
  if (Number.isInteger(p.block_index)) return model.sample_blocks?.[p.block_index] || null;
  return representatives.get(index) || null;
}
function chooseCursor(ms, packet = -1, event = -1) {
  if (!model) return;
  cursor = Math.min(model.duration_ms, Math.max(0, ms));
  selectedPacket = packet;
  selectedEvent = event;
  renderCursor();
}
function selectEvent(index) {
  stop();
  const t = model.transitions[index];
  chooseCursor(t.at_ms, integer(t.packet_index,model.packets.length) ? t.packet_index : -1, index);
}
function selectPacket(index) {
  if (!integer(index,model.packets.length)) return;
  stop();
  chooseCursor(model.packets[index].at_ms, index);
}
function firstReplay() {
  if (!model) return;
  const event = model.first_replay_transition_index, packet = model.first_replay_index;
  if (integer(event,model.transitions.length)) selectEvent(event);
  else if (integer(packet,model.packets.length)) selectPacket(packet);
}
function stepPacket(direction) {
  if (!model) return;
  let index = selectedPacket;
  if (index < 0) index = direction > 0 ? latestAt(model.packets,cursor) : firstAt(model.packets,cursor);
  selectPacket(index + direction);
}
function stop() {
  if (animation) cancelAnimationFrame(animation);
  animation = 0; playing = false;
  display("play","Play");
  $("play").setAttribute("aria-pressed","false");
}
function togglePlay() {
  if (!model || model.duration_ms <= 0) return;
  if (playing) { stop(); return; }
  if (cursor >= model.duration_ms) chooseCursor(0);
  playing = true;
  display("play","Pause");
  $("play").setAttribute("aria-pressed","true");
  lastTick = performance.now(); lastRender = lastTick;
  function advance(now) {
    if (!playing) return;
    cursor = Math.min(model.duration_ms,cursor + (now - lastTick) * Number($("speed").value));
    lastTick = now; selectedEvent = -1; selectedPacket = -1;
    if (now - lastRender >= 32 || cursor >= model.duration_ms) {
      renderCursor(); lastRender = now;
    }
    if (cursor >= model.duration_ms) stop();
    else animation = requestAnimationFrame(advance);
  }
  animation = requestAnimationFrame(advance);
}
function canvasContext(id) {
  const canvas = $(id), w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return null;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const width = Math.round(w*dpr), height = Math.round(h*dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width; canvas.height = height;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,w,h);
  return {ctx,w,h};
}
function niceStep(requested) {
  if (!(requested > 0)) return 1000;
  const base = 10 ** Math.floor(Math.log10(requested));
  return ([1,2,5,10].find(n => base*n >= requested) || 10) * base;
}
function drawLanes() {
  const surface = canvasContext("lanes");
  if (!surface || !model) return;
  const {ctx,w,h} = surface, length = Math.max(model.duration_ms, 1);
  const x = ms => ms*w/length;
  const step = niceStep(length / Math.max(2,Math.floor(w/90)));
  const rowHeight = 24, start = 15;
  ctx.font = "10px Consolas, monospace";
  ctx.lineWidth = 1;
  for (let t=0; t<=length; t+=step) {
    const px = x(t);
    ctx.strokeStyle = "#30414b";
    ctx.beginPath(); ctx.moveTo(px+.5,8); ctx.lineTo(px+.5,h-18); ctx.stroke();
    ctx.fillStyle="#9bb1bf";
    const label = fmt(t/1000, 3) + " s";
    ctx.fillText(label,Math.max(1,Math.min(w-ctx.measureText(label).width-1,px+2)),h-4);
  }
  for (let r=0; r<(otherLane ? 4 : 3); r++) {
    ctx.strokeStyle="#283b46"; ctx.beginPath();
    ctx.moveTo(0,start+(r+1)*rowHeight-.5);ctx.lineTo(w,start+(r+1)*rowHeight-.5);ctx.stroke();
  }
  const events = model.transitions;
  for (let i=0; i<events.length; i++) {
    const t=events[i], end=i+1<events.length ? events[i+1].at_ms : model.duration_ms;
    const px=x(t.at_ms), lengthPx=Math.max(1,x(end)-px);
    ctx.fillStyle=COLORS[t.state] || "#8d9eaa";
    ctx.globalAlpha=.22;ctx.fillRect(px,start+3,lengthPx,rowHeight-6);
    ctx.globalAlpha=1;ctx.fillRect(px,start+3,2,rowHeight-6);
    if (lengthPx > ctx.measureText(t.state).width+10) ctx.fillText(t.state,px+6,start+16);
  }
  for (const packet of model.packets) {
    const row = packet.identity === "original" ? 1 : packet.identity === "repeat" ? 2 : 3;
    ctx.fillStyle = row === 1 ? "#85e0b4" : row === 2 ? "#f2b474" : "#f09b90";
    ctx.fillRect(Math.min(w-1,x(packet.at_ms)),start+row*rowHeight+5,1.4,14);
  }
}
function drawWave() {
  const surface=canvasContext("wave-strip");
  if (!model || !surface) return;
  const {ctx,w,h}=surface, start=cursor-WAVE_MS;
  const x=t => (t-start)*w/WAVE_MS;
  const y=v => h/2 - v*h*.44/sampleLimit;
  ctx.lineWidth=.75; ctx.strokeStyle="#1c383c";
  ctx.beginPath();
  for (let t=Math.ceil(start/200)*200;t<=cursor;t+=200) {ctx.moveTo(x(t),0);ctx.lineTo(x(t),h);}
  for (let k=1;k<6;k++) {ctx.moveTo(0,h*k/6);ctx.lineTo(w,h*k/6);}
  ctx.stroke();
  display("wave-start", start < 0 ? (start/1000).toFixed(2)+" s" : stamp(start));
  display("wave-end",stamp(cursor));
  const available=model.waveform_available && model.sample_rate_hz>0;
  display("wave-legend",available ? fmt(model.sample_rate_hz)+" Hz · packet end aligned to arrival" : "Packet ledger");
  if (!available) {
    display("wave-hint","This receipt has no continuous sample blocks. Packet timing and hashes are available.");
    $("wave-hint").hidden=false;return;
  }
  const period=1000/model.sample_rate_hz;
  let lastArrival=null, plotted=false;
  const rows=model.packets;
  // Include the next packet only after it has arrived. No trace is extrapolated into silence.
  for (let i=firstAt(rows,start);i<rows.length && rows[i].at_ms<=cursor;i++) {
    const p=rows[i], block=samplesAt(i);
    if (!block?.length) {lastArrival=null;continue;}
    const gap=lastArrival===null || p.at_ms-lastArrival>1.7*block.length*period;
    ctx.strokeStyle=p.identity==="repeat" ? "#f5bd7a" : p.identity==="original" ? "#9be8bc" : "#efa496";
    ctx.lineWidth=1.65;ctx.lineJoin="round";ctx.beginPath();
    if (!gap && i>0) {
      const previous=samplesAt(i-1);
      if (previous) ctx.moveTo(x(lastArrival),y(previous[previous.length-1]));
    }
    for (let j=0;j<block.length;j++) {
      const px=x(p.at_ms-(block.length-1-j)*period),py=y(block[j]);
      if (j===0 && gap) ctx.moveTo(px,py); else ctx.lineTo(px,py);
    }
    ctx.stroke();lastArrival=p.at_ms;plotted=true;
  }
  const hint=plotted ? "" : firstWaveMs!==null && cursor<firstWaveMs ? "Waiting for the first recorded packet." : "No recorded samples in this window.";
  display("wave-hint",hint);$("wave-hint").hidden=!hint;
}
function row(table, label, a, b, cls = "") {
  const tr=table.insertRow();
  const head=element("th",label);head.scope="row";tr.append(head);
  tr.append(element("td",a,cls),element("td",b,cls));
  return tr;
}
function compare(index, eventIndex, timer, byEvent) {
  const key=[index,eventIndex,timer,byEvent].join("/");
  if (key===lastPair) return;
  lastPair=key;
  const table=$("pair-table"), body=table.tBodies[0];
  body.replaceChildren();
  const cols=table.tHead.rows[0].cells;
  cols[1].textContent=timer ? "Last packet" : "Original delivery";
  cols[2].textContent=timer ? "Timer observation" : "Selected delivery";
  if (timer) {
    const event=model.transitions[eventIndex], pred=lastArrivalThrough(event);
    const packet=pred>=0 ? model.packets[pred] : null;
    tag("pair-title","Independent timer","fault");
    const gap=packet ? exactGap(event.at_ns,packet.arrival_ns) : null;
    display("pair-note",gap!==null ? "The receiver entered SIGNAL LOST "+fmt(gap,3)+" ms after this arrival."+ (finite(model.timeout_ms) ? " Configured timeout "+msValue(model.timeout_ms)+"." : " Configured timeout unavailable.") : "The receiver reported silence. The preceding arrival is unavailable in this ledger.");
    row(body,"Event","Packet arrival","SIGNAL LOST");
    row(body,"Run time",stamp(packet?.at_ms),stamp(event.at_ms));
    row(body,"Receiver clock (ns)",packet?.arrival_ns || "Unavailable",event.at_ns);
    row(body,"Acquisition",seq(packet?.seq),"No packet");
    return;
  }
  if (index<0) {
    tag("pair-title","Awaiting delivery","");
    display("pair-note","No packet has arrived at the selected recording time.");return;
  }
  const p=model.packets[index], identity=p.identity, origIndex=identity==="original" ? index : p.original_index;
  const orig=integer(origIndex,model.packets.length) ? model.packets[origIndex] : null;
  const repeated=identity==="repeat" && !!orig;
  const badge=({original:"Original acquisition",repeat:"Verified replay",unmatched:"Original unavailable",conflict:"Identity conflict"})[identity] || "Unverified";
  tag("pair-title",badge,identity==="original"?"fresh":repeated?"repeat":"fault");
  const delta=repeated ? exactGap(p.arrival_ns,orig.arrival_ns) : null;
  let note=identity==="original" ? "This packet is the first recorded delivery of its acquisition." : identity==="conflict"
    ? "This acquisition identity conflicts with the recorded payload evidence." : "The ledger does not establish a matching original packet.";
  if (repeated) note="The acquisition sequence and payload hash match. Redelivery occurred "+(delta!==null ? fmt(delta,3)+" ms later." : "at a later receiver timestamp.");
  if (byEvent) note+=" Linked to the observed receiver transition.";
  if (index===model.first_replay_index && !integer(model.first_replay_transition_index,model.transitions.length)) note+=" A STALE DATA transition linked to this packet is unavailable.";
  display("pair-note",note);
  const acquisition=row(body,"Acquisition",seq(orig?.seq),seq(p.seq),repeated?"match-cell":"");
  if (repeated && origIndex!==index) {
    const jump=element("button","Go to original","original-jump");
    jump.type="button";
    jump.setAttribute("aria-label","Go to original acquisition "+seq(orig.seq));
    jump.addEventListener("click",()=>selectPacket(origIndex));
    acquisition.cells[1].append(" ",jump);
  }
  row(body,"Run time",stamp(orig?.at_ms),stamp(p.at_ms));
  row(body,"Arrival clock (ns)",orig?.arrival_ns || "Unavailable",p.arrival_ns);
  row(body,"High-water before",seq(orig?.high_water_before),seq(p.high_water_before));
  row(body,"Payload hash",orig?.hash || "Unavailable",p.hash || "Unavailable",repeated?"match-cell":"");
  const originalBlock=orig ? samplesAt(origIndex) : null, block=samplesAt(index);
  row(body,"Sample values",originalBlock ? originalBlock.join(", ") : "Unavailable",block ? block.join(", ") : "Unavailable","payload-cell");
}
function renderCursor() {
  if (!model) return;
  const eventIndex=selectedEvent>=0 ? selectedEvent : latestAt(model.transitions,cursor);
  const event=model.transitions[eventIndex];
  const index=selectedPacket>=0 ? selectedPacket : latestAt(model.packets,cursor);
  const state=event?.state || (model.ledger_complete ? "WAITING" : "Unobserved");
  display("clock-now",stamp(cursor));tag("observed-state",state,tone(state));
  const slider=$("scrub");
  slider.setAttribute("aria-valuenow",String(Number(cursor.toFixed(3))));
  slider.setAttribute("aria-valuetext",stamp(cursor)+", "+state);
  $("cursor-line").style.left=(model.duration_ms>0 ? cursor/model.duration_ms*100 : 0)+"%";
  if (eventIndex!==activeMarker) {
    markers[activeMarker]?.setAttribute("aria-pressed","false");
    markers[eventIndex]?.setAttribute("aria-pressed","true");
    activeMarker=eventIndex;
  }
  const timer=event?.state==="SIGNAL LOST" && event.packet_index==null && selectedPacket<0;
  compare(index,eventIndex,timer,selectedEvent>=0);
  drawWave();
  const previous=selectedPacket>=0 ? selectedPacket-1 : firstAt(model.packets,cursor)-1;
  const next=selectedPacket>=0 ? selectedPacket+1 : latestAt(model.packets,cursor)+1;
  $("prev-packet").disabled=previous<0;
  $("next-packet").disabled=next>=model.packets.length;
}


function cadenceFailure(check) {
  const match=/^Stage (\d+) received data at the planned cadence/.exec(check);
  if (!match) return "";
  const row=model.cadence.find(c=>c.stage===Number(match[1])-1);
  if (!row) return "";
  const problems=[];
  if (finite(row.mean_ms) && (row.mean_ms<34 || row.mean_ms>46)) problems.push("mean "+fmt(row.mean_ms,3)+" ms outside 34–46 ms");
  if (finite(model.timing_allowance_ms) && finite(row.max_ms) && row.max_ms>model.timing_allowance_ms) {
    problems.push("maximum "+fmt(row.max_ms,3)+" ms exceeded "+fmt(model.timing_allowance_ms)+" ms");
  }
  return problems.length ? "Stage "+match[1]+", "+row.intervals+" intervals: "+problems.join(" and ")+".":"";
}
function renderOverview() {
  const packets=model.packets, events=model.transitions;
  const counts=model.checks.filter(c=>c.passed).length;
  display("record-meta",model.backend+"   /   Run "+model.run_id);
  display("backend-name",model.backend);
  display("clock-end",finite(model.duration_ms) ? fmt(model.duration_ms/1000,3)+" s" : "Unavailable");
  $("clock-end").title=model.duration_basis || "Recorded duration";
  display("packet-count",fmt(packets.length,0));
  display("coverage",model.ledger_complete ? "Complete" : "Partial ledger");
  display("check-score",model.checks.length ? counts+" of "+model.checks.length+" passed" : "Unassessed");
  tag("verdict",model.verdict,tone(model.verdict));
  const failed=$("failed-checks"), checks=$("check-list");
  failed.replaceChildren();checks.replaceChildren();failed.hidden=true;
  for (const check of model.checks) {
    const li=element("li");li.dataset.fail=String(!check.passed);
    li.append(element("b",check.passed ? "PASS" : "FAIL"),document.createTextNode(check.check));
    checks.append(li);
    if (!check.passed) {
      if (failed.hidden) {failed.hidden=false;failed.append(element("strong","Failed checks"));}
      failed.append(element("p",cadenceFailure(check.check) || check.check));
    }
  }
  if (!model.checks.length) checks.append(element("li","No checks were recorded."));
  for (const [id,key] of [["replay-latency","replay_ms"],["loss-latency","loss_ms"],["recovery-latency","recovery_ms"]]) {
    display(id,interval(model.metrics?.[key]));
  }
  const quantum=model.clock_resolution_ns;
  display("timing-note","Silence timeout "+msValue(model.timeout_ms)+(finite(quantum) ? " · Clock resolution "+fmt(quantum/1e6,6)+" ms" : ""));
  const receiver=model.receiver || {};
  display("rx-pid",receiver.monitor_pid==null ? "—" : String(receiver.monitor_pid));
  display("rx-arch",receiver.arch || "—");
  display("rx-packets",receiver.packet_count==null ? "—" : String(receiver.packet_count));
  display("rx-timer-label",receiver.platform==="QNX" ? "QNX timer pulses" : receiver.platform ? "Timer ticks" : "Timer events");
  display("rx-ticks",receiver.timer_count==null ? "—" : String(receiver.timer_count));
  display("rx-period",receiver.timer_period_ms==null ? "—" : fmt(receiver.timer_period_ms,3)+" ms");
  display("rx-gap",receiver.max_tick_gap_ns==null ? "—" : fmt(Number(receiver.max_tick_gap_ns)/1e6,3)+" ms");
  const cadenceBody=$("cadence-body");
  cadenceBody.replaceChildren();
  for (const c of model.cadence) {
    const tr=cadenceBody.insertRow();
    for (const value of [Number.isInteger(c.stage) ? String(c.stage+1) : "—",fmt(c.intervals,0),msValue(c.mean_ms,2),msValue(c.max_ms,2)]) tr.append(element("td",value));
  }
  display("cadence-note",model.cadence.length ? "Measured between consecutive arrivals within each stage." : "No within-stage cadence summary was recorded.");
  const bar=$("markers");
  const newButtons=events.map((event,i)=>{
    const button=element("button",event.state);
    button.type="button";button.dataset.eventIndex=String(i);button.dataset.tone=tone(event.state);
    const time=element("time",stamp(event.at_ms));button.append(time);
    button.title="Jump to "+event.state+" at "+stamp(event.at_ms);
    button.addEventListener("click",()=>selectEvent(i));return button;
  });
  bar.replaceChildren(...newButtons);markers=newButtons;activeMarker=-1;
  otherLane=packets.some(p=>p.identity!=="repeat" && p.identity!=="original");
  $("other-label").hidden=!otherLane;
  document.querySelector(".lane-wrap").style.setProperty("--rows",String(otherLane?4:3));
  $("scrub").setAttribute("aria-valuemax",String(model.duration_ms || 0));
  $("play").disabled=model.duration_ms<=0;
  $("speed").disabled=model.duration_ms<=0;
  $("first-replay").disabled=!integer(model.first_replay_index,packets.length);
}
function normalize(value) {
  const valid=value && typeof value.run_id==="string" && typeof value.backend==="string" &&
    typeof value.verdict==="string" && (value.duration_ms==null || (finite(value.duration_ms) && value.duration_ms>=0)) &&
    (value.timeout_ms==null || finite(value.timeout_ms)) && Array.isArray(value.packets) && Array.isArray(value.transitions) &&
    Array.isArray(value.cadence) && Array.isArray(value.checks);
  if (!valid) throw new Error("The server returned an incomplete recording.");
  return value;
}
function chooseSource(source) {
  lastSource=source.key;
  const select=$("receipt-source");
  const old=select.querySelector("option[value=external]");
  if (old) old.remove();
  if (source.key==="external") {
    const option=element("option", source.label);
    option.value="external";select.append(option);
  }
  select.value=source.key;
}
function ready(data,source,inspection=false) {
  if (!inspection) {subjectSnapshot={data,source};subjectPoint=null;drillSide=null;}
  model=data;
  lastPair="";
  representatives=new Map();
  for (const entry of model.representative_samples || []) {
    if (Array.isArray(entry.samples)) representatives.set(entry.packet_index,entry.samples);
  }
  sampleLimit=1;firstWaveMs=null;
  if (model.waveform_available) {
    for (const block of model.sample_blocks || []) for (const v of block) sampleLimit=Math.max(sampleLimit,Math.abs(v));
    firstWaveMs=model.packets.find(p=>Number.isInteger(p.block_index))?.at_ms ?? null;
  }
  chooseSource(source);
  updateRoute(source.query);modeChrome();
  renderOverview();drawLanes();
  if (integer(model.first_replay_index,model.packets.length)) firstReplay();
  else if (model.transitions.length) selectEvent(0);
  else chooseCursor(model.packets[0]?.at_ms || 0);
  info(model.ledger_complete ? "" : "Partial ledger. Some original deliveries may be outside this recording.");
  if(compareView && !inspection) refreshComparison();
}
async function fetchRecord(path,source,body) {
  stop();
  if (request) request.abort();
  const controller=new AbortController();request=controller;
  updateEvidenceControls();
  $("record-shell").setAttribute("aria-busy","true");
  const options={cache:"no-store",signal:controller.signal};
  if (body!==undefined) {
    options.method="POST";options.headers={"Content-Type":"application/json"};options.body=body;
  }
  try {
    const response=await fetch(path,options);
    let result;
    try { result=await response.json(); }
    catch { throw new Error("The recording service returned an unreadable response."); }
    if (!response.ok) throw new Error(receiptError(result.error || "Could not open the recording.",body));
    if (controller===request) ready(normalize(result),source);
  } catch (error) {
    if (controller!==request || error.name==="AbortError") return;
    const select=$("receipt-source");
    if (model) select.value=lastSource;else {select.selectedIndex=-1;display("record-meta","Recording unavailable");}
    info(error.message);
  } finally {
    if (controller===request) {
      request=null;$("record-shell").setAttribute("aria-busy","false");
      if(compareView) renderStage();
    }
  }
}
function demo(key) {
  if (key==="current") return fetchRecord("/api/recorder/current",{key,query:"?current=1"});
  return fetchRecord("/api/recorder/demo/"+key,{key,query:key==="fail"?"?demo=fail":""});
}
function loadRequested() {
  const params=new URLSearchParams(location.search), run=params.get("run");
  if (run!==null) {
    const id=run.toLowerCase();
    if (!/^(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.test(id)) {
      $("receipt-source").selectedIndex=-1;$("record-shell").setAttribute("aria-busy","false");
      display("record-meta","Saved recording unavailable");info("The saved run ID is invalid.");return;
    }
    const normalized=id.replaceAll("-","");
    fetchRecord("/api/recorder/saved/"+normalized,{key:"external",label:"Saved run · "+normalized.slice(0,8),query:"?run="+normalized});
  } else if (params.get("current")==="1") demo("current");
  else demo(params.get("demo")==="fail" ? "fail" : "pass");
}
function scrub(event) {
  if (!model) return;
  const rect=$("scrub").getBoundingClientRect();
  const fraction=Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width));
  const ms=fraction*model.duration_ms;
  const row=Math.floor((event.clientY-rect.top-15)/24);
  const identity=row===1 ? "original" : row===2 ? "repeat" : null;
  if (identity) {
    const right=firstAt(model.packets,ms);
    const candidates=[right-1,right].filter(i=>integer(i,model.packets.length) && model.packets[i].identity===identity);
    candidates.sort((a,b)=>Math.abs(model.packets[a].at_ms-ms)-Math.abs(model.packets[b].at_ms-ms));
    const nearest=candidates[0];
    if (nearest!==undefined && Math.abs(model.packets[nearest].at_ms-ms)<=model.duration_ms*5/rect.width) {
      selectPacket(nearest);return;
    }
  }
  chooseCursor(ms);
}
$("scrub").addEventListener("pointerdown",event=>{
  if (!model || event.button!==0) return;
  stop();dragging=true;$("scrub").focus({preventScroll:true});
  $("scrub").setPointerCapture(event.pointerId);scrub(event);
});
$("scrub").addEventListener("pointermove",event=>{if(dragging) scrub(event);});
$("scrub").addEventListener("lostpointercapture",()=>{dragging=false;});
$("scrub").addEventListener("pointerup",()=>{dragging=false;});
$("scrub").addEventListener("pointercancel",()=>{dragging=false;});
$("play").addEventListener("click",togglePlay);
$("prev-packet").addEventListener("click",()=>stepPacket(-1));
$("next-packet").addEventListener("click",()=>stepPacket(1));
$("first-replay").addEventListener("click",firstReplay);
document.addEventListener("keydown",event=>{
  if (!model || compareView || event.ctrlKey || event.altKey || event.metaKey ||
      event.target.closest("input,select,textarea,button,a,summary,[contenteditable]")) return;
  switch (event.key) {
    case " ":togglePlay();break;
    case "ArrowLeft":if(event.shiftKey){stop();chooseCursor(cursor-1000);}else stepPacket(-1);break;
    case "ArrowRight":if(event.shiftKey){stop();chooseCursor(cursor+1000);}else stepPacket(1);break;
    case "Home":stop();chooseCursor(0);break;
    case "End":stop();chooseCursor(model.duration_ms);break;
    case "r":case "R":firstReplay();break;
    default:return;
  }
  event.preventDefault();
});
document.addEventListener("visibilitychange",()=>{if(document.hidden) stop();});
$("receipt-source").addEventListener("change",event=>{
  const key=event.target.value;
  if (key==="pass" || key==="fail" || key==="current") demo(key);
});
$("receipt-file").addEventListener("change",event=>{
  const input=event.target,file=input.files[0];input.value="";
  if (!file) return;
  if (!file.size || file.size>MAX_BYTES) {info("Choose a nonempty evidence JSON file no larger than 4 MiB.");return;}
  // Send the original bytes. JSON.parse would round 64-bit acquisition clocks before validation.
  fetchRecord("/api/recorder/inspect",{key:"external",label:"Imported · "+file.name,query:""},file);
});
new ResizeObserver(()=>{if(model){drawLanes();drawWave();}}).observe($("record-shell"));
let activeMarker=-1;

function updateRoute(query) {
  const params=new URLSearchParams(query===undefined ? location.search : query);
  if (compareView) params.set("view","compare"); else params.delete("view");
  const search=params.toString();
  history.replaceState(null,"",location.pathname+(search ? "?"+search : ""));
}
function modeChrome() {
  $("record-shell").hidden=compareView;
  $("compare-panel").hidden=!compareView;
  $("mode-packets").setAttribute("aria-pressed",String(!compareView));
  $("mode-compare").setAttribute("aria-pressed",String(compareView));
  $("return-compare").hidden=compareView || !drillSide;
  display("primary-source-label",compareView ? "Subject A" : "Recording");
}
function changeView(compare) {
  stop();
  if (compare && !compareView && !drillSide && model) {
    subjectPoint={cursor,packet:selectedPacket,event:selectedEvent};
  }
  compareView=compare;modeChrome();
  if (compare && drillSide && subjectSnapshot) {
    drillSide=null;
    ready(subjectSnapshot.data,subjectSnapshot.source,true);
    if (subjectPoint) chooseCursor(subjectPoint.cursor,subjectPoint.packet,subjectPoint.event);
  } else updateRoute();
  modeChrome();
  if (compare) refreshComparison();
  else if (model) {drawLanes();drawWave();}
}
function receiptError(message,body) {
  if (body!==undefined && /format[_ ]version.*integer between 1 and 1/i.test(message)) return "Choose an ECG evidence export with format_version 1.";
  return message;
}
function referenceError(message) {
  display("compare-error",message || "");
  $("compare-error").hidden=!message;
}
function labelSnapshot(snapshot) {
  const key=snapshot.source.key;
  const name=snapshot.source.label || ({pass:"Passed receipt",fail:"Failed receipt",current:"Session snapshot"})[key] || "Imported receipt";
  return name+" · "+snapshot.data.backend;
}
function setReferencePicker() {
  const select=$("reference-source");
  select.querySelector("option[value=external]")?.remove();
  if (!referenceSnapshot) return;
  const s=referenceSnapshot.source;
  if (s.key==="external") {
    const opt=element("option",s.label);opt.value="external";select.append(opt);
  }
  select.value=s.key;
}
async function openReference(path,source,body) {
  if (referenceRequest) referenceRequest.abort();
  const active=new AbortController();
  referenceRequest=active;referencePending=source.key;
  updateEvidenceControls();
  referenceError("");
  const options={cache:"no-store",signal:active.signal};
  if (body!==undefined) {
    options.method="POST";options.headers={"Content-Type":"application/json"};options.body=body;
  }
  try {
    const reply=await fetch(path,options);
    const data=await reply.json();
    if (!reply.ok) throw new Error(receiptError(data.error || "Could not open the reference recording.",body));
    if (referenceRequest!==active) return;
    referenceSnapshot={data:normalize(data),source};
    setReferencePicker();
  } catch (error) {
    if (referenceRequest!==active || error.name==="AbortError") return;
    setReferencePicker();referenceError(error.message);
  } finally {
    if (referenceRequest===active) {
      referenceRequest=null;referencePending="";
      if (compareView) renderComparison();
    }
  }
}
function bundledReference(key) {
  return openReference("/api/recorder/demo/"+key,{key,query:key==="fail"?"?demo=fail":""});
}
function refreshComparison() {
  if (!subjectSnapshot) return;
  const wanted=subjectSnapshot.source.key==="fail" ? "pass" : "fail";
  if (!referenceManual && referenceSnapshot?.source.key!==wanted && referencePending!==wanted) bundledReference(wanted);
  renderComparison();
}
function clearOptions(select) { select.replaceChildren(); select.disabled=true; }
function setStageOptions(stages) {
  const select=$("compare-stage");clearOptions(select);
  if (!stages.length) {
    select.append(element("option","No numbered stages"));selectedStage=null;return;
  }
  const preferred=stages.find(s=>s.key===stageKey) ||
    stages.find(s=>s.a?.check==="FAIL" || s.b?.check==="FAIL") ||
    stages.find(s=>s.a?.count || s.b?.count) || stages[0];
  for (const s of stages) {
    const opt=element("option",s.label);opt.value=s.key;select.append(opt);
  }
  select.disabled=false;stageKey=preferred.key;select.value=stageKey;selectedStage=preferred;
}
function renderComparison() {
  if (!compareView || !subjectSnapshot) return;
  const a=subjectSnapshot.data,b=referenceSnapshot?.data;
  display("subject-name",labelSnapshot(subjectSnapshot));display("subject-id","Run "+a.run_id);
  tag("subject-verdict",a.verdict,tone(a.verdict));
  display("reference-id",b ? b.backend+" · Run "+b.run_id : "Opening reference…");
  tag("reference-verdict",b?.verdict || "—",tone(b?.verdict));
  if (typeof compareCadenceRuns!=="function") {
    referenceError("Comparison analysis is unavailable. Reload this page to try again.");return;
  }
  comparison=compareCadenceRuns(a,b || null);
  setStageOptions(comparison.stages);renderStage();
}
function signed(value,digits) {
  if (!finite(value)) return "—";
  if (value===0) return "0";
  const magnitude=Math.abs(value);
  return (value<0?"−":"+")+(magnitude<.001 && digits ? "<0.001" : fmt(magnitude,digits));
}
function stageValue(n,digits) {return finite(n) ? fmt(n,digits) : "—";}
function drawStageStats(s) {
  const body=$("compare-stats").tBodies[0];body.replaceChildren();
  for(const [name,side,delta] of [["Subject A",s?.a,false],["Reference B",s?.b,false],["B − A",s?.delta,true]]) {
    const row=body.insertRow(), h=element("th",name);h.scope="row";row.append(h);
    for(const [k,digits] of [["count",0],["meanMs",3],["p95Ms",3],["maxMs",3]]) {
      row.append(element("td",delta ? signed(side?.[k],digits) : stageValue(side?.[k],digits)));
    }
  }
}
function policySide(label,side) {
  const section=element("div",undefined,"policy-side");
  const heading=element("div",undefined,"side-cap"),badge=element("span",side?.check || "Unassessed","state-token");
  badge.dataset.tone=tone(side?.check);heading.append(element("b",label),badge);section.append(heading);
  if (!side || !side.check || side.meanPolicy==null || side.maxPolicy==null) {
    section.append(element("p",side?.reason || (side ? "No complete recorded cadence check." : "Stage absent from this recording.")));
    return section;
  }
  const allowed=side.allowanceMs;
  section.append(element("p","Mean 34–46 ms · "+side.meanPolicy),
    element("p","Single gap ≤ "+msValue(allowed)+" · "+side.maxPolicy));
  return section;
}
function showGap(key,side) {
  const card=$("worst-"+key),gap=side?.longest;
  card.querySelector(".gap-value").textContent=gap ? msValue(gap.ms) : "—";
  card.querySelector(".gap-stage").textContent=gap ? "Interval "+gap.ordinal+" · "+(side.mode || "Mode unavailable") :
    (side?.reason || "No exact interval in this recording.");
  const dl=card.querySelector(".gap-data");dl.replaceChildren();
  if (gap) {
    const rows=[["From acquisition",seq(gap.beforeSeq)],["Start clock (ns)",gap.beforeNs],
      ["To acquisition",seq(gap.afterSeq)],["End clock (ns)",gap.afterNs]];
    for (const [k,v] of rows) {
      const r=element("div");r.append(element("dt",k),element("dd",v));dl.append(r);
    }
  }
}
function updateEvidenceControls() {
  const pending=Boolean(request || referenceRequest);
  $("compare-panel").setAttribute("aria-busy",String(pending));
  $("inspect-a").disabled=pending || !selectedStage?.a?.longest;
  $("inspect-b").disabled=pending || !selectedStage?.b?.longest;
  $("export-stage").disabled=pending || !(selectedStage && subjectSnapshot && referenceSnapshot);
  if (pending) display("compare-status","Opening recording… Stage evidence will update when ready.");
}
function renderStage() {
  const s=selectedStage;
  drawStageStats(s);
  const region=$("compare-policy");region.replaceChildren(policySide("Subject A",s?.a),policySide("Reference B",s?.b));
  display("compare-status",s?.comparable ?
    "B − A compares matching stage modes. P95 uses nearest rank." :
    (s?.reason || comparison?.reason || "Choose two recordings and a stage to compare."));
  $("compare-status").dataset.interpretable=String(Boolean(s?.comparable));
  showGap("a",s?.a);showGap("b",s?.b);
  updateEvidenceControls();
  drawComparisonChart();
}
function drawComparisonChart() {
  if (!compareView) return;
  const area=canvasContext("trace-compare");
  if (!area) return;
  const {ctx,w,h}=area, s=selectedStage;
  const a=s?.a?.gaps || [], b=s?.b?.gaps || [];
  const longest=Math.max(a.length,b.length);
  display("plot-empty",longest?"":"No verified within-stage intervals to plot.");
  $("plot-empty").hidden=longest>0;
  const left=49,right=w-15,top=13,bottom=h-24;
  if(right<=left) return;
  let max=40;for (const gaps of [a,b]) for (const g of gaps) max=Math.max(max,g.ms);
  const stride=niceStep(max/4), span=Math.ceil(max/stride)*stride;
  const x=n=>left+(n-1)/Math.max(1,longest-1)*(right-left),y=v=>bottom-v/span*(bottom-top);
  ctx.lineWidth=1;ctx.font="10px Consolas, monospace";ctx.setLineDash([]);
  for(let t=0;t<=span;t+=stride){
    const py=y(t);ctx.strokeStyle="#2d414b";ctx.beginPath();ctx.moveTo(left,py);ctx.lineTo(right,py);ctx.stroke();
    ctx.fillStyle="#a5bac5";ctx.textAlign="right";ctx.fillText(fmt(t,1)+" ms",left-5,py+3);
  }
  if (!longest) return;
  const tick=Math.max(1,niceStep(longest/Math.max(2,Math.floor((right-left)/95))));
  const ticks=[1];for(let i=tick;i<=longest;i+=tick)if(i!==1)ticks.push(i);
  if(longest>1 && (longest-ticks.at(-1))*((right-left)/Math.max(1,longest-1))>29)ticks.push(longest);
  for(const t of ticks) {
    ctx.textAlign="center";ctx.strokeStyle="#21353f";ctx.beginPath();ctx.moveTo(x(t),top);ctx.lineTo(x(t),bottom);ctx.stroke();
    ctx.fillStyle="#a5bac5";ctx.fillText(String(t),x(t),bottom+14);
  }
  ctx.strokeStyle="#8f9ea7";ctx.setLineDash([1,4]);ctx.beginPath();ctx.moveTo(left,y(40));ctx.lineTo(right,y(40));ctx.stroke();
  for(const [gaps,side,reference] of [[a,s.a,false],[b,s.b,true]]) {
    if (!gaps.length) continue;
    const color=reference?"#edbb79":"#8dd6eb";ctx.strokeStyle=color;ctx.fillStyle=color;
    ctx.lineWidth=reference?1.65:1.8;ctx.setLineDash(reference?[5,3]:[]);ctx.beginPath();
    gaps.forEach((g,i)=>{if(!i)ctx.moveTo(x(g.ordinal),y(g.ms));else ctx.lineTo(x(g.ordinal),y(g.ms));});
    ctx.stroke();ctx.setLineDash([]);
    const g=side.longest;
    if(g){const px=x(g.ordinal),py=y(g.ms);
      if(reference)ctx.fillRect(px-3,py-3,6,6);
      else {ctx.beginPath();ctx.arc(px,py,3.5,0,2*Math.PI);ctx.fill();}
    }
  }
}
function inspectEndpoint(key) {
  const side=key==="a" ? selectedStage?.a : selectedStage?.b;
  const snapshot=key==="a" ? subjectSnapshot : referenceSnapshot;
  if (request || referenceRequest || !snapshot || !side?.longest) return;
  stop();drillSide=key;compareView=false;modeChrome();
  ready(snapshot.data,snapshot.source,true);
  selectPacket(side.longest.afterIndex);
  $("scrub").focus({preventScroll:true});
  window.scrollTo({top:0,behavior:"auto"});
}
$("mode-packets").addEventListener("click",()=>changeView(false));
$("mode-compare").addEventListener("click",()=>changeView(true));
$("return-compare").addEventListener("click",()=>{changeView(true);$("compare-stage").focus({preventScroll:true});});
$("reference-source").addEventListener("change",e=>{
  const key=e.target.value;
  if (key==="pass" || key==="fail") {referenceManual=true;bundledReference(key);}
});
$("reference-file").addEventListener("change",e=>{
  const file=e.target.files[0];e.target.value="";
  if(!file)return;
  if(!file.size || file.size>MAX_BYTES) {referenceError("Choose a nonempty evidence JSON file no larger than 4 MiB.");return;}
  referenceManual=true;
  openReference("/api/recorder/inspect",{key:"external",label:"Imported · "+file.name,query:""},file);
});
$("compare-stage").addEventListener("change",e=>{
  stageKey=e.target.value;selectedStage=comparison?.stages.find(s=>s.key===stageKey) || null;renderStage();
});
$("inspect-a").addEventListener("click",()=>inspectEndpoint("a"));
$("inspect-b").addEventListener("click",()=>inspectEndpoint("b"));
$("export-stage").addEventListener("click",()=>{
  if(request || referenceRequest || !selectedStage || !subjectSnapshot || !referenceSnapshot)return;
  try{exportStageComparison(subjectSnapshot.data,referenceSnapshot.data,selectedStage.stage);}
  catch(err){referenceError(err.message || "Could not export the stage evidence.");}
});
new ResizeObserver(drawComparisonChart).observe($("compare-panel"));

modeChrome();loadRequested();

