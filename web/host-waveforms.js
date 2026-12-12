const colors={bg:"#102128",plot:"#101f26",grid:"#30444a",axis:"#a7b9ba",text:"#e1e8e3",
  root:"#f3c077",low:"#7de2cb",high:"#aeb7ee",candidate:"#ff9278",cursor:"#f3f5e5"};
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
const fmt=(n,places=2)=>Math.abs(n)>=1e6?n.toExponential(2):n.toFixed(places);
const key=(beat,ms,arm)=>beat+"/"+ms+"/"+arm;
const mono="11px Consolas,ui-monospace,monospace";

// Candidate observations override their named destination only. Shared end/start
// timestamps of adjacent native beats retain the distinct beat identity.
export function waveCapture(study,report){
  const edits=new Map(),candidate=report.candidate;
  const valid=!candidate || candidate.source_waveform_sha256===study.heart.receipt.waveform_sha256;
  if(valid)for(const row of candidate?.samples??[])edits.set(key(row.beat,row.time_ms,row.compliance_milli),row);
  return {study,report,edits,valid,dt:study.low.receipt.cerebral_step_ms,period:study.heart.period_ms};
}
export function waveSample(capture,beat,index,arm){
  const {study,edits,period}=capture,b=beat-1;
  const root=study.heart.beats[b].samples[index],low=study.low.beats[b].samples[index],high=study.high.beats[b].samples[index];
  const dst=arm===80?low:high,edit=edits.get(key(beat,root.time_ms,arm));
  const age=(beat-(edit?.source_beat??beat))*period+root.time_ms-(edit?.source_time_ms??dst.time_ms);
  const received=edit?.ao_mmhg??dst.ao_mmhg;
  return {ms:root.time_ms,root:root.ao_mmhg,lowBed:low.bed_mmhg,highBed:high.bed_mmhg,
    lowIn:low.inflow_ml_s,highIn:high.inflow_ml_s,lowOut:low.runoff_ml_s,highOut:high.runoff_ml_s,
    received,residual:received-root.ao_mmhg,age,sourceBeat:edit?.source_beat??beat,sourceMs:edit?.source_time_ms??dst.time_ms,
    fault:capture.valid && ((edit?.source_beat??beat)!==beat || (edit?.source_time_ms??dst.time_ms)!==root.time_ms || (edit?.channel??"ao_mmhg")!=="ao_mmhg" || received!==root.ao_mmhg)};
}
export function lensBounds(center,span,period){
  const lo=clamp(center-span/2,0,Math.max(0,period-span));
  return [lo,Math.min(period,lo+span)];
}
const segment=(ctx,x1,y1,x2,y2)=>{ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();};
function shape(ctx,pts,fill){ctx.fillStyle=fill;ctx.beginPath();pts.forEach(([x,y],i)=>i?ctx.lineTo(x,y):ctx.moveTo(x,y));ctx.closePath();ctx.fill();}
const dot=(ctx,x,y,r,fill)=>{ctx.fillStyle=fill;ctx.beginPath();ctx.arc(x,y,r,0,2*Math.PI);ctx.fill();};
function axes(values,centered=false){
  const rawLo=Math.min(...values),rawHi=Math.max(...values),m=Math.max(1,Math.abs(rawLo),Math.abs(rawHi));
  let lo=rawLo/m,hi=rawHi/m;
  if(centered){hi=Math.max(.02/m,Math.abs(lo),Math.abs(hi))*1.16;lo=-hi;}
  else {const padding=Math.max((hi-lo)*.14,.08/m);lo-=padding;hi+=padding;}
  return {at:(v,top,bottom)=>bottom-(v/m-lo)/(hi-lo)*(bottom-top),lo:lo*m,hi:hi*m};
}
function ticks(ctx,x0,x1,y0,y1,axis){
  ctx.font=mono;ctx.textAlign="right";ctx.textBaseline="middle";
  for(let i=0;i<3;i++){
    const y=y0+(y1-y0)*i/2,val=(axis.hi*(2-i)/2+axis.lo*i/2);
    ctx.strokeStyle=colors.grid;ctx.lineWidth=.75;segment(ctx,x0,y,x1,y);
    ctx.fillStyle=colors.axis;ctx.fillText(fmt(val,Math.max(Math.abs(axis.lo),Math.abs(axis.hi))<3?2:1),x0-6,y);
  }
}
function legend(ctx,x,y,items){
  ctx.font='11px "Segoe UI",sans-serif';ctx.textBaseline="middle";ctx.textAlign="left";
  for(const [label,color,dash] of items){
    ctx.strokeStyle=color;ctx.lineWidth=2;ctx.setLineDash(dash?[4,2]:[]);segment(ctx,x,y,x+13,y);ctx.setLineDash([]);
    ctx.fillStyle="#cbd5d3";ctx.fillText(label,x+17,y);x+=ctx.measureText(label).width+31;
  }
}
function trace(ctx,rows,field,X,Y,color,dash=false,nodes=false){
  ctx.strokeStyle=color;ctx.lineWidth=dash?1.7:2;ctx.setLineDash(dash?[5,3]:[]);ctx.beginPath();
  rows.forEach((r,i)=>{const x=X(r.ms),y=Y(r[field]);if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);});
  ctx.stroke();ctx.setLineDash([]);
  if(nodes)for(const r of rows)dot(ctx,X(r.ms),Y(r[field]),2,color);
}
function prepareCanvas(canvas){
  const rect=canvas.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2),w=Math.round(rect.width),h=Math.round(rect.height);
  if(w<=0 || h<=0)return null;
  if(canvas.width!==Math.round(w*dpr))canvas.width=Math.round(w*dpr);
  if(canvas.height!==Math.round(h*dpr))canvas.height=Math.round(h*dpr);
  const ctx=canvas.getContext("2d");ctx.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
  ctx.fillStyle=colors.plot;ctx.fillRect(0,0,w,h);ctx.lineJoin="round";ctx.lineCap="round";
  return {ctx,w,h};
}
function clockAxis(ctx,left,right,top,bottom,range,divisions){
  ctx.font=mono;ctx.textBaseline="bottom";ctx.fillStyle=colors.axis;
  for(let i=0;i<=divisions;i++){
    const x=left+(right-left)*i/divisions;
    ctx.strokeStyle="#273c43";ctx.lineWidth=.7;segment(ctx,x,top,x,bottom-17);
    ctx.textAlign=i===0?"left":i===divisions?"right":"center";
    ctx.fillText(Math.round(range[0]+(range[1]-range[0])*i/divisions)+(i===divisions?" ms":""),x,bottom);
  }
}
function label(ctx,text,x,y){
  ctx.fillStyle=colors.text;ctx.font='600 13px "Segoe UI",sans-serif';ctx.textAlign="left";ctx.textBaseline="middle";ctx.fillText(text,x,y);
}

export function createHostWaveforms(host,seek){
  host.classList.add("host-waveforms");
  host.innerHTML=`<div class="hw-top"><div><h3>Synchronized waveforms</h3><span class="hw-protocol" id="hw-protocol"></span></div>
    <output id="hw-clock" aria-label="Selected native sample"></output></div>
    <div class="hw-over"><div class="hw-strip-label"><b>Protocol navigator</b><span>13 beats</span></div>
      <canvas id="hw-overview" tabindex="0" role="slider" aria-label="Protocol beat" aria-valuemin="1" aria-valuemax="13"></canvas></div>
    <div class="hw-charts"><div class="hw-board"><div class="hw-head"><h4>Beat comparison</h4>
      <select id="hw-flow" aria-label="Cerebral flow series"><option value="Out">Distal runoff</option><option value="In">Proximal inflow</option></select></div>
      <canvas id="hw-beat" tabindex="0" role="slider" aria-label="Beat comparison cursor"></canvas></div>
    <div class="hw-board hw-zoom"><div class="hw-head"><h4>Sample microscope</h4><label><select id="hw-lens" aria-label="Sample microscope window"><option value="32">32 ms</option><option value="64" selected>64 ms</option><option value="128">128 ms</option></select></label></div>
      <canvas id="hw-detail" tabindex="0" role="slider" aria-label="Magnified host and native sample cursor"></canvas></div></div>
    <div class="hw-readings" id="hw-readings" aria-label="Selected observation"></div>
    <div class="hw-foot"><span id="hw-help">Click a trace to inspect its native sample. Arrow keys step 4 ms.</span><button type="button" id="hw-export">Save plot PNG</button></div>`;
  const f=id=>host.querySelector("#hw-"+id);
  const root=document.getElementById("circulation-study");
  let capture,beat=8,time=320,arm=80,rows=[],frame=0,lensCenter=320,studyKey="";
  const canvasBeat=f("beat"),canvasDetail=f("detail"),overview=f("overview");
  let ranges={}, visible=true;
  function queue(){if(visible && !frame)frame=requestAnimationFrame(draw);}
  function recalc(){
    if(!capture)return;
    rows=capture.study.heart.beats[beat-1].samples.map((_,i)=>waveSample(capture,beat,i,arm));
    queue();
  }
  function current(){return rows[clamp(Math.round(time/capture.dt),0,rows.length-1)];}
  function setCursor(nextBeat,nextTime,nextArm){
    if(!capture || !Number.isInteger(nextBeat)||nextBeat<1||nextBeat>capture.study.heart.beats.length||
        !Number.isFinite(nextTime)||![80,320].includes(nextArm))return;
    const changed=nextBeat!==beat||nextArm!==arm;
    beat=nextBeat;time=clamp(Math.round(nextTime/capture.dt)*capture.dt,0,capture.period);arm=nextArm;
    host.dataset.beat=String(beat);host.dataset.timeMs=String(time);host.dataset.complianceMilli=String(arm);
    const bounds=lensBounds(lensCenter,Number(f("lens").value),capture.period);
    if(changed||time<bounds[0]||time>bounds[1])lensCenter=time;
    if(changed||!rows.length)recalc();else queue();
  }
  function refresh(study,report){
    capture=waveCapture(study,report);rows=[];studyKey=study.heart.mode==="live"?"Live QNX capture":"Recorded QNX capture";
    const fail=report.result.first;
    if(fail?.beat){
      lensCenter=fail.time_ms;setCursor(fail.beat,fail.time_ms,fail.compliance_milli);
      seek(fail.beat,fail.time_ms,fail.compliance_milli);
    }else{
      const pos=study.position??{};setCursor(Number(root.dataset.beat)||pos.beat||8,Number(root.dataset.timeMs||pos.time_ms||0),Number(root.dataset.complianceMilli)||pos.compliance_milli||80);
    }
    f("protocol").textContent=studyKey+" · "+study.heart.step_pct+"% challenge · "+capture.dt+" ms sample clock";
  }
  function drawOverview(){
    const c=prepareCanvas(overview);if(!c)return;
    const {ctx,w,h}=c,left=6,right=w-6,beats=capture.study.heart.beats,n=beats.length,bw=(right-left)/n;
    ranges.overview={left,right,range:[1,n]};
    const groups=[[0,3,"Baseline"],[3,8,"Afterload"],[8,n,"Recovery"]];
    ctx.font='10px "Segoe UI",sans-serif';ctx.textBaseline="middle";ctx.textAlign="center";
    for(const [a,b,name] of groups){
      ctx.fillStyle=name==="Afterload"?"#33433c":"#1d3238";ctx.fillRect(left+a*bw+1,1,(b-a)*bw-2,15);
      ctx.fillStyle="#c8d4ce";ctx.fillText(name,left+(a+b)*bw/2,9);
    }
    const bounds=beats.map(b=>b.samples.reduce(([lo,hi],r)=>[Math.min(lo,r.ao_mmhg),Math.max(hi,r.ao_mmhg)],[Infinity,-Infinity]));
    const axis=axes(bounds.flat()),lowY=h-3,hiY=18;
    ctx.fillStyle="#284846";ctx.fillRect(left+(beat-1)*bw,17,bw,lowY-17);
    beats.forEach((b,i)=>{
      ctx.strokeStyle=i+1===beat?colors.root:"#9db4ad";ctx.lineWidth=i+1===beat?1.6:1;ctx.beginPath();
      b.samples.forEach((r,k)=>{const x=left+(i+r.time_ms/capture.period)*bw,y=axis.at(r.ao_mmhg,hiY,lowY);
        if(k)ctx.lineTo(x,y);else ctx.moveTo(x,y);});ctx.stroke();
    });
    const x=left+(beat-1+time/capture.period)*bw;ctx.strokeStyle=colors.cursor;segment(ctx,x,17,x,lowY);
    const failed=capture.report.result.first;if(failed?.beat){
      const xf=left+(failed.beat-1+failed.time_ms/capture.period)*bw;shape(ctx,[[xf-3,17],[xf+3,17],[xf,23]],colors.candidate);
    }
    overview.setAttribute("aria-valuenow",String(beat));overview.setAttribute("aria-valuetext","Beat "+beat);
  }
  function drawBoard(canvas,lens){
    const surface=prepareCanvas(canvas);if(!surface)return;
    const {ctx,w,h}=surface,left=w<360?43:49,right=w-12;
    const zoom=lensBounds(lensCenter,Number(f("lens").value),capture.period);
    const range=lens?zoom:[0,capture.period],shown=lens?rows.filter(r=>r.ms>=range[0]&&r.ms<=range[1]):rows;
    const X=t=>left+(right-left)*(t-range[0])/(range[1]-range[0]);
    ranges[lens?"detail":"beat"]={left,right,range};
    const native=current(),flow=f("flow").value,divisions=lens||w<450?4:6;
    const cut=Math.round((h-18)*.53),top=41,baseBottom=cut-9,lowerTop=cut+44,bottom=h-23;
    const lanes=lens?[
      {title:"Aortic inlet · mmHg",fields:["root",...(capture.valid?["received"]:[])],hues:[colors.root,colors.candidate],names:["Native","Host"],top,bottom:baseBottom},
      {title:"Host − native · mmHg",fields:capture.valid?["residual"]:[],hues:[colors.candidate],names:["Residual"],top:lowerTop,bottom}
    ]:[
      {title:"Pressure · mmHg",fields:["root","lowBed","highBed"],hues:[colors.root,colors.low,colors.high],names:["Aortic","Bed C 0.08","Bed C 0.32"],top,bottom:baseBottom},
      {title:(flow==="Out"?"Distal runoff":"Proximal inflow")+" · mL/s",fields:["low"+flow,"high"+flow],hues:[colors.low,colors.high],names:["C 0.08","C 0.32"],top:lowerTop,bottom}
    ];
    for(const [k,lane] of lanes.entries()){
      label(ctx,lane.title,12,lane.top-29);
      const flags=lane.fields.map((field,i)=>[lane.names[i],lane.hues[i],field==="highBed"||field==="high"+flow]);
      legend(ctx,12,lane.top-13,flags);
      const values=lane.fields.flatMap(field=>shown.map(r=>r[field])),residual=lens&&k===1;
      const axis=axes(values.length?values:[0],residual),Y=v=>axis.at(v,lane.top,lane.bottom);
      for(let d=0;d<=divisions;d++){
        const x=X(range[0]+(range[1]-range[0])*d/divisions);ctx.strokeStyle="#243940";ctx.lineWidth=.7;segment(ctx,x,lane.top,x,lane.bottom);
      }
      if(!lens){ctx.fillStyle="rgba(143,190,192,.12)";ctx.fillRect(X(zoom[0]),lane.top,X(zoom[1])-X(zoom[0]),lane.bottom-lane.top);}
      ticks(ctx,left,right,lane.top,lane.bottom,axis);
      if(residual&&capture.valid){
        ctx.lineWidth=1;ctx.strokeStyle="#819698";segment(ctx,left,Y(0),right,Y(0));
        for(const r of shown){
          const x=X(r.ms),y=Y(r.residual);
          ctx.lineWidth=2;ctx.strokeStyle=r.fault?colors.candidate:"#68817e";segment(ctx,x,Y(0),x,y);
          dot(ctx,x,y,r.fault?3.8:1.8,r.fault?colors.candidate:"#97ada7");
        }
      }else lane.fields.forEach((field,i)=>{
        if(field==="received"){
          // Hollow host samples leave the native line visible wherever both readings agree.
          ctx.strokeStyle=colors.candidate;ctx.lineWidth=1.35;
          for(const r of shown){
            const x=X(r.ms),y=Y(r.received);ctx.strokeRect(x-2,y-2,4,4);
            if(r.fault){ctx.lineWidth=2;segment(ctx,x,Y(r.root),x,y);dot(ctx,x,y,3.5,colors.candidate);ctx.lineWidth=1.35;}
          }
        }else trace(ctx,shown,field,X,Y,lane.hues[i],flags[i][2],lens);
      });
      if(!capture.valid&&lens&&k===1){ctx.font=mono;ctx.fillStyle=colors.axis;ctx.textAlign="center";ctx.fillText("Source fingerprint differs",(left+right)/2,(lane.top+lane.bottom)/2);}
      if(time>=range[0]&&time<=range[1]){
        const x=X(time);ctx.lineWidth=1;ctx.setLineDash([3,3]);ctx.strokeStyle=colors.cursor;segment(ctx,x,lane.top,x,lane.bottom);ctx.setLineDash([]);
        lane.fields.forEach((field,i)=>{if(field!=="received" || native.fault)dot(ctx,x,Y(native[field]),3,lane.hues[i]);});
        if(lens&&k===0&&native.fault&&native.sourceBeat===beat&&native.sourceMs>=range[0]&&native.sourceMs<=range[1]&&native.sourceMs!==time){
          const xs=X(native.sourceMs),y=lane.bottom-8;
          ctx.strokeStyle=colors.candidate;ctx.lineWidth=1;segment(ctx,xs,y,x,y);segment(ctx,xs,y-3,xs,y+3);segment(ctx,x,y-3,x,y+3);
          ctx.font=mono;ctx.fillStyle=colors.candidate;ctx.textBaseline="middle";
          const text=native.sourceMs+" → "+time+" ms",tw=ctx.measureText(text).width;
          if(Math.max(xs,x)+tw+7<right){ctx.textAlign="left";ctx.fillText(text,Math.max(xs,x)+6,y);}
          else if(Math.min(xs,x)-tw-7>left){ctx.textAlign="right";ctx.fillText(text,Math.min(xs,x)-6,y);}
        }
      }
    }
    clockAxis(ctx,left,right,bottom+4,h-1,range,divisions);
    canvas.setAttribute("aria-valuemin","0");canvas.setAttribute("aria-valuemax",String(capture.period));
    canvas.setAttribute("aria-valuenow",String(time));canvas.setAttribute("aria-valuetext","Beat "+beat+", "+time+" milliseconds. Aortic pressure "+fmt(native.root)+" millimetres of mercury.");
  }
  function draw(){
    frame=0;if(!capture||!rows.length)return;
    drawOverview();drawBoard(canvasBeat,false);drawBoard(canvasDetail,true);
    const v=current();
    f("clock").textContent="Beat "+String(beat).padStart(2,"0")+" / 13 · "+time+" ms";
    const values=[["Aortic root",fmt(v.root,3)+" mmHg"],["Bed · C 0.08 / 0.32",fmt(v.lowBed)+" / "+fmt(v.highBed)+" mmHg"],
      ["Inlet candidate · C "+(arm/1000).toFixed(2),capture.valid?fmt(v.received,3)+" mmHg":"Different source"],
      ["Pressure residual",capture.valid?(v.residual>0?"+":"")+fmt(v.residual,3)+" mmHg":"—"],
      ["Source age",capture.valid?fmt(v.age,Number.isInteger(v.age)?0:2)+" ms":"—"]];
    const readings=f("readings");
    if(!readings.children.length)for(let i=0;i<values.length;i++){
      const d=document.createElement("div");d.append(document.createElement("span"),document.createElement("b"));readings.append(d);
    }
    values.forEach(([name,v],i)=>{const d=readings.children[i];d.firstChild.textContent=name;d.lastChild.textContent=v;});
    readings.dataset.fault=String(v.fault);
  }
  function go(b,t){if(!capture)return;seek(b,clamp(Math.round(t/capture.dt)*capture.dt,0,capture.period),arm);}
  for(const [id,canvas] of [["overview",overview],["beat",canvasBeat],["detail",canvasDetail]]){
    function pointer(e){
      if(!ranges[id])return;
      const {left,right,range}=ranges[id],frac=clamp((e.clientX-canvas.getBoundingClientRect().left-left)/(right-left),0,1);
      if(id==="overview")go(Math.min(capture.study.heart.beats.length,1+Math.floor(frac*capture.study.heart.beats.length)),time);
      else go(beat,range[0]+frac*(range[1]-range[0]));
    }
    canvas.addEventListener("pointerdown",e=>{if(e.button!==0)return;canvas.setPointerCapture(e.pointerId);canvas.focus({preventScroll:true});pointer(e);});
    canvas.addEventListener("pointermove",e=>{if(canvas.hasPointerCapture(e.pointerId))pointer(e);});
    canvas.addEventListener("keydown",e=>{
      if(!capture || !["ArrowLeft","ArrowRight","Home","End"].includes(e.key))return;
      const step=(e.key==="ArrowLeft"?-1:1)*(e.shiftKey?10:1);
      if(id==="overview")go(e.key==="Home"?1:e.key==="End"?13:clamp(beat+step,1,13),time);
      else go(beat,e.key==="Home"?0:e.key==="End"?capture.period:time+step*capture.dt);
      e.preventDefault();
    });
  }
  f("flow").onchange=queue;f("lens").onchange=()=>{lensCenter=time;queue();};
  f("export").onclick=()=>{
    if(!capture)return;draw();
    const wide=Math.max(1060,canvasBeat.clientWidth+canvasDetail.clientWidth),out=document.createElement("canvas");
    out.width=2*wide;out.height=1100;const ctx=out.getContext("2d");ctx.scale(2,2);ctx.fillStyle=colors.bg;ctx.fillRect(0,0,wide,550);
    ctx.fillStyle=colors.text;ctx.font='600 22px "Segoe UI",sans-serif';ctx.fillText("Synchronized heart–brain waveforms",18,32);
    ctx.font=mono;ctx.fillText(f("protocol").textContent+" · "+f("clock").textContent+" · C "+(arm/1000).toFixed(2)+" mL/mmHg",18,56);
    ctx.drawImage(overview,18,67,wide-36,53);
    const split=.6*wide;ctx.font='600 14px "Segoe UI",sans-serif';
    ctx.fillText("Native beat",18,151);ctx.fillText("Sample microscope · "+f("lens").value+" ms",split+6,151);
    ctx.drawImage(canvasBeat,12,163,split-24,302);ctx.drawImage(canvasDetail,split,163,wide-split-12,302);
    ctx.font=mono;ctx.fillText("Host candidate: "+capture.report.origin+"   /   Comparison: "+capture.report.result.verdict,18,488);
    const v=current();ctx.fillText("Aortic root "+fmt(v.root,3)+" mmHg    /    Host residual "+(capture.valid?fmt(v.residual,3)+" mmHg":"unavailable")+
      "    /    Source age "+(capture.valid?fmt(v.age,1)+" ms":"unavailable"),18,510);
    ctx.fillStyle=colors.axis;ctx.fillText("ECG Replay Lab · Synthetic engineering study",18,535);
    out.toBlob(blob=>{if(!blob)return;const url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download="host-waveforms-beat-"+beat+".png";a.click();setTimeout(()=>URL.revokeObjectURL(url),20000);},"image/png");
  };
  const visibility=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;if(visible)queue();},{rootMargin:"220px"});
  visibility.observe(host);
  const observer=new ResizeObserver(queue);for(const canvas of [canvasBeat,canvasDetail,overview])observer.observe(canvas);
  const cursorObserver=new MutationObserver(()=>setCursor(Number(root.dataset.beat),Number(root.dataset.timeMs),Number(root.dataset.complianceMilli)));
  cursorObserver.observe(root,{attributes:true,attributeFilter:["data-beat","data-time-ms","data-compliance-milli"]});
  return {refresh};
}

