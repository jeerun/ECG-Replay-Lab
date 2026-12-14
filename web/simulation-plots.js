import {step,MATCH,PREROLL,linkOf,channels} from "./signal-link-data.js";
import {sample,period} from "./simulation-data.js";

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

export function monitorPlots(nodes,runs,colors){
  const scale=signalScales(runs),targets=nodes.map(canvas=>({canvas,ctx:canvas.getContext("2d")}));
  const ratio=()=>Math.min(2,window.devicePixelRatio||1);
  let latest,visible=true;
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
    const run=runs[mode],{start,end}=stripWindow(ms);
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
      if(valid){
        g.fillStyle=ink;g.beginPath();g.arc(cursor,y(sample(row,k)),3.5,0,Math.PI*2);g.fill();
      }
    }
  }
  const observer=new ResizeObserver(resize);observer.observe(nodes[0]);resize();
  return {draw,show(value){if(visible!==value){visible=value;if(value)resize();}}};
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
