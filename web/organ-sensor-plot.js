import {spanMs,frameCount} from "./organ-body-data.js";
import {observe,reference,unit,probes} from "./organ-sensor-data.js";
export const prettyMs=ms=>ms.toLocaleString("en-US")+" ms";
const last=spanMs-4;
const trim=t=>Math.max(0,Math.min(last,4*Math.round(t/4)));
const node=id=>document.getElementById("sn-"+id);

export function windowFor(ms,len){
  const start=Math.max(0,Math.min(spanMs-len,ms-len/2));
  return {start,end:start+len-4};
}

export function probeSeries(tables,mode,report){
  return probes.map((p,k)=>{
    const expected=new Float64Array(frameCount),observed=new Float64Array(frameCount);
    let lo=Infinity,hi=-Infinity;
    for(let i=0;i<frameCount;i++){
      const ref=reference(tables,i*4,k),seen=observe(tables,i*4,mode,k,ref);
      expected[i]=ref.q/unit;
      observed[i]=seen?seen.q/unit:NaN;
      lo=Math.min(lo,expected[i],seen?observed[i]:Infinity);hi=Math.max(hi,expected[i],seen?observed[i]:-Infinity);
    }
    return {k,p,expected,observed,lo,hi,mask:report.mask,events:report.events};
  });
}

// Only drawing is decimated. For long windows keep the first, both
// extrema, and last sample per pixel. Never draw across a missing value.
function line(ctx,w,start,end,values,fy,fill){
  const scale=w/(end-start),step=Math.max(1,Math.floor((end-start)/w));
  let path=false,firstX=0,lastX=0;
  function finish(){
    if(!path)return;
    if(fill){ctx.lineTo(lastX,fill);ctx.lineTo(firstX,fill);ctx.closePath();ctx.fill();}
    else ctx.stroke();
    path=false;
  }
  function point(i){
    const x=(i-start)*scale;
    if(!Number.isFinite(values[i])){finish();return;}
    if(!path){ctx.beginPath();ctx.moveTo(x,fy(values[i]));path=true;firstX=x;}
    else ctx.lineTo(x,fy(values[i]));
    lastX=x;
  }
  for(let i=start;i<=end;i+=step){
    point(i);
    if(step===1)continue;
    let l=i,h=i,gap=false;
    const stop=Math.min(i+step-1,end);
    for(let j=i+1;j<=stop;j++){
      if(!Number.isFinite(values[j]))gap=true;
      else if(values[j]<values[l])l=j;else if(values[j]>values[h])h=j;
    }
    if(gap||!Number.isFinite(values[i])){
      for(let j=i+1;j<=stop;j++)point(j);
    }else{
      if(l!==h){point(Math.min(l,h));point(Math.max(l,h));}point(stop);
    }
  }
  finish();
}
export function drawSignal(ctx,w,h,series,ms,bounds,weight=1){
  const {k,p,lo,hi,expected,observed,events,mask}=series;
  const a=bounds.start/4,b=bounds.end/4,current=ms/4;
  const x=t=>(t-a)/(b-a)*w,fy=v=>h*.89-(v-lo)/(hi-lo)*h*.76;
  ctx.save();
  ctx.beginPath();ctx.rect(0,0,w,h);ctx.clip();
  ctx.fillStyle="#081721";ctx.fillRect(0,0,w,h);
  ctx.lineWidth=.7*weight;ctx.strokeStyle="#1c3442";
  ctx.beginPath();
  for(let i=0;i<=8;i++){ctx.moveTo(w*i/8,0);ctx.lineTo(w*i/8,h);}
  for(let i=1;i<=3;i++){ctx.moveTo(0,h*i/4);ctx.lineTo(w,h*i/4);}
  ctx.stroke();
  for(const item of events){
    if(!(item.slots&(1<<k))||item.end<=bounds.start||item.start>bounds.end)continue;
    const left=x(item.start/4);
    ctx.fillStyle="#ed755421";ctx.fillRect(left,0,Math.max(weight,x(item.end/4)-left),h);
    ctx.fillStyle="#ff9a77";ctx.fillRect(left,h-2*weight,Math.max(weight,x(item.end/4)-left),2*weight);
  }
  const grad=ctx.createLinearGradient(0,0,0,h);
  grad.addColorStop(0,p.color+"31");grad.addColorStop(1,p.color+"00");
  ctx.fillStyle=grad;ctx.lineJoin="round";
  line(ctx,w,a,b,observed,fy,h);
  ctx.strokeStyle="#b7d2dc";ctx.setLineDash([3*weight,3*weight]);ctx.lineWidth=1.2*weight;
  line(ctx,w,a,b,expected,fy);
  ctx.strokeStyle=p.color;ctx.setLineDash([]);ctx.lineWidth=1.7*weight;
  line(ctx,w,a,b,observed,fy);
  const focus=mask[current*6+k]?"#ff9a77":"#daf3fa",pos=x(current);
  ctx.beginPath();ctx.moveTo(pos,0);ctx.lineTo(pos,h);
  ctx.lineWidth=weight;ctx.strokeStyle=focus+"ad";ctx.stroke();
  const value=observed[current];
  ctx.beginPath();ctx.arc(pos,fy(Number.isFinite(value)?value:expected[current]),3.55*weight,0,2*Math.PI);
  ctx.fillStyle=Number.isFinite(value)?p.color:"#15232c";ctx.fill();
  ctx.lineWidth=1.6*weight;ctx.strokeStyle=mask[current*6+k]?"#ff905f":"#092135";ctx.stroke();
  ctx.restore();
}

export function sensorPlots(seek){
  let bounds,ms=0,len=2520,locked=null,series;
  const canvases=probes.map((_,k)=>node("trace-"+k));
  function paint(){
    if(!series)return;
    bounds=locked||windowFor(ms,len);
    for(const [k,c] of canvases.entries()){
      const w=c.clientWidth,h=c.clientHeight;
      if(!w||!h)continue;
      const ratio=Math.min(devicePixelRatio||1,2);
      const width=Math.round(w*ratio),height=Math.round(h*ratio);
      if(width!==c.width||height!==c.height){c.width=width;c.height=height;}
      const ctx=c.getContext("2d");
      ctx.setTransform(c.width/w,0,0,c.height/h,0,0);
      drawSignal(ctx,w,h,series[k],ms,bounds);
      c.setAttribute("aria-valuenow",ms);
      c.setAttribute("aria-valuetext",prettyMs(ms));
    }
    node("t0").textContent=prettyMs(bounds.start);
    node("current").textContent=prettyMs(ms);
    node("t1").textContent=prettyMs(bounds.end);
  }
  const resize=new ResizeObserver(paint);
  for(const [k,c] of canvases.entries()){
    resize.observe(c);
    const move=e=>{
      if(!locked||!c.hasPointerCapture(e.pointerId))return;
      const rect=c.getBoundingClientRect();
      const fraction=Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width));
      seek(trim(locked.start+(locked.end-locked.start)*fraction),k);
    };
    c.onpointerdown=e=>{
      if(e.button||locked)return;
      locked=bounds;
      c.setPointerCapture(e.pointerId);move(e);
    };
    c.onpointermove=move;
    c.onlostpointercapture=()=>{locked=null;paint();};
    c.onkeydown=e=>{
      const n=e.shiftKey?20:4;
      const at={Home:0,End:last,ArrowLeft:ms-n,ArrowRight:ms+n,ArrowUp:ms+n,ArrowDown:ms-n};
      if(!Object.hasOwn(at,e.key))return;
      e.preventDefault();seek(trim(at[e.key]),k);
    };
  }
  node("span").onchange=()=>{len=+node("span").value;paint();};
  return {load(s){series=s;},update(t){ms=t;paint();},window(){return bounds;}};
}
