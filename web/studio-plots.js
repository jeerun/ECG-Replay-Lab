// Cache the trace and calibrated axes. Playback only repaints the linked sample cursor.
export function createStudioPlot(canvas, inspect) {
  const background=document.createElement("canvas"), base=background.getContext("2d"), ctx=canvas.getContext("2d");
  let lanes=[], count=0, cursor=0, endLabel="", width=0, height=0, scale=1, layout=[];
  const left=35, right=9, top=4, bottom=16;
  const x=index=>left+(width-left-right)*index/Math.max(1,count-1);
  function paint(){
    if(!width || !height || !count)return;
    ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(background,0,0);
    ctx.setTransform(scale,0,0,scale,0,0);
    const at=x(cursor);
    ctx.strokeStyle="#d6e7df";ctx.lineWidth=1;ctx.setLineDash([2,3]);ctx.beginPath();
    ctx.moveTo(at,top);ctx.lineTo(at,height-bottom);ctx.stroke();ctx.setLineDash([]);
    for(const {traces,y} of layout)for(const trace of traces){
      ctx.fillStyle=trace.color;ctx.beginPath();ctx.arc(at,y(trace.values[cursor]),2.4,0,Math.PI*2);ctx.fill();
    }
  }
  function cache(){
    width=canvas.clientWidth;height=canvas.clientHeight;if(!width || !height || !count)return;
    scale=Math.min(devicePixelRatio || 1,2);
    canvas.width=background.width=Math.round(width*scale);canvas.height=background.height=Math.round(height*scale);
    base.setTransform(scale,0,0,scale,0,0);base.fillStyle="#0c191e";base.fillRect(0,0,width,height);
    base.font="10px Consolas, monospace";base.textBaseline="middle";
    const laneHeight=(height-top-bottom)/lanes.length;layout=[];
    function line(ax,ay,bx,by){base.beginPath();base.moveTo(ax,ay);base.lineTo(bx,by);base.stroke();}
    for(const [i,lane] of lanes.entries()){
      const ceiling=top+i*laneHeight+7, floor=top+(i+1)*laneHeight-7;
      const y=value=>floor-(value-lane.min)/(lane.max-lane.min)*(floor-ceiling);
      base.fillStyle="#95a7a8";base.textAlign="right";
      for(const limit of [lane.max,lane.min]){
        const yy=y(limit);base.strokeStyle="#25373c";line(left,yy,width-right,yy);
        base.fillText(String(limit),left-5,yy);
      }
      base.lineWidth=.65;base.strokeStyle="#203338";
      for(let j=0;j<=8;j++){const xx=left+(width-left-right)*j/8;line(xx,ceiling,xx,floor);}
      for(const trace of lane.traces){
        base.strokeStyle=trace.color;base.lineWidth=1.65;base.setLineDash(trace.dash || []);
        base.beginPath();trace.values.forEach((value,index)=>index?base.lineTo(x(index),y(value)):base.moveTo(x(index),y(value)));
        base.stroke();base.setLineDash([]);
      }
      layout.push({traces:lane.traces,y});
    }
    base.fillStyle="#9eafb1";base.textAlign="left";base.fillText("0",left,height-7);
    base.textAlign="right";base.fillText(endLabel,width-right,height-7);paint();
  }
  function seekAt(event){
    if(!count)return;
    const frac=(event.clientX-canvas.getBoundingClientRect().left-left)/(width-left-right);
    inspect(Math.max(0,Math.min(count-1,Math.round(frac*(count-1)))));
  }
  canvas.addEventListener("pointerdown",event=>{if(event.button!==0)return;canvas.setPointerCapture(event.pointerId);seekAt(event);});
  canvas.addEventListener("pointermove",event=>{if(canvas.hasPointerCapture(event.pointerId))seekAt(event);});
  new ResizeObserver(cache).observe(canvas);
  return {
    configure(tracks,axisEnd){lanes=tracks;count=tracks[0].traces[0].values.length;endLabel=axisEnd;cursor=0;cache();},
    seek(index){cursor=index;paint();}
  };
}

export function circulationLanes(view){
  const series=(beat,key,color,dash)=>({values:beat.samples.map(row=>row[key]),color,dash});
  const lane=(traces,step,includeZero=false)=>{
    const vals=traces.flatMap(trace=>trace.values);
    const min=Math.floor(Math.min(...vals,includeZero?0:Infinity)/step)*step;
    return {traces,min,max:Math.max(min+step,Math.ceil(Math.max(...vals)/step)*step)};
  };
  return [
    lane([series(view.heartBeat,"aortic_ml_s","#f2a18a")],100,true),
    lane([series(view.heartBeat,"ao_mmhg","#e9c47f"),series(view.brainBeat,"bed_mmhg","#70d3be",[4,2])],10),
    lane([series(view.brainBeat,"runoff_ml_s","#a5b6df")],1)
  ];
}
