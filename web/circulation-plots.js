const ink="#c2d3ce";
const clamp=(value,min,max)=>Math.max(min,Math.min(value,max));

function limits(series) {
  let min=Infinity,max=-Infinity;
  for (const {values} of series) for (const value of values) {
    min=Math.min(min,value);
    max=Math.max(max,value);
  }
  const target=Math.max(.1,(max-min)/3);
  const magnitude=10**Math.floor(Math.log10(target));
  const step=magnitude*[1,2,2.5,5,10].find(factor=>factor*magnitude>=target);
  const lower=Math.floor(min/step)*step;
  return {lower,upper:Math.max(lower+step,Math.ceil(max/step)*step),step};
}

// Cache the recorded traces and event markers. During playback only the inspection cursor moves.
export function createCirculationPlot(canvas,select) {
  const background=document.createElement("canvas");
  const ctx=canvas.getContext("2d"),grid=background.getContext("2d");
  let rows=[],signals=[],markers=[],axis,w=0,h=0,scale=1,index=0;
  const left=34,right=12,top=6,bottom=18;
  const duration=()=>rows.at(-1).time_ms;
  const span=()=>Math.max(1,w-left-right);
  const x=time=>left+span()*time/duration();
  const y=value=>top+(h-top-bottom)*(axis.upper-value)/(axis.upper-axis.lower);

  function draw() {
    if(!rows.length || !w || !h)return;
    ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(background,0,0);
    ctx.setTransform(scale,0,0,scale,0,0);
    const mark=x(rows[index].time_ms);
    ctx.strokeStyle="#eef0d9";ctx.lineWidth=1;ctx.setLineDash([3,3]);
    ctx.beginPath();ctx.moveTo(mark,top);ctx.lineTo(mark,h-bottom);ctx.stroke();ctx.setLineDash([]);
    for(const signal of signals){
      ctx.beginPath();ctx.arc(mark,y(signal.values[index]),3.1,0,Math.PI*2);
      ctx.fillStyle=signal.color;ctx.fill();ctx.strokeStyle="#14282a";ctx.stroke();
    }
  }
  function cache() {
    if(!rows.length || !w || !h)return;
    grid.setTransform(scale,0,0,scale,0,0);grid.fillStyle="#0e2027";grid.fillRect(0,0,w,h);
    grid.font="10px Consolas,monospace";grid.lineWidth=1;grid.fillStyle=ink;
    grid.textAlign="right";grid.textBaseline="middle";
    for(let v=axis.lower;v<=axis.upper+.001*axis.step;v+=axis.step){
      const line=Math.round(y(v))+.5;
      grid.strokeStyle="#2b4246";grid.beginPath();grid.moveTo(left,line);grid.lineTo(w-right,line);grid.stroke();
      grid.fillText(String(Number(v.toFixed(2))),left-5,line);
    }
    const divisions=w>390?6:4;
    grid.textBaseline="top";
    for(let k=0;k<=divisions;k++){
      const t=duration()*k/divisions,line=Math.round(x(t))+.5;
      grid.strokeStyle="#243b40";grid.beginPath();grid.moveTo(line,top);grid.lineTo(line,h-bottom);grid.stroke();
      grid.textAlign=k===0?"left":k===divisions?"right":"center";
      grid.fillText(Math.round(t)+(k===divisions?" ms":""),line,h-bottom+4);
    }
    // Each signal is plotted in its native units using a shared axis within this channel.
    for(const signal of signals){
      grid.strokeStyle=signal.color;grid.lineWidth=signal.dashed?1.9:2.0;
      grid.setLineDash(signal.dashed?[6,3]:[]);grid.beginPath();
      signal.values.forEach((value,i)=>{
        if(i===0)grid.moveTo(x(rows[i].time_ms),y(value));
        else grid.lineTo(x(rows[i].time_ms),y(value));
      });
      grid.stroke();
    }
    grid.setLineDash([]);
    for(const marker of markers){
      const xx=x(marker.time);
      grid.fillStyle=marker.color;grid.beginPath();
      grid.moveTo(xx-3,top);grid.lineTo(xx+3,top);grid.lineTo(xx,top+5);grid.fill();
    }
    draw();
  }
  function resize(){
    w=canvas.clientWidth;h=canvas.clientHeight;
    if(!w||!h)return;
    scale=Math.min(window.devicePixelRatio||1,2);
    canvas.width=background.width=Math.round(w*scale);
    canvas.height=background.height=Math.round(h*scale);
    cache();
  }
  function fromPointer(event){
    if(!rows.length)return;
    const box=canvas.getBoundingClientRect(),fraction=clamp((event.clientX-box.left-left)/span(),0,1);
    select(Math.round(fraction*(rows.length-1)));
  }
  canvas.addEventListener("pointerdown",event=>{
    if(event.button!==0)return;
    canvas.focus({preventScroll:true});canvas.setPointerCapture(event.pointerId);fromPointer(event);
  });
  canvas.addEventListener("pointermove",event=>{if(canvas.hasPointerCapture(event.pointerId))fromPointer(event);});
  canvas.addEventListener("keydown",event=>{
    if(!rows.length)return;
    const jump=event.shiftKey?10:1;
    const target={ArrowLeft:index-jump,ArrowRight:index+jump,Home:0,End:rows.length-1};
    if(Object.hasOwn(target,event.key)){
      event.preventDefault();select(clamp(target[event.key],0,rows.length-1));
    }
  });
  new ResizeObserver(resize).observe(canvas);
  canvas.setAttribute("aria-valuemin","0");
  return {
    setBeat(samples,series,events,comparison=[]){
      rows=samples;signals=series;markers=events;axis=limits([...signals,...comparison]);
      index=clamp(index,0,rows.length-1);
      canvas.setAttribute("aria-valuemax",String(duration()));resize();
    },
    seek(sampleIndex){
      index=sampleIndex;
      if(!rows.length)return;
      canvas.setAttribute("aria-valuenow",String(rows[index].time_ms));
      canvas.setAttribute("aria-valuetext",rows[index].time_ms+" milliseconds into the selected beat");
      draw();
    }
  };
}
