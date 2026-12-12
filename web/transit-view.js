import {drawTransit} from "./transit-scene.js";

const tracks = [
  {label:"Pulmonary", series:[{key:"right_u",name:"R",color:"#85dcce"},{key:"left_u",name:"L",color:"#ffa58a"}]},
  {label:"Arterial pool", series:[{key:"arterial_u",name:"",color:"#efc185"}]},
  {label:"Cerebral bed", series:[{key:"brain_u",name:"",color:"#c0afe9"}]}
];
const secs = ms => (ms / 1000).toFixed(2);
const airway = key => key === "obstructed" ? "Left resistance ×4" : "Symmetric";
const mono = '11px Consolas,"Lucida Console",monospace';
const left = 39, right = 13, top = 6, footer = 23;
const clamp = (value,lo,hi) => Math.max(lo,Math.min(value,hi));

function rule(ctx,x1,y1,x2,y2,color) {
  ctx.strokeStyle=color;
  ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
}
function rectFor(w,h,lane) {
  const stride=(h-footer-top)/tracks.length;
  const origin=top+stride*lane;
  return {x:left, right:w-right, top:origin+25, bottom:origin+stride-5, title:origin+10};
}
function curve(ctx,box,samples,key,upper,color,reference) {
  const width=box.right-box.x, height=box.bottom-box.top;
  ctx.beginPath();
  for(let i=0;i<samples.length;i++) {
    const x=box.x+i/(samples.length-1)*width, y=box.bottom-samples[i][key]/upper*height;
    if(!i) ctx.moveTo(x,y);
    else ctx.lineTo(x,y);
  }
  ctx.strokeStyle=color;ctx.lineWidth=reference?1.35:2;
  ctx.setLineDash(reference?[3,4]:[]);
  ctx.globalAlpha=reference ? .7 : 1;ctx.stroke();ctx.setLineDash([]);ctx.globalAlpha=1;
  if(!reference) {
    ctx.lineTo(box.right,box.bottom);ctx.lineTo(box.x,box.bottom);ctx.closePath();
    const shade=ctx.createLinearGradient(0,box.top,0,box.bottom);
    shade.addColorStop(0,color+"20");shade.addColorStop(1,color+"04");
    ctx.fillStyle=shade;ctx.fill();
  }
}
function makeBackdrop(run,reference,compare,w,h,dpr) {
  const surface=document.createElement("canvas");
  surface.width=Math.round(w*dpr);surface.height=Math.round(h*dpr);
  const ctx=surface.getContext("2d");
  ctx.scale(dpr,dpr);
  ctx.fillStyle="#101d25";ctx.fillRect(0,0,w,h);
  const scales=[];
  tracks.forEach(({label,series},i)=>{
    const box=rectFor(w,h,i);
    let max=0;
    for(const set of [run,reference]) for(const row of set.samples) for(const {key} of series) max=Math.max(max,row[key]);
    const step=10**Math.floor(Math.log10(Math.max(1,max)))/2;
    const upper=Math.max(step,Math.ceil(max/step)*step);
    scales.push(upper);
    const scaleX=ms=>box.x+ms/run.duration_ms*(box.right-box.x);
    ctx.lineWidth=1;
    ctx.fillStyle="#1d2f36";ctx.fillRect(box.x,box.top,scaleX(run.pulse_ms)-box.x,box.bottom-box.top);
    ctx.fillStyle="#e2e9ec";ctx.font='600 13px "Segoe UI",Arial,sans-serif';ctx.textAlign="left";ctx.textBaseline="middle";
    ctx.fillText(label,box.x,box.title);
    ctx.font=mono;
    for(const f of [0,.5,1]){
      const y=box.bottom-(box.bottom-box.top)*f;
      rule(ctx,box.x,y,box.right,y,f===0?"#42565f":"#2b3d46");
      ctx.fillStyle="#96acb4";ctx.textAlign="right";ctx.fillText(String(upper*f),box.x-6,y);
    }
    for(const t of [0,5000,10000,15000,20000]){
      const x=scaleX(t);
      rule(ctx,x,box.top,x,box.bottom,"#283a43");
      if(i===tracks.length-1) {
        ctx.textAlign=t===run.duration_ms?"right":t===0?"left":"center";ctx.fillStyle="#aabec3";
        ctx.fillText(t===run.duration_ms?"20 s":String(t/1000),x,box.bottom+14);
      }
    }
    for(const {key,color} of series){
      curve(ctx,box,run.samples,key,upper,color,false);
      if(compare) curve(ctx,box,reference.samples,key,upper,color,true);
    }
  });
  return {surface,scales,run,reference,compare,w,h,dpr};
}
function plot(canvas,state,cache) {
  const {run,reference,compare,index}=state;
  const w=canvas.clientWidth, h=canvas.clientHeight, dpr=Math.min(2,window.devicePixelRatio||1);
  if(!w || !h) return cache;
  if(!cache || cache.run!==run || cache.reference!==reference || cache.compare!==compare || cache.w!==w || cache.h!==h || cache.dpr!==dpr) {
    cache=makeBackdrop(run,reference,compare,w,h,dpr);
    canvas.width=cache.surface.width;canvas.height=cache.surface.height;
  }
  const ctx=canvas.getContext("2d");ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(cache.surface,0,0);
  ctx.setTransform(dpr,0,0,dpr,0,0);
  const s=run.samples[index],last=run.samples.length-1;
  const x=left+(w-left-right)*index/last;
  for(const [i,{series}] of tracks.entries()) {
    const box=rectFor(w,h,i);
    ctx.lineWidth=1;rule(ctx,x,box.top-2,x,box.bottom,"#dddfcd");
    let offset=box.right;
    for(const {key,name,color} of [...series].reverse()){
      const y=box.bottom-s[key]/cache.scales[i]*(box.bottom-box.top);
      ctx.beginPath();ctx.arc(x,y,3.5,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
      ctx.strokeStyle="#0e1d22";ctx.stroke();
      const number=(name ? name+" " : "")+s[key].toFixed(2)+" U";
      ctx.textAlign="right";ctx.textBaseline="middle";ctx.font=mono;ctx.fillStyle=color;
      ctx.fillText(number,offset,box.title);offset-=ctx.measureText(number).width+10;
    }
  }
  return cache;
}

export function createTransitView(root,actions) {
  const el=key=>document.getElementById("transit-"+key);
  const scene=el("scene"), graph=el("traces");
  const t=(key,text)=>{const node=el(key);if(node.textContent!==String(text)) node.textContent=text;};
  let state=null, backdrop=null, busy=true, live=false;
  const controls=Array.from(root.querySelectorAll("input,button,select"));
  function gate() {
    for(const control of controls) control.disabled=busy || !state;
    el("preset").disabled=busy;
    el("capture").disabled=busy || !live || !state;
    graph.setAttribute("aria-disabled",String(busy || !state));
  }
  function act(fn) {return e=>{if(!busy && state) fn(e);};}
  function evidence(run,source) {
    const r=run.receipt;
    const fields=[
      ["Source",source+" · "+r.guest_system],
      ["Ventilation worker",run.upstream_receipt ? "awk · PID "+run.upstream_receipt.worker_pid : "Bound upstream waveform"],
      ["Transport worker","awk · PID "+r.worker_pid],
      ["Native grid",r.sample_count.toLocaleString("en-US")+" rows · "+run.sample_ms+" ms"],
      ["Host transport",(r.host_elapsed_ns/1e6).toFixed(3)+" ms including SSH"],
      ["Ventilation input SHA-256",r.input_sha256],["Transport model SHA-256",r.source_sha256],
      ["Interpreter SHA-256",r.interpreter_sha256],["Output waveform SHA-256",r.waveform_sha256],["Guest stdout SHA-256",r.stdout_sha256]
    ];
    el("evidence").replaceChildren(...fields.flatMap(([key,value])=>{
      const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=key;dd.textContent=value;return [dt,dd];
    }));
  }
  function paint() {
    if(!state) return;
    const s=state.run.samples[state.index];
    const values=state.normalize(s);
    drawTransit(scene,{...values,timeMs:s.time_ms,focus:state.focus});
    backdrop=plot(graph,state,backdrop);
  }
  function render(next) {
    const {run,reference,index,focus,compare,playing,speed,landmarks,lungHref,source}=next;
    const s=run.samples[index],ref=reference.samples[index], stamp=secs(s.time_ms);
    if(!state || state.run!==run || state.source!==source) evidence(run,source);
    state=next;
    root.dataset.ms=String(s.time_ms);root.dataset.index=String(index);root.dataset.preset=run.preset;root.dataset.focus=focus;
    el("preset").value=run.preset;el("speed").value=String(speed);el("seek").value=String(index);
    el("seek").max=String(run.samples.length-1);
    el("seek").setAttribute("aria-valuetext",stamp+" seconds");
    graph.setAttribute("aria-valuenow",String(s.time_ms));graph.setAttribute("aria-valuetext",stamp+" seconds");
    for(const button of root.querySelectorAll("[data-focus]")) button.setAttribute("aria-pressed",String(button.dataset.focus===focus));
    el("compare").setAttribute("aria-pressed",String(compare));
    el("ref-name").hidden=!compare;
    el("line-name").lastChild.textContent=airway(run.preset);
    el("ref-name").lastChild.textContent=airway(reference.preset);
    el("play").setAttribute("aria-pressed",String(playing));el("play").querySelector("span").textContent=playing?"Pause transit":"Play transit";
    el("lungs").href=lungHref;
    t("source",source+" · ventilation PID "+run.upstream_receipt.worker_pid+" → transit PID "+run.receipt.worker_pid+" · "+run.sample_ms+" ms samples");
    t("time",stamp+" / "+secs(run.duration_ms)+" s");
    t("voxtime",stamp+" s");
    const a=run.samples[landmarks.arterialPeak],b=run.samples[landmarks.brainPeak];
    t("artpeak",secs(a.time_ms));t("brainpeak",secs(b.time_ms));t("delay",secs(b.time_ms-a.time_ms));
    const gap=s.brain_u-ref.brain_u;
    t("gap",(gap>0?"+":"")+gap.toFixed(3));
    t("proof-mode",run.receipt.sample_count.toLocaleString("en-US")+" native rows");
    t("account-time",stamp+" s");
    const held=s.left_u+s.right_u+s.arterial_u+s.brain_u;
    for(const [id,value] of [["input",s.input_u],["held",held],["exhaled",s.exhaled_u],["drained",s.drained_u]]) t(id,value.toFixed(5)+" U");
    const residual=s.input_u-held-s.exhaled_u-s.drained_u;
    t("residual",(Math.abs(residual)<0.0000005?0:residual).toFixed(6)+" U");
    gate();paint();
  }
  el("capture").addEventListener("click",act(()=>actions.onCapture()));
  el("save").addEventListener("click",act(()=>actions.onSave()));
  el("play").addEventListener("click",act(()=>actions.onPlay()));
  el("compare").addEventListener("click",act(()=>actions.onCompare(!state.compare)));
  el("seek").addEventListener("input",act(e=>actions.onSeek(Number(e.target.value))));
  el("speed").addEventListener("change",act(e=>actions.onSpeed(Number(e.target.value))));
  el("preset").addEventListener("change",e=>{if(!busy) actions.onPreset(e.target.value);});
  for(const b of root.querySelectorAll("[data-focus]")) b.addEventListener("click",act(()=>actions.onFocus(b.dataset.focus)));
  for(const b of root.querySelectorAll("[data-event]")) b.addEventListener("click",act(()=>actions.onEvent(b.dataset.event)));
  graph.addEventListener("pointerdown",act(e=>{
    if(e.button!==0) return;
    const rect=graph.getBoundingClientRect(), n=state.run.samples.length-1;
    actions.onSeek(Math.round(clamp((e.clientX-rect.left-left)/(rect.width-left-right),0,1)*n));
  }));
  graph.addEventListener("keydown",act(e=>{
    const last=state.run.samples.length-1;
    const pos={ArrowLeft:state.index-1,ArrowRight:state.index+1,Home:0,End:last}[e.key];
    if(pos!==undefined){e.preventDefault();actions.onSeek(clamp(pos,0,last));}
  }));
  const resize=new ResizeObserver(paint);resize.observe(scene);resize.observe(graph);
  gate();
  return {render,status(text,{busy:pending=false,live:enabled=false,error=false}={}){
    busy=pending;live=enabled;root.setAttribute("aria-busy",String(busy));
    el("status").textContent=text;el("status").dataset.error=String(error);gate();
  }};
}
