import {createCardiacScene} from "./cardiac-scene.js";
import {sampleBeat} from "./cardiac-model.js";
import {createSectionSampler} from "./cardiac-section.js";
import {createSectionView} from "./section-view.js";
import {createStackView} from "./stack-view.js";
import {createStackCaliper} from "./stack-caliper.js";
import {createCaliperCheck} from "./caliper-check.js";
import {createStackCheck} from "./stack-check.js";
import {createStackReview} from "./stack-review.js";

const depths=[-48,-36,-24,-12,0,12,24,36,48], phases=[0,365], avDelay=90;
const byId=id=>document.getElementById(id);
const nearest=(values,n)=>values.reduce((best,current)=>Math.abs(current-n)<Math.abs(best-n)?current:best);
const signed=n=>(n<0?"−":n>0?"+":"")+Math.abs(n).toFixed(1);
const number=n=>Number(n).toLocaleString("en-US",{maximumFractionDigits:0});
const query=new URL(location.href).searchParams;
let time=nearest(phases,Number(query.get("beat"))||0);
let index=depths.indexOf(nearest(depths,Number(query.get("depth"))||0));
let heart=null,asset=null,evidence=null,phaseSections=new Map(),displayBounds=null;
let scanTimer=null,resumable=false;
const reduced=matchMedia("(prefers-reduced-motion: reduce)");

const stack=createStackView(byId("stack-canvas"),{onSelect:next=>choose(time,next)});
const flat=createSectionView(byId("slice-canvas"),byId("flat-structure"),byId("slice-clock"),()=>{});
const check=createStackCheck(byId("stack-live"));
let checkDraft;
const caliper=createStackCaliper(byId("stack-caliper"),{
  flat, onChange:value=>review.setCaliper(value),
  onOpen:()=>{if(scanTimer!==null)stopScan(true);},
  onDraftChange:value=>{
    const panel=byId("caliper-qnx");
    if(panel){checkDraft??=createCaliperCheck(panel);checkDraft(value);}
  }
});
let openCaliper=query.get("measure")==="1";
const review=createStackReview(byId("stack-review"),{
  onCaliperChange:value=>caliper.setMeasurement(value),
  openPose:(atTime,depth)=>choose(nearest(phases,atTime),depths.indexOf(nearest(depths,depth))),
  getSection:(atTime,depth)=>phaseSections.get(atTime)?.[depths.indexOf(depth)]||null
});
const profile=byId("profile-canvas");
let chartArea=null;
const findCase=(atTime,depth)=>evidence?.cases.find(c=>c.time_ms===atTime && c.depth===depth) || null;

async function getJSON(path){
  const response=await fetch(path);
  if(!response.ok)throw new Error("HTTP "+response.status);
  return response.json();
}

function chart(){
  const rect=profile.getBoundingClientRect(),w=Math.round(rect.width),h=Math.round(rect.height);
  const ctx=profile.getContext("2d");
  if(!ctx||!evidence||!w||!h)return;
  const ratio=Math.min(2,window.devicePixelRatio||1);
  profile.width=Math.round(w*ratio);profile.height=Math.round(h*ratio);
  ctx.setTransform(ratio,0,0,ratio,0,0);ctx.lineJoin="round";
  const x0=39,x1=w-18,y0=10,y1=h-22,values=phases.map(t=>depths.map(d=>findCase(t,d).perimeter_mm));
  const lo=Math.floor(Math.min(...values.flat())/200)*200,hi=Math.ceil(Math.max(...values.flat())/200)*200;
  const x=i=>x0+(x1-x0)*i/8,y=n=>y1-(n-lo)/(hi-lo||1)*(y1-y0);
  chartArea={x0,x1};
  ctx.fillStyle="rgba(124,203,195,.07)";ctx.fillRect(x(index)-9,0,18,y1+3);
  ctx.font='10px Consolas,monospace';ctx.textAlign="right";ctx.textBaseline="middle";
  for(let v=lo;v<=hi;v+=200){
    ctx.strokeStyle="#32484a";ctx.lineWidth=.7;ctx.beginPath();ctx.moveTo(x0,y(v));ctx.lineTo(x1,y(v));ctx.stroke();
    ctx.fillStyle="#a6bcb7";ctx.fillText(number(v),x0-6,y(v));
  }
  ctx.strokeStyle="#7a9a95";ctx.setLineDash([2,3]);ctx.beginPath();ctx.moveTo(x(index),y0-4);ctx.lineTo(x(index),y1+4);ctx.stroke();ctx.setLineDash([]);
  for(const [phase,series] of values.entries()){
    const color=phase?"#efa18e":"#8cddda";ctx.strokeStyle=color;ctx.lineWidth=phase===phases.indexOf(time)?2:1.45;
    ctx.setLineDash(phase?[]:[5,3]);ctx.beginPath();
    series.forEach((n,i)=>i?ctx.lineTo(x(i),y(n)):ctx.moveTo(x(i),y(n)));
    ctx.stroke();ctx.setLineDash([]);
    series.forEach((n,i)=>{
      const r=i===index?3.8:2.2,px=x(i),py=y(n);
      ctx.beginPath();
      if(phase){ctx.moveTo(px,py-r);ctx.lineTo(px+r,py);ctx.lineTo(px,py+r);ctx.lineTo(px-r,py);ctx.closePath();}
      else ctx.arc(px,py,r,0,Math.PI*2);
      ctx.fillStyle=i===index?color:"#142226";ctx.fill();ctx.strokeStyle=color;ctx.lineWidth=1.15;ctx.stroke();
    });
  }
  ctx.textAlign="center";ctx.fillStyle="#b7cbc5";
  [0,2,4,6,8].forEach(i=>ctx.fillText(signed(findCase(0,depths[i]).offset_mm),x(i),h-8));
}

function updateLocation(){
  const url=new URL(location.href);
  url.searchParams.set("beat",time);url.searchParams.set("depth",depths[index]);
  if(location.href!==url.href)history.replaceState(null,"",url);
}
function stopScan(remember=false){
  if(scanTimer!==null)clearTimeout(scanTimer);
  scanTimer=null;resumable=remember && index<depths.length-1;
  byId("scan-toggle").setAttribute("aria-pressed","false");
  byId("scan-label").textContent=resumable?"Resume scan":"Scan through";
}
function render(){
  const depth=depths[index],sections=phaseSections.get(time),section=sections?.[index];
  const record=findCase(time,depth);
  byId("slice-index").textContent=String(index+1).padStart(2,"0")+" / 09";
  byId("slice-prev").disabled=index===0;byId("slice-next").disabled=index===depths.length-1;
  byId("phase-rest").setAttribute("aria-pressed",String(time===0));
  byId("phase-contraction").setAttribute("aria-pressed",String(time===365));
  const offset=record?.offset_mm??(section?section.offset*section.mmPerWorldUnit:null);
  byId("plane-offset").textContent=Number.isFinite(offset)?signed(offset):"—";
  byId("count-segments").textContent=record?number(record.segments):"—";
  byId("compute-time").textContent=record?(Number(record.worker_compute_ns)/1e6).toFixed(3)+" ms":"—";
  byId("native-messages").textContent=record?String(record.parts.length):"—";
  byId("native-surfaces").textContent=record?String(record.intersected_surfaces):"—";
  byId("native-roundtrip").textContent=record?(Number(record.roundtrip_ns)/1e6).toFixed(3)+" ms":"—";
  byId("profile-rest").textContent=evidence?number(findCase(0,depth).perimeter_mm)+" mm":"—";
  byId("profile-contract").textContent=evidence?number(findCase(365,depth).perimeter_mm)+" mm":"—";
  byId("slice-clock").textContent=time+" ms";
  profile.setAttribute("aria-valuenow",index+1);
  profile.setAttribute("aria-valuetext","Section "+(index+1)+", "+(Number.isFinite(offset)?signed(offset)+" millimeters":depth+" percent"));
  byId("open-section").href="/physiology?scene=heart&view=section&plane=short&depth="+depth+"&beat="+time+"&av="+avDelay;
  if(section){
    heart.frame(sampleBeat(time,avDelay));
    stack.setSections(sections,displayBounds);stack.setSelected(index);
    flat.show({...section,bounds:displayBounds},time,true);
    byId("slice-canvas").setAttribute("aria-label","Short-axis atlas section "+(index+1)+", "+signed(offset)+" millimeters, at "+time+" milliseconds");
  }
  check.setPose({time,depth,archive:record,group:heart?.group,parts:asset?.parts,section,elf:evidence?.guest_elf_sha256});
  caliper.setPose({depth,time,rest:phaseSections.get(0)?.[index],contraction:phaseSections.get(365)?.[index],bounds:displayBounds});
  review.setPose({time,depth,archive:record,study:evidence});
  if(openCaliper && section && record){openCaliper=false;caliper.open();}
  byId("scan-toggle").disabled=!section;
  chart();
}
function choose(atTime,next,fromScan=false){
  if(!Number.isInteger(next)||next<0||next>=depths.length)return;
  if(!fromScan)stopScan();
  time=atTime;index=next;render();updateLocation();
}
function toggleScan(){
  if(scanTimer!==null){stopScan(true);return;}
  if(!resumable)choose(time,0,true);
  resumable=false;
  byId("scan-toggle").setAttribute("aria-pressed","true");byId("scan-label").textContent="Pause scan";
  const next=()=>{
    if(index>=8){stopScan();byId("stack-status").textContent="Scan complete. Section 9 selected.";return;}
    choose(time,index+1,true);
    scanTimer=setTimeout(next,reduced.matches?1200:680);
  };
  scanTimer=setTimeout(next,reduced.matches?1200:680);
}
byId("scan-toggle").addEventListener("click",toggleScan);
for(const [id,t] of [["phase-rest",0],["phase-contraction",365]])byId(id).addEventListener("click",()=>choose(t,index));
byId("slice-prev").addEventListener("click",()=>choose(time,index-1));
byId("slice-next").addEventListener("click",()=>choose(time,index+1));
byId("stack-spread").addEventListener("input",e=>{stack.setSpread(Number(e.target.value)/100);e.target.setAttribute("aria-valuetext",e.target.value+" percent");});
byId("reset-view").addEventListener("click",()=>stack.resetCamera());
for(const element of [profile,byId("stack-canvas")]){
  element.addEventListener("keydown",event=>{
    let selected={ArrowLeft:index-1,ArrowDown:index-1,ArrowRight:index+1,ArrowUp:index+1,Home:0,End:8}[event.key];
    if(selected===undefined)return;
    event.preventDefault();choose(time,Math.max(0,Math.min(8,selected)));
  });
}
profile.addEventListener("click",event=>{
  if(!chartArea)return;
  const fraction=(event.clientX-profile.getBoundingClientRect().left-chartArea.x0)/(chartArea.x1-chartArea.x0);
  choose(time,Math.max(0,Math.min(8,Math.round(8*fraction))));
});
new ResizeObserver(chart).observe(profile);
const pauseActiveScan=()=>{if(scanTimer!==null)stopScan(true);};
byId("stack-review").addEventListener("focusin",pauseActiveScan);
byId("stack-live").addEventListener("focusin",pauseActiveScan);
document.addEventListener("visibilitychange",()=>{if(document.hidden)pauseActiveScan();});
const fullButton=byId("full-view");
fullButton.hidden=!document.fullscreenEnabled;
fullButton.addEventListener("click",async()=>{
  try{if(document.fullscreenElement)await document.exitFullscreen();else await byId("stack-study").requestFullscreen();}
  catch{byId("stack-status").textContent="Full screen is unavailable in this window.";}
});
document.addEventListener("fullscreenchange",()=>{
  const label=document.fullscreenElement?"Exit full screen":"Enter full screen";
  fullButton.setAttribute("aria-label",label);fullButton.title=label;
});

function commonBounds(groups){
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  for(const samples of groups)for(const section of samples)for(const path of section.paths){
    for(let i=0;i<path.points.length;i+=2){
      const x=path.points[i],y=path.points[i+1];
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);minY=Math.min(minY,y);maxY=Math.max(maxY,y);
    }
  }
  const dx=(maxX-minX)*.04,dy=(maxY-minY)*.04;
  return {minX:minX-dx,maxX:maxX+dx,minY:minY-dy,maxY:maxY+dy};
}
async function loadAtlas(){
  try{
    const data=await getJSON("/heart-anatomy.json");
    const model=createCardiacScene(data),sampler=createSectionSampler(model.group,data.parts,data.millimetersPerUnit),cache=new Map();
    for(const t of phases){
      model.frame(sampleBeat(t,avDelay));
      cache.set(t,depths.map(d=>sampler.sample("short-axis",d)));
    }
    asset=data;heart=model;phaseSections=cache;displayBounds=commonBounds(cache.values());
    byId("stack-loading").hidden=true;
  }catch{byId("stack-loading").textContent="The atlas could not be loaded. Reload this study to try again.";}
  render();
}
async function loadEvidence(){
  try{
    const data=await getJSON("/api/sections/stack");
    if(!phases.every(t=>depths.every(d=>data.cases?.some(c=>c.time_ms===t&&c.depth===d&&c.av_delay_ms===avDelay&&Number.isFinite(c.perimeter_mm)))))throw new Error("Incomplete QNX capture");
    evidence=data;byId("profile-message").hidden=true;
  }catch{byId("profile-message").textContent="QNX records unavailable. Reload to reopen the profile.";}
  render();
}
render();
Promise.all([loadAtlas(),loadEvidence()]);
