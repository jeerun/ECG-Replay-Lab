import * as THREE from "./three.module.js";
import {OrbitControls} from "./OrbitControls.js";
import {buildRig} from "./scene-rig.js";
import {buildRoom} from "./scene-room.js";

const policyMode = new URLSearchParams(location.search).get("mode") === "policy";
const el = id => document.getElementById(id);
const write = (id, value) => { if (el(id).textContent !== value) el(id).textContent = value; };
const controls = [...document.querySelectorAll("[data-action]")];
const views = [...document.querySelectorAll("[data-camera]")];
const slots = Array.from({length:40}, () => {
  const slot = document.createElement("i");
  slot.className = "slot";
  el("ribbon").append(slot);
  return slot;
});
const cameras = {
  bench: [[1.02, 2.11, 4.85], [0, .90, .02]],
  screens: [[-.13, 1.46, 3.9], [-.13, 1.13, -.12]],
  source: [[.48, 1.25, 2.7], [-.32, .26, .47]]
};
let renderer, scene, camera, orbit, rig, targetView, activeView = "bench";
let monitorFaces = [], data = null, preset = null, online = false, busy = false, error = "", revision = 0;
const pixel = (state) => state === "STALE DATA" ? "#ffc47b" : state === "SIGNAL LOST" ? "#ffab91" : "#89f9c9";
const box = el("viewport");
let lastObservation = performance.now();
const embedded = window.parent !== window && new URLSearchParams(location.search).get("embed") === "1";
const signalAlert = embedded || policyMode ? null : mountSignalAlert(el("signal-alert"));
if (policyMode) {
  document.body.classList.add("policy-mode");
  el("policy-console").hidden = false;
  el("policy-title").hidden = false;
  el("live-console").hidden = true;
  el("viewport").setAttribute("aria-label","Twin timeout monitors on a recorded QNX bench. Drag to orbit and scroll to zoom.");
  document.title = "3D timeout replay · ECG Replay Lab";
  activeView = "screens";
}
if (embedded) document.body.classList.add("camera-embed");

function cameraPose(name) {
  const [eye, at] = cameras[name].map(v => new THREE.Vector3(...v));
  const aspect = camera.aspect;
  // Frame both instruments even on a narrow phone.
  const factor = policyMode && name === "screens"
    ? Math.max(3.45, 8.38 / aspect) / eye.distanceTo(at)
    : Math.max(1, 1.75/aspect);
  eye.sub(at).multiplyScalar(factor).add(at);
  return {eye, at};
}
function chooseView(name, snap=false) {
  if (!camera) return;
  activeView = name;
  targetView = cameraPose(name);
  if (snap) {
    camera.position.copy(targetView.eye);
    orbit.target.copy(targetView.at);
    orbit.update();
    targetView = null;
  }
  for (const button of views) button.setAttribute("aria-pressed", String(button.dataset.camera === name));
}
function displaySurface(mesh) {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;canvas.height = 576;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8,renderer.capabilities.getMaxAnisotropy());
  mesh.material = new THREE.MeshBasicMaterial({map:texture, toneMapped:false});
  return {ctx:canvas.getContext("2d"),texture};
}
function drawDisplay(face, checked, observation) {
  const ctx = face.ctx, end = observation?.elapsed_ms || 0, start = end - 4000;
  const packets = observation?.packets || [], latest = packets.at(-1);
  const holding = latest && end - latest.at_ms >= observation.timeout_ms;
  const state = online ? (checked ? observation.state : latest ? holding ? "HOLDING" : "RECEIVING" : "WAITING") : "OFFLINE";
  const color = checked ? pixel(state) : "#8ce9e2";
  ctx.fillStyle = "#061a20";ctx.fillRect(0,0,1024,576);
  ctx.fillStyle = "#173235";ctx.fillRect(0,0,1024,76);
  ctx.textBaseline = "middle";ctx.textAlign = "left";
  ctx.font = "600 37px Segoe UI, Arial";ctx.fillStyle = "#ecfff2";
  ctx.fillText(checked ? "Freshness monitor" : "Basic display",34,39);
  ctx.textAlign = "right";ctx.font = "24px Consolas, monospace";ctx.fillStyle = "#becec7";ctx.fillText("ECG   I",985,40);
  ctx.textAlign = "left";ctx.font = "bold 41px Segoe UI, Arial";ctx.fillStyle = color;ctx.fillText(state,34,131);
  ctx.font = "24px Segoe UI, Arial";ctx.fillStyle = "#aac9c4";
  const validity = state === "STALE DATA" ? "Acquisition repeated" : state === "SIGNAL LOST" ? "Silence timeout" :
                   checked && state === "LIVE" ? "Acquisition advancing" : state === "RECEIVING" ? "Arrival trusted" :
                   state === "HOLDING" ? "Last received value" : "Awaiting signal";
  ctx.fillText(validity,36,178);
  ctx.textAlign = "right";ctx.fillStyle = color;ctx.font = "bold 105px Arial";
  ctx.fillText((online && (checked ? state === "LIVE" : latest)) ? "72" : "--",988,139);
  ctx.font = "20px Consolas, monospace";ctx.fillStyle = "#b7ccc2";ctx.fillText("SIM. BPM",987,198);
  const x = ms => 30 + (ms-start)*962/4000, y = v => 420-v*.174;
  ctx.strokeStyle = "#213e40";ctx.lineWidth = 1;
  for (let i=Math.ceil(start/200);i*200<=end;i++) {
    ctx.beginPath();ctx.moveTo(x(i*200),227);ctx.lineTo(x(i*200),482);ctx.stroke();
  }
  for (let i=-250;i<=1000;i+=250) {ctx.beginPath();ctx.moveTo(30,y(i));ctx.lineTo(995,y(i));ctx.stroke();}
  ctx.save();ctx.beginPath();ctx.rect(30,226,964,258);ctx.clip();
  ctx.strokeStyle = "#8af0d1";ctx.lineWidth = 3.5;ctx.lineJoin="round";ctx.lineCap="round";
  ctx.beginPath();
  let previous = null;
  if (online) for (const p of packets) {
    if (p.at_ms < start || p.at_ms > end) continue;
    p.samples.forEach((sample,i) => {
      const px = x(p.at_ms-(9-i)*4);
      if (!i && (!previous || p.at_ms-previous.at_ms>68)) ctx.moveTo(px,y(sample));
      else ctx.lineTo(px,y(sample));
    });
    previous = p;
  }
  ctx.stroke();ctx.restore();
  ctx.fillStyle="#173032";ctx.fillRect(0,500,1024,76);
  ctx.font="28px Consolas, monospace";ctx.fillStyle="#d1e4df";ctx.textAlign="left";
  ctx.fillText(checked ? "HIGH WATER   " + (online ? observation.high_water ?? "--" : "--") :
               "ACQ SEQ   " + (online ? latest?.seq ?? "--" : "--"),32,538);
  ctx.textAlign="right";ctx.font="25px Consolas, monospace";ctx.fillText("250 Hz  /  4 s",987,538);
  face.texture.needsUpdate=true;
}
function repaint() {
  monitorFaces.forEach((surface,index)=>drawDisplay(surface,Boolean(index),data));
}
function initRoom() {
  scene = new THREE.Scene();
  renderer = new THREE.WebGLRenderer({antialias:true,alpha:false,powerPreference:"high-performance"});
  renderer.setPixelRatio(embedded ? 1 : Math.min(window.devicePixelRatio || 1,1.7));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  box.append(renderer.domElement);
  camera = new THREE.PerspectiveCamera(36,1,.045,50);
  orbit = new OrbitControls(camera,renderer.domElement);
  orbit.enableDamping = true;orbit.dampingFactor=.12;orbit.enablePan=false;orbit.minDistance=1.25;orbit.maxDistance=8.2;
  orbit.minPolarAngle=.3;orbit.maxPolarAngle=Math.PI*.493;orbit.minAzimuthAngle=-1.34;orbit.maxAzimuthAngle=1.34;
  orbit.addEventListener("start",()=>{
    targetView = null;activeView = null;
    views.forEach(button=>button.setAttribute("aria-pressed","false"));
  });
  buildRoom(scene,renderer);
  rig = buildRig(scene, {policy: policyMode});
  monitorFaces = rig.screens.map(displaySurface);
  if (!policyMode) repaint();
  function resize() {
    const w=box.clientWidth,h=box.clientHeight;
    renderer.setSize(w,h,false);
    camera.aspect=w/h;camera.updateProjectionMatrix();
    if (activeView) chooseView(activeView,true);
  }
  resize();new ResizeObserver(resize).observe(box);
  const ray = new THREE.Raycaster();
  let down;
  box.addEventListener("pointerdown",e=>{down=[e.clientX,e.clientY];});
  box.addEventListener("pointerup",e=>{
    if (policyMode || !down || Math.hypot(down[0]-e.clientX,down[1]-e.clientY)>5) return;
    const r=box.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2((e.clientX-r.left)/r.width*2-1,1-(e.clientY-r.top)/r.height*2),camera);
    let node=ray.intersectObjects(scene.children,true)[0]?.object;
    while (node && !node.userData.action) node=node.parent;
    if (node?.userData.action) change(node.userData.action);
  });
  let lastTime=0;
  renderer.setAnimationLoop(ms=>{
    if (document.hidden || (embedded && (ms-lastTime<220 || !box.clientWidth || performance.now()-lastObservation>900))) return;
    const dt=Math.min(.12,(ms-lastTime)/1000);lastTime=ms;
    if(targetView) {
      const alpha=1-Math.exp(-dt*7);
      camera.position.lerp(targetView.eye,alpha);
      orbit.target.lerp(targetView.at,alpha);
      if(camera.position.distanceToSquared(targetView.eye)<1e-6) targetView=null;
    }
    rig.update?.(dt);
    orbit.update();
    renderer.render(scene,camera);
  });
}
function updateButtons() {
  const finished = ["PASS","FAIL"].includes(data?.verdict);
  for (const button of controls) {
    button.disabled = !online || busy || (button.dataset.action === "replay" && !data.replay_ready);
    button.setAttribute("aria-pressed",String(online && !finished && data?.mode === button.dataset.action.toUpperCase()));
  }
  el("preset").disabled=!online || busy || !preset;
  const hint=finished ? data.verdict + " · Final snapshot" : data?.running ? "Stage " + (data.stage_index+1) + " / " + data.plan.steps.length :
    online && !data.replay_ready ? "Warm-up " + (Math.max(0,3000-data.history_ms)/1000).toFixed(1) + " s" : "";
  write("hint",error || hint);
}
function present(d) {
  lastObservation=performance.now();
  data=d;online=!!d && !d.error;
  signalAlert?.(d);
  const p=d?.packets.at(-1);
  const state=online ? d.state : "OFFLINE";
  const repeated=p && p.high_water_before !== null && p.seq<=p.high_water_before;
  write("backend",online ? d.backend+(d.monitor_pid ? " · PID "+d.monitor_pid : "") : "Receiver unavailable");
  document.body.dataset.state=state;write("state",state);
  write("seq",online && p ? "#"+p.seq : "--");write("high",online && d.high_water!==null ? "#"+d.high_water : "--");
  const key=state==="SIGNAL LOST" ? "loss_ms" : state==="LIVE" && d?.metrics.recovery_ms!=null ? "recovery_ms":"replay_ms";
  const duration=online ? d.metrics[key] : null;
  const resolution=d?.clock_resolution_ns/1e6;
  write("interval-label",{loss_ms:"Silence to loss",replay_ms:"Replay detection",recovery_ms:"Recovery"}[key]);
  write("interval",duration==null ? "--" : duration===0 ? "Same tick" : duration<resolution ? "< "+resolution+" ms" : duration.toLocaleString("en-US",{maximumFractionDigits:3})+" ms");
  const strip=Array(40).fill("");
  if (online) for (const packet of d.packets) {
    const i=39-Math.floor((d.elapsed_ms-packet.at_ms)/40);
    if(i>=0 && i<40) strip[i]=packet.high_water_before!==null && packet.seq<=packet.high_water_before ? "repeat":"new";
  }
  slots.forEach((s,i)=>{s.dataset.type=strip[i];});
  const note=!online ? "Live observations unavailable." : !p ? "Awaiting a packet." :
    state==="SIGNAL LOST" ? "No new delivery for "+Math.round(d.elapsed_ms-p.at_ms)+" ms · timeout "+d.timeout_ms+" ms" :
    repeated ? "Acquisition #"+p.seq+" · first +"+(p.original_at_ms/1000).toFixed(3)+" s · redelivered +"+(p.at_ms/1000).toFixed(3)+" s" :
    "Acquisition #"+p.seq+" · delivered +"+(p.at_ms/1000).toFixed(3)+" s · 10 synthetic samples";
  write("proof",note);
  if(rig) rig.setMode(online ? d.mode : "OFFLINE");
  repaint();updateButtons();
}
async function api(url,body) {
  const opts=body===undefined ? {cache:"no-store"} : {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)};
  const r=await fetch(url,opts),result=await r.json();
  if(!r.ok) throw Error(result.error || "Unable to reach monitor.");
  return result;
}
async function poll() {
  const version=revision;
  try {
    if(!preset) preset=await api("/api/preset");
    const observed=await api("/api/state");
    if(!busy && version===revision) present(observed);
  } catch(e) {if(!busy && version===revision) present(null);}
  setTimeout(poll,120);
}
async function change(action) {
  if(policyMode || busy || !online) return;
  busy=true;revision++;error="";updateButtons();
  try{present(action==="run" ? await api("/api/run",preset) : await api("/api/control",{action}));}
  catch(e){error=e.message;}
  finally{busy=false;revision++;updateButtons();}
}
controls.forEach(button=>button.addEventListener("click",()=>change(button.dataset.action)));
views.forEach(button=>button.addEventListener("click",()=>chooseView(button.dataset.camera)));
el("preset").addEventListener("click",()=>change("run"));
el("expand").addEventListener("click",async()=>{
  try{if(document.fullscreenElement) await document.exitFullscreen();else await document.documentElement.requestFullscreen();}
  catch{
    error="Full screen is unavailable in this browser.";
    if (policyMode) write("policy-error", error); else updateButtons();
  }
});
try{initRoom();}catch(e){
  const msg=el("graphics-error");msg.hidden=false;
  msg.textContent=policyMode ? "WebGL is unavailable. Use the synchronized receiver readouts and timeline below."
                             : "3D rendering unavailable. Enable WebGL or open the Workbench for the same live run.";
  if (policyMode) document.body.classList.add("policy-no-webgl");
  console.error(e);
}
if (policyMode) {
  import("./policy-bench.js")
    .then(module => module.startPolicyBench(rig, monitorFaces))
    .catch(error => {
      write("backend", "Archive unavailable");
      write("policy-error", error.message || "The recorded evidence could not be opened.");
    });
} else if (embedded) {
  updateButtons();
  window.addEventListener("message",event=>{
    if (event.origin===location.origin && event.source===window.parent && event.data?.type==="ecg.observation")
      present(event.data.observation);
  });
} else {updateButtons(); poll();}
