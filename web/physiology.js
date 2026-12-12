import * as THREE from "./three.module.js";
import {OrbitControls} from "./OrbitControls.js";
import {CYCLE_MS,DEFAULT_AV_DELAY,sampleBeat,electrodePair,leadVoltage,potentialAt} from "./cardiac-model.js";
import {setupBlindSpot} from "./blind-spot.js";
import {createCardiacScene} from "./cardiac-scene.js";
import {createSectionView} from "./section-view.js";
import {saveSectionImage} from "./section-image.js";

const $=id=>document.getElementById(id);
const url=new URL(location.href);
const clamp=(value,lo,hi)=>Math.min(hi,Math.max(lo,value));
const num=(value,digits=2)=>Number(value).toLocaleString("en-US",{minimumFractionDigits:digits,maximumFractionDigits:digits});
const sceneTitles={heart:"Cardiac activation",field:"Electrode field"};
const presets={I:0,II:60,III:120};
const reducedMotion=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
function integerParam(key,lo,hi,fallback){
  const text=url.searchParams.get(key);
  if(text===null || !/^\d+$/.test(text))return fallback;
  const value=Number(text);
  return value>=lo && value<=hi ? value : fallback;
}
let av=integerParam("av",40,200,DEFAULT_AV_DELAY),time=integerParam("beat",0,CYCLE_MS-1,100+av+43);
let rate=1,playing=url.searchParams.get("play")==="1" && !reducedMotion;
let inside=url.searchParams.get("view")==="section", preset=url.searchParams.get("plane")==="short"?"short-axis":"four-chamber";
let depth=Math.round(clamp(Number(url.searchParams.get("depth")) || 0,-100,100)), latestSection=null, revision=0;
let showActivation=url.searchParams.has("map")?url.searchParams.get("map")!=="0":!inside;
let angle=60,reversed=false,pair=electrodePair(angle,false);
let active=url.searchParams.get("scene")==="field"?"field":"heart",labelsOn=true,cutaway=false;
let displaySample=sampleBeat(time,av),lastStamp=0,phaseStart=-1,phaseRecords=[],ecgSamples=[];
let renderer=null,camera=null,world=null,orbit=null,redraw=true;
const modules={},loaders={},labelNodes=[],anchor=new THREE.Vector3();
const fieldHost=$("field-controls"),blind=setupBlindSpot($("blind-spot"));
const sectionPlot=createSectionView($("section-canvas"),$("section-structures"),$("section-clock"),()=>{redraw=true;});
const insideActive=()=>active==="heart" && inside;
const phaseText=name=>{
  const s=name.toLowerCase();
  if(s.includes("atrial") && !s.includes("ventric"))return "Electrical activation spreads across the modeled atria.";
  if(s.includes("delay") || s.includes("nodal"))return "The atrioventricular delay separates atrial and ventricular activation.";
  if(s.includes("recovery") || s.includes("repol"))return "The modeled ventricular tissue returns toward its resting electrical state.";
  if(s.includes("ventric") && (s.includes("activ") || s.includes("depol")))return "The ventricular activation front advances through the chamber walls.";
  if(s.includes("plateau") || s.includes("activated"))return "Ventricular activation has completed. The recovery phase follows.";
  return "The electrical vector follows the selected point in the modeled beat.";
};
function updateRoute() {
  const link=new URL(location.href);link.searchParams.set("scene",active);
  if(link.searchParams.has("beat") && !playing)link.searchParams.set("beat",String(Math.round(time)%CYCLE_MS));
  if(av!==DEFAULT_AV_DELAY || link.searchParams.has("av"))link.searchParams.set("av",String(av));
  if (playing) link.searchParams.set("play","1"); else link.searchParams.delete("play");
  if (insideActive()) {
    link.searchParams.set("view","section");
    if(preset==="short-axis")link.searchParams.set("plane","short");else link.searchParams.delete("plane");
    if(depth)link.searchParams.set("depth",String(depth));else link.searchParams.delete("depth");
  } else {for(const key of ["view","plane","depth"])link.searchParams.delete(key);}
  if (!showActivation) link.searchParams.set("map","0"); else if(insideActive())link.searchParams.set("map","1");else link.searchParams.delete("map");
  history.replaceState(null,"",link.pathname+link.search);
}
function element(type,label) {
  const e=document.createElement(type);if(label!==undefined)e.textContent=label;return e;
}
function setupInputs() {
  const avInput=$("av-delay");avInput.min="40";avInput.max="200";avInput.step="1";avInput.value=String(av);
  $("av-min").textContent="40 ms";$("av-max").textContent="200 ms";
  const lead=$("lead-select");lead.replaceChildren();
  for(const [value,name] of Object.entries({I:"Lead I",II:"Lead II",III:"Lead III",custom:"Custom axis"})){
    const opt=element("option",name);opt.value=value;lead.append(opt);
  }
  lead.value="II";$("beat-time").max=String(CYCLE_MS-1);
  $("beat-length").textContent=CYCLE_MS+" ms / cycle";
  fieldHost.innerHTML='<div class="setting-label"><label for="field-angle">Lead axis</label><output id="angle-readout" for="field-angle">60°</output></div><input id="field-angle" type="range" min="0" max="180" value="60" step="1"><div class="bounds"><span>0°</span><span>180°</span></div><div class="polarity-row"><button id="reverse-lead" type="button" aria-pressed="false">Reverse polarity</button></div><dl class="electrode-readout"><div><dt>Positive electrode</dt><dd id="potential-positive">—</dd></div><div><dt>Negative electrode</dt><dd id="potential-negative">—</dd></div></dl>';
}
function setPlaying(on) {
  playing=on;lastStamp=0;updateRoute();
  $("beat-play").setAttribute("aria-pressed",String(on));$("beat-play").textContent=on?"Pause beat":"Play beat";
}
function seek(value) {
  time=clamp(Math.round(value),0,CYCLE_MS-1);setPlaying(false);updateFrame();
}
function rebuildBeat() {
  const phases=[];
  for(let t=0;t<CYCLE_MS;t++){
    const s=sampleBeat(t,av);
    if (!phases.length || phases.at(-1).name!==s.phase) phases.push({name:s.phase,start:t,end:CYCLE_MS});
  }
  phases.forEach((r,i)=>{r.end=phases[i+1]?.start ?? CYCLE_MS;});
  phaseRecords=phases;phaseStart=-1;
  const host=$("phase-times");host.replaceChildren();
  for (const item of phases) {
    const btn=element("button");btn.type="button";btn.className="phase-row";btn.dataset.start=item.start;
    btn.append(element("span",item.name),element("small",item.start+"–"+item.end+" ms"));
    btn.addEventListener("click",()=>seek(Math.floor((item.start+item.end)/2)));host.append(btn);
  }
  rebuildWave();
}
function rebuildWave(){
  pair=electrodePair(angle,reversed);
  ecgSamples=Array.from({length:CYCLE_MS+1},(_,i)=>leadVoltage(sampleBeat(i===CYCLE_MS?CYCLE_MS-1:i,av).dipole,pair));
}
function leadName(){
  const preset=Object.entries(presets).find(([,deg])=>deg===angle)?.[0];
  return (preset?"Lead "+preset:"Axis "+angle+"°")+(reversed?" · reversed":"");
}
function updateFrame() {
  displaySample=sampleBeat(time,av);
  $("beat-clock").textContent=Math.round(time)+" ms";$("beat-time").value=String(Math.round(time));
  const stage=phaseRecords.find(r=>time>=r.start && time<r.end);
  if(stage && phaseStart!==stage.start){
    phaseStart=stage.start;$("stage-name").textContent=displaySample.phase;$("phase-detail").textContent=phaseText(displaySample.phase);
    for(const btn of $("phase-times").children)btn.setAttribute("aria-pressed",String(Number(btn.dataset.start)===phaseStart));
  }
  const voltage=leadVoltage(displaySample.dipole,pair);
  $("trace-lead").textContent=leadName();$("sample-value").textContent=(voltage>0?"+":"")+num(voltage,3)+" a.u.";
  $("av-readout").textContent=av+" ms";$("angle-readout").textContent=angle+"°";
  $("potential-positive").textContent=num(potentialAt(pair.positive,displaySample.dipole),3)+" a.u.";
  $("potential-negative").textContent=num(potentialAt(pair.negative,displaySample.dipole),3)+" a.u.";
  $("field-controls").hidden=active!=="field" && $("lead-select").value!=="custom" && !reversed;
  applyScene();
  $("viewport").dataset.phase=displaySample.phase;$("viewport").dataset.timeMs=Math.round(time);
  drawECG();redraw=true;
}
function applyScene(){
  $("blind-spot").hidden=active!=="field";
  if(active==="field"){
    const projected=blind.observe(displaySample,pair,angle,reversed);
    modules.field?.frame({...displaySample,dipole:projected},pair,angle,reversed);
  } else {
    modules.heart?.frame(displaySample,pair,angle,reversed);
    if(insideActive())refreshSection();
  }
}
function refreshSection() {
  const m=modules.heart;
  if(!insideActive() || !m)return;
  const selection=sectionPlot.selectedName();
  const section=m.sampleSection(preset,depth,selection);
  if(!section)return;
  latestSection=section;sectionPlot.show(section,time,labelsOn);
  const stackBeat = Math.abs(time - 365) < Math.min(time, CYCLE_MS - time) ? 365 : 0;
  const stackDepth = preset === "short-axis" ? clamp(Math.round(depth / 12) * 12,-48,48) : 0;
  const stackHref = "/stack?beat=" + stackBeat + "&depth=" + stackDepth;
  if ($("open-stack").getAttribute("href") !== stackHref) $("open-stack").setAttribute("href", stackHref);
  if(!exportBusy)$("export-section-image").disabled=false;
  if(selection!==sectionPlot.selectedName())m.sampleSection(preset,depth,sectionPlot.selectedName());
  const offset=section.offset*section.mmPerWorldUnit;
  $("section-depth-value").textContent=depth===0 ? "Center" : Number.isFinite(offset) ? (offset>0?"+":"")+offset.toFixed(1)+" mm" : (depth>0?"+":"")+depth+"%";
  redraw=true;
}
let nativePanel=null;
function frozenSectionRequest(){
  const heart=modules.heart;
  if(!heart || !insideActive() || !latestSection)throw new Error("Open an anatomical section before verification.");
  setPlaying(false);time=clamp(Math.round(time),0,CYCLE_MS-1);updateFrame();
  return {heartGroup:heart.group,parts:heart.sourceDescriptions,result:latestSection,timeMs:time,avDelayMs:av};
}
function loadNativePanel(){
  if(nativePanel)return;
  const host=$("section-qnx");host.textContent="Opening QNX verifier…";
  nativePanel=import("./section-qnx.js").then(({setupSectionQnx})=>setupSectionQnx(host,frozenSectionRequest)).catch(()=>{
    nativePanel=null;host.replaceChildren();const retry=element("button","Reload QNX verifier");retry.type="button";
    retry.addEventListener("click",loadNativePanel);host.append(retry);
  });
}
function updateSectionControls(){
  const open=insideActive();document.body.dataset.inside=String(open);$("anatomy-views").dataset.section=String(open);
  for(const id of ["section-tools","section-pane","locator-heading","section-qnx"])$(id).hidden=!open;
  if(open)loadNativePanel();
  $("inside-heart").hidden=active!=="heart";$("inside-heart").setAttribute("aria-pressed",String(open));
  $("cutaway").hidden=open || active!=="heart";$("section-long").setAttribute("aria-pressed",String(preset==="four-chamber"));
  $("section-short").setAttribute("aria-pressed",String(preset==="short-axis"));$("section-depth").value=String(depth);
  $("section-depth").setAttribute("aria-label",(preset==="short-axis"?"Ventricular short-axis":"Four-chamber")+" plane offset");
  $("view-subtitle").textContent=active==="field"?"Idealized volume conductor":open?"Section explorer":cutaway?"Anterior cutaway":"Anatomical surface";
  if(!open) {latestSection=null;modules.heart?.disableSection();if(active==="heart")modules.heart?.setCutaway(cutaway);}
}
function changeLead(){
  $("field-angle").value=String(angle);
  $("reverse-lead").setAttribute("aria-pressed",String(reversed));
  const detected=Object.entries(presets).find(([,deg])=>deg===angle)?.[0];
  $("lead-select").value=detected || "custom";
  rebuildWave();updateFrame();
}
function cameraPreset() {
  if (!renderer || !modules[active]) return;
  const {eye,target}=modules[active].view;
  const targetUp=insideActive() && latestSection?new THREE.Vector3(...latestSection.frame.up):new THREE.Vector3(0,1,0);
  if(camera.up.distanceToSquared(targetUp)>1e-8){orbit.dispose();camera.up.copy(targetUp);configureOrbit(renderer.domElement);}
  camera.position.fromArray(eye);orbit.target.fromArray(target);
  if(insideActive() && latestSection){
    const frame=latestSection.frame;
    const aim=new THREE.Vector3(...frame.origin);
    orbit.target.copy(aim).multiplyScalar(.38);
    camera.position.copy(orbit.target).addScaledVector(new THREE.Vector3(...frame.normal),3.4)
      .addScaledVector(new THREE.Vector3(...frame.right),-.95).addScaledVector(new THREE.Vector3(...frame.up),.55);
  }
  const ratio=$("viewport").clientWidth/$("viewport").clientHeight;
  if(ratio<1.22)camera.position.sub(orbit.target).multiplyScalar(1.18).add(orbit.target);
  camera.lookAt(orbit.target);orbit.update();redraw=true;
}
function makeLabels() {
  $("scene-labels").replaceChildren();labelNodes.length=0;
  for(const spec of modules[active]?.labels || []) {
    if(!spec.position)continue;
    const el=element("div");el.className="spatial-label"+(spec.side<0?" negative":"");
    el.append(element("span",spec.text));$("scene-labels").append(el);labelNodes.push({el,spec});
  }
}
function moveLabels() {
  const vp=$("viewport"),w=vp.clientWidth,h=vp.clientHeight,data=modules[active];
  if(!data || !camera)return;
  for(const {el,spec} of labelNodes) {
    const atrial=time<displaySample.qrsOnsetMs;
    const relevant=!spec.family || (atrial?spec.family==="atrial":spec.family==="ventricular");
    if(insideActive() || !labelsOn || !relevant || (active==="heart" && spec.cut!==cutaway)) {el.hidden=true;continue;}
    const coords=typeof spec.position==="function"?spec.position():spec.position;
    if(coords?.isVector3)anchor.copy(coords);else anchor.fromArray(coords);
    anchor.applyMatrix4(data.group.matrixWorld).project(camera);
    const x=(anchor.x*.5+.5)*w,y=(.5-anchor.y*.5)*h;
    el.hidden=anchor.z>1 || anchor.z< -1 || x<0 || x>w || y<0 || y>h;
    el.style.left=x+"px";el.style.top=y+"px";
  }
}
function addLight(color,intensity,pos) {
  const lamp=new THREE.DirectionalLight(color,intensity);lamp.position.fromArray(pos);world.add(lamp);return lamp;
}
function configureOrbit(canvas){
  orbit=new OrbitControls(camera,canvas);orbit.enablePan=false;orbit.enableDamping=true;orbit.dampingFactor=.14;
  orbit.minDistance=1.75;orbit.maxDistance=8;orbit.minPolarAngle=.12;orbit.maxPolarAngle=Math.PI-.14;
  orbit.addEventListener("change",()=>{redraw=true;});
}
function setupRenderer(){
  try {
    renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:"high-performance"});
    renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.04;
    renderer.setClearColor(0x102529,0);renderer.localClippingEnabled=true;
    renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
    renderer.setPixelRatio(Math.min(2,devicePixelRatio || 1));
    world=new THREE.Scene();world.add(new THREE.HemisphereLight(0xffeee0,0x384e57,.88));
    const key=addLight(0xffece1,2.75,[-3.4,4.3,4.4]);key.castShadow=true;key.shadow.mapSize.set(1024,1024);
    Object.assign(key.shadow.camera,{left:-1.7,right:1.7,top:1.7,bottom:-1.7,near:.2,far:14});key.shadow.camera.updateProjectionMatrix();
    key.shadow.bias=-.0002;key.shadow.normalBias=.012;
    addLight(0xc5dbef,.8,[3.4,.8,2.7]);addLight(0xf4cbb3,1.45,[2,2,-3.6]);
    camera=new THREE.PerspectiveCamera(37,1,.025,60);
    const canvas=renderer.domElement;canvas.setAttribute("aria-hidden","true");
    $("viewport").prepend(canvas);
    configureOrbit(canvas);
    canvas.addEventListener("webglcontextlost",event=>{event.preventDefault();$("scene-message").hidden=false;$("scene-message").textContent="The 3D display was interrupted. Reload to restore it.";});
    new ResizeObserver(()=>{const rect=$("viewport").getBoundingClientRect();if(rect.width<=0 || rect.height<=0)return;
      renderer.setSize(rect.width,rect.height,false);camera.aspect=rect.width/rect.height;camera.updateProjectionMatrix();redraw=true;
    }).observe($("viewport"));
  } catch(e) {
    $("scene-message").textContent="3D is unavailable in this browser. The beat controls and modeled ECG remain available.";
  }
}
function showCredits(asset) {
  const div=$("anatomy-source");div.replaceChildren();
  const line=typeof asset.name==="string"?asset.name:"Anatomical heart surface";
  const source=typeof asset.source==="string"?asset.source:asset.source?.url;
  const license=typeof asset.license==="string"?asset.license:asset.license?.name;
  div.append(document.createTextNode(line+(license?" · "+license:"")+" "));
  for (const [label,address] of [["Heart atlas ↗",source],["Vasculature atlas ↗",asset.vesselSource]]) {
    if (!address || !/^https?:\/\//.test(address)) continue;
    const link=element("a",label);link.href=address;link.target="_blank";link.rel="noopener noreferrer";
    div.append(document.createTextNode(" "),link);
  }
}
async function getScene(key) {
  if(modules[key])return modules[key];
  if(!loaders[key])loaders[key]=(async()=>{
    if(key==="heart") {
      const response=await fetch("/heart-anatomy.json");
      if(!response.ok)throw new Error("The anatomical surface could not be opened.");
      const asset=await response.json();showCredits(asset);return createCardiacScene(asset);
    }
    const {createFieldScene}=await import("./electrode-scene.js");
    return await createFieldScene();
  })();
  const result=await loaders[key];
  if(!modules[key]) {modules[key]=result;result.group.visible=false;world?.add(result.group);}
  return result;
}
function renderLegend(){
  const legend=$("viewport-legend");legend.replaceChildren();
  const entries=insideActive()?[["#95cbbb","Section plane"]]:active==="heart"?(showActivation?[["#bd7869","Tissue"],["#ebbd76","Activation front"],["#85bbac","Recovery"]]:[["#ad6a62","Myocardium"],["#baa38b","Valve"],["#6a819c","Venous vessel"]]):
    [["#70a4cb","Negative potential"],["#dda175","Positive potential"]];
  for(const [color,label] of entries){const s=element("span"),dot=element("i");dot.style.background=color;s.append(dot,document.createTextNode(label));legend.append(s);}
}
async function switchScene(key) {
  const requested=++revision;
  active=key;document.body.dataset.scene=key;updateRoute();
  $("scene-heart").setAttribute("aria-pressed",String(key==="heart"));$("scene-field").setAttribute("aria-pressed",String(key==="field"));
  $("scene-title").textContent=sceneTitles[key];$("view-subtitle").textContent=key==="heart"?(cutaway?"Anterior cutaway":"Anatomical surface"):"Idealized volume conductor";
  $("viewport").setAttribute("aria-label",(key==="heart"?"Interactive 3D anatomical heart":"Interactive 3D electrode field")+". Drag to rotate, scroll or pinch to zoom.");
  $("cutaway").hidden=key!=="heart";$("activation-map").hidden=key!=="heart";
  updateSectionControls();renderLegend();
  for(const [k,m] of Object.entries(modules))m.group.visible=k===key;
  makeLabels();updateFrame();
  if(!renderer && !insideActive())return;
  if(renderer){$("scene-message").hidden=false;$("scene-message").textContent="Opening "+sceneTitles[key].toLowerCase()+"…";}
  try {
    const m=await getScene(key);if(revision!==requested)return;
    if(insideActive()){
      const {createSectionSampler}=await import("./cardiac-section.js");if(revision!==requested)return;
      m.prepareSections(createSectionSampler);
    }
    for(const [k,mod] of Object.entries(modules))mod.group.visible=k===key;
    if(key==="heart"){if(!insideActive())m.setCutaway(cutaway);m.setActivationMap(showActivation);}
    applyScene();cameraPreset();makeLabels();$("scene-message").hidden=Boolean(renderer);redraw=true;
  }catch(error){if(revision===requested){$("scene-message").hidden=false;$("scene-message").textContent=error.message || "The selected scene could not be opened.";loaders[key]=null;}}
}


function drawECG(){
  const canvas=$("ecg-trace"),box=canvas.getBoundingClientRect();
  drawTrace(canvas,box.width,box.height,Math.min(2,devicePixelRatio || 1));
}
function drawTrace(canvas,w,h,scale){
  if(!w || !h || !ecgSamples.length)return;
  const cw=Math.round(w*scale),ch=Math.round(h*scale);
  if(canvas.width!==cw || canvas.height!==ch){canvas.width=cw;canvas.height=ch;}
  const ctx=canvas.getContext("2d");if(!ctx)return;
  ctx.setTransform(scale,0,0,scale,0,0);
  const small=w<550,l=small?30:44,r=w-12,t=12,b=h-18;
  const x=ms=>l+(r-l)*ms/CYCLE_MS, y=v=>t+(b-t)*(.5-v/4.8);
  ctx.fillStyle="#0b1c22";ctx.fillRect(0,0,w,h);
  const current=phaseRecords.find(p=>time>=p.start && time<p.end);
  if(current){ctx.fillStyle="#112b2c";ctx.fillRect(x(current.start),t,x(current.end)-x(current.start),b-t);}
  ctx.font="9px Consolas, monospace";ctx.textBaseline="middle";ctx.lineWidth=1;
  for(let ms=0;ms<=CYCLE_MS;ms+=40){
    const px=x(ms);ctx.strokeStyle=ms%200?"#152c32":"#2e474d";ctx.beginPath();ctx.moveTo(px,t);ctx.lineTo(px,b);ctx.stroke();
    if(ms%200===0){ctx.fillStyle="#abbfc0";ctx.textAlign="center";ctx.fillText(ms+"",px,h-7);}
  }
  for(const v of [-2,-1,0,1,2]){
    const py=y(v);ctx.strokeStyle=v===0?"#486167":"#21383e";ctx.beginPath();ctx.moveTo(l,py);ctx.lineTo(r,py);ctx.stroke();
    if(v%2===0){ctx.textAlign="right";ctx.fillStyle="#9eb5b9";ctx.fillText(v>0?"+"+v:v+"",l-5,py);}
  }
  ctx.strokeStyle="#9dddc3";ctx.lineWidth=1.8;ctx.beginPath();
  ecgSamples.forEach((v,i)=>{if(!i)ctx.moveTo(x(i),y(v));else ctx.lineTo(x(i),y(v));});ctx.stroke();
  ctx.textAlign="center";ctx.font="600 9px Consolas,monospace";ctx.fillStyle="#b8ccb9";
  for(const [label,ms] of [["P",60],["QRS",displaySample.qrsOnsetMs+36],["T",displaySample.qrsOnsetMs+258]])ctx.fillText(label,x(ms),7);
  const px=x(time),py=y(leadVoltage(displaySample.dipole,pair));
  ctx.strokeStyle="#ffcb87";ctx.setLineDash([3,3]);ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(px,t);ctx.lineTo(px,b);ctx.stroke();ctx.setLineDash([]);
  ctx.fillStyle="#ffcf8f";ctx.beginPath();ctx.arc(px,py,3.2,0,Math.PI*2);ctx.fill();
}
let exportBusy=false;
async function exportCurrentSection() {
  if(!insideActive() || !latestSection || exportBusy)return;
  exportBusy=true;
  const button=$("export-section-image");button.disabled=true;button.textContent="Exporting…";
  try {
    await saveSectionImage({
      renderer,camera,world,section:latestSection,phase:displaySample.phase,time,cycle:CYCLE_MS,av,
      lead:leadName(),selection:$("section-structures").selectedOptions[0]?.textContent,
      sectionImage:(w,h)=>sectionPlot.image(w,h),traceImage:(w,h)=>{
        const target=document.createElement("canvas");drawTrace(target,w/2,h/2,2);return target;
      }
    });
    $("feedback").textContent="Section image exported.";button.textContent="Export image";
  } catch(error) {
    $("feedback").textContent="Unable to export this image.";
    button.title=error.message || "The image could not be exported.";button.textContent="Retry export";
  } finally {exportBusy=false;button.disabled=!latestSection;}
}
function loop(stamp) {
  if (playing && !document.hidden && (!renderer || modules[active])) {
    if(!lastStamp) lastStamp=stamp;
    // Keep the 3D pose, 2D section and ECG cursor on the same sampled frame.
    if(!insideActive() || stamp-lastStamp>=40){
      time=(time+(stamp-lastStamp)*rate)%CYCLE_MS;lastStamp=stamp;updateFrame();
    }
  } else lastStamp=stamp;
  if(renderer && !document.hidden){
    orbit.update();
    if(redraw){redraw=false;renderer.render(world,camera);moveLabels();}
  }
  requestAnimationFrame(loop);
}
setupInputs();setupRenderer();rebuildBeat();setPlaying(playing);
$("activation-map").setAttribute("aria-pressed",String(showActivation));
$("inside-heart").addEventListener("click",()=>{inside=!inside;switchScene("heart");});
function changePlane(value){preset=value;depth=0;updateSectionControls();refreshSection();cameraPreset();updateRoute();}
$("section-long").addEventListener("click",()=>changePlane("four-chamber"));$("section-short").addEventListener("click",()=>changePlane("short-axis"));
$("section-depth").addEventListener("input",event=>{depth=Number(event.target.value);refreshSection();updateRoute();});
$("export-section-image").addEventListener("click",exportCurrentSection);
$("section-center").addEventListener("click",()=>{depth=0;$("section-depth").value="0";refreshSection();updateRoute();});
$("section-structures").addEventListener("change",refreshSection);
$("section-canvas").addEventListener("click",refreshSection);
$("blind-spot").addEventListener("sourcechange",updateFrame);
$("scene-heart").addEventListener("click",()=>switchScene("heart"));
$("scene-field").addEventListener("click",()=>switchScene("field"));
$("reset-camera").addEventListener("click",cameraPreset);
$("activation-map").addEventListener("click",()=>{
  showActivation=!showActivation;modules.heart?.setActivationMap(showActivation);
  $("activation-map").setAttribute("aria-pressed",String(showActivation));renderLegend();updateRoute();redraw=true;
});
$("cutaway").addEventListener("click",()=>{
  cutaway=!cutaway;modules.heart?.setCutaway(cutaway);
  $("cutaway").setAttribute("aria-pressed",String(cutaway));
  $("view-subtitle").textContent=cutaway?"Anterior cutaway":"Anatomical surface";redraw=true;
});
$("toggle-labels").addEventListener("click",()=>{labelsOn=!labelsOn;sectionPlot.labels(labelsOn);$("toggle-labels").setAttribute("aria-pressed",String(labelsOn));redraw=true;});
$("beat-play").addEventListener("click",()=>setPlaying(!playing));
$("beat-speed").addEventListener("change",e=>{rate=Number(e.target.value);});
$("beat-time").addEventListener("input",e=>seek(Number(e.target.value)));
$("step-back").addEventListener("click",()=>seek(time-10));$("step-next").addEventListener("click",()=>seek(time+10));
$("av-delay").addEventListener("input",e=>{av=Number(e.target.value);rebuildBeat();updateFrame();updateRoute();});
$("lead-select").addEventListener("change",e=>{
  if(e.target.value==="custom"){$("field-controls").hidden=false;$("field-angle").focus();return;}
  angle=presets[e.target.value];changeLead();
});
$("field-angle").addEventListener("input",e=>{angle=Number(e.target.value);changeLead();});
$("reverse-lead").addEventListener("click",()=>{reversed=!reversed;changeLead();});
$("wave-title").title="Normalized units of the modeled potential difference between the two electrodes.";
new ResizeObserver(drawECG).observe($("ecg-trace"));
document.addEventListener("visibilitychange",()=>{lastStamp=0;});
document.addEventListener("keydown",e=>{
  if(e.target.closest("a,button,input,select,summary,textarea") || e.metaKey || e.ctrlKey || e.altKey)return;
  if(e.key===" "){e.preventDefault();setPlaying(!playing);}
  else if(e.key==="ArrowLeft" || e.key==="ArrowRight"){e.preventDefault();seek(time+(e.key==="ArrowLeft"?-10:10));}
});
switchScene(active);requestAnimationFrame(loop);

