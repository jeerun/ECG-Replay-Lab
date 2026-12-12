import {REFRESH_PERIODS,inspectRefresh,refreshCsv} from "./refresh-data.js";

const loads=[75,145];
const traceColors={75:"#93dfcb",145:"#f1b281"};
const formatMs=t=>t===null?"—":Number(t.toFixed(2))+" ms";

function configureCanvas(canvas){
  const width=canvas.clientWidth,height=canvas.clientHeight,ratio=Math.min(2,window.devicePixelRatio||1);
  if(!width || !height)return null;
  const w=Math.round(width*ratio),h=Math.round(height*ratio);
  if(canvas.width!==w || canvas.height!==h){canvas.width=w;canvas.height=h;}
  const ctx=canvas.getContext("2d");
  if(!ctx)return null;
  ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,width,height);
  return {ctx,width,height};
}

function zoomBounds(audit,record){
  const closes=[record.close75,record.close145].filter(Number.isFinite);
  const first=closes.length?Math.min(...closes):audit.beatMs/2;
  const last=closes.length?Math.max(...closes):first;
  const start=Math.max(0,Math.floor((first-38)/8)*8);
  return {start,end:Math.min(audit.beatMs,Math.ceil((last+38)/8)*8)};
}

function drawStrip(canvas,audit,record,period,phase,time,points,bounds){
  const size=configureCanvas(canvas);if(!size)return;
  const {ctx,width,height}=size,{start,end}=bounds;
  const left=width<420?66:84,right=width-15,top=24,bottom=height-25;
  const x=ms=>left+(ms-start)/(end-start)*(right-left);
  const line=(x0,y0,x1,y1,color)=>{
    ctx.beginPath();ctx.strokeStyle=color;ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);ctx.stroke();
  };
  const text=(s,a,b,ink,align="left")=>{ctx.fillStyle=ink;ctx.textAlign=align;ctx.fillText(s,a,b);};
  const lanes=[["actual",75,"75% native"],["held",75,"75% frame"],["actual",145,"145% native"],["held",145,"145% frame"]];
  const laneStep=(bottom-top)/lanes.length;
  ctx.font="10px Consolas, monospace";ctx.textBaseline="middle";
  ctx.fillStyle="#102126";ctx.fillRect(0,0,width,height);
  for(let i=0;i<lanes.length;i++){
    const [series,load,label]=lanes[i],mid=top+(i+.5)*laneStep;
    ctx.fillStyle=i>=2?"#18252a":"#14282c";ctx.fillRect(left,top+i*laneStep,right-left,laneStep-.7);
    text(label,left-7,mid,series==="held"?"#becbc5":traceColors[load],"right");
  }
  const tickStep=width<500?32:16;
  ctx.lineWidth=1;
  for(let t=Math.ceil(start/tickStep)*tickStep;t<=end;t+=tickStep){
    line(x(t),top,x(t),bottom,"#2c4248");text(t,x(t),height-10,"#aec1bb","center");
  }
  ctx.setLineDash([2,3]);
  for(let t=phase;t<=end;t+=period){
    if(t>=start)line(x(t),top,x(t),bottom,"#728985");
  }
  ctx.setLineDash([]);
  for(const [i,[series,load]] of lanes.entries()){
    const mid=top+(i+.5)*laneStep;
    const y=open=>open?mid-4.5:mid+4.5;
    ctx.strokeStyle=traceColors[load];ctx.lineWidth=series==="held"?1.8:1.45;
    ctx.beginPath();
    let previous=null;
    for(const point of points){
      const values=point[series];
      if(!values){previous=null;continue;}
      const open=values["open"+load];
      if(previous===null)ctx.moveTo(x(point.timeMs),y(open));
      else {ctx.lineTo(x(point.timeMs),y(previous));ctx.lineTo(x(point.timeMs),y(open));}
      previous=open;
    }
    ctx.stroke();
    if(series==="held"){
      ctx.fillStyle=traceColors[load];
      for(const point of points){
        if(point.frameMs===point.timeMs && point.held)ctx.fillRect(x(point.timeMs)-2,y(point.held["open"+load])-2,4,4);
      }
    }else{
      const close=record["close"+load];
      if(Number.isFinite(close) && close>=start && close<=end){
        const cx=x(close);ctx.fillStyle=traceColors[load];ctx.beginPath();ctx.moveTo(cx,mid-7);
        ctx.lineTo(cx-3.3,mid-12);ctx.lineTo(cx+3.3,mid-12);ctx.fill();
      }
    }
  }
  for(const t of record.gapTimes){
    if(t<start || t>end)continue;
    const cx=x(t);ctx.fillStyle="#f5d4a6";ctx.beginPath();ctx.moveTo(cx,7);ctx.lineTo(cx+4.2,11);ctx.lineTo(cx,15);ctx.lineTo(cx-4.2,11);ctx.fill();
  }
  if(time>=start && time<=end){
    const cx=x(time);
    ctx.lineWidth=1.25;line(cx,top-6,cx,bottom+2,"#eff2d8");
    ctx.fillStyle="#eff2d8";ctx.beginPath();ctx.moveTo(cx,bottom);ctx.lineTo(cx-3,bottom+4);ctx.lineTo(cx+3,bottom+4);ctx.fill();
  }
  text("Time (ms)",left-7,height-10,"#aec1bb","right");
}

export function createRefreshLab(host,{onSeek,onDisplay}={}){
  host.innerHTML=`<section id="refresh-lab" aria-labelledby="rf-title" hidden>
    <header class="rf-heading"><div><h2 id="rf-title">Display refresh audit</h2><p>Paired aortic closure · QNX source sampled every 4 ms</p></div>
      <span id="rf-target"></span></header>
    <div class="rf-controls"><label>Frame period <select id="rf-period"></select></label><label>Phase offset <select id="rf-phase"></select></label>
      <label class="rf-drive"><input id="rf-drive" type="checkbox"> Drive 3D from display frames</label><a href="#refresh-twin">View in 3D ↓</a></div>
    <div class="rf-verdict"><div><strong id="rf-status" role="status"></strong><p id="rf-reason"></p></div><div class="rf-actions">
      <button type="button" id="rf-gap">Inspect native gap</button><button type="button" id="rf-recover">Try visible phase</button></div></div>
    <div class="rf-fields"><section class="rf-timing" aria-labelledby="rf-timing-title"><div class="rf-subhead"><h3 id="rf-timing-title">Closure timing</h3><span id="rf-range"></span></div>
      <canvas id="rf-strip" role="slider" tabindex="0" aria-label="Native sample time"></canvas>
      <div class="rf-key"><span><i class="rf-diamond"></i>Native disagreement</span><span><i class="rf-triangle"></i>Valve close event</span><span><i class="rf-frame"></i>Display frame</span><span>High = open · Low = closed</span></div>
      <p class="rf-events"><span id="rf-close75"></span><span id="rf-close145"></span></p></section>
    <section class="rf-map" aria-labelledby="rf-map-title"><div class="rf-subhead"><h3 id="rf-map-title">Phase coverage</h3><span id="rf-coverage"></span></div>
      <table id="rf-grid" aria-label="Closing gap visibility by frame period and phase"><caption>Phase offset (ms)</caption><thead></thead><tbody></tbody></table>
      <div class="rf-key rf-map-key"><span><i class="rf-seen"></i>Observed</span><span><i class="rf-missed"></i>Missed</span><span><i class="rf-absent"></i>No native gap</span></div></section></div>
    <div class="rf-monitor"><div><h3>At cursor</h3><span id="rf-cursor"></span></div>
      <table id="rf-readouts"><thead><tr><th scope="col">Aortic valve &amp; pressure</th><th scope="col">75% resistance</th><th scope="col">145% resistance</th></tr></thead>
      <tbody><tr><th scope="row">Native <small id="rf-now"></small></th><td id="rf-actual75"></td><td id="rf-actual145"></td></tr>
      <tr><th scope="row">Display held <small id="rf-last"></small></th><td id="rf-held75"></td><td id="rf-held145"></td></tr></tbody></table></div>
    <footer class="rf-foot"><span id="rf-frame-clock"></span><button type="button" id="rf-export">Export phase audit CSV</button></footer>
    </section>`;
  const el=id=>host.querySelector("#rf-"+id),panel=host.querySelector("#refresh-lab");
  const canvas=el("strip"),grid=el("grid");
  let audit,record,setting,cursor=null,period=16,phase=0,bounds,points=[],cached=null;

  function notifyDisplay(sampleMs){onDisplay?.({enabled:el("drive").checked,sampleMs,periodMs:period,phaseMs:phase});}
  function options(select,values,suffix=" ms"){
    select.replaceChildren(...values.map(value=>new Option(value+suffix,String(value))));
  }
  function setControls(){
    const current=record.periods.find(p=>p.periodMs===period);
    options(el("phase"),current.phases.map(p=>p.phaseMs));el("period").value=period;el("phase").value=phase;
    setting=current.phases.find(p=>p.phaseMs===phase);
    bounds=zoomBounds(audit,record);
    points=[];
    for(let t=bounds.start;t<=bounds.end;t+=audit.stepMs)points.push(inspectRefresh(audit,record.beat,period,phase,t));
    const seen=current.observed;
    el("coverage").textContent=seen+" / "+current.phases.length+" phases detect gap";
    el("status").textContent={observed:"Closing gap observed",missed:"Closing gap missed","no-gap":"No native gap sample"}[setting.status];
    panel.dataset.status=setting.status;panel.dataset.beat=record.beat;panel.dataset.period=period;panel.dataset.phase=phase;
    const first=record.gapTimes[0];
    if(setting.status==="observed"){
      el("reason").textContent="The display samples the valve-state difference at "+formatMs(setting.visibleTimes[0])+" in beat "+record.beat+".";
    }else if(setting.status==="missed"){
      const {frameMs,nextFrameMs}=inspectRefresh(audit,record.beat,period,phase,first);
      el("reason").textContent=frameMs!==null && nextFrameMs!==null?
        "The native difference at "+formatMs(first)+" falls between display frames at "+formatMs(frameMs)+" and "+formatMs(nextFrameMs)+".":
        "The first native difference is at "+formatMs(first)+". This phase samples none of the closing gap.";
    }else{
      el("reason").textContent="Both protocols report the same valve state on every 4 ms source sample between the closing events.";
    }
    const gap=el("gap");gap.disabled=first===undefined;gap.textContent=gap.disabled?"Inspect native gap":"Inspect gap · "+first+" ms";
    const alt=current.phases.find(v=>v.status===(setting.status==="missed"?"observed":"missed"));
    el("recover").disabled=!alt || setting.status==="no-gap";
    el("recover").textContent=alt && setting.status!=="no-gap"?
      "Try "+(alt.status==="observed"?"visible":"missed")+" phase · "+alt.phaseMs+" ms":"Compare phases";
    el("recover").onclick=()=>{
      if(!alt)return;
      phase=alt.phaseMs;refreshSelection();
      const t=alt.visibleTimes[0]??record.gapTimes[0];if(t!==undefined)onSeek?.(record.beat,t);
    };
    el("range").textContent=bounds.start+"–"+bounds.end+" ms";
    for(const load of loads)el("close"+load).textContent=load+"% closes "+formatMs(record["close"+load]);
    canvas.setAttribute("aria-valuemin","0");canvas.setAttribute("aria-valuemax",audit.beatMs);
  }
  function buildGrid(){
    const offsets=record.periods.at(-1).phases.map(v=>v.phaseMs);
    const head=grid.tHead,tr=document.createElement("tr");
    function label(row,text,scope){const th=document.createElement("th");th.textContent=text;th.scope=scope;row.append(th);}
    label(tr,"Period","col");for(const offset of offsets)label(tr,String(offset),"col");head.replaceChildren(tr);
    const body=grid.tBodies[0];body.replaceChildren();
    for(const row of record.periods){
      const r=body.insertRow();label(r,row.periodMs+" ms","row");
      for(const offset of offsets){
        const td=r.insertCell(),candidate=row.phases.find(p=>p.phaseMs===offset);
        if(!candidate)continue;
        const active=row.periodMs===period && offset===phase;
        const b=document.createElement("button");
        b.type="button";b.dataset.period=row.periodMs;b.dataset.phase=offset;b.dataset.status=candidate.status;b.tabIndex=active?0:-1;
        b.setAttribute("aria-pressed",String(active));
        const outcome={"observed":"closing gap observed","missed":"closing gap missed","no-gap":"no native closing gap sample"}[candidate.status];
        b.title=row.periodMs+" ms period, "+offset+" ms phase, "+outcome;b.setAttribute("aria-label",b.title);
        b.onclick=()=>choose(row.periodMs,offset,true);
        b.onkeydown=e=>{
          const i=audit.periods.indexOf(row.periodMs),j=row.phases.indexOf(candidate);
          let nextPeriod=i,nextPhase=j;
          if(e.key==="ArrowUp")nextPeriod=Math.max(0,i-1);
          else if(e.key==="ArrowDown")nextPeriod=Math.min(audit.periods.length-1,i+1);
          else if(e.key==="ArrowLeft")nextPhase=Math.max(0,j-1);
          else if(e.key==="ArrowRight")nextPhase=Math.min(row.phases.length-1,j+1);
          else return;
          e.preventDefault();
          const next=record.periods[nextPeriod],item=next.phases[Math.min(nextPhase,next.phases.length-1)];
          choose(next.periodMs,item.phaseMs,true);
        };
        td.append(b);
      }
    }
  }
  function choose(p,o,focus=false){
    period=p;phase=o;refreshSelection();
    if(focus)grid.querySelector('button[aria-pressed="true"]')?.focus({preventScroll:true});
  }
  function showReading(key,values,load){
    const cell=el(key+load);
    if(!values){cell.textContent="No frame yet";return;}
    const state=document.createElement("b"),pressure=document.createElement("small");
    state.textContent=values["open"+load]?"Open":"Closed";
    pressure.textContent=values["pressure"+load].toFixed(2)+" mmHg";
    cell.replaceChildren(state,pressure);
  }
  function renderCursor(){
    const p=inspectRefresh(audit,record.beat,period,phase,cursor.timeMs);
    cached=p;panel.dataset.ms=p.timeMs;
    el("cursor").textContent="Beat "+p.beat+" · "+formatMs(p.timeMs);
    el("now").textContent=formatMs(p.timeMs);el("last").textContent=p.frameMs===null?"—":formatMs(p.frameMs);
    for(const load of loads){showReading("actual",p.actual,load);showReading("held",p.held,load);}
    const age=p.frameMs===null?"Awaiting first display frame":"Held sample age "+(p.timeMs-p.frameMs)+" ms";
    el("frame-clock").textContent=age+(p.nextFrameMs===null?" · No later frame in beat":" · Next frame "+formatMs(p.nextFrameMs));
    canvas.setAttribute("aria-valuenow",p.timeMs);canvas.setAttribute("aria-valuetext","Beat "+p.beat+", "+formatMs(p.timeMs)+". "+el("status").textContent);
    drawStrip(canvas,audit,record,period,phase,p.timeMs,points,bounds);
    notifyDisplay(p.frameMs);
  }
  function refreshSelection(){setControls();buildGrid();renderCursor();}
  function setCursor(value){
    if(!audit || !value || !Number.isInteger(value.beat) || !audit.beats[value.beat-1] ||
      !Number.isInteger(value.timeMs) || value.timeMs<0 || value.timeMs>audit.beatMs || value.timeMs%audit.stepMs)return;
    const next=audit.beats[value.beat-1],newBeat=record!==next;
    cursor={beat:value.beat,timeMs:value.timeMs};record=next;
    if(newBeat)refreshSelection();else renderCursor();
  }
  function setAudit(next,targetStatus){
    audit=next;
    if(!audit){clear();return;}
    const target=el("target"),verified=targetStatus?.verified===true;
    target.textContent=targetStatus?.label || (verified?"QNX phase masks verified":"Host phase calculation");
    target.dataset.verified=String(verified);
    record=null;period=audit.periods.includes(period)?period:audit.periods[0];
    if(phase>=period)phase=0;
    options(el("period"),audit.periods);panel.hidden=false;
    setCursor(cursor || {beat:Math.min(4,audit.beats.length),timeMs:0});
  }
  function clear(){
    audit=null;record=null;cursor=null;cached=null;points=[];panel.hidden=true;
    el("drive").checked=false;notifyDisplay(null);
  }
  el("period").onchange=()=>{const next=Number(el("period").value);choose(next,phase<next?phase:0);};
  el("phase").onchange=()=>choose(period,Number(el("phase").value));
  el("gap").onclick=()=>{if(record?.gapTimes.length)onSeek?.(record.beat,record.gapTimes[0]);};
  el("drive").onchange=()=>{if(cached)notifyDisplay(cached.frameMs);};
  canvas.addEventListener("click",event=>{
    if(!bounds || !audit)return;
    const rect=canvas.getBoundingClientRect(),left=rect.width<420?66:84,right=rect.width-15;
    const f=Math.max(0,Math.min(1,(event.clientX-rect.left-left)/(right-left)));
    const ms=Math.round((bounds.start+f*(bounds.end-bounds.start))/audit.stepMs)*audit.stepMs;
    onSeek?.(record.beat,ms);
  });
  canvas.addEventListener("keydown",event=>{
    if(!cursor || !audit)return;
    const moves={ArrowLeft:cursor.timeMs-audit.stepMs,ArrowRight:cursor.timeMs+audit.stepMs,Home:bounds.start,End:bounds.end};
    if(!Object.hasOwn(moves,event.key))return;
    event.preventDefault();onSeek?.(record.beat,Math.min(audit.beatMs,Math.max(0,moves[event.key])));
  });
  new ResizeObserver(()=>{if(audit && cursor && bounds)drawStrip(canvas,audit,record,period,phase,cursor.timeMs,points,bounds);}).observe(canvas);
  el("export").onclick=()=>{
    if(!audit)return;
    const url=URL.createObjectURL(new Blob([refreshCsv(audit)],{type:"text/csv;charset=utf-8"}));
    const link=document.createElement("a");link.href=url;link.download="valve-refresh-audit.csv";link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  function setPolicy(periodMs,phaseMs,drive=false){
    if(!(audit?.periods || REFRESH_PERIODS).includes(periodMs) || !Number.isInteger(phaseMs) ||
       phaseMs<0 || phaseMs>=periodMs || phaseMs%(audit?.stepMs || 4)!==0 || typeof drive!=="boolean")return false;
    period=periodMs;phase=phaseMs;el("drive").checked=Boolean(drive);
    if(audit && record)refreshSelection();
    return true;
  }
  return {setAudit,setCursor,setPolicy,clear};
}

