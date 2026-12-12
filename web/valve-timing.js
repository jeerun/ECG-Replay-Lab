import {sampleBeat} from "./loadstep-plots.js";

const tickMs = 0.25;
const colors = {
  background:"#0d1c23", grid:"#30444d", axis:"#bdccc8", low:"#81dcc6",
  high:"#f5ad76", cursor:"#fbf4d9", gap:"rgba(151,194,174,.13)"
};
const clip = (n, min, max) => Math.min(max, Math.max(min, n));
const snap = ms => Math.round(ms / tickMs) * tickMs;

function aorticEdges(beat) {
  const openMs = beat.events.find(event => event.kind === "aortic_open")?.time_ms;
  const closeMs = beat.events.find(event => event.kind === "aortic_close")?.time_ms;
  if (!(openMs >= 0 && openMs < closeMs && closeMs <= beat.period_ms))
    throw Error("The QNX beat lacks an ordered pair of aortic valve edges.");
  return {openMs, closeMs};
}

export function compareBeat(lowBeat, highBeat) {
  if (lowBeat.index !== highBeat.index || lowBeat.period_ms !== highBeat.period_ms)
    throw Error("The two aortic measurements must use the same beat and period.");
  const low = aorticEdges(lowBeat), high = aorticEdges(highBeat);
  const firstOpenMs = Math.min(low.openMs,high.openMs);
  const lastOpenMs = Math.max(low.openMs,high.openMs);
  const periodMs = lowBeat.period_ms;
  // Rounding toward the earlier native tick keeps a one-tick gap inspectable.
  const midpointMs = Math.floor((firstOpenMs + lastOpenMs) / (2*tickMs)) * tickMs;
  return {
    low, high, periodMs, firstOpenMs, lastOpenMs, midpointMs,
    gapMs:high.openMs-low.openMs,
    windowStartMs:Math.max(0,Math.floor((firstOpenMs-16)/5)*5),
    windowEndMs:Math.min(periodMs,Math.ceil((lastOpenMs+18)/5)*5)
  };
}

export function strongestBeat(lowRun, highRun) {
  let best = -1, largest = -1;
  for (const beat of lowRun.beats) {
    if (beat.phase !== "step") continue;
    const gap = Math.abs(compareBeat(beat, highRun.beats[beat.index]).gapMs);
    if (gap >= largest) { largest = gap; best = beat.index; }
  }
  if (best < 0) throw Error("The comparison has no challenge beats.");
  return best;
}

export function valveReading(beat,timeMs) {
  const sample = sampleBeat(beat, clip(timeMs,0,beat.period_ms));
  return {open:sample.aortic, flow:sample.outflow, pressure:sample.pressure, volume:sample.lv};
}

// Flux is interpolated between 4 ms native samples. Insert the native gate
// transitions as separate vertices so a line never leaks flow into a closed interval.
function flowLine(beat, edges, start, end) {
  const times = new Set([start,end,edges.openMs,edges.closeMs,...beat.samples.map(row => row.time_ms)]);
  const points = [];
  for (const t of [...times].filter(t => t >= start && t <= end).sort((a,b) => a-b)) {
    if (t === edges.openMs) points.push([t,0]);
    if (t === edges.closeMs) points.push([t,valveReading(beat,t-1e-7).flow]);
    points.push([t,valveReading(beat,t).flow]);
  }
  return points;
}

export function createValveTimeline(canvas,onSeek) {
  const ctx = canvas.getContext("2d");
  let timing, lowBeat, highBeat, curves, ymax, cursor = 0;
  let dragId = null;
  canvas.tabIndex = 0;
  canvas.setAttribute("role","slider");
  canvas.setAttribute("aria-label","Aortic opening window, shared beat cursor in milliseconds");
  canvas.setAttribute("aria-orientation","horizontal");
  canvas.style.touchAction = "pan-y";

  function layout() {
    const w=canvas.clientWidth, h=canvas.clientHeight;
    return {w,h,left:46,right:w-17,top:67,bottom:h-30};
  }

  function paint() {
    if (!timing || !ctx) return;
    const {w,h,left,right,top,bottom}=layout();
    if (right <= left || bottom <= top) return;
    const ratio=Math.min(2,window.devicePixelRatio||1);
    const rw=Math.round(w*ratio), rh=Math.round(h*ratio);
    if (canvas.width!==rw || canvas.height!==rh) {canvas.width=rw;canvas.height=rh;}
    ctx.setTransform(rw/w,0,0,rh/h,0,0);
    ctx.fillStyle=colors.background;ctx.fillRect(0,0,w,h);
    ctx.font="11px Consolas,ui-monospace,monospace";ctx.textBaseline="middle";
    const start=timing.windowStartMs, end=timing.windowEndMs;
    const x=t=>left+(t-start)/(end-start)*(right-left);
    const y=q=>bottom-q/ymax*(bottom-top);
    function line(x1,y1,x2,y2,color,width=1) {
      ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=width;
      ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();
    }
    function label(value,px,py,align,color) {
      ctx.textAlign=align;ctx.fillStyle=color;ctx.fillText(value,px,py);
    }
    if (timing.gapMs !== 0) {
      ctx.fillStyle=colors.gap;
      ctx.fillRect(x(timing.firstOpenMs),5,x(timing.lastOpenMs)-x(timing.firstOpenMs),bottom-5);
    }

    for (const [edges,color,arm,rowY] of [
      [timing.low,colors.low,"75%",15], [timing.high,colors.high,"145%",36]
    ]) {
      label(arm,left-7,rowY,"right",color);
      line(left,rowY,right,rowY,colors.grid);
      const first=x(edges.openMs), last=x(Math.min(end,edges.closeMs));
      line(first,rowY,last,rowY,color,4);
      line(first,rowY-6,first,rowY+6,color,2);
      // Put the edge label over the closed segment when space permits.
      const val=edges.openMs.toFixed(2)+" ms";
      if (first-left>ctx.measureText(val).width+7) label(val,first-6,rowY,"right",color);
      else label(val,first+5,rowY-7,"left",color);
    }

    label("mL/s",left-7,top-12,"right",colors.axis);
    for (const q of [0,ymax/2,ymax]) {
      line(left,y(q),right,y(q),colors.grid);
      label(String(q),left-7,y(q),"right",colors.axis);
    }
    const minSpacing = (end-start)*51/(right-left);
    const step=[5,10,20,25,50,100,200].find(spacing=>spacing>=minSpacing) || 250;
    for (let t=Math.ceil(start/step)*step; t<=end; t+=step) {
      const at=x(t);
      line(at,top,at,bottom,colors.grid);
      label(String(t),at,bottom+13,"center",colors.axis);
    }
    label("ms",right+3,h-5,"right",colors.axis);
    ctx.save();
    ctx.beginPath();ctx.rect(left-1,top-2,right-left+2,bottom-top+5);ctx.clip();
    for (const [points,color,dash] of [[curves[0],colors.low,[]],[curves[1],colors.high,[5,3]]]) {
      ctx.strokeStyle=color;ctx.lineWidth=2.4;ctx.setLineDash(dash);ctx.beginPath();
      for (let i=0;i<points.length;i++) {
        const [t,q]=points[i];
        if (i===0) ctx.moveTo(x(t),y(q)); else ctx.lineTo(x(t),y(q));
      }
      ctx.stroke();
    }
    ctx.restore();

    if (cursor>=start && cursor<=end) {
      const px=x(cursor);
      ctx.setLineDash([2,3]);line(px,48,px,bottom,colors.cursor);ctx.setLineDash([]);
      ctx.fillStyle=colors.cursor;ctx.beginPath();
      ctx.moveTo(px-4,46);ctx.lineTo(px+4,46);ctx.lineTo(px,52);ctx.fill();
      for (const [beat,color] of [[lowBeat,colors.low],[highBeat,colors.high]]) {
        const flow=valveReading(beat,cursor).flow;
        ctx.beginPath();ctx.arc(px,y(flow),3.3,0,2*Math.PI);
        ctx.fillStyle=color;ctx.fill();ctx.lineWidth=1;ctx.strokeStyle=colors.background;ctx.stroke();
      }
    } else {
      const before=cursor<start;
      const caption=(before?"← ":"")+"Cursor "+cursor.toFixed(2)+" ms"+(before?"":" →");
      label(caption,before?left:right,54,before?"left":"right",colors.cursor);
    }
  }

  function seek(t) {
    if (!timing || !Number.isFinite(t)) return;
    cursor=clip(t,0,timing.periodMs);
    canvas.setAttribute("aria-valuenow",String(cursor));
    const low=valveReading(lowBeat,cursor), high=valveReading(highBeat,cursor);
    canvas.setAttribute("aria-valuetext",cursor.toFixed(2)+" ms, 75% "+(low.open?"open":"closed")+
      ", 145% "+(high.open?"open":"closed"));
    paint();
  }

  const abort = new AbortController();
  const options = {signal:abort.signal};
  function seekPointer(event) {
    const {left,right}=layout(), box=canvas.getBoundingClientRect();
    if (right<=left || !box.width) return;
    const at=(event.clientX-box.left)*canvas.clientWidth/box.width;
    const weight=clip((at-left)/(right-left),0,1);
    onSeek(snap(timing.windowStartMs+weight*(timing.windowEndMs-timing.windowStartMs)));
  }
  canvas.addEventListener("pointerdown",event=>{
    if (!timing || !event.isPrimary || event.button!==0) return;
    dragId=event.pointerId;canvas.setPointerCapture(dragId);seekPointer(event);
  },options);
  canvas.addEventListener("pointermove",event=>{
    if (event.pointerId===dragId) seekPointer(event);
  },options);
  canvas.addEventListener("lostpointercapture",()=>{dragId=null;},options);
  canvas.addEventListener("keydown",event=>{
    if (!timing) return;
    const inc=tickMs*(event.shiftKey?4:1);
    const targets={ArrowLeft:cursor-inc,ArrowDown:cursor-inc,ArrowRight:cursor+inc,ArrowUp:cursor+inc,
      PageDown:cursor-5,PageUp:cursor+5,Home:timing.windowStartMs,End:timing.windowEndMs};
    if (!Object.hasOwn(targets,event.key)) return;
    event.preventDefault();onSeek(clip(snap(targets[event.key]),timing.windowStartMs,timing.windowEndMs));
  },options);
  const observer=new ResizeObserver(paint);
  observer.observe(canvas);
  return {
    setBeat(low,high) {
      const info=compareBeat(low,high);
      lowBeat=low;highBeat=high;timing=info;
      curves=[flowLine(low,info.low,info.windowStartMs,info.windowEndMs),
        flowLine(high,info.high,info.windowStartMs,info.windowEndMs)];
      ymax=Math.max(100,Math.ceil(Math.max(...curves.flat().map(point=>point[1]))/100)*100);
      canvas.setAttribute("aria-valuemin","0");
      canvas.setAttribute("aria-valuemax",String(info.periodMs));
      seek(cursor);
    }, seek, dispose() {abort.abort();observer.disconnect();}
  };
}

