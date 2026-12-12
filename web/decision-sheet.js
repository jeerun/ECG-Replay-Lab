import {deriveDecisionTrace} from "./freshness-clock.js";
import {caseSheetStyle, downloadSheet, escapeMarkup as esc} from "./rounds-report.js";

const ms = value => Number(value).toFixed(3) + " ms";
const sequence = value => value == null ? "None" : "#" + value;

function pressureStrip(capture, slot) {
  const {rows, slot_ms: slotMs, sample_ms: sampleMs} = capture;
  const left = 94, right = 680, height = 48;
  const endMs = rows.at(-1).source_ms + slotMs;
  const x = time => left + (right-left) * time/endMs;
  const upper = Math.max(20, Math.ceil(Math.max(...rows.flatMap(row => row.source.concat(row.received || []))) / 200) * 20);
  function track(field, base, label, color) {
    let segments = [], pen = "M";
    for (const row of rows) {
      if (!row[field]) {pen = "M"; continue;}
      for (const [i, pressure] of row[field].entries()) {
        const y = base - (pressure/10)/upper * height;
        segments.push(pen + x(row.source_ms + i*sampleMs).toFixed(2) + " " + y.toFixed(2));
        pen = "L";
      }
    }
    return `<text x="2" y="${base-28}">${label}</text><text x="2" y="${base-13}" class="axis">0–${upper} mmHg</text>
    <path d="M${left} ${base-height}H${right} M${left} ${base}H${right}" stroke="#cfdbd7" fill="none"/>
    <path d="${segments.join(" ")}" stroke="${color}" stroke-width="1.7" fill="none"/>`;
  }
  const phaseNames = {baseline:"Baseline", replay:"Replay", silence:"Silence", recovery:"Recovery"};
  const bands = rows.filter((r,i) => !i || r.stage!==rows[i-1].stage);
  const bandLabels = bands.map((r,i) => {
    const x1=x(r.source_ms), x2=x(bands[i+1]?.source_ms ?? endMs);
    return `<rect x="${x1}" y="0" width="${x2-x1-1}" height="17" fill="#e8eeeb"/><text x="${(x1+x2)/2}" y="12" text-anchor="middle" class="axis">${esc(phaseNames[r.stage] || r.stage)}</text>`;
  }).join("");
  const selected=x(rows[slot].source_ms);
  const ticks=[0,1,2,3,4].map(s=>s*1000).filter(t=>t<=endMs).map(t=>
    `<text x="${x(t)}" y="158" text-anchor="middle" class="axis">${t/1000} s</text>`).join("");
  return `<svg viewBox="0 0 689 164" role="img" aria-label="Source and delivered pressure over the source schedule, with slot ${slot} marked">
    <style>text{font:600 12px system-ui,sans-serif;fill:#244841}.axis{font:10px system-ui,sans-serif;fill:#526861}</style>
    ${bandLabels}${track("source",78,"Source","#196f61")}${track("received",141,"Delivered","#935622")}
    <line x1="${selected}" x2="${selected}" y1="19" y2="143" stroke="#9d4821" stroke-width="1.5" stroke-dasharray="3 2"/>
    <path d="M${selected-3} 18h6l-3 5z" fill="#9d4821"/>${ticks}</svg>`;
}

function decisionText(trace, row) {
  if (trace.original) {
    const original=trace.original;
    return "The receiver had already seen acquisition " + sequence(original.seq) + " in slot " + original.slot +
      ". " + original.matchingSamples + " of " + original.sampleCount + " pressure samples match that delivery.";
  }
  if (trace.event?.state==="SIGNAL LOST") {
    return "The native timer declared signal loss " + ms(trace.event.sinceArrivalMs) +
      " after the last packet, " + ms(trace.event.marginMs) + " beyond the " + trace.deadlineMs + " ms timeout.";
  }
  if (trace.kind==="query") {
    return "This diagnostic query observed the receiver during silence. Its last delivered acquisition was " +
      ms(trace.arrivalAgeMs) + " old at the time of this reply.";
  }
  return "The receiver accepted acquisition " + sequence(row.received_seq) + " and advanced its high-water mark to " +
    sequence(trace.after.highWater) + ".";
}

export function saveDecisionSheet(proof, slot) {
  const capture=proof.freshness, row=capture.rows[slot];
  const trace=deriveDecisionTrace(capture,slot), receipt=capture.receipt;
  const pair=(label,a,b) => `<tr><th scope="row">${label}</th><td>${esc(a)}</td><td>${esc(b)}</td></tr>`;
  const moment=trace.event
    ? "Event " + trace.event.state + " at " + trace.event.atNs + " ns on the guest monotonic clock."
    : "The receiver reported its existing state in this reply.";
  const dataUrl="data:application/json;charset=utf-8,"+encodeURIComponent(JSON.stringify(proof));
  const doc=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Receiver decision · Slot ${slot} · ${esc(receipt.monitor_pid)}</title><style>${caseSheetStyle}
  .incident{display:flex;gap:6px 16px;align-items:baseline;flex-wrap:wrap}.incident strong{font-size:22px;color:#235948}
  .incident b{color:#53635f}h2{margin-bottom:4px}tr th[scope=row]{font-weight:550;color:#2a403b}
  .fingerprint{display:block;overflow-wrap:anywhere}details{margin-top:8px}summary{cursor:pointer}
  pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f1f5f2;padding:8px}footer{flex-wrap:wrap}
  @media print{details{display:none}.incident strong{font-size:16pt}}
  </style></head><body><header><div class="mast"><span>ECG Replay Lab</span><span>Bench rounds · Case ${esc(receipt.monitor_pid)}</span></div>
  <h1>Receiver decision</h1><div class="incident"><strong>${esc(trace.after.state)}</strong><b>Slot ${slot} · ${esc(row.stage)}</b></div>
  <p class="meta">QNX ${esc(receipt.release)} / ${esc(receipt.arch)} · Monitor PID ${esc(receipt.monitor_pid)}</p></header>
  <section><h2>Pressure record</h2>${pressureStrip(capture,slot)}
  <p>Cursor at ${(row.source_ms/1000).toFixed(3)} s on the source clock. Source acquisition ${esc(sequence(row.source_seq))} · Delivered ${esc(sequence(row.received_seq))}.</p></section>
  <section><h2>Native receiver observations</h2><p>${esc(decisionText(trace,row))}</p>
  <table><thead><tr><th scope="col">QNX receiver</th><th scope="col">${trace.previousSlot==null?"Reset":"Previous slot "+trace.previousSlot}</th><th scope="col">Selected slot ${slot}</th></tr></thead><tbody>
  ${pair("State",trace.before.state,trace.after.state)}${pair("Received packets",trace.before.packets,trace.after.packets)}${pair("Timer pulses",trace.before.pulses,trace.after.pulses)}${pair("High-water mark",sequence(trace.before.highWater),sequence(trace.after.highWater))}${pair("Observation (ns)",trace.before.atNs,trace.after.atNs)}
  </tbody></table><p>${esc(moment)}</p><p>At the selected observation, last arrival was ${ms(trace.arrivalAgeMs)} ago and last advance was ${ms(trace.advanceAgeMs)} ago.</p></section>
  <section><h2>Native exchange</h2><p>Request <code>${esc(trace.request)}</code></p><p>Receiver transcript SHA-256</p><code class="fingerprint">${esc(receipt.transcript_sha256)}</code>
  <details><summary>Show full native reply</summary><pre>${esc(trace.reply)}</pre></details></section>
  <footer><span>Synthetic pressure · engineering study</span><a download="bench-rounds-${receipt.monitor_pid}.json" href="${dataUrl}">Download verified session JSON</a></footer></body></html>`;
  downloadSheet(doc,"receiver-decision-"+receipt.monitor_pid+"-slot-"+slot+".html");
}
