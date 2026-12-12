import {anatomicalName,createSectionView} from "./section-view.js";
import {measureTransect,exampleTransect} from "./caliper-geometry.js";

const defaultSurface="heart left ventricle";
const phaseNames=["Rest","Contraction"];
const formatMm=value=>Number.isFinite(value)?value.toFixed(1)+" mm":"—";
const copyLine=line=>line?{surface:line.surface,points:line.points.map(p=>p.slice())}:null;
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));

function drawCaliper(ctx,projection,points,result,active) {
  const {x,y,w,h}=projection;
  const screen=points.map(([u,v])=>[x(u),y(v)]);
  const [a,b]=screen;
  if(!a)return;
  const point=t=>[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])];
  const line=(from,to,color,width)=>{
    ctx.beginPath();ctx.moveTo(...from);ctx.lineTo(...to);
    ctx.lineWidth=width;ctx.strokeStyle=color;ctx.stroke();
  };
  if(b){
    line(a,b,"#11272cbd",3.2);
    ctx.setLineDash([3,4]);line(a,b,"#f4f4df",1.3);ctx.setLineDash([]);
    for(const [start,end] of result?.intervals||[]){
      line(point(start),point(end),"#34291e",5);
      line(point(start),point(end),"#ffd887",3);
    }
    const len=Math.hypot(b[0]-a[0],b[1]-a[1])||1;
    const nx=(a[1]-b[1])/len,ny=(b[0]-a[0])/len;
    for(const t of result?.crossings||[]){
      const [px,py]=point(t);
      const p=[px-4*nx,py-4*ny],q=[px+4*nx,py+4*ny];
      line(p,q,"#1e3132",3);line(p,q,"#fff4ca",1.6);
    }
  }
  for(const [i,[px,py]] of screen.entries()){
    ctx.beginPath();ctx.arc(px,py,active===i?5:4,0,Math.PI*2);
    ctx.fillStyle="#163338";ctx.fill();ctx.strokeStyle=active===i?"#ffdf95":"#e5f5eb";ctx.lineWidth=1.6;ctx.stroke();
    const lx=clamp(px-7,1,w-14),ly=clamp(py-21,1,h-14);
    ctx.fillStyle="#10272b";ctx.fillRect(lx,ly,14,13);
    ctx.fillStyle="#fff1c8";ctx.textAlign="center";ctx.textBaseline="middle";ctx.font='bold 10px Consolas,monospace';
    ctx.fillText(i?"B":"A",lx+7,ly+7);
  }
}

// Works at any render resolution, including illustrations for the offline worksheet.
export function makeCaliperOverlay(line,section){
  if(!line || !section || line.points?.length!==2)return null;
  const result=measureTransect(section,line.surface,line.points);
  return (ctx,projection)=>drawCaliper(ctx,projection,line.points,result,null);
}

function pane(index,phase) {
  const slug=index?"contraction":"rest";
  return `<section class="cal-pane cal-${slug}" aria-label="${phase} section"><header>
    <h3>${phase}</h3><span>${index?365:0} ms</span></header>
    <canvas id="caliper-${slug}" tabindex="0" aria-label="${phase} section. Use the arrow keys to move the selected endpoint."></canvas>
    <div class="cal-pane-read"><span>Inside selected surface</span><strong id="caliper-${slug}-span">—</strong></div></section>`;
}

export function createStackCaliper(host,{flat,onChange=()=>{},onOpen=()=>{},onDraftChange=()=>{}}) {
  host.classList.add("caliper-host");
  host.innerHTML=`<button type="button" id="measure-slice" disabled aria-haspopup="dialog"><span aria-hidden="true">↔</span> Measure section</button>
    <output class="cal-saved" aria-live="polite"></output><a id="caliper-worksheet" href="#stack-review" hidden>Open worksheet ↗</a>
    <dialog id="caliper-dialog" aria-labelledby="caliper-title"><div class="cal-head"><div>
      <p id="caliper-position">Ventricular short axis</p><h2 id="caliper-title">Section calipers</h2></div>
      <button type="button" id="caliper-close" aria-label="Close calipers">Close</button></div>
    <div class="cal-tools"><label>Surface <select id="caliper-surface"></select></label>
      <div class="cal-line-tools"><button type="button" id="caliper-place">Place A and B</button>
      <button type="button" id="caliper-example">Example line</button><button type="button" id="caliper-enlarge" aria-pressed="false">Enlarge images</button></div></div>
    <div class="cal-panes">${phaseNames.map((name,i)=>pane(i,name)).join("")}</div>
    <div class="cal-metrics"><div><span>A–B distance</span><strong id="caliper-distance">—</strong></div>
      <div><span>Contraction minus rest</span><strong id="caliper-delta">—</strong></div>
      <p class="cal-legend"><i aria-hidden="true"></i>Amber marks the portion of A–B inside the selected closed contours.</p></div>
    <div id="caliper-qnx"></div>
    <div class="cal-adjust"><div class="cal-endpoints" role="group" aria-label="Endpoint to adjust"><span>Adjust</span>
      <button type="button" id="caliper-a" aria-pressed="true">A</button><button type="button" id="caliper-b" aria-pressed="false">B</button></div>
      <span class="cal-keyhint">Arrow keys move 1 mm · Shift moves 5 mm</span></div>
    <p class="cal-status" id="caliper-notice" aria-live="polite"></p>
    <div class="cal-foot"><button type="button" id="caliper-clear">Remove measurement</button>
      <button type="button" id="caliper-apply">Use measurement</button></div></dialog>`;
  const $=id=>host.querySelector("#"+id);
  const start=$("measure-slice"),dialog=$("caliper-dialog"),surfaceSelect=$("caliper-surface");
  const panes=["rest","contraction"].map(slug=>{
    const canvas=$("caliper-"+slug);
    return {canvas,chart:createSectionView(canvas,document.createElement("select"),document.createElement("output"),()=>{},{picking:false})};
  });
  let pose=null,saved=null,surface=defaultSurface,points=[],active=0,placing="",drag=null;
  let lastCanvas=0,example=false,queued=0,draftKey="";
  const phases=()=>[pose?.rest,pose?.contraction];
  const currentSection=()=>pose?.time===365?pose?.contraction:pose?.rest;
  const limits=()=>pose?.bounds||pose?.rest?.bounds;
  const note=value=>{$("caliper-notice").textContent=value;};
  function mainOverlay() {
    flat?.setOverlay(makeCaliperOverlay(saved,currentSection()));
    $("caliper-worksheet").hidden=!saved;
    host.querySelector(".cal-saved").textContent=saved?formatMm(measureTransect(currentSection(),saved.surface,saved.points).distanceMm)+" · "+anatomicalName(saved.surface):"";
  }
  function surfaceList() {
    const names=new Set(phases().flatMap(s=>(s?.paths||[]).map(p=>p.name)));
    const ordered=Array.from(names).sort((a,b)=>anatomicalName(a).localeCompare(anatomicalName(b)));
    surfaceSelect.replaceChildren(...ordered.map(n=>new Option(anatomicalName(n),n)));
    if(!names.has(surface))surface=names.has(defaultSurface)?defaultSurface:(ordered[0]||"");
    surfaceSelect.value=surface;
  }
  function updatePanes() {
    phases().forEach((s,i)=>{
      if(!s)return;
      panes[i].chart.show({...s,bounds:limits()},i?365:0,false);
      panes[i].chart.highlight(surface);
    });
  }
  function displayResult(r) {
    if(r?.status==="ok")return formatMm(r.coveredMm);
    return ({open:"Open contour",boundary:"Along edge",missing:"No contour"})[r?.status]||"—";
  }
  function renderLine() {
    if(!dialog.open)return;
    const rs=phases().map(section=>points.length===2?measureTransect(section,surface,points):null);
    for(const [i,p] of panes.entries())p.chart.setOverlay((ctx,pj)=>drawCaliper(ctx,pj,points,rs[i],active));
    $("caliper-rest-span").textContent=displayResult(rs[0]);$("caliper-contraction-span").textContent=displayResult(rs[1]);
    $("caliper-distance").textContent=formatMm(rs[0]?.distanceMm);
    const delta=rs.every(r=>r?.status==="ok")?rs[1].coveredMm-rs[0].coveredMm:null;
    $("caliper-delta").textContent=delta===null?"—":(delta>0?"+":"")+formatMm(delta);
    $("caliper-a").setAttribute("aria-pressed",String(active===0));$("caliper-b").setAttribute("aria-pressed",String(active===1));
    $("caliper-apply").disabled=points.length!==2||!(rs[0]?.distanceMm>0);
    $("caliper-clear").hidden=!saved;
    const key=JSON.stringify([pose.depth,surface,points]);
    if(key!==draftKey) {
      draftKey=key;
      onDraftChange(points.length===2&&rs[0]?.distanceMm>0?{depth:pose.depth,surface,points:points.map(p=>p.slice()),restResult:rs[0],contractionResult:rs[1]}:null);
    }
  }
  function drawSoon() {
    if(!queued)queued=requestAnimationFrame(()=>{queued=0;renderLine();});
  }
  function useExample() {
    const candidates=exampleTransect(pose.rest,surface)||exampleTransect(pose.contraction,surface);
    points=candidates?.map(p=>p.slice())||[];active=0;placing=points.length?"":"a";example=points.length>0;
    note(example?"Example line. Drag a handle or choose Place A and B.":"Click either image to place A, then B.");
    renderLine();
  }
  function open(){
    if(!pose?.rest||!pose?.contraction||dialog.open)return;
    onOpen();
    surface=saved?.surface||defaultSurface;surfaceList();active=0;drag=null;placing="";example=false;
    const offset=pose.rest.offset*pose.rest.mmPerWorldUnit;
    $("caliper-position").textContent="Ventricular short axis · "+(offset>0?"+":"")+formatMm(offset)+" offset";
    dialog.showModal();updatePanes();
    if(saved){points=saved.points.map(p=>p.slice());note("Drag a handle to adjust the line in both images.");renderLine();}
    else useExample();
  }
  function finish(value){
    saved=copyLine(value);mainOverlay();onChange(copyLine(saved));dialog.close();
  }
  start.addEventListener("click",open);
  $("caliper-enlarge").addEventListener("click",()=>{
    const expanded=dialog.classList.toggle("cal-large-images");
    $("caliper-enlarge").setAttribute("aria-pressed",String(expanded));
    $("caliper-enlarge").textContent=expanded?"Paired images":"Enlarge images";
  });
  $("caliper-worksheet").addEventListener("click",e=>{
    const sheet=document.getElementById("stack-review");
    const details=sheet?.querySelector("details");
    if(!details)return;
    e.preventDefault();details.open=true;sheet.scrollIntoView({block:"nearest"});
    sheet.querySelector("textarea")?.focus({preventScroll:true});
  });
  $("caliper-close").addEventListener("click",()=>dialog.close());
  $("caliper-apply").addEventListener("click",()=>{if(points.length===2)finish({surface,points});});
  $("caliper-clear").addEventListener("click",()=>finish(null));
  dialog.addEventListener("close",()=>{drag=null;draftKey="";onDraftChange(null);});
  $("caliper-example").addEventListener("click",useExample);
  $("caliper-place").addEventListener("click",()=>{
    active=0;points=[];placing="a";example=false;updatePanes();renderLine();note("Click to place A, then B. For keyboard placement, press Enter in either image.");
    panes[lastCanvas].canvas.focus({preventScroll:true});
  });
  surfaceSelect.addEventListener("change",()=>{
    surface=surfaceSelect.value;updatePanes();
    if(example||!points.length)useExample();
    else {note("The same line is applied to "+anatomicalName(surface)+".");renderLine();}
  });
  for(const [i,id] of ["a","b"].entries())$("caliper-"+id).addEventListener("click",()=>{
    if(!points[i]){note("Place both endpoints first.");return;}
    active=i;placing="";renderLine();panes[lastCanvas].canvas.focus({preventScroll:true});
    note("Adjusting "+id.toUpperCase()+". Drag its handle or use the arrow keys.");
  });
  function inside(point) {
    const {minX,minY,maxX,maxY}=limits();
    return [clamp(point[0],minX,maxX),clamp(point[1],minY,maxY)];
  }
  function place(where){
    if(placing==="b"&&points[0]){
      if(Math.hypot(where[0]-points[0][0],where[1]-points[0][1])<1e-6){note("Choose a different point for B.");return;}
      points=[points[0],where];placing="";active=1;note("Line placed. Drag a handle to refine an endpoint.");
    }else{points=[where];active=1;placing="b";note("A placed. Click either image to place B.");}
    example=false;renderLine();
  }
  for(const [i,{canvas,chart}] of panes.entries()){
    canvas.addEventListener("focus",()=>{lastCanvas=i;});
    canvas.addEventListener("pointerdown",e=>{
      if(!e.isPrimary||e.button!==0)return;
      const world=chart.pointFromClient(e.clientX,e.clientY);
      if(!world)return;
      canvas.focus({preventScroll:true});
      const at=chart.pointFromClient(e.clientX+(e.pointerType==="touch"?20:12),e.clientY);
      const radius=Math.abs(at[0]-world[0]);
      let nearest=-1,dist=Infinity;
      if(!placing)points.forEach(([u,v],n)=>{
        const d=Math.hypot(u-world[0],v-world[1]);if(d<radius&&d<dist){nearest=n;dist=d;}
      });
      if(nearest>=0) {active=nearest;drag={canvas,id:e.pointerId};canvas.setPointerCapture(e.pointerId);example=false;renderLine();return;}
      place(inside(world));
    });
    canvas.addEventListener("pointermove",e=>{
      if(drag?.canvas!==canvas||drag.id!==e.pointerId)return;
      const world=chart.pointFromClient(e.clientX,e.clientY);
      if(world){points[active]=inside(world);drawSoon();}
    });
    const endDrag=e=>{if(drag?.id===e.pointerId){drag=null;renderLine();}};
    canvas.addEventListener("pointerup",endDrag);canvas.addEventListener("lostpointercapture",endDrag);
    canvas.addEventListener("keydown",e=>{
      if(e.key.toLowerCase()==="a"||e.key.toLowerCase()==="b"){
        if(points.length===2){active=Number(e.key.toLowerCase()==="b");renderLine();}return;
      }
      if(e.key==="Enter"&&placing){
        e.preventDefault();
        const ref=exampleTransect(pose.rest,surface);
        const bounds=limits(),mid=[(bounds.minX+bounds.maxX)/2,(bounds.minY+bounds.maxY)/2];
        if(placing==="b"&&!ref)mid[0]+=5/pose.rest.mmPerWorldUnit;
        place(inside(ref?.[placing==="a"?0:1]||mid));return;
      }
      const movement={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]}[e.key];
      if(!movement||!points[active])return;
      e.preventDefault();const step=(e.shiftKey?5:1)/pose.rest.mmPerWorldUnit,p=points[active];
      points[active]=inside([p[0]+movement[0]*step,p[1]+movement[1]*step]);example=false;renderLine();
    });
  }
  return {
    open,
    setPose(next){
      const changed=!pose||next.depth!==pose.depth||next.time!==pose.time;
      const assetChanged=pose?.rest!==next.rest||pose?.contraction!==next.contraction;
      if(changed){saved=null;if(dialog.open)dialog.close();}
      pose=next;start.disabled=!next.rest||!next.contraction;
      if(changed||assetChanged)mainOverlay();
    },
    setMeasurement(value){saved=copyLine(value);mainOverlay();}
  };
}

