const tau = 2 * Math.PI;
const decimals = (value, digits = 2) => Number(value).toFixed(digits);

// For signed complex samples, the principal phase increment is the observed
// Doppler frequency in cycles/pulse. Its velocity integral is in centimetres.
export function pulseDistances(capture) {
  const raw = atob(capture.iq_b64);
  if (capture.iq_format !== "s16le-iq" || raw.length !== capture.iq_count * 4 ||
      capture.iq_count !== capture.period_ms * capture.prf_hz / 1000 + 1) {
    throw new Error("The I/Q length does not match the acquisition settings.");
  }
  const bytes = Uint8Array.from(raw, ch => ch.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const scale = capture.sound_speed_m_s * 100 / (2 * capture.frequency_hz * tau);
  const prefix = new Float64Array(capture.iq_count);
  let i0 = view.getInt16(0, true), q0 = view.getInt16(2, true);
  for (let n = 1; n < prefix.length; n++) {
    const i1 = view.getInt16(4*n, true), q1 = view.getInt16(4*n+2, true);
    if ((!i0 && !q0) || (!i1 && !q1)) throw new Error("A pulse has no measurable phase.");
    const advance = Math.atan2(i0*q1 - q0*i1, i0*i1 + q0*q1);
    prefix[n] = prefix[n-1] + advance * scale;
    i0 = i1; q0 = q1;
  }
  return prefix;
}

export function measureWindow(capture, distances, startMs, endMs) {
  const step = capture.frame_ms;
  if (!(Number.isInteger(startMs / step) && Number.isInteger(endMs / step) &&
        startMs >= 0 && endMs <= capture.period_ms && endMs > startMs)) {
    throw new RangeError("Choose a nonempty window on the acquisition grid.");
  }
  const samplesPerMs = capture.prf_hz / 1000;
  const signedVti = distances[endMs * samplesPerMs] - distances[startMs * samplesPerMs];
  const rows = capture.frames.slice(startMs / step, endMs / step);
  const area = Math.PI * (capture.diameter_cm / 2) ** 2;
  const flowVolume = rows.reduce((sum,r) => sum+r.flow_ml_s*step/1000,0);
  const aliasedPulses = rows.reduce((sum,r) => sum+r.aliased_pulses,0);
  const alongBeamVolume = signedVti * area;
  const cosine = Math.cos(capture.angle_deg * Math.PI / 180);
  return {startMs, endMs, signedVti, flowVolume, aliasedPulses, alongBeamVolume,
    correctedVolume: aliasedPulses || cosine <= 1e-9 ? null : alongBeamVolume / cosine};
}

function node(tag, text) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
}

function report({capture:c, source, timeMs, spectrum}, m) {
  const doc = document.implementation.createHTMLDocument("Virtual Doppler study");
  doc.documentElement.lang = "en";
  const utf = node("meta"); utf.setAttribute("charset","UTF-8"); doc.head.prepend(utf);
  doc.head.append(node("style", `*{box-sizing:border-box}body{max-width:900px;margin:20px auto;padding:0 22px;color:#15363a;font:15px/1.4 system-ui,sans-serif}h1{font:38px/1 Georgia,serif;margin:8px 0}h2{font-size:17px;margin:16px 0 4px}p{margin:4px 0}header{border-bottom:3px solid #246b62;padding-bottom:9px}small,figcaption{color:#4c6868}figure{margin:10px 0}img{display:block;width:100%;max-height:290px;object-fit:contain;background:#111e25}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}th,td{text-align:left;border-bottom:1px solid #c5d6cf;padding:4px 7px}th{width:52%}.digest{font:11px/1.4 monospace;overflow-wrap:anywhere}footer{margin-top:12px;border-top:1px solid #a8bcb5;padding-top:5px;font-size:12px}a{color:#186655}@media print{@page{size:A4;margin:12mm}body{margin:0;padding:0;max-width:none;font-size:10pt;line-height:1.25}h1{font-size:23pt}h2{font-size:12pt;margin:8px 0 3px}figure{break-inside:avoid}img{max-height:185px}th,td{padding:2px 5px}a[download]{display:none}}`));
  const header = node("header"); header.append(node("small","ECG REPLAY LAB  /  FLOW MEASUREMENT"),node("h1","Virtual Doppler study"),
    node("p", (source==="live"?"Live QNX acquisition":"Recorded QNX acquisition")+" · beam "+c.angle_deg+"° · PRF "+c.prf_hz+" Hz"),
    node("small","Left ventricular outflow · modeled circular diameter "+c.diameter_cm.toFixed(1)+" cm · "+c.frequency_hz/1e6+" MHz · assumed sound speed "+c.sound_speed_m_s+" m/s"));
  doc.body.append(header);
  if (typeof spectrum==="string" && spectrum.startsWith("data:image/png;base64,")) {
    const figure=node("figure"),img=node("img");img.src=spectrum;img.alt="Signed Doppler spectrum calculated from returned complex samples.";
    figure.append(img,node("figcaption","Modeled Doppler spectrum from QNX I/Q. Cursor "+decimals(timeMs,1)+" ms; positive velocity denotes forward flow.")); doc.body.append(figure);
  }
  const table=node("table"),body=table.createTBody();
  const vals=[
    ["Measurement window",m.startMs+"–"+m.endMs+" ms"],
    ["Signed velocity–time integral from pulse pairs",decimals(m.signedVti)+" cm"],
    ["Projected volume equivalent (area × signed VTI)",decimals(m.alongBeamVolume)+" mL"],
    ["Angle-compensated volume",m.correctedVolume===null?"Withheld · model flags aliasing":decimals(m.correctedVolume)+" mL"],
    ["Model forward volume in selected window",decimals(m.flowVolume)+" mL"],
    ["Source stroke volume over full beat",decimals(c.summary.source_sv_ml)+" mL"],
    ["Pulse intervals exceeding the modeled Nyquist limit",String(m.aliasedPulses)]
  ];
  for(const [label,val] of vals){const r=body.insertRow(); const th=node("th",label);th.scope="row";r.append(th);r.insertCell().textContent=val;}
  doc.body.append(node("h2","Outflow measurement"),table);
  const r=c.receipt;
  doc.body.append(node("h2","QNX execution"),node("p","Caller PID "+r.caller_pid+" → worker PID "+r.worker_pid+" · "+c.iq_count+" complex samples · "+
    decimals(r.compute_ns/1e6,3)+" ms worker computation · "+decimals(r.roundtrip_ns/1e6,3)+" ms send to reply."));
  for(const [key,val] of [["Waveform SHA-256",r.waveform_sha256],["Executable SHA-256",r.guest_elf_sha256]]) {
    const p=node("p",key+" "+val);p.className="digest";doc.body.append(p);
  }
  const rawLink=node("a","Download native capture (JSON)");
  rawLink.download="doppler-"+c.angle_deg+"deg-"+c.prf_hz+"hz.json";
  rawLink.href="data:application/json;charset=utf-8,"+encodeURIComponent(JSON.stringify(c));doc.body.append(rawLink);
  doc.body.append(node("footer","Engineering teaching model using one coherent moving component and a uniform outflow profile. Angle compensation uses the known modeled beam angle. The selected integral uses signed phase changes of the stored I/Q samples. The folded-pulse flag uses the simulation reference. No patient or acoustic transducer recording."));
  const url=URL.createObjectURL(new Blob(["<!doctype html>\n",doc.documentElement.outerHTML],{type:"text/html;charset=utf-8"}));
  const link=node("a");link.href=url;link.download="doppler-study-"+c.angle_deg+"deg-"+c.prf_hz+"hz.html";link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

// Audition the stored real channel at its acquisition rate. Mono audio carries
// the magnitude of a frequency shift but cannot distinguish its sign.
export function inPhaseSignal(capture) {
  const raw = atob(capture.iq_b64);
  if (capture.iq_format !== "s16le-iq" || raw.length !== capture.iq_count * 4 ||
      capture.iq_count < 2) throw new Error("Incomplete complex pulse train.");
  const bytes = Uint8Array.from(raw, ch => ch.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  const samples = new Float32Array(capture.iq_count-1);
  const baseline = view.getInt16(0,true);
  for (let n=0; n<samples.length; n++) samples[n]=(view.getInt16(4*n,true)-baseline)/32768;
  return samples;
}

function mountAudio(host) {
  if (!window.AudioContext) return;
  const toggle=node("button","Listen to I/Q");
  toggle.type="button"; toggle.disabled=true; toggle.setAttribute("aria-pressed","false");
  toggle.title="Play one beat of the stored in-phase signal at its recorded pulse rate.";
  host.append(toggle);
  let context, capture, playing, pending=false, token=0;
  function stop() {
    token++; pending=false;
    if(playing){const previous=playing;playing=null;previous.stop();}
    toggle.setAttribute("aria-pressed","false");toggle.textContent="Listen to I/Q";
  }
  toggle.addEventListener("click",async()=>{
    if(playing || pending){stop();return;}
    if(!capture)return;
    const request=++token;
    try{
      pending=true;
      context??=new AudioContext();
      await context.resume();
      if(request!==token || document.hidden)return;
      const samples=inPhaseSignal(capture);
      const pcm=context.createBuffer(1,samples.length,8000);
      pcm.copyToChannel(samples,0);
      const source=context.createBufferSource(), filter=context.createBiquadFilter(), gain=context.createGain();
      source.buffer=pcm;source.playbackRate.value=capture.prf_hz/pcm.sampleRate;
      filter.type="highpass";filter.frequency.value=50;filter.Q.value=.707;
      const t=context.currentTime,end=t+samples.length/capture.prf_hz;
      gain.gain.setValueAtTime(0,t);gain.gain.linearRampToValueAtTime(.1,t+.01);
      gain.gain.setValueAtTime(.1,end-.01);gain.gain.linearRampToValueAtTime(0,end);
      source.connect(filter).connect(gain).connect(context.destination);
      source.onended=()=>{source.disconnect();filter.disconnect();gain.disconnect();if(playing===source){playing=null;stop();}};
      playing=source;pending=false;
      toggle.setAttribute("aria-pressed","true");toggle.textContent="Stop audio";source.start(t);
    }catch{if(request===token){stop();toggle.textContent="Audio unavailable";}}
  });
  document.addEventListener("doppler:case",ev=>{stop();capture=ev.detail.capture;toggle.disabled=!capture;});
  document.addEventListener("visibilitychange",()=>{if(document.hidden)stop();});
  window.addEventListener("pagehide",stop);
}

function mount(host) {
  host.innerHTML=`<header class="vti-head"><div><h2>VTI calipers</h2><p>Integrate the signed pulse-to-pulse velocity between A and B.</p></div>
    <div><button id="vti-ejection" type="button">Cover ejection</button><button id="vti-full" type="button">Full beat</button></div></header>
    <div class="vti-layout"><div class="vti-inputs">
      <div><label for="vti-a">A · start</label><input class="vti-number" id="vti-a" type="number" min="0" step="4" value="0"><small>ms</small><button type="button" data-vti-set="a">Set A at cursor</button></div>
      <div><label for="vti-b">B · end</label><input class="vti-number" id="vti-b" type="number" min="4" step="4" value="840"><small>ms</small><button type="button" data-vti-set="b">Set B at cursor</button></div></div>
      <dl><div><dt>Signed VTI</dt><dd id="vti-distance">—</dd></div><div><dt>Projected volume</dt><dd id="vti-projected">—</dd></div><div><dt>Angle-compensated</dt><dd id="vti-corrected">—</dd></div><div><dt>Model volume in window</dt><dd id="vti-truth">—</dd></div></dl></div>
      <p id="vti-note" role="status"></p>`;
  const find=id=>host.querySelector("#"+id);
  const a=find("vti-a"),b=find("vti-b");
  let c=null,distances=null,start=0,end=0,time=0,last=null;
  const controls=Array.from(host.querySelectorAll("input,button"));
  controls.forEach(el=>el.disabled=true);
  function render(){
    a.value=start;b.value=end;a.max=end-c.frame_ms;b.min=start+c.frame_ms;b.max=c.period_ms;
    last=measureWindow(c,distances,start,end);
    find("vti-distance").textContent=decimals(last.signedVti)+" cm";
    find("vti-projected").textContent=decimals(last.alongBeamVolume)+" mL";
    find("vti-corrected").textContent=last.correctedVolume===null?"Withheld":decimals(last.correctedVolume)+" mL";
    find("vti-truth").textContent=decimals(last.flowVolume)+" mL";
    const note=find("vti-note");note.dataset.fold=String(last.aliasedPulses>0);
    note.textContent=last.aliasedPulses?last.aliasedPulses+" pulse intervals in this window cross the modeled Nyquist limit. The signed integral includes wrapping.":
      "Angle compensation uses the known "+c.angle_deg+"° beam angle. The modeled forward volume is integrated over the same window.";
    document.dispatchEvent(new CustomEvent("doppler:window",{detail:{startMs:start,endMs:end}}));
  }
  function move(which,ms){
    if(!c || !Number.isFinite(ms))return;
    const snap=Math.round(ms/c.frame_ms)*c.frame_ms;
    if(which==="a")start=Math.max(0,Math.min(end-c.frame_ms,snap));
    else end=Math.max(start+c.frame_ms,Math.min(c.period_ms,snap));
    render();
  }
  for (const el of [a,b])el.addEventListener("change",()=>{
    if(Number.isFinite(el.valueAsNumber))move(el===a?"a":"b",el.valueAsNumber);else render();
  });
  host.querySelectorAll("[data-vti-set]").forEach(el=>el.addEventListener("click",()=>move(el.dataset.vtiSet,time)));
  find("vti-full").addEventListener("click",()=>{if(c){start=0;end=c.period_ms;render();}});
  find("vti-ejection").addEventListener("click",()=>{
    if(!c)return;
    start=Math.floor(c.ejection_open_ms/c.frame_ms)*c.frame_ms;end=Math.ceil(c.ejection_close_ms/c.frame_ms)*c.frame_ms;render();
  });
  document.addEventListener("doppler:case",ev=>{
    const next=ev.detail.capture;
    try{distances=pulseDistances(next);}catch{c=null;last=null;controls.forEach(el=>el.disabled=true);
      for(const id of ["vti-distance","vti-projected","vti-corrected","vti-truth"])find(id).textContent="—";
      find("vti-note").textContent="I/Q samples unavailable for this measurement.";return;
    }
    if(!c || next.period_ms!==c.period_ms){start=0;end=next.period_ms;}
    c=next;controls.forEach(el=>el.disabled=false);render();
  });
  document.addEventListener("doppler:cursor",ev=>{time=ev.detail.timeMs;});
  document.addEventListener("doppler:report",ev=>{if(last && ev.detail.capture===c)report(ev.detail,last);});
}

if(typeof document!=="undefined"){
  const host=document.getElementById("doppler-calipers"),audio=document.getElementById("doppler-audio");
  if(host)mount(host);
  if(audio)mountAudio(audio);
}
