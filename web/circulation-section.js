import {loadSectionAtlas,planeAxes,sectionContours} from "./circulation-contours.js";

const pretty=s=>s[0].toUpperCase()+s.slice(1);
const tissueGroup=name=>name.replace(/^(left|right) /i,"");
function node(tag,cls,parent) {
  const el=document.createElement(tag);el.className=cls;parent.append(el);return el;
}
async function json(path,options) {
  const response=await fetch(path,options);
  const result=await response.json().catch(()=>null);
  if(!response.ok || !result)throw Error(result?.error || "The local service could not supply the section.");
  return result;
}
export function createBrainSection(host) {
  if(!document.querySelector('link[href="/circulation-section.css"]')){
    const link=document.createElement("link");link.rel="stylesheet";link.href="/circulation-section.css";document.head.append(link);
  }
  const root=node("div","slice-inspector",host),frame=node("div","slice-frame",root),canvas=node("canvas","",frame);
  canvas.setAttribute("role","img");
  const context=canvas.getContext("2d");
  const note=node("p","slice-note",root),legend=node("div","slice-legend",root);
  legend.setAttribute("aria-label","Structures intersecting this section");
  const proof=node("div","slice-verification",root),check=node("button","",proof),status=node("span","",proof);
  check.id="brain-section-verify";check.type="button";check.textContent="Check plane on QNX";check.disabled=true;
  status.setAttribute("role","status");
  let parts,rows=[],receipts=[],axis="coronal",offset=0,selection=null,enabled=false,working=false,dead=false;
  let live=new Map(),pending=0,w=1,h=1,scale=1,anchorX=0,anchorY=0;
  const key=()=>axis+"/"+offset;
  function draw(){
    const box=frame.getBoundingClientRect();w=box.width;h=box.height;if(!w || !h)return;
    const dpr=Math.min(2,devicePixelRatio || 1);
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
    context.setTransform(dpr,0,0,dpr,0,0);context.fillStyle="#102229";context.fillRect(0,0,w,h);
    const {edges}=planeAxes[axis];
    const spanX=axis==="sagittal"?201:169,spanY=axis==="axial"?194:169;
    scale=Math.min((w-30)/spanX,(h-27)/spanY);
    anchorX=w/2;anchorY=h/2+(axis==="axial"?0:3);
    const x=v=>anchorX+v*scale,y=v=>anchorY-v*scale;
    // World-space 10 mm grid stays fixed when moving the physical cutting plane.
    context.lineWidth=.45;context.strokeStyle="#20333b";context.beginPath();
    for(let i=-100;i<=100;i+=10){context.moveTo(x(i),8);context.lineTo(x(i),h-8);context.moveTo(8,y(i));context.lineTo(w-8,y(i));}
    context.stroke();
    for(const {part,path,closed} of rows){
      context.save();context.translate(anchorX,anchorY);context.scale(scale,-scale);
      const emphasis=selection===tissueGroup(part.name),muted=part.deep && selection && !emphasis;
      context.fillStyle=part.color;context.strokeStyle=part.color;
      context.globalAlpha=part.deep?(muted?.30:.86):(part.kind==="artery"?.72:.47);
      context.fill(closed,"evenodd");
      context.globalAlpha=muted?.42:1;context.lineWidth=(emphasis?1.65:part.deep?.8:.45)/scale;
      context.stroke(path);context.restore();
    }
    context.fillStyle="#d4dddd";context.font="600 11px Consolas, monospace";context.textBaseline="middle";
    context.textAlign="center";context.fillText(edges[2],w/2,8);context.fillText(edges[3],w/2,h-8);
    context.fillText(edges[0],9,h/2);context.fillText(edges[1],w-9,h/2);
    const size=20*scale;context.strokeStyle="#b4c4c0";context.lineWidth=1;
    context.beginPath();context.moveTo(12,h-11);context.lineTo(12+size,h-11);context.stroke();
    context.font="10px Consolas,monospace";context.textAlign="left";context.fillText("20 mm",12,h-20);
  }
  function showProof(){
    if(!parts)return;
    const r=live.get(key()) || receipts.find(x=>x.axis===axis && x.offset_mm===offset);
    const deep=rows.filter(row=>row.part.deep);
    check.disabled=!enabled || working;
    check.title=enabled?"Check this exact cutting plane against the native deep-surface meshes.":"Connect the QNX guest for a new geometry check.";
    if(working){status.textContent="Checking the selected plane on QNX…";return;}
    if(!r){status.textContent="Browser contours · "+deep.length+" intersected deep surfaces";return;}
    const ok=r.surfaces===parts.filter(p=>p.deep).length && r.parts.every(p=>
      p.segments===(deep.find(row=>row.part.element===p.element)?.segments || 0));
    status.textContent=ok?(r.mode==="live"?"Live":"Recorded")+" QNX · "+r.segments+" matched segments · worker "+r.worker_pid+
      " · "+(Number(r.roundtrip_ns)/1e6).toFixed(2)+" ms summed IPC":"The native receipt differs from these contours.";
    proof.dataset.match=String(ok);proof.dataset.mode=r.mode;
  }
  function list(){
    legend.replaceChildren();
    const groups=new Map(rows.filter(r=>r.part.deep).map(r=>[tissueGroup(r.part.name),r.part.color]));
    if(!groups.has(selection))selection=null;
    note.textContent=groups.size?"Select a structure to highlight its cross-section.":"No deep reference structure crosses this plane.";
    for(const [name,color] of groups){
      const btn=node("button","",legend);btn.type="button";btn.setAttribute("aria-pressed",String(selection===name));
      node("i","",btn).style.backgroundColor=color;btn.append(document.createTextNode(pretty(name)));
      btn.onclick=()=>{selection=selection===name?null:name;list();draw();};
    }
  }
  function build(){
    pending=0;if(!parts || dead)return;
    rows=[];
    for(const part of parts){
      const loops=sectionContours(part,axis,offset);
      if(!loops.length)continue;
      const path=new Path2D(),closed=new Path2D();let segments=0;
      for(const ring of loops){
        for(const brush of ring.closed?[path,closed]:[path]){
          brush.moveTo(ring.points[0],ring.points[1]);
          for(let i=2;i<ring.points.length;i+=2)brush.lineTo(ring.points[i],ring.points[i+1]);
          if(ring.closed)brush.closePath();
        }
        segments+=ring.points.length/2-1+Number(ring.closed);
      }
      rows.push({part,path,closed,segments});
    }
    // Draw arterial profiles over the structural sections, without filling gaps in open paths.
    rows.sort((a,b)=>(a.part.kind==="artery"?2:+a.part.deep)-(b.part.kind==="artery"?2:+b.part.deep));
    host.dataset.plane=key();host.dataset.sectionReady="true";host.dataset.deepSurfaces=String(rows.filter(r=>r.part.deep).length);
    canvas.setAttribute("aria-label",pretty(axis)+" brain section at "+offset+" mm. "+rows.filter(r=>r.part.deep).map(r=>r.part.name).join(", ")+".");
    list();draw();delete proof.dataset.match;delete proof.dataset.mode;showProof();
  }
  check.onclick=async()=>{
    if(working || !enabled || !parts)return;
    const requested=key(),data={axis,offset_mm:offset};working=true;showProof();
    try{
      const r=await json("/api/brain/section",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
      if(r.mode!=="live" || r.axis!==data.axis || r.offset_mm!==data.offset_mm)throw Error("Unexpected native plane receipt.");
      live.set(requested,r);
    }catch(error){
      if(requested===key()){working=false;showProof();status.textContent=error.message;return;}
    }finally{working=false;check.disabled=!enabled;}
    if(!dead)showProof();
  };
  const observer=new ResizeObserver(draw);observer.observe(frame);
  loadSectionAtlas().then(data=>{if(dead)return;parts=data;build();}).catch(e=>{if(!dead){status.textContent=e.message;host.dataset.sectionReady="error";}});
  json("/api/brain/status").then(s=>{enabled=s.live_configured===true;showProof();}).catch(()=>{});
  json("/api/brain/section-archive").then(data=>{receipts=data.cases;showProof();}).catch(()=>{});
  return {
    setPlane(plane,mm){
      if(!Object.hasOwn(planeAxes,plane) || !Number.isInteger(mm) || Math.abs(mm)>30)throw RangeError("Invalid brain section.");
      axis=plane;offset=mm;host.dataset.sectionReady="loading";
      if(!pending)pending=requestAnimationFrame(build);
    },
    dispose(){dead=true;cancelAnimationFrame(pending);observer.disconnect();root.remove();}
  };
}
