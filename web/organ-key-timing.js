import {ipcOverview,ipcPhases} from "./organ-keylab.js";
import {pressed} from "./organ-panel.js";

const el=id=>document.getElementById("kl-"+id);
const write=(id,value)=>{el(id).textContent=value;};
const lane=r=>r.lane?"B":"A";
const colors=["#6de5c0","#8acaff"];
const names={"heart":"Heart","lungs/symmetric":"Lungs 1×","lungs/obstructed":"Lungs 4×",
  "brain/low":"Brain low","brain/high":"Brain high"};
const compact=["Heart","L 1×","L 4×","B low","B high"];
const us=v=>(v/1000).toFixed(3)+" µs";
const integer=v=>v.toLocaleString("en-US");

function chart(canvas,report,selected){
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w || !h)return;
  const ctx=canvas.getContext("2d"),scale=Math.min(3,devicePixelRatio);
  canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
  ctx.scale(scale,scale);
  const {calls,groups,min,max}=report;
  const left=w<390?36:44,right=w-7,top=28,base=h-12;
  const low=Math.floor(Math.log10(min)),high=Math.max(low+1,Math.ceil(Math.log10(max)));
  const x=i=>left+(right-left)*i/calls.length;
  const y=ns=>base-(base-top)*(Math.log10(ns)-low)/(high-low);
  const font=w<420?10:11;
  ctx.font=font+"px Segoe UI,sans-serif";
  ctx.textAlign="center";
  groups.forEach(({signal,start,end},i)=>{
    const active=selected.signal===signal;
    ctx.fillStyle=active?"#133340":i%2?"#0d2633":"#0a1d28";
    ctx.fillRect(x(start),21,x(end)-x(start)-1,base-17);
    ctx.fillStyle=active?"#e5f7ff":"#a2bcca";
    ctx.fillText(w<426?compact[i]:names[signal],x((start+end)/2),14,x(end)-x(start)-4);
  });
  ctx.textAlign="right";
  ctx.font=font+"px Consolas,monospace";
  const spacing=Math.ceil((high-low)/5);
  for(let k=low;k<=high;k+=spacing){
    const v=10**k,at=y(v);
    ctx.fillStyle="#99b6c8";
    const label=k>6?"1e"+(k-3):String(v/1000);
    ctx.fillText(label,left-6,at+3,left-8);
    ctx.fillStyle="#335561";ctx.fillRect(left,at,right-left,1);
  }
  // One dot per synchronous call, even if several occupy the same pixel.
  // A click picks the closest visible point, the range reaches every call.
  const points=[];
  for(const r of calls){
    const a=x(r.call-.5),b=y(r.ns);
    ctx.fillStyle=colors[r.lane]+"24";ctx.fillRect(a-.45,b,.9,base-b);
    ctx.fillStyle=colors[r.lane]+"b8";ctx.fillRect(a-1.1,b-1.1,2.2,2.2);
    points.push([a,b]);
  }
  const [a,b]=points[selected.call-1];
  ctx.fillStyle="#e9fbffac";ctx.fillRect(a-.6,20,1.2,base-14);
  ctx.beginPath();ctx.arc(a,b,5.1,0,Math.PI*2);
  ctx.fillStyle="#092532";ctx.fill();ctx.strokeStyle="#fff2b8";ctx.lineWidth=2;ctx.stroke();
  ctx.beginPath();ctx.arc(a,b,2,0,Math.PI*2);
  ctx.fillStyle=colors[selected.lane];ctx.fill();
  return (px,py)=>{
    let best=Infinity,index=0;
    for(const [i,[cx,cy]] of points.entries()){
      const d=(px-cx)**2+(py-cy)**2;
      if(d<best){index=i;best=d;}
    }
    return index+1;
  };
}

export function mountKeyTiming(onSeek){
  const canvas=el("latency"),range=el("call");
  let loaded,report,pick,selected;
  function paint(){
    if(report && !el("timing").hidden)pick=chart(canvas,report,selected);
  }
  function move(call){
    selected=report.calls[call-1];
    const r=selected;
    write("duration",us(r.ns));
    write("number","#"+integer(call));
    write("process","Worker "+lane(r)+" · PID "+r.pid+" · Ch "+loaded.channels[r.lane]);
    write("record",names[r.signal]+" · Row "+r.index+" · "+r.time_ms+" ms");
    write("other","Worker "+(r.lane?"A":"B")+" at this row");
    const parts=ipcPhases(r);
    for(const [i,id] of ["deliver","service","resume"].entries()){
      el("breakdown").children[i].style.width=(100*parts[i]/r.ns)+"%";
      write(id,integer(parts[i])+" ns");
    }
    range.value=call;
    range.setAttribute("aria-valuetext","Reply "+call+", worker "+lane(r)+", "+integer(r.ns)+" nanoseconds");
    for(const b of el("jump").querySelectorAll("[data-call]"))pressed(b,Number(b.dataset.call)===call);
    paint();
  }
  function seek(n){
    if(!report || !Number.isInteger(n) || n<1 || n>report.calls.length)return;
    move(n);onSeek(n);
  }
  range.oninput=()=>seek(Number(range.value));
  canvas.onclick=e=>{
    const rect=canvas.getBoundingClientRect();
    if(pick)seek(pick(e.clientX-rect.left,e.clientY-rect.top));
  };
  el("other").onclick=()=>seek(selected.call+(selected.lane?-1:1));
  new ResizeObserver(paint).observe(canvas);
  function show(study,point,call){
    if(study!==loaded){
      report=ipcOverview(study);loaded=study;
      range.max=report.calls.length;
      write("percentiles","P50 "+us(report.p50)+" · P99 "+us(report.p99));
    }
    for(const [id,r,label] of [["first",point.left,"First"],["next",point.right,"Next"],
      ["slowest",report.slowest,"Slowest"]]){
      write(id,label+" #"+integer(r.call));
      el(id).dataset.call=r.call;
      el(id).onclick=()=>seek(r.call);
    }
    el("next").hidden=point.left===point.right;
    move(report.calls[call-1]?call:point.right.call);
  }
  function clear(){loaded=report=selected=pick=null;}
  return {show,clear};
}
