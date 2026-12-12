// Standalone case sheet. All marks and readouts come from the verified session.
const esc = text => String(text).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt = (n, places=2) => Number(n).toFixed(places);
const ms = ns => fmt(Number(ns)/1e6,3)+" ms";
const style = `
@page{size:A4;margin:13mm}
*{box-sizing:border-box}html{color:#152c32;background:#e9edec;font:14px/1.43 system-ui,"Segoe UI",sans-serif}
body{max-width:830px;margin:24px auto;padding:38px 42px;background:white}
header{border-top:5px solid #18554b;padding-top:12px}.mast,.line,footer{display:flex;justify-content:space-between;align-items:baseline;gap:16px}
.mast{font-weight:700;color:#24544d}.meta,small,footer{color:#506466}.meta{margin-top:1px}
h1{font-size:33px;line-height:1.15;letter-spacing:-1px;margin:16px 0 5px}h2{font-size:19px;margin:0}h3{font-size:13px;margin:0}
section{border-top:1px solid #bccdca;padding:11px 0 6px;margin-top:12px;break-inside:avoid}p{margin:5px 0}
.fig{display:grid;grid-template-columns:1fr 1fr;gap:22px}.fig h2{margin-bottom:8px}.stat{font-size:25px;font-weight:650;line-height:1.15;color:#18554b}.unit{font-size:13px}
svg{width:100%;height:auto;display:block;margin:7px 0 1px}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{text-align:left;border-bottom:1px solid #d8e1de;padding:4px 6px 4px 0}th{font-size:12px;color:#45605b}
code{font:11px/1.4 ui-monospace,Consolas,monospace;overflow-wrap:anywhere}
.hash{margin:3px 0}.hash b{display:inline-block;min-width:115px}footer{border-top:1px solid #bccdca;margin-top:12px;padding-top:9px;font-size:12px}a{color:#175d52}
@media(max-width:580px){body{margin:0;padding:18px}.fig{grid-template-columns:1fr}.mast,footer{flex-wrap:wrap}.table{overflow:auto}}
@media print{html{background:white;font-size:10pt}body{margin:0;padding:0;max-width:none}h1{font-size:24pt}.fig{grid-template-columns:1fr 1fr}section{margin-top:9px;padding-top:8px}footer a{display:none}th,td{padding:3px 4px 3px 0}}
`;
function plot(points, key, period, unit) {
  const left=32,right=332,top=7,bottom=84;
  const max=Math.max(1,Math.ceil(Math.max(...points.map(row=>row[key]))/10)*10);
  const knots=points.map(row=>fmt(left+(right-left)*row.time_ms/period,1)+","+fmt(bottom-(bottom-top)*row[key]/max,1)).join(" ");
  return `<svg viewBox="0 0 338 105" role="img" aria-label="${esc(unit)} during one simulated beat">
    <g fill="none" stroke="#d3dfdc"><path d="M32 7H332 M32 45.5H332 M32 84H332 M32 7V84"/></g>
    <g font-family="system-ui,sans-serif" font-size="10" fill="#51645f"><text x="27" y="14" text-anchor="end">${max}</text><text x="27" y="87" text-anchor="end">0</text><text x="32" y="100">0</text><text x="332" y="100" text-anchor="end">${esc(period)} ms</text></g>
    <polyline fill="none" stroke="#176859" stroke-width="2.25" stroke-linejoin="round" points="${knots}"/></svg>`;
}
function ipcRow(label,r) {
  return `<tr><td>${label}</td><td>${esc(r.caller_pid)} → ${esc(r.worker_pid)}</td><td>${ms(r.compute_ns)}</td><td>${ms(r.roundtrip_ns)}</td></tr>`;
}
export function saveRoundsReport(proof,source) {
  const {pump:p,doppler:d,freshness:f}=proof;
  const rec=f.receipt, replay=f.events.find(e=>e.state==="STALE DATA"), lost=f.events.find(e=>e.state==="SIGNAL LOST");
  const restore=f.events.find(e=>e.state==="LIVE" && e.slot>lost.slot);
  const row=f.rows[replay.slot], recovery=f.rows[restore.slot];
  const sourceLabel={live:"Fresh QNX acquisition",recorded:"Bundled QNX recording",file:"Reopened QNX session",restored:"Session reopened in this tab"}[source];
  const hash=(label,value)=>`<p class="hash"><b>${label}</b> <code>${esc(value)}</code></p>`;
  const doc=`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Bench rounds · Case ${rec.monitor_pid}</title><style>${style}</style>
  <body><header><div class="mast"><span>ECG Replay Lab</span><span>Case ${esc(rec.monitor_pid)}</span></div>
  <h1>Bench rounds</h1><div class="meta">Synthetic cardiovascular study · ${esc(sourceLabel)} · QNX ${esc(rec.release)} / ${esc(rec.arch)}</div></header>
  <div class="fig"><section><h2>Ventricular pump</h2><div class="stat">${fmt(p.summary.stroke_ml)} <span class="unit">mL / beat</span></div>
  <p>End diastole ${fmt(p.summary.edv_ml,1)} mL · End systole ${fmt(p.summary.esv_ml,1)} mL</p>
  ${plot(p.samples,"lv_ml",p.period_ms,"Ventricular volume in mL")}<small>Left ventricular volume (mL) · model time</small></section>
  <section><h2>Doppler gate</h2><div class="stat">${fmt(d.summary.apparent_sv_ml)} <span class="unit">mL apparent</span></div>
  <p>${esc(d.angle_deg)}° beam · ${esc(d.prf_hz/1000)} kHz · VTI ${fmt(d.summary.measured_vti_cm)} cm</p>
  ${plot(d.frames,"measured_cm_s",d.period_ms,"Measured velocity in cm/s")}<small>Beam-axis velocity (cm/s) · model time</small></section></div>
  <p>Both models reproduce the same baseline beat. The angled beam measures the velocity component along its axis. The Doppler volume above uses that uncorrected velocity.</p>
  <section><h2>Pressure receiver</h2><p>${esc(f.metrics.replayed_packets)} replayed packets · ${esc(f.metrics.silent_slots)} silent slots · monitor PID ${esc(rec.monitor_pid)}</p>
  <table><thead><tr><th>Receiver event</th><th>Guest elapsed</th><th>Acquisition evidence</th></tr></thead><tbody>
  <tr><td>Stale data</td><td>${fmt(replay.t_ms,1)} ms</td><td>Delivered #${esc(row.received_seq)} · last accepted #${esc(row.accepted_seq)}</td></tr>
  <tr><td>Signal lost</td><td>${fmt(lost.t_ms,1)} ms</td><td>${fmt(f.metrics.loss_ms,1)} ms since the final delivery</td></tr>
  <tr><td>Live again</td><td>${fmt(restore.t_ms,1)} ms</td><td>Fresh acquisition #${esc(recovery.accepted_seq)} accepted</td></tr></tbody></table>
  <p>The receiver handled ${esc(rec.packet_count)} packets and ${esc(rec.timer_count)} timer expirations. Its ${esc(rec.timer_period_ms)} ms periodic timer continued during silence.</p></section>
  <section><h2>Native execution</h2><div class="table"><table><thead><tr><th>QNX transaction</th><th>Caller → worker PID</th><th>Worker compute</th><th>IPC round trip</th></tr></thead><tbody>
  ${ipcRow("Pump",p.receipt)}${ipcRow("Doppler",d.receipt)}</tbody></table></div>
  <p>Guest monotonic chronology (ns)</p><code>Pump reply ${esc(p.receipt.reply_ns)} ≤ Doppler send ${esc(d.receipt.send_ns)}<br>Doppler reply ${esc(d.receipt.reply_ns)} ≤ receiver reset ${esc(rec.start_ns)}</code>
  </section><section><h2>Evidence fingerprints</h2>${hash("Source waveform",p.receipt.waveform_sha256)}${hash("Pump executable",p.receipt.guest_elf_sha256)}${hash("Doppler executable",d.receipt.guest_elf_sha256)}${hash("Monitor executable",rec.monitor_sha256)}${hash("Receiver transcript",rec.transcript_sha256)}</section>
  <footer><span>Engineering simulation · offline case sheet</span><a download="bench-rounds-${esc(rec.monitor_pid)}.json" href="data:application/json;charset=utf-8,${encodeURIComponent(JSON.stringify(proof))}">Download full session JSON</a></footer></body></html>`;
  downloadSheet(doc,"bench-rounds-"+rec.monitor_pid+".html");
}

export {esc as escapeMarkup, style as caseSheetStyle};

export function downloadSheet(doc,filename) {
  const link=document.createElement("a");
  const url=URL.createObjectURL(new Blob([doc],{type:"text/html;charset=utf-8"}));
  link.href=url; link.download=filename; link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
