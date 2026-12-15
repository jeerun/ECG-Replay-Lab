// The two lanes share one clock scale and one arrival cursor. Timing never
// changes a display verdict. Only verified receiver recordings reach here.
import {ipcSummary,micro} from "./delivery-ipc.js";

const qty=n=>n.toLocaleString("en-US");
const display=n=>n===null?"Blank":"#"+n;
const id=(name,j)=>"dv-bk-tm-"+name+"-"+j;
const intervals=t=>[t.receive-t.send,t.reply-t.receive,t.returned-t.reply];
const margin={left:39,right:9,top:8,bottom:13};

export const timingPane=`
  <div id="dv-bk-ip-timing" hidden>
    ${[0,1].map(j=>`<div class="tm-lane">
      <div class="tm-overview">
        <div class="tm-head">
          <strong id="${id("name",j)}"></strong>
          <span id="${id("stats",j)}"></span>
          <button id="${id("max",j)}"></button>
        </div>
        <canvas id="${id("plot",j)}" role="img"></canvas>
      </div>
      <div class="tm-detail" id="${id("detail",j)}"></div>
    </div>`).join("")}
    <div id="dv-bk-tm-note" role="status" aria-atomic="true"></div>
  </div>`;

export function timingPair(first,second,builds){
  if(!first||!second||first.input!==second.input||first.run.budget!==second.run.budget||
    first.run.rows.length!==second.run.rows.length)throw Error("Choose recordings of the same input and age limit.");
  const labels=builds?["Trial fix","Corrected"]:["Run 1","Run 2"];
  const lanes=[first,second].map((trace,j)=>{
    const stats=ipcSummary(trace).round_trip_ns;
    const peak=trace.times.findIndex(t=>t.elapsed===stats.max);
    return {trace,stats,peak,label:labels[j]};
  });
  let min=Infinity,max=0,zero=false;
  for(const {trace} of lanes)for(const t of trace.times){
    if(t.elapsed===0)zero=true;
    else min=Math.min(min,t.elapsed);
    max=Math.max(max,t.elapsed);
  }
  const lo=max?Math.floor(Math.log10(min)):0;
  const hi=Math.max(lo+1,Math.ceil(Math.log10(max||1)));
  return {builds,lanes,lo,hi,zero,n:first.run.rows.length};
}

// Only the selected pair is exported. Log identifiers, paths, code and raw
// process clock readings are not needed to compare relative intervals.
export function timingCSV(pair){
  const [a,b]=pair.lanes.map(l=>l.trace);
  const prefixes=pair.builds?["trial","corrected"]:["run_1","run_2"];
  const headings=["arrival","sequence","input_age_us","expected",...prefixes.map(s=>s+"_display"),
    ...prefixes.flatMap(s=>["receive","process","return"].map(phase=>s+"_"+phase+"_ns"))];
  const rows=[headings.join(",")];
  for(const [i,r] of a.run.rows.entries()){
    rows.push([i+1,r.seq,r.age,r.expected??"-",r.shown??"-",b.run.rows[i].shown??"-",
      ...intervals(a.times[i]),...intervals(b.times[i])].join(","));
  }
  return rows.join("\n")+"\n";
}

function scale(pair,w,h){
  const {left,right,top,bottom}=margin;
  const width=w-left-right,height=h-top-bottom;
  const x=i=>left+width*(pair.n===1 ? .5 : i/(pair.n-1));
  // A zero duration gets its own row below the positive log scale.
  const y=t=>t===0?h-5:top+(pair.hi-Math.log10(t))/(pair.hi-pair.lo)*height;
  return {x,y,width};
}

export function drawLane(canvas,lane,pair,limit=0){
  const {width:w,height:h}=canvas.getBoundingClientRect();
  if(w<=margin.left+margin.right||h<=margin.top+margin.bottom)return null;
  const ratio=Math.min(3,devicePixelRatio||1);
  const buffer=document.createElement("canvas");
  buffer.width=canvas.width=Math.round(w*ratio);
  buffer.height=canvas.height=Math.round(h*ratio);
  const g=buffer.getContext("2d");
  if(!g)return null;
  g.scale(ratio,ratio);
  const {left}=margin;
  const {x,y,width}=scale(pair,w,h);
  const {times,run}=lane.trace;
  g.fillStyle="#081922";g.fillRect(left,0,width,h);
  if(limit){
    g.fillStyle="#351f29";g.fillRect(left,0,width,y(limit));
  }
  g.textAlign="right";g.textBaseline="middle";g.font="11px system-ui,sans-serif";
  const tick=t=>{
    g.fillStyle="#244150";g.fillRect(left,y(t),width,1);
    g.fillStyle="#aec9d8";g.fillText(String(t/1000),left-6,y(t),left-7);
  };
  const stride=Math.max(1,Math.ceil((pair.hi-pair.lo)*14/(h-margin.top-margin.bottom)));
  for(let e=pair.lo;e<=pair.hi;e+=stride)tick(10**e);
  if(pair.zero)tick(0);
  g.fillStyle="#203a48";
  for(let k=0;k<=4;k++)g.fillRect(left+width*k/4,0,1,h);
  if(limit){
    g.save();g.strokeStyle="#f9a1a7";g.lineWidth=1.1;g.setLineDash([4,3]);
    g.beginPath();g.moveTo(left,y(limit));g.lineTo(left+width,y(limit));g.stroke();g.restore();
  }
  g.fillStyle="rgba(139,207,241,.66)";
  for(let i=0;i<pair.n;i++)if(!run.rows[i].wrong)
    g.fillRect(x(i)-.8,y(times[i].elapsed)-.8,1.6,1.6);
  g.fillStyle="#ffb479";
  for(const i of run.mismatches){
    const px=x(i);
    if(!pair.zero)g.fillRect(px-.7,h-6,1.4,5);
    g.beginPath();g.arc(px,y(times[i].elapsed),1.75,0,2*Math.PI);g.fill();
  }
  if(limit){
    g.fillStyle="#ff8c97";
    for(let i=0;i<times.length;i++)if(times[i].elapsed>limit){
      const px=x(i),py=y(times[i].elapsed);
      g.fillRect(px-1.9,py-1.9,3.8,3.8);
    }
  }
  g.strokeStyle="#c1e4f6";g.lineWidth=1;
  g.beginPath();g.arc(x(lane.peak),y(lane.stats.max),3.4,0,2*Math.PI);g.stroke();
  return {buffer,x,y,ratio,limit};
}

export function mark(canvas,layer,lane,index){
  if(!layer)return;
  const g=canvas.getContext("2d");
  if(!g)return;
  const {buffer,x,y,ratio}=layer,{times,run}=lane.trace;
  g.setTransform(1,0,0,1,0,0);
  g.clearRect(0,0,buffer.width,buffer.height);g.drawImage(buffer,0,0);
  g.scale(ratio,ratio);
  const xx=x(index),yy=y(times[index].elapsed);
  g.fillStyle="#e2f2ff";g.fillRect(xx-.65,0,1.3,canvas.height/ratio);
  g.beginPath();g.arc(xx,yy,4,0,2*Math.PI);
  g.fillStyle=layer.limit&&times[index].elapsed>layer.limit?"#ff8c97":run.rows[index].wrong?"#ffb479":"#75e1c7";
  g.fill();g.strokeStyle="#081821";g.lineWidth=1.6;g.stroke();
}

export function nearestReply(pair,j,w,h,px,py){
  if(pair.n===1||w<=margin.left+margin.right||h<=margin.top+margin.bottom)return 0;
  const {x,y,width}=scale(pair,w,h);
  const times=pair.lanes[j].trace.times;
  if(px<=margin.left)return 0;
  if(px>=w-margin.right)return pair.n-1;
  const center=(px-margin.left)/width*(pair.n-1);
  const radius=Math.ceil(4/width*(pair.n-1));
  let best=Infinity,hit=Math.max(0,Math.min(pair.n-1,Math.round(center)));
  for(let i=Math.max(0,hit-radius),end=Math.min(pair.n-1,hit+radius);i<=end;i++){
    const distance=(px-x(i))**2+(py-y(times[i].elapsed))**2;
    if(distance<best){best=distance;hit=i;}
  }
  return hit;
}

export function mountTiming(select){
  const el=(name,j)=>document.getElementById(id(name,j));
  const note=document.getElementById("dv-bk-tm-note");
  const receipts=document.getElementById("dv-bk-tm-receipts");
  let pair=null,pos=0;
  const layers=[];
  const redraw=j=>{
    if(!pair)return;
    const plot=el("plot",j),lane=pair.lanes[j];
    layers[j]=drawLane(plot,lane,pair);
    mark(plot,layers[j],lane,pos);
  };
  const observer=new ResizeObserver(entries=>{
    for(const entry of entries)redraw(entry.target===el("plot",0)?0:1);
  });
  for(const j of [0,1]){
    const plot=el("plot",j);
    observer.observe(plot);
    el("max",j).onclick=()=>{if(pair)select(pair.lanes[j].peak);};
    const inspect=e=>{
      if(!pair)return;
      const b=plot.getBoundingClientRect();
      const index=nearestReply(pair,j,b.width,b.height,e.clientX-b.left,e.clientY-b.top);
      if(index!==pos)select(index);
    };
    plot.onclick=inspect;
    plot.onpointerdown=e=>{
      if(e.isPrimary&&e.button===0&&pair){
        plot.setPointerCapture(e.pointerId);
        if(e.pointerType==="mouse")inspect(e);
      }
    };
    plot.onpointermove=e=>{
      if(plot.hasPointerCapture(e.pointerId)&&e.isPrimary&&e.buttons===1)inspect(e);
    };
  }
  function reset(){
    pair=null;layers.length=0;pos=0;note.replaceChildren();receipts.replaceChildren();
    for(const j of [0,1]){
      for(const k of ["name","stats","max","detail"])el(k,j).replaceChildren();
      const plot=el("plot",j);
      plot.width=1;plot.removeAttribute("aria-label");
      el("max",j).removeAttribute("title");
    }
  }
  function open(a,b,builds,index){
    pair=timingPair(a,b,builds);
    pos=index;
    receipts.textContent=pair.lanes.map(({trace,label})=>[
      label+" · PID "+trace.client+" → "+trace.receiver+" · Channel "+trace.channel,
      "C header     "+trace.record.sources["receiver.h"],
      "Program      "+trace.record.program_sha256,
      "Log          "+trace.record.log_sha256,
      "Display CSV  "+trace.displayHash].join("\n")).join("\n\n");
    pair.lanes.forEach(({trace,label,peak,stats},j)=>{
      const errors=trace.run.mismatches.length;
      el("name",j).textContent=label+" · "+(errors?qty(errors)+" missed":"All correct");
      el("name",j).classList.toggle("tm-wrong",!!errors);
      el("stats",j).innerHTML="<span>Median <b>"+micro(stats.p50)+"</b></span><span>p95 <b>"+micro(stats.p95)+"</b></span>";
      el("max",j).textContent="Max "+micro(stats.max)+" ↗";
      el("max",j).title="Inspect the slowest reply at arrival "+qty(peak+1);
      el("plot",j).setAttribute("aria-label",label+" · "+qty(pair.n)+" replies. Maximum at arrival "+(peak+1)+
        ". Use the message slider or the arrow buttons to select an arrival.");
      redraw(j);
    });
  }
  function update(index){
    pos=index;
    const max=Math.max(1,...pair.lanes.map(l=>l.trace.times[pos].elapsed));
    pair.lanes.forEach(({trace,label},j)=>{
      const time=trace.times[pos],parts=intervals(time),r=trace.run.rows[pos];
      mark(el("plot",j),layers[j],pair.lanes[j],pos);
      el("detail",j).innerHTML=`<div class="tm-values">
          <span>${label} <b class="${r.wrong?"tm-wrong":""}">${display(r.shown)}</b></span>
          <strong>${micro(time.elapsed)}</strong></div>
        <div class="tm-bar" aria-hidden="true">${parts.map(ns=>`<i style="width:${100*ns/max}%"></i>`).join("")}</div>
        <div class="tm-times">${parts.map((ns,k)=>`<span>${["To receive","In receiver","To return"][k]}
          <b>${qty(ns)} ns</b></span>`).join("")}</div>`;
    });
    const [a,b]=pair.lanes.map(l=>l.trace.run.rows[pos]);
    note.classList.toggle("tm-error",a.wrong||b.wrong);
    note.innerHTML=`<b>Packet #${a.seq} · Expected ${display(a.expected)}</b>
      <span>${pair.lanes[0].label} ${display(a.shown)} · ${pair.lanes[1].label} ${display(b.shown)}</span>
      <span>Input age ${qty(a.age)} µs</span>`;
  }
  function explain(){
    const lane=pair.lanes[0];
    const {trace,peak,stats}=lane;
    if(pair.builds&&trace.run.rows[pos].wrong&&!trace.run.rows[peak].wrong)
      return "Amber marks a missed update. Select Max in Trial fix to see a correct reply that took "+micro(stats.max)+".";
    if(pair.builds&&pos===peak&&!trace.run.rows[pos].wrong)
      return "The slowest trial reply was correct. Select Next error to inspect a missed update.";
    return "Select a dot or Max to inspect a reply. Amber marks a wrong display. Only the display affects the verdict.";
  }
  return {open,update,reset,explain,active:()=>!!pair,csv:()=>timingCSV(pair),
    misses:()=>pair.lanes[0].trace.run.mismatches};
}
