import {step,MATCH,PREROLL,linkOf,channels,endMs} from "./signal-link-data.js";
import {sample,period,reading,channelNames,clampMs} from "./simulation-data.js";

// Crop a common 4.2 s strip for all channels. Adjacent frames move the
// window, never rescale the signal. There is no interpolation across losses.
export const stripMs=period/2;
export function signalScales(runs){
  return channels.map((c,k)=>{
    let lo=Infinity,hi=-Infinity;
    for(const {rows} of Object.values(runs))for(const row of rows){
      const value=sample(row,k);
      if(value!==null&&row.results[linkOf[k]]===MATCH){
        lo=Math.min(lo,value);hi=Math.max(hi,value);
      }
    }
    const margin=k===6?.7:Math.max(.1,(hi-lo)*.12);
    return {lo:lo-margin,hi:hi+margin};
  });
}

export function stripWindow(ms){
  const start=Math.min(period-stripMs,Math.max(0,ms-stripMs*.65));
  return {start:Math.round(start/step)*step,end:Math.round((start+stripMs)/step)*step};
}

export function plotTime(start,x,width){
  // Use the same four-pixel end gutters as the canvas. At the end of
  // the last window 8.400 s is exclusive and 8.396 s is selectable.
  return clampMs(start+stripMs*Math.max(0,Math.min(1,(x-4)/Math.max(1,width-8))));
}

export function movePublication(ms,k,dir){
  const dt=channels[k].step,last=Math.floor(endMs/dt)*dt;
  const index=dir>0?Math.floor(ms/dt)+1:Math.ceil(ms/dt)-1;
  return dir>0?Math.max(ms,Math.min(last,index*dt)):Math.max(0,index*dt);
}

function probeLabel(row,k){
  const id=k===6?row.o.seq:row.seen[k]?.seq;
  const value=reading(row,k);
  return [(row.ms/1000).toFixed(3)+" s",channelNames[k],
    value+(row.results[linkOf[k]]===MATCH?" "+channels[k].units:""),
    id==null?"No packet":"#"+id].join("  ·  ");
}

export function monitorPlots(nodes,runs,colors,{probe,scale:footer,seek}){
  const scale=signalScales(runs),targets=nodes.map(canvas=>({canvas,ctx:canvas.getContext("2d")}));
  const ratio=()=>Math.min(2,window.devicePixelRatio||1);
  let latest,visible=true,drag=null,pinned=null,hover=null;
  const range=ms=>pinned&&pinned.ms===ms?pinned.window:stripWindow(ms);

  function clearProbe(){
    hover=null;probe.hidden=true;footer.removeAttribute("data-probe");
  }
  function preview(k,ms){
    const [mode]=latest;
    const label=probeLabel(runs[mode].rows[ms/step],k);
    if(probe.textContent!==label)probe.textContent=label;
    if(probe.hidden)probe.hidden=false;
    if(!footer.hasAttribute("data-probe"))footer.setAttribute("data-probe","");
  }
  function resize(){
    for(const target of targets){
      const {canvas,ctx}=target,w=canvas.clientWidth,h=canvas.clientHeight;
      if(!w||!h)continue;
      const d=ratio();
      canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);
      ctx.setTransform(d,0,0,d,0,0);
      Object.assign(target,{w,h});
    }
    if(latest&&visible)draw(...latest);
  }

  function draw(mode,ms){
    latest=[mode,ms];
    if(!visible)return;
    if(pinned&&ms!==pinned.ms)pinned=null;
    const run=runs[mode],{start,end}=range(ms);
    const hint=hover&&plotTime(start,hover.x,hover.width);
    if(hover)preview(hover.k,hint);
    for(const [k,t] of targets.entries()){
      const {ctx:g,w,h}=t;
      if(!w||!h)continue;
      const {lo,hi}=scale[k],ink=colors[k],left=start/step,right=Math.min(run.rows.length-1,end/step);
      const x=i=>4+(w-8)*(i-left)/(stripMs/step);
      const y=v=>h-4-(h-8)*(v-lo)/(hi-lo);
      const cursor=x(ms/step);
      g.clearRect(0,0,w,h);
      g.lineWidth=1;
      g.strokeStyle="#96b8c719";
      g.beginPath();
      for(let p=Math.ceil(start/840)*840;p<end;p+=840){
        const u=Math.round(x(p/step))+.5;
        g.moveTo(u,1);g.lineTo(u,h-1);
      }
      for(const fraction of [.25,.5,.75]){
        const pos=Math.round(h*fraction)+.5;
        g.moveTo(0,pos);g.lineTo(w,pos);
      }
      g.stroke();
      const link=linkOf[k],segments=new Path2D();
      let prev=null,bad=-1;
      for(let i=left;i<=right;i++){
        const row=run.rows[i],result=row.results[link];
        if(result!==MATCH){
          if(bad===-1&&result!==PREROLL)bad=i;
          prev=null;continue;
        }
        if(bad!==-1){
          g.fillStyle="#ffab632a";g.fillRect(x(bad),2,Math.max(2,x(i)-x(bad)),h-4);bad=-1;
        }
        const v=sample(row,k);
        if(v===null){prev=null;continue;}
        const py=y(v);
        if(prev===null)segments.moveTo(x(i),py);
        else if(prev!==py){
          if(k===6)segments.lineTo(x(i),prev);
          else if(channels[k].step>step)segments.lineTo(x(i-1),prev);
          segments.lineTo(x(i),py);
        }else if(i===right||run.rows[i+1].results[link]!==MATCH)segments.lineTo(x(i),py);
        prev=py;
      }
      if(bad!==-1){g.fillStyle="#ffab632a";g.fillRect(x(bad),2,w-x(bad),h-4);}
      g.lineWidth=1.65;g.lineJoin="round";g.lineCap="round";g.strokeStyle=ink;
      g.globalAlpha=.37;g.stroke(segments);
      g.save();g.beginPath();g.rect(0,0,cursor,h);g.clip();
      g.globalAlpha=1;g.stroke(segments);g.restore();g.globalAlpha=1;
      const row=run.rows[ms/step],valid=row.results[link]===MATCH;
      g.fillStyle=valid?"#c8e8ed80":"#ffc080";g.fillRect(cursor,0,1,h);
      if(hover&&hint!==ms){
        const hx=x(hint/step);
        g.save();g.setLineDash([3,3]);g.strokeStyle="#dcedeea6";g.lineWidth=1;
        g.beginPath();g.moveTo(hx,0);g.lineTo(hx,h);g.stroke();g.restore();
        const point=run.rows[hint/step];
        if(point.results[link]===MATCH){
          g.strokeStyle=ink;g.fillStyle="#132832";g.beginPath();
          g.arc(hx,y(sample(point,k)),3.1,0,Math.PI*2);g.fill();g.stroke();
        }
      }
      if(valid){
        g.fillStyle=ink;g.beginPath();g.arc(cursor,y(sample(row,k)),3.5,0,Math.PI*2);g.fill();
      }
    }
  }
  // A tap still selects a channel. A horizontal drag pauses and scrubs.
  // Hold the original strip in place so follow-mode cannot move the sample
  // under a stationary pointer. Vertical touch gestures remain page scrolls.
  for(const [k,canvas] of nodes.entries()){
    let swallow=false;
    const owner=canvas.parentElement;
    canvas.addEventListener("pointerdown",e=>{
      if(!visible||!latest||!e.isPrimary||e.button!==0||drag)return;
      swallow=false;
      const box=canvas.getBoundingClientRect();
      drag={id:e.pointerId,k,x:e.clientX,left:box.left,width:box.width,window:range(latest[1]),active:false};
      canvas.setPointerCapture(e.pointerId);
    });
    function move(e){
      if(!visible||!latest||!e.isPrimary)return;
      if(drag){
        if(drag.id!==e.pointerId||drag.k!==k)return;
        if(!drag.active&&Math.abs(e.clientX-drag.x)<(e.pointerType==="touch"?7:4))return;
        drag.active=true;swallow=true;hover=null;
        const ms=plotTime(drag.window.start,e.clientX-drag.left,drag.width);
        pinned={ms,window:drag.window};
        seek(k,ms);
        preview(k,ms);
      }else if(e.pointerType==="mouse"&&!e.buttons){
        const box=canvas.getBoundingClientRect();
        hover={k,x:e.clientX-box.left,width:box.width};
        draw(...latest);
      }
    }
    canvas.addEventListener("pointermove",move);
    function finish(e){
      if(!drag||drag.id!==e.pointerId||drag.k!==k)return;
      if(drag.active&&e.type==="pointerup")move(e);
      drag=null;clearProbe();draw(...latest);
    }
    canvas.addEventListener("pointerup",finish);
    canvas.addEventListener("pointercancel",finish);
    canvas.addEventListener("lostpointercapture",finish);
    canvas.addEventListener("pointerleave",()=>{
      if(!drag&&hover?.k===k){clearProbe();draw(...latest);}
    });
    owner.addEventListener("click",e=>{
      if(swallow&&e.detail){e.stopImmediatePropagation();e.preventDefault();}
      swallow=false;
    },true);
    owner.addEventListener("pointerdown",()=>{swallow=false;},true);
    owner.addEventListener("keydown",e=>{
      if(!latest||!visible||e.altKey||e.ctrlKey||e.metaKey||!["ArrowLeft","ArrowRight"].includes(e.key))return;
      e.stopPropagation();e.preventDefault();clearProbe();
      const ms=movePublication(latest[1],k,e.key==="ArrowRight"?1:-1);
      seek(k,ms);preview(k,ms);
    });
    owner.addEventListener("blur",()=>{if(!drag)clearProbe();});
  }
  const observer=new ResizeObserver(resize);observer.observe(nodes[0]);resize();
  return {draw,range,show(value){
    if(visible===value)return;
    visible=value;drag=null;clearProbe();
    if(value)resize();
  }};
}

// Magnify one cardiac cycle when the valve or the lumen is open. This curve
// is the reference outflow, distinct from the pressure channel in the grid.
export function flowPlot(canvas){
  const c=canvas.getContext("2d");
  let w=0,h=0,peak,points,last;
  function draw(pose){
    if(!pose)return;
    last=pose;
    if(!w||!h)return;
    const beat=pose.heartBeat.samples;
    const x=i=>4+i*(w-8)/210;
    const y=sample=>h-4-(h-8)*Math.max(0,sample.aortic_ml_s)/peak;
    if(!points){
      peak=Math.max(...beat.map(s=>s.aortic_ml_s),1);
      points=new Path2D();
      for(let i=0;i<=210;i++)points.lineTo(x(i),y(beat[i]));
    }
    const cx=x(pose.clock.beat/step);
    c.clearRect(0,0,w,h);
    c.lineWidth=1.7;c.strokeStyle="#ffa99388";c.stroke(points);
    c.save();c.beginPath();c.rect(0,0,cx,h);c.clip();c.strokeStyle="#ffbeae";c.stroke(points);
    c.restore();
    c.fillStyle="#fbd5ca99";c.fillRect(cx,1,1,h-2);
    c.fillStyle="#fff8ee";c.beginPath();c.arc(cx,y(pose.heart),3.3,0,2*Math.PI);c.fill();
  }
  const observer=new ResizeObserver(()=>{
    w=canvas.clientWidth;h=canvas.clientHeight;
    if(!w||!h)return;
    canvas.width=w*2;canvas.height=h*2;c.setTransform(2,0,0,2,0,0);
    points=null;draw(last);
  });
  observer.observe(canvas);return draw;
}
