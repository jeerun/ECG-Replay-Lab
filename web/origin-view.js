import {drawTransit} from "./transit-scene.js";

const bg = "#0e1b23", line = "#324750", muted = "#9aafb6", ink = "#dce8e8";
const mono = '11px Consolas,"Lucida Console",monospace';
const palettes = {
  positive:[[16,33,42],[154,78,58],[217,137,88],[255,222,152]],
  negative:[[16,33,42],[48,90,128],[70,159,183],[186,239,225]],
  amount:[[16,33,42],[40,82,108],[74,161,172],[228,244,191]]
};
const signed = v => (v < 0 ? "−" : v > 0 ? "+" : "") + Math.abs(v).toFixed(5);
const secs = ms => (ms/1000).toFixed(2);
const scenario = preset => preset === "obstructed" ? "Left resistance ×4" : "Symmetric";
const clamp = (x,a,b) => Math.max(a,Math.min(b,x));

function rgb(stops,f) {
  const p=clamp(f,0,1)*(stops.length-1), i=Math.min(Math.floor(p),stops.length-2);
  return stops[i].map((v,k)=>Math.round(v+(stops[i+1][k]-v)*(p-i)));
}
function magnitude(state,source,observation) {
  const amount=state.origins.cell(state.preset,state.side,source,observation);
  if(state.mode==="amount") return amount;
  return amount-state.origins.cell(state.reference.preset,state.side,source,observation);
}
function makeRaster(state) {
  const {sourceCount:n,observationCount:m}=state.origins;
  const raster=document.createElement("canvas");
  raster.width=n;raster.height=m;
  const ctx=raster.getContext("2d"), pixels=ctx.createImageData(n,m);
  const hi=state.origins.scale(state.side,state.mode);
  const pos=state.mode==="amount"?palettes.amount:palettes.positive;
  const tables=[palettes.negative,pos].map(stops=>Array.from({length:256},(_,i)=>rgb(stops,i/255)));
  for(let j=0;j<m;j++) for(let i=0;i<n;i++) {
    const value=magnitude(state,i,j);
    const u=hi>0?clamp(Math.abs(value)/hi,0,1):0;
    const c=tables[value<0?0:1][Math.round(255*Math.sqrt(u))];
    const off=(j*n+i)*4;
    pixels.data[off]=c[0];pixels.data[off+1]=c[1];pixels.data[off+2]=c[2];pixels.data[off+3]=255;
  }
  ctx.putImageData(pixels,0,0);
  return {raster,hi,origins:state.origins,side:state.side,mode:state.mode,preset:state.preset};
}
function context(canvas) {
  const w=canvas.clientWidth, h=canvas.clientHeight;
  if(!w || !h) return null;
  const dpr=Math.min(2,window.devicePixelRatio||1);
  if(canvas.width!==Math.round(w*dpr) || canvas.height!==Math.round(h*dpr)){
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
  }
  const g=canvas.getContext("2d");
  g.setTransform(dpr,0,0,dpr,0,0);
  g.fillStyle=bg;g.fillRect(0,0,w,h);g.font=mono;g.textBaseline="middle";
  return {g,w,h};
}
function rule(g,x1,y1,x2,y2,color,thickness=1) {
  g.beginPath();g.moveTo(x1,y1);g.lineTo(x2,y2);g.strokeStyle=color;g.lineWidth=thickness;g.stroke();
}
function label(g,text,x,y,align="left",color=muted) {
  g.fillStyle=color;g.textAlign=align;g.fillText(text,x,y);
}
function geometry(w,h) {
  return {l:w<390?37:42,r:w-17,t:29,b:h-91,profileTop:h-64,profileBottom:h-29};
}
function heatMap(canvas,state,cache) {
  const surface=context(canvas);if(!surface) return cache;
  if(!cache || cache.origins!==state.origins || cache.side!==state.side || cache.mode!==state.mode || cache.preset!==state.preset) cache=makeRaster(state);
  const {g,w,h}=surface, {l,r,t,b,profileTop,profileBottom}=geometry(w,h);
  const n=state.origins.sourceCount,m=state.origins.observationCount;
  const width=r-l,height=b-t, x=l+(state.sourceIndex+.5)/n*width,y=t+state.index/(m-1)*height;
  label(g,"Brain readout (s)",l,t-13);
  label(g,"90 entry intervals",r,t-13,"right");
  g.imageSmoothingEnabled=false;g.drawImage(cache.raster,l,t,width,height);
  for(const seconds of [0,5,10,15,20]){
    const yy=t+height*seconds/20;
    rule(g,l,yy,r,yy,"rgba(191,216,224,.18)");label(g,String(seconds),l-7,yy,"right");
  }
  for(let i=0;i<=6;i++){
    const xx=l+width*i/6;
    rule(g,xx,t,xx,b,"rgba(191,216,224,.13)");
  }
  // Geometry below entry and before observation is unreachable for this causal solver.
  g.save();g.setLineDash([3,4]);rule(g,l,t,r,t+.09*height,"rgba(224,233,230,.52)");g.restore();
  const stripe=Math.max(1,width/n);
  g.fillStyle="rgba(230,243,236,.08)";g.fillRect(x-stripe/2,t,stripe,height);
  rule(g,x,t,x,b,"rgba(233,246,236,.82)");rule(g,l,y,r,y,"rgba(236,244,227,.76)");
  const markerX=clamp(x,l+3,r-3),markerY=clamp(y,t+3,b-3);
  g.beginPath();g.arc(markerX,markerY,4,0,2*Math.PI);g.fillStyle="#e9f3e1";g.strokeStyle="#10242a";g.lineWidth=1.5;g.fill();g.stroke();
  const stamp=secs(state.index*20)+" s",tw=g.measureText(stamp).width+9;
  const tx=markerX>(r+l)*.5?l+2:r-tw-2,ty=clamp(y-15,t+2,b-17);
  g.fillStyle="#18282ef0";g.fillRect(tx,ty,tw,15);label(g,stamp,tx+4,ty+8,"left","#e2eee5");

  const values=Array.from({length:n},(_,i)=>magnitude(state,i,state.index));
  const peak=Math.max(...values.map(Math.abs));
  const difference=state.mode==="difference";
  const zeroY=difference?(profileTop+profileBottom)/2:profileBottom;
  const room=zeroY-profileTop;
  label(g,"Entry profile at "+secs(state.index*20)+" s",l,b+14,"left",ink);
  label(g,(difference?"± ":"0 – ")+peak.toFixed(4)+" U",r,b+14,"right");
  for(let i=0;i<n;i++){
    const v=values[i];
    const yy=zeroY-(peak?v/peak:0)*room;
    g.fillStyle=state.mode==="amount"?"#80c9c0":v<0?"#63b7cd":"#f3ac82";
    g.fillRect(l+width*i/n,Math.min(yy,zeroY),Math.max(1,width/n-.6),Math.abs(yy-zeroY));
  }
  rule(g,l,zeroY,r,zeroY,"#64757a");
  rule(g,x,profileTop-1,x,profileBottom+1,"#edeee0");
  const ticks=w<430?[0,.6,1.2,1.8]:[0,.3,.6,.9,1.2,1.5,1.8];
  for(const v of ticks) label(g,v.toFixed(1),l+width*v/1.8,profileBottom+10,v===0?"left":v===1.8?"right":"center");
  label(g,"Entry time (s)",(l+r)/2,h-6,"center",ink);
  return cache;
}
function isolatedTrace(canvas,state) {
  const surface=context(canvas);if(!surface)return;
  const {g,w,h}=surface, l=44,r=w-14,t=12,b=h-20;
  let peak=0;
  for(let i=0;i<state.series.length;i++) peak=Math.max(peak,state.series[i].brain_u,state.peerSeries[i].brain_u);
  const limit=peak*1.05||1;
  const x=i=>l+i/(state.series.length-1)*(r-l);
  const y=v=>b-v/limit*(b-t);
  for(const f of [0,1]){
    rule(g,l,y(limit*f),r,y(limit*f),line);
    label(g,f?(peak?limit.toFixed(3):"—"):"0",l-6,y(limit*f),"right");
  }
  label(g,"U",7,t);
  for(const s of [0,5,10,15,20]){
    const xx=l+(r-l)*s/20;
    rule(g,xx,t,xx,b,"#273a44");label(g,s===20?"20 s":String(s),xx,b+10,s===0?"left":s===20?"right":"center");
  }
  for(const [rows,color,dash] of [[state.series,"#c5a9e5",[]],[state.peerSeries,"#c5d2d3",[3,4]]]){
    g.beginPath();
    for(let i=0;i<rows.length;i++) if(i===0) g.moveTo(x(i),y(rows[i].brain_u));else g.lineTo(x(i),y(rows[i].brain_u));
    g.strokeStyle=color;g.lineWidth=dash.length?1.25:2;g.setLineDash(dash);g.stroke();
  }
  g.setLineDash([]);
  const xx=x(state.index), yy=y(state.series[state.index].brain_u);
  rule(g,xx,t,xx,b,"#d5e5df");
  g.beginPath();g.arc(xx,yy,3.2,0,2*Math.PI);g.fillStyle="#ddc4ff";g.fill();
}
export function createOriginView(root,actions) {
  const el=id=>document.getElementById("origin-"+id);
  const map=el("map"),trace=el("trace"),scene=el("scene");
  const text=(id,v)=>{if(el(id).textContent!==String(v))el(id).textContent=v;};
  let state=null, cache=null, busy=true, live=false, focus="overview", priorProof, priorRun, mutedRows=null;
  const controls=Array.from(root.querySelectorAll(".study select,#source-workspace button,#source-workspace input,#source-workspace select"));
  function available() {
    for(const c of controls)c.disabled=busy || !state;
    el("open").disabled=busy;
    el("file").disabled=busy;
    el("preset").disabled=busy;
    el("capture").disabled=busy || !state || !live;
    el("save").disabled=busy || !state?.proof;
    el("opposing").disabled=busy || !state || state.mode!=="difference" || !Number.isInteger(state.opposingIndex);
    map.setAttribute("aria-disabled",String(busy||!state));
    trace.setAttribute("aria-disabled",String(busy||!state));
  }
  function draw() {
    if(!state)return;
    cache=heatMap(map,state,cache);
    const row=state.series[state.index];
    drawTransit(scene,{...state.normalize(row),timeMs:row.time_ms,focus});
    isolatedTrace(trace,state);
  }
  function proofPanel(s) {
    const matched=Boolean(s.proof && s.proof.source_index===s.sourceIndex && s.proof.side===s.side);
    const native=matched?s.proof.cases.find(c=>c.preset===s.preset):null;
    const baseline=s.run.samples[s.index].brain_u;
    const diff=native?.samples[s.index].brain_u;
    if(priorProof!==native) {
      mutedRows=native ? native.stdout.trimEnd().split("\n").slice(6).map(line=>Number(line.split(" ")[4])) : null;
    }
    const host=s.series[s.index].brain_u;
    const name=s.proofKind==="opened"?"Opened QNX verification":s.proofKind==="live"?"Fresh QNX verification":"Recorded QNX verification";
    text("verdict",native?name:"Host reconstruction");
    el("verdict").dataset.matched=String(Boolean(native));
    text("proof-time",secs(s.index*20)+" s");
    text("full",baseline.toFixed(8)+" U");
    text("host",host.toFixed(8)+" U");
    text("muted",native?mutedRows[s.index].toFixed(8)+" U":"Awaiting check");
    text("native",native?diff.toFixed(8)+" U":"Awaiting check");
    if(Number.isFinite(s.positiveSum) && Number.isFinite(s.negativeSum)){
      text("partition","At this readout, the selected entry side contributes "+signed(s.negativeSum)+" U from negative differences and "+signed(s.positiveSum)+" U from positive differences.");
    }
    if(priorProof!==native || priorRun!==s.run){
      const fields=[
        ["Reference airway",scenario(s.reference.preset)],
        ["Input workers","Ventilation PID "+s.run.upstream_receipt.worker_pid+" → transport PID "+s.run.receipt.worker_pid],
        ["Transport waveform SHA-256",s.run.receipt.waveform_sha256]
      ];
      if(native){
        const selected=native.receipt;
        const peer=s.proof.cases.find(c=>c.preset===s.reference.preset);
        fields.push(["Omission workers","Selected PID "+selected.worker_pid+" · reference PID "+peer.receipt.worker_pid],
          ["Omission stdout SHA-256",selected.stdout_sha256],["Omission model SHA-256",selected.source_sha256]);
      }
      el("evidence").replaceChildren(...fields.flatMap(([k,v])=>{
        const a=document.createElement("dt"),b=document.createElement("dd");a.textContent=k;b.textContent=v;return [a,b];
      }));
      priorProof=native;priorRun=s.run;
    }
  }
  function render(s) {
    state=s;
    const ms=s.index*20, start=s.sourceIndex*20, row=s.series[s.index],peer=s.peerSeries[s.index];
    root.dataset.ms=String(ms);root.dataset.source=String(s.sourceIndex);root.dataset.side=s.side;root.dataset.preset=s.preset;root.dataset.mode=s.mode;
    el("source").value=String(s.sourceIndex);el("seek").value=String(s.index);
    el("source").setAttribute("aria-valuetext",start+" to "+(start+20)+" milliseconds");
    el("seek").setAttribute("aria-valuetext",secs(ms)+" seconds");
    trace.setAttribute("aria-valuenow",String(ms));
    map.setAttribute("aria-label","Entry "+start+" to "+(start+20)+" milliseconds, readout "+secs(ms)+" seconds. Left and right step entry time. Up and down step readout time.");
    el("side").value=s.side;el("preset").value=s.preset;el("mode").value=s.mode;
    text("window",start+"–"+(start+20));text("amount",row.brain_u.toFixed(5));
    const delta=row.brain_u-peer.brain_u;
    text("delta",signed(delta));el("delta").dataset.sign=delta<0?"negative":delta>0?"positive":"zero";
    text("total",signed(s.run.samples[s.index].brain_u-s.reference.samples[s.index].brain_u));
    text("time",secs(ms)+" / 20.00 s");
    el("transit").href=s.transitHref;el("lungs").href=s.lungHref;
    el("play").setAttribute("aria-pressed",String(s.playing));el("play").querySelector("span").textContent=s.playing?"Pause readout":"Play readout";
    text("line","QNX transport PID "+s.run.receipt.worker_pid+" · 90 input intervals · 1,001 readouts");
    const hi=s.origins.scale(s.side,s.mode),difference=s.mode==="difference";
    el("ramp").dataset.mode=s.mode;
    if(hi===0)el("ramp").style.background="#10212a";else el("ramp").style.background="";
    text("key-name",difference?scenario(s.preset)+" − "+scenario(s.reference.preset):scenario(s.preset)+" · cerebral amount");
    text("key-lo",difference&&hi?"−"+hi.toFixed(3):"0");
    text("key-mid",difference?(hi?"0":"Matched"):(hi*.25).toFixed(3));
    text("key-hi",(difference&&hi?"+":"")+hi.toFixed(3)+" U");
    proofPanel(s);
    available();draw();
  }
  function act(fn){return event=>{if(!busy && state)fn(event);};}
  el("source").oninput=act(e=>actions.onSource(Number(e.target.value)));
  el("seek").oninput=act(e=>actions.onSeek(Number(e.target.value)));
  el("mode").onchange=act(e=>actions.onMode(e.target.value));
  el("side").onchange=act(e=>actions.onSide(e.target.value));
  el("preset").onchange=e=>{if(!busy)actions.onPreset(e.target.value);};
  for(const [id,fn] of [["play","onPlay"],["strongest","onStrongest"],["opposing","onOpposing"],["capture","onCapture"],["save","onExport"]]) el(id).onclick=act(()=>actions[fn]());
  el("open").onclick=()=>{if(!busy)el("file").click();};
  el("file").onchange=async e=>{const file=e.target.files[0];if(!busy && file) await actions.onOpen(file);e.target.value="";};
  for(const b of root.querySelectorAll("[data-origin-focus]"))b.onclick=act(()=>{
    focus=b.dataset.originFocus;for(const btn of root.querySelectorAll("[data-origin-focus]"))btn.setAttribute("aria-pressed",String(btn===b));draw();
  });
  function mapPoint(e) {
    const rect=map.getBoundingClientRect(), box=geometry(rect.width,rect.height);
    const x=e.clientX-rect.left, y=e.clientY-rect.top;
    if(x<box.l || x>box.r)return;
    const source=Math.min(89,Math.floor(90*(x-box.l)/(box.r-box.l)));
    if(y>=box.t && y<=box.b) actions.onPoint(source,Math.round(1000*(y-box.t)/(box.b-box.t)));
    else if(y>=box.profileTop && y<=box.profileBottom) actions.onSource(source);
  }
  map.onpointerdown=act(e=>{if(e.button!==0)return;map.setPointerCapture(e.pointerId);mapPoint(e);});
  map.onpointermove=act(e=>{if(e.buttons===1 && map.hasPointerCapture(e.pointerId))mapPoint(e);});
  map.onkeydown=act(e=>{
    const {index,sourceIndex}=state;
    const jump=e.shiftKey?10:1;
    const moves={ArrowLeft:[sourceIndex-jump,index],ArrowRight:[sourceIndex+jump,index],ArrowUp:[sourceIndex,index-jump],ArrowDown:[sourceIndex,index+jump],Home:[0,index],End:[89,index]};
    if(moves[e.key]){e.preventDefault();const [s,i]=moves[e.key];actions.onPoint(clamp(s,0,89),clamp(i,0,1000));}
  });
  trace.onpointerdown=act(e=>{
    if(e.button!==0)return;const rect=trace.getBoundingClientRect();
    actions.onSeek(Math.round(1000*clamp((e.clientX-rect.left-44)/(rect.width-58),0,1)));
  });
  trace.onkeydown=act(e=>{
    const next={ArrowLeft:state.index-1,ArrowRight:state.index+1,Home:0,End:1000}[e.key];
    if(next!==undefined){e.preventDefault();actions.onSeek(clamp(next,0,1000));}
  });
  const ro=new ResizeObserver(draw);
  for(const c of [map,scene,trace])ro.observe(c);
  available();
  return {render,status(message,{busy:pending=false,live:online=false,error=false}={}){
    busy=pending;live=online;text("status",message);el("status").dataset.error=String(error);root.setAttribute("aria-busy",String(busy));available();
  }};
}
