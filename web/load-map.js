import {computeLoadMap,loadMapCsv,prepareLoadMap} from "./load-map-data.js";
import {createLoadProof} from "./load-map-proof.js";
import {casePanel,bindCaseReturn,loadMapUrl,loadSampleUrl,readLoadLink} from "./studio-load-link.js";

const root=document.getElementById("load-map"),el=id=>document.getElementById("lm-"+id);
const caseId=bindCaseReturn(el("return"),location.search),returnPanel=casePanel(location.search);
const raster=el("raster"),traces=el("traces");
const masks=["Neither load","75% only","145% only","Both loads"];
const phases={baseline:"Baseline",step:"Challenge",recovery:"Recovery"};
const colors=["#20343a","#78d8c5","#f5bc87","#b0b7e5"];
const mono='11px Consolas, "Courier New", monospace';
let sources,map,cursor,linkedLoad=145;
const proof=createLoadProof(document.getElementById("load-proof"),{
  onRestore(restored){setMap(restored);rememberCursor();}
});

function label(message,tone=""){
  el("status").textContent=message;el("status").dataset.tone=tone;
}
function rules(){
  return {direction:el("direction").value,thresholdMmhg:el("threshold").valueAsNumber,holdMs:el("hold").valueAsNumber};
}
function signed(number){
  return (number<0?"−":number>0?"+":"")+Math.abs(number).toFixed(8);
}
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
function setMap(value,position){
  map=value;el("rule").dataset.edited="false";
  el("sweep").href="/rule-sweep?"+new URLSearchParams({threshold:map.rule.thresholdMmhg,hold:map.rule.holdMs,direction:map.rule.direction});
  el("direction").value=map.rule.direction;el("threshold").value=map.rule.thresholdMmhg;el("hold").value=map.rule.holdMs;
  for(const load of [75,145])el("stops"+load).textContent=map.loads[load].scan.hits.length;
  el("unequal").textContent=(map.counts[1]+map.counts[2]).toLocaleString("en-US");
  el("total").textContent="/ "+map.sampleCount.toLocaleString("en-US");
  el("first").disabled=!map.firstDifference;
  el("first").title=map.firstDifference?"First unequal interval membership in beat and sample order":"Both recordings have the same interval membership at every sample";
  el("csv").disabled=false;el("apply").disabled=false;
  const start=position || map.firstDifference || map.beats[0].samples[0];
  seek(start.beat,start.timeMs,false);
  root.dataset.ready="true";
  label(map.firstDifference?"":"Both loads have the same confirmed interval membership at every sample.");
  proof.setMap(map);
}
function seek(beat,timeMs,remember=true){
  const line=map.beats[clamp(beat,1,map.beats.length)-1];
  cursor=line.samples[clamp(Math.round(timeMs/map.stepMs),0,line.samples.length-1)];
  root.dataset.beat=cursor.beat;root.dataset.timeMs=cursor.timeMs;root.dataset.mask=cursor.mask;
  el("beat").textContent=cursor.beat;el("time").textContent=cursor.timeMs;
  el("phase").textContent=phases[line.phase];
  el("mask").textContent=masks[cursor.mask];
  for(const load of [75,145]){
    el("delta"+load).textContent=signed(cursor["delta"+load]);
    const source=el("compare"+load);
    source.href=loadSampleUrl(load,cursor.beat,cursor.timeMs,map.rule,caseId,returnPanel);
    source.title="Inspect "+load+"% protocol at beat "+cursor.beat+", "+cursor.timeMs+" ms in Studio";
  }
  for(const chart of [raster,traces]){
    chart.setAttribute("aria-valuenow",cursor.timeMs);
    chart.setAttribute("aria-valuetext","Beat "+cursor.beat+", "+cursor.timeMs+" milliseconds, "+masks[cursor.mask]);
  }
  el("prev").disabled=cursor.timeMs===0;el("next").disabled=cursor.timeMs===map.periodMs;
  if(remember)rememberCursor();
  drawRaster();drawTraces();
}
function rememberCursor(){
  const target=loadMapUrl(linkedLoad,cursor.beat,cursor.timeMs,map.rule,caseId,returnPanel);
  if(location.pathname+location.search!==target)history.replaceState(null,"",target);
}

function surface(canvas){
  const width=canvas.clientWidth,height=canvas.clientHeight;
  if(!width || !height)return null;
  const ratio=Math.min(2,devicePixelRatio || 1);
  if(canvas.width!==Math.round(width*ratio) || canvas.height!==Math.round(height*ratio)){
    canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
  }
  const c=canvas.getContext("2d");
  c.setTransform(ratio,0,0,ratio,0,0);c.clearRect(0,0,width,height);
  c.lineWidth=1;c.setLineDash([]);c.font=mono;c.textBaseline="middle";c.textAlign="left";
  return {c,width,height};
}
function line(c,x1,y1,x2,y2,color,width=1){
  c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.lineWidth=width;c.strokeStyle=color;c.stroke();
}
function geometry(canvas){
  const wide=canvas.clientWidth>=510,r=canvas===raster;
  const left=r?(wide?101:61):34,right=12,top=r?26:22,bottom=24;
  const width=canvas.clientWidth-left-right,height=canvas.clientHeight-top-bottom;
  const x=time=>left+time/map.periodMs*width;
  return {wide,left,top,width,height,x};
}
function gridX(c,g){
  const div=g.width>390?6:4;
  for(let i=0;i<=div;i++){
    const time=Math.round(map.periodMs*i/div),at=g.x(time);
    line(c,at,g.top,at,g.top+g.height,"#31474d",.8);
    c.textAlign=i===0?"left":i===div?"right":"center";c.fillStyle="#b4c9c3";
    c.fillText(time+(i===div?" ms":""),at,g.top+g.height+12);
  }
  c.textAlign="left";
}
function drawRaster(){
  if(!map || !cursor)return;
  const s=surface(raster);if(!s)return;
  const {c}=s,g=geometry(raster),rowH=g.height/map.beats.length,lastX=g.x(map.periodMs);
  const band=Math.max(5,Math.min(14,rowH*.57));
  c.fillStyle="#a0b6b1";c.fillText("Beat",4,12);c.fillText("Time in beat",g.left,12);
  for(const row of map.beats){
    const y=g.top+(row.beat-1)*rowH,mid=y+rowH/2;
    if(row.beat===cursor.beat){
      c.fillStyle="#29434a";c.fillRect(0,y,s.width,rowH);
      c.fillStyle="#c5dace";c.fillRect(0,y+2,2,rowH-4);
    }
    c.textAlign="left";c.fillStyle=row.beat===cursor.beat?"#f1eee1":"#bcd0c8";
    c.fillText(String(row.beat).padStart(2,"0"),5,mid);
    const begin=row.beat===1 || map.beats[row.beat-2].phase!==row.phase;
    if(begin || row.beat===cursor.beat){
      c.fillStyle="#9cb3ac";c.font='10px "Segoe UI",sans-serif';
      const phase=g.wide?phases[row.phase]:{step:"Step",recovery:"Rec.",baseline:"Base"}[row.phase];
      c.fillText(phase,25,mid);c.font=mono;
    }
    if(begin && row.beat!==1)line(c,0,y,lastX,y,"#425b60",.8);
    c.fillStyle=colors[0];c.fillRect(g.left,mid-band/2,g.width,band);
  }
  gridX(c,g);
  for(const row of map.beats){
    const y=g.top+(row.beat-.5)*rowH-band/2;
    for(const span of row.spans){
      if(!span.mask)continue;
      const x=g.x(Math.max(0,span.startMs-map.stepMs/2));
      const end=g.x(Math.min(map.periodMs,span.endMs+map.stepMs/2)),width=Math.max(.8,end-x);
      c.fillStyle=colors[span.mask];c.fillRect(x,y,width,band);
      if(span.mask===3){
        c.save();c.beginPath();c.rect(x,y,width,band);c.clip();
        for(let point=x-band;point<end;point+=5)line(c,point,y+band,point+band,y,"#626f97",1);
        c.restore();
      }
    }
  }
  const px=g.x(cursor.timeMs),cy=g.top+(cursor.beat-.5)*rowH;
  c.setLineDash([2,3]);line(c,px,g.top,px,g.top+g.height,"#f2f0cf");c.setLineDash([]);
  c.strokeStyle="#f6f2d9";c.fillStyle="#1c3037";c.lineWidth=1.5;
  c.beginPath();c.arc(px,cy,4,0,2*Math.PI);c.fill();c.stroke();
}
function drawTraces(){
  if(!map || !cursor)return;
  const s=surface(traces);if(!s)return;
  const {c}=s,g=geometry(traces),row=map.beats[cursor.beat-1];
  const peak=Math.max(1,...row.samples.map(s=>Math.max(Math.abs(s.delta75),Math.abs(s.delta145))));
  const threshold=map.rule.thresholdMmhg;
  const scale=Math.ceil(Math.max(peak,threshold<=1.25*peak?threshold:0)/2)*2;
  const y=value=>g.top+g.height*(1-value/scale)/2;
  c.textAlign="left";c.fillStyle="#b6c9c2";c.fillText("ΔP · mmHg",6,10);
  for(let i=-2;i<=2;i++){
    const value=i*scale/2;
    line(c,g.left,y(value),g.x(map.periodMs),y(value),i===0?"#60757a":"#283e47",.8);
    if(i%2===0){c.textAlign="right";c.fillStyle="#aec3bd";c.fillText(String(value).replace("-","−"),g.left-5,y(value));}
  }
  gridX(c,g);
  c.setLineDash([3,4]);
  if(threshold<=scale){
    if(map.rule.direction!=="above")line(c,g.left,y(-threshold),g.x(map.periodMs),y(-threshold),"#ba9f86");
    if(map.rule.direction!=="below")line(c,g.left,y(threshold),g.x(map.periodMs),y(threshold),"#ba9f86");
  }
  c.setLineDash([]);
  for(const [load,color] of [[75,colors[1]],[145,colors[2]]]){
    c.beginPath();c.lineJoin="round";c.lineCap="round";c.strokeStyle=color;
    c.lineWidth=load===75?2.3:1.9;c.setLineDash(load===75?[]:[5,3]);
    for(const [i,sample] of row.samples.entries()){
      const px=g.x(sample.timeMs),py=y(sample["delta"+load]);
      if(i===0)c.moveTo(px,py);else c.lineTo(px,py);
    }
    c.stroke();
  }
  const px=g.x(cursor.timeMs);
  c.setLineDash([2,3]);line(c,px,g.top,px,g.top+g.height,"#eef1d7");c.setLineDash([]);
  for(const [value,color,r] of [[cursor.delta75,colors[1],4],[cursor.delta145,colors[2],2.6]]){
    c.beginPath();c.arc(px,y(value),r,0,Math.PI*2);c.fillStyle=color;c.fill();c.lineWidth=1;c.strokeStyle="#0d1e26";c.stroke();
  }
}
function pointerSeek(canvas,e){
  if(!map || !cursor)return;
  const rect=canvas.getBoundingClientRect(),g=geometry(canvas);
  const x=(e.clientX-rect.left)*canvas.clientWidth/rect.width,y=(e.clientY-rect.top)*canvas.clientHeight/rect.height;
  if(y<g.top || y>g.top+g.height || x>g.left+g.width+1)return;
  const beat=canvas===raster?clamp(Math.floor((y-g.top)/g.height*map.beats.length)+1,1,map.beats.length):cursor.beat;
  if(canvas===traces && x<g.left)return;
  const time=x<g.left?cursor.timeMs:(x-g.left)/g.width*map.periodMs;
  seek(beat,time);
}
for(const canvas of [raster,traces]){
  canvas.addEventListener("pointerdown",e=>{
    if(e.button!==0)return;
    canvas.focus({preventScroll:true});pointerSeek(canvas,e);
  });
  canvas.addEventListener("keydown",e=>{
    if(!map || !cursor)return;
    const {beat,timeMs}=cursor;
    const where={ArrowLeft:[beat,timeMs-map.stepMs],ArrowRight:[beat,timeMs+map.stepMs],
      ArrowDown:[beat+1,timeMs],ArrowUp:[beat-1,timeMs],Home:[beat,0],End:[beat,map.periodMs]}[e.key];
    if(where){e.preventDefault();seek(...where);}
  });
}
const observer=new ResizeObserver(()=>{drawRaster();drawTraces();});
observer.observe(raster);observer.observe(traces);
el("first").onclick=()=>{if(map?.firstDifference)seek(map.firstDifference.beat,map.firstDifference.timeMs);};
el("prev").onclick=()=>seek(cursor.beat,cursor.timeMs-map.stepMs);
el("next").onclick=()=>seek(cursor.beat,cursor.timeMs+map.stepMs);
el("rule").oninput=()=>{
  if(!map)return;
  const draft=rules(),r=map.rule;
  const edited=draft.thresholdMmhg!==r.thresholdMmhg || draft.holdMs!==r.holdMs || draft.direction!==r.direction;
  el("rule").dataset.edited=String(edited);
  const operator={absolute:"|ΔP| ≥ ",above:"ΔP ≥ +",below:"ΔP ≤ −"}[r.direction];
  if(edited)label("Edits pending. The map, CSV and QNX checks use "+operator+r.thresholdMmhg+" mmHg for "+r.holdMs+" ms until you apply the rule.","pending");
  else label(map.firstDifference?"":"Both loads have the same confirmed interval membership at every sample.");
};
el("rule").onsubmit=event=>{
  event.preventDefault();
  if(!sources)return;
  try{setMap(computeLoadMap(sources,rules()));rememberCursor();}
  catch(error){label(error.message,"error");}
};
el("csv").onclick=()=>{
  if(!map)return;
  const url=URL.createObjectURL(new Blob([loadMapCsv(map)],{type:"text/csv;charset=utf-8"}));
  const link=document.createElement("a");link.href=url;link.download="qnx-load-map.csv";link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
};
async function read(path){
  const response=await fetch(path,{cache:"no-store"});
  if(!response.ok)throw Error("Could not load recorded study (HTTP "+response.status+").");
  return response.json();
}
async function init(){
  const [heart,brain]=await Promise.all([read("/api/loadstep/archive"),read("/api/brain/archive")]);
  sources=prepareLoadMap({heart,brain});
  let handoff=null,warning="";
  try{handoff=readLoadLink(location.search);}catch(error){warning=error.message;}
  if(handoff)linkedLoad=handoff.stepPct;
  setMap(computeLoadMap(sources,handoff?.rule),handoff);
  if(warning)label(warning+" Showing the default rule.","error");
}
init().catch(error=>{root.dataset.ready="error";label("Could not open the load comparison. "+error.message,"error");});
