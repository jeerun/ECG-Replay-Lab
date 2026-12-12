import {drawLungs} from "./lung-scene.js";
import {drawBreathPlots,timeIndex} from "./lung-plots.js";

const el = key => document.getElementById("lung-" + key);
const fields = ["time_ms","airway_cmh2o","left_ml","right_ml","left_ml_s","right_ml_s"];
const cases = new Map(), acquisitions = new Map();
const params = new URLSearchParams(location.search);
let run, index = 27, overlay = true, cutaway = false, speed = 1, playing = false, busy = true, connected = false, raf = 0;

function state() {
  const has = Boolean(run);
  for (const key of ["overlay","cutaway","play","speed","seek","release","end","save"]) el(key).disabled = busy || !has;
  el("preset").disabled = busy || !cases.size;
  el("run").disabled = busy || !connected || !has;
  el("asym").disabled = busy || run?.preset !== "obstructed";
  el("play").textContent = playing ? "Ⅱ  Pause breath" : "▶  Play breath";
  el("play").setAttribute("aria-pressed",String(playing));
  el("overlay").setAttribute("aria-pressed",String(overlay));
  el("cutaway").setAttribute("aria-pressed",String(cutaway));
}
function message(text,error = false) {
  el("status").textContent = text;
  el("status").dataset.error = String(error);
}
async function request(path, body) {
  const response = await fetch(path,body ? {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)} : {cache:"no-store"});
  const json = await response.json();
  if (!response.ok) throw Error(json.error || "QNX request failed.");
  return json;
}
async function digest(text) {
  const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
}
async function checked(candidate, reference) {
  const r = candidate?.receipt;
  if (candidate?.schema !== "ecg-ventilation/v1" || candidate.backend !== "qnx" || !["live","recorded"].includes(candidate.mode) ||
      candidate.preset !== reference?.preset || candidate.period_ms !== 5000 || candidate.sample_ms !== 20 ||
      candidate.inspiration_ms !== 1800 || candidate.samples?.length !== 251 || r?.guest_system !== "QNX 8.0.0 x86pc" ||
      r?.source_sha256 !== reference.receipt.source_sha256 || r?.interpreter_sha256 !== reference.receipt.interpreter_sha256 ||
      r?.waveform_sha256 !== reference.receipt.waveform_sha256 || !Number.isInteger(r.worker_pid) || r.worker_pid <= 0 ||
      r.sample_count !== 251 || !Number.isSafeInteger(r.host_elapsed_ns) || r.host_elapsed_ns < 0 ||
      typeof candidate.stdout !== "string" || await digest(candidate.stdout) !== r.stdout_sha256)
    throw Error("The acquisition does not match the QNX ventilation recording.");
  const lines = candidate.stdout.split("\n");
  const header = ["VENTILATION1 " + candidate.preset + " " + r.worker_pid, "SYSTEM " + r.guest_system,
    "SOURCE " + r.source_sha256, "INTERPRETER " + r.interpreter_sha256];
  if (lines.length !== 256 || lines.at(-1) !== "" || !header.every((v,i)=>lines[i]===v) ||
      await digest(lines.slice(4).join("\n")) !== r.waveform_sha256 ||
      !candidate.samples.every((sample,i)=>{
        const values=lines[i+4].split(" ");
        return values.length===fields.length && fields.every((key,j)=>Number(values[j])===sample[key]);
      })) throw Error("The displayed samples differ from the guest transcript.");
  if (!Object.entries(reference.settings).every(([key,v])=>candidate.settings?.[key]===v) ||
      !candidate.samples.every((row,i)=>row.time_ms===i*20 && fields.every(k=>Number.isFinite(row[k]) && row[k]===reference.samples[i][k])))
    throw Error("A ventilation setting or sample differs from the recorded protocol.");
  return candidate;
}
function sync() {
  if (!run) return;
  const p = new URLSearchParams({preset:run.preset,ms:index*20,flow:overlay?1:0,cutaway:cutaway?1:0,speed});
  if (run.mode === "live") p.set("capture",run.receipt.stdout_sha256);
  history.replaceState(null,"",location.pathname+"?"+p);
}
function evidence() {
  const r = run.receipt, settings = run.settings;
  el("source").textContent = (run.mode === "live" ? "Captured on QNX" : "Recorded on QNX") + " · PID " + r.worker_pid + " · 20 ms samples";
  el("proof-mode").textContent = "QNX 8.0 · 251 samples";
  const entries = [
    ["Guest / interpreter",r.guest_system+" · awk · PID "+r.worker_pid],
    ["Pressure drive","5 cmH₂O PEEP + 10 cmH₂O inspiratory step"],
    ["Resistance [L / R]",settings.left_resistance_cmh2o_s_l+" / "+settings.right_resistance_cmh2o_s_l+" cmH₂O·s/L"],
    ["Compliance per side","35 mL/cmH₂O"],["Breath / inspiration","5.00 s / 1.80 s"],
    ["Host round trip",(r.host_elapsed_ns/1e6).toFixed(3)+" ms including SSH"],
    ["Model SHA-256",r.source_sha256],["Interpreter SHA-256",r.interpreter_sha256],
    ["Waveform SHA-256",r.waveform_sha256],["Guest stdout SHA-256",r.stdout_sha256]
  ];
  el("evidence").replaceChildren(...entries.flatMap(([k,v])=>{
    const a=document.createElement("dt"), b=document.createElement("dd");
    a.textContent=k; b.textContent=v; return [a,b];
  }));
}
function render() {
  if (!run) return;
  const s = run.samples[index], seconds = (s.time_ms/1000).toFixed(2);
  drawLungs(el("scene"),{leftMl:s.left_ml,rightMl:s.right_ml,leftMlS:s.left_ml_s,rightMlS:s.right_ml_s,obstructed:run.preset==="obstructed",flowOverlay:overlay,airwayCutaway:cutaway});
  drawBreathPlots(el("volume"),el("loop"),run,index);
  el("phase").textContent = s.airway_cmh2o > run.settings.peep_cmh2o ? "Inspiration" : "Expiration";
  for (const side of ["left","right"]) el(side).textContent = s[side+"_ml"].toFixed(1);
  el("timestamp").textContent = seconds+" s";
  el("pressure").textContent = s.airway_cmh2o.toFixed(1);
  el("flow").textContent = ((s.left_ml_s+s.right_ml_s)/1000).toFixed(2);
  el("gap").textContent = Math.abs(s.left_ml-s.right_ml).toFixed(1);
  el("tau").textContent = (run.settings.left_resistance_cmh2o_s_l*run.settings.left_compliance_l_cmh2o).toFixed(2);
  el("seek").value = String(index);
  el("time").textContent = seconds+" / 5.00 s";
  el("volume").setAttribute("aria-valuenow",String(s.time_ms));
  el("volume").setAttribute("aria-valuetext",seconds+" seconds");
  el("app").dataset.ms = String(s.time_ms);
  const transit = el("transit");
  if (transit) transit.href = "/transit?" + new URLSearchParams({preset:run.preset, ms:s.time_ms});
}
function pause() {
  cancelAnimationFrame(raf);
  playing = false;
  state();
}
function play() {
  if (!run || busy || playing) return;
  const origin = performance.now() - index*20/speed;
  playing = true;
  state();
  function frame(now) {
    if (!playing) return;
    const next = Math.floor(Math.max(0,(now-origin)*speed)%run.period_ms/20);
    if (next !== index) { index=next; render(); }
    raf=requestAnimationFrame(frame);
  }
  raf=requestAnimationFrame(frame);
}
function seek(i) {
  if (!run || busy) return;
  pause(); index = Math.max(0,Math.min(250,i)); render(); sync();
}
function select(next) {
  pause(); run=next;
  el("preset").value=next.preset;
  el("app").dataset.ready="true";
  evidence(); state(); render(); sync();
}
el("play").onclick=()=>{if(playing){pause();sync();}else play();};
el("seek").oninput=e=>seek(Number(e.target.value));
el("speed").onchange=e=>{
  const resume=playing;
  pause(); speed=Number(e.target.value); sync();
  if(resume) play();
};
el("cutaway").onclick=()=>{cutaway=!cutaway;state();render();sync();};
el("overlay").onclick=()=>{overlay=!overlay;state();render();sync();};
el("preset").onchange=e=>{select(acquisitions.get(e.target.value)||cases.get(e.target.value));message("");};
el("release").onclick=()=>seek(run.inspiration_ms/run.sample_ms);
el("end").onclick=()=>seek((run.period_ms-run.sample_ms)/run.sample_ms);
el("asym").onclick=()=>{
  let gap=-1, best=0;
  for(const [i,s] of run.samples.entries()){
    const diff=Math.abs(s.right_ml-s.left_ml);
    if(diff>gap){gap=diff;best=i;}
  }
  seek(best);
};
el("volume").onpointerdown=e=>{
  if(e.button===0) seek(timeIndex(e.currentTarget,e.clientX-e.currentTarget.getBoundingClientRect().left,251));
};
el("volume").onkeydown=e=>{
  const target={ArrowLeft:index-1,ArrowRight:index+1,Home:0,End:250}[e.key];
  if(target!==undefined){e.preventDefault();seek(target);}
};
el("run").onclick=async()=>{
  if(busy || !connected || !run) return;
  pause();busy=true;state();message("Running the model on QNX…");
  try{
    const preset=run.preset;
    const next=await checked(await request("/api/ventilation/run",{preset}),cases.get(preset));
    if(next.mode!=="live" || next.receipt.stdout_sha256===run.receipt.stdout_sha256) throw Error("Expected a fresh QNX process receipt.");
    acquisitions.set(preset,next);
    try{ sessionStorage.setItem("lung."+next.receipt.stdout_sha256,JSON.stringify(next)); }catch{}
    select(next);message("New QNX process and matching waveform verified.");
  }catch(error){message(error.message,true);}
  finally{busy=false;state();}
};
el("save").onclick=()=>{
  const url=URL.createObjectURL(new Blob([JSON.stringify(run)],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download="qnx-ventilation-"+run.preset+"-"+run.receipt.worker_pid+".json";
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
};
const observer=new ResizeObserver(render);
for(const id of ["scene","volume","loop"]) observer.observe(el(id));
document.addEventListener("visibilitychange",()=>{if(document.hidden && playing){pause();sync();}});
window.addEventListener("pagehide",()=>{if(playing){pause();sync();}});
async function init(){
  try{
    const [a,status]=await Promise.all([request("/api/ventilation/archive"),request("/api/ventilation/status").catch(()=>({}))]);
    if(a.schema!=="ecg-ventilation-archive/v1") throw Error("Ventilation recording unavailable.");
    for(const c of a.cases) cases.set(c.preset,await checked(c,c));
    connected=status.live_configured===true;
    const preset=params.get("preset")??"obstructed";
    let selected=cases.get(preset);
    const ms=Number(params.get("ms")??540),rate=Number(params.get("speed")??1),flow=params.get("flow")??"1",section=params.get("cutaway")??"0";
    if(!selected || !Number.isInteger(ms) || ms<0 || ms>5000 || ms%20 || ![1,.5,.25].includes(rate) || !["0","1"].includes(flow) || !["0","1"].includes(section))
      throw Error("Choose a recorded protocol and a cursor on its 20 ms grid.");
    if(params.has("capture")){
      const hash=params.get("capture"),saved=JSON.parse(sessionStorage.getItem("lung."+hash));
      if(!saved || saved.mode!=="live" || saved.receipt?.stdout_sha256!==hash) throw Error("This live capture belongs to a different session. Choose an airway model to open its archive.");
      selected=await checked(saved,selected);acquisitions.set(preset,selected);
    }
    index=ms/20; speed=rate;el("speed").value=String(rate);overlay=flow==="1";cutaway=section==="1";
    busy=false;select(selected);
    if(!params.size && !document.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches) play();
  }catch(error){busy=false;el("app").dataset.ready="error";el("source").textContent="Acquisition unavailable";message(error.message,true);state();}
}
state();init();
