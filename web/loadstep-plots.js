const palette={paper:"#f4f7f0", dark:"#0b1a22", grid:"#294049", label:"#a8bcb6", amber:"#efb078", mint:"#9bcfba"};
const mono="11px Consolas, ui-monospace, monospace";

export function sampleBeat(beat,time){
  const rows=beat.samples;
  let lo=0,hi=rows.length-1;
  while(hi-lo>1){
    const mid=Math.floor((lo+hi)/2);
    if(rows[mid].time_ms<=time)lo=mid;else hi=mid;
  }
  const a=rows[lo],b=rows[hi];
  const f=Math.max(0,Math.min(1,(time-a.time_ms)/(b.time_ms-a.time_ms)));
  const lerp=key=>a[key]+(b[key]-a[key])*f;
  const gates={aortic:rows[0].aortic_open,mitral:rows[0].mitral_open};
  for(const event of beat.events){
    if(event.time_ms>time)break;
    const [valve,edge]=event.kind.split("_");
    gates[valve]=edge==="open";
  }
  return {index:lo,lv:lerp("lv_ml"),pressure:lerp("lv_mmhg"),aortic:!!gates.aortic,mitral:!!gates.mitral,
    outflow:gates.aortic?lerp("aortic_ml_s"):0,inflow:gates.mitral?lerp("mitral_ml_s"):0};
}

function graphics(canvas){
  const w=Math.round(canvas.clientWidth),h=Math.round(canvas.clientHeight);
  if(!w || !h)return null;
  const dpr=Math.min(2,window.devicePixelRatio||1);
  const pw=Math.round(w*dpr),ph=Math.round(h*dpr);
  if(canvas.width!==pw||canvas.height!==ph){canvas.width=pw;canvas.height=ph;}
  const ctx=canvas.getContext("2d");ctx.setTransform(pw/w,0,0,ph/h,0,0);ctx.clearRect(0,0,w,h);
  ctx.font=mono;ctx.lineWidth=1;ctx.textBaseline="middle";ctx.lineJoin="round";
  return {ctx,w,h};
}

function line(g,x1,y1,x2,y2,color,width=1){
  g.strokeStyle=color;g.lineWidth=width;g.beginPath();g.moveTo(x1,y1);g.lineTo(x2,y2);g.stroke();
}

function loopPath(g,beat,x,y,end,dot){
  g.beginPath();
  for(let i=0;i<=end;i++){
    const row=beat.samples[i];
    if(i===0)g.moveTo(x(row.lv_ml),y(row.lv_mmhg));else g.lineTo(x(row.lv_ml),y(row.lv_mmhg));
  }
  if(dot)g.lineTo(x(dot.lv),y(dot.pressure));
  g.stroke();
}

function drawLoop(canvas,run,beat,sample,limits){
  const surface=graphics(canvas);
  if(!surface)return;
  const {ctx:g,w,h}=surface, x0=43,y0=29,x1=w-17,y1=h-35;
  const x=v=>x0+(v-limits.low)*(x1-x0)/(limits.high-limits.low);
  const y=p=>y1-p*(y1-y0)/limits.pressure;
  g.fillStyle=palette.label;g.textAlign="left";g.fillText("mmHg",7,14);
  for(let p=0;p<=limits.pressure;p+=20){
    line(g,x0,y(p),x1,y(p),palette.grid,.75);
    g.fillStyle=palette.label;g.textAlign="right";g.fillText(String(p),x0-7,y(p));
  }
  const xTick=w<330?20:10;
  for(let v=limits.low;v<=limits.high;v+=xTick){
    line(g,x(v),y0,x(v),y1,palette.grid,.75);
    g.fillStyle=palette.label;g.textAlign="center";g.fillText(String(v),x(v),y1+10);
  }
  g.fillStyle=palette.label;g.textAlign="center";g.fillText("LV volume · mL",(x0+x1)/2,h-8);
  g.strokeStyle="#9b7c68";g.lineWidth=1.8;loopPath(g,beat,x,y,beat.samples.length-1);
  g.strokeStyle=palette.amber;g.lineWidth=3;loopPath(g,beat,x,y,sample.index,sample);
  const baseline=run.beats[2];
  g.strokeStyle=palette.mint;g.lineWidth=1.3;g.setLineDash([3,5]);loopPath(g,baseline,x,y,baseline.samples.length-1);g.setLineDash([]);
  g.fillStyle="#f2d1a8";g.strokeStyle="#352922";g.lineWidth=2;
  g.beginPath();g.arc(x(sample.lv),y(sample.pressure),5.4,0,Math.PI*2);g.fill();g.stroke();
}

function trendBounds(canvas,beats){
  const {width:w,height:h}=canvas.getBoundingClientRect();
  const start=37,end=w-10,span=(end-start)/beats.length;
  return {w,h,start,end,span,center:i=>start+(i+.5)*span};
}
function drawTrend(canvas,run,selected){
  const surface=graphics(canvas);
  if(!surface)return;
  const g=surface.ctx, beats=run.beats;
  const {w,h,start,end,span,center}=trendBounds(canvas,beats);
  const values=beats.map(b=>b.summary.cycle_outflow_ml);
  const low=Math.floor((Math.min(...values)-.7)/5)*5, high=Math.ceil((Math.max(...values)+.7)/5)*5;
  const bottom=h-18,top=28,at=v=>bottom-(v-low)*(bottom-top)/(high-low);
  for(const [first,len,phase] of [[0,3,"Baseline"],[3,5,"Challenge"],[8,5,"Recovery"]]){
    const tint=first===3?"#eedaca":"#dbe8df";
    g.fillStyle=tint;g.fillRect(start+span*first+1,4,span*len-2,16);
    g.fillStyle=first===3?"#745034":"#405f51";g.textAlign="center";
    g.fillText(phase,start+span*(first+len/2),12);
  }
  g.fillStyle="#deded1";g.fillRect(start+span*selected,22,span,bottom-20);
  g.textAlign="right";const tick=high-low>22?10:5;
  for(let val=low;val<=high;val+=tick){
    line(g,start,at(val),end,at(val),"#c6d5ca",.75);
    g.fillStyle="#4c6156";g.fillText(String(val),start-6,at(val));
  }
  const baseline=values[2];
  g.setLineDash([4,4]);line(g,start,at(baseline),end,at(baseline),"#729681",1);g.setLineDash([]);
  g.strokeStyle="#326958";g.lineWidth=2.2;g.beginPath();
  values.forEach((v,i)=>{if(i===0)g.moveTo(center(i),at(v));else g.lineTo(center(i),at(v));});g.stroke();
  g.textAlign="center";
  for(const [i,val] of values.entries()){
    g.beginPath();g.arc(center(i),at(val),i===selected?5:3,0,Math.PI*2);
    g.fillStyle=i===selected?"#bf7746":"#31644f";g.fill();
    if(i===selected){g.strokeStyle="#fafaf3";g.lineWidth=2;g.stroke();}
    g.fillStyle="#3d5549";g.fillText(String(i+1),center(i),bottom+10);
  }
}

export function createLoadPlots(loop,trend,selectBeat){
  let run,beat,sample,limits;
  const redrawLoop=()=>{if(sample)drawLoop(loop,run,beat,sample,limits);};
  const redrawTrend=()=>{if(beat)drawTrend(trend,run,beat.index);};
  const resize=new ResizeObserver(()=>{redrawLoop();redrawTrend();});
  resize.observe(loop);resize.observe(trend);
  trend.addEventListener("pointerdown",event=>{
    if(!run)return;
    const {start,span}=trendBounds(trend,run.beats);
    const x=event.clientX-trend.getBoundingClientRect().left;
    selectBeat(Math.max(0,Math.min(run.beats.length-1,Math.floor((x-start)/span))));
  });
  trend.addEventListener("keydown",event=>{
    if(!beat)return;
    const target={ArrowLeft:beat.index-1,ArrowDown:beat.index-1,ArrowRight:beat.index+1,ArrowUp:beat.index+1,Home:0,End:run.beats.length-1}[event.key];
    if(target!==undefined){event.preventDefault();selectBeat(Math.max(0,Math.min(run.beats.length-1,target)));}
  });
  return {
    setRun(next){
      run=next;beat=null;sample=null;
      const rows=next.beats.flatMap(b=>b.samples);
      const minV=Math.min(...rows.map(s=>s.lv_ml)),maxV=Math.max(...rows.map(s=>s.lv_ml));
      limits={low:Math.floor((minV-4)/10)*10,high:Math.ceil((maxV+4)/10)*10,
        pressure:Math.ceil((Math.max(...rows.map(s=>s.lv_mmhg))+5)/20)*20};
    },
    frame(next,point){
      const moved=next!==beat;
      beat=next;sample=point;redrawLoop();
      if(moved){
        trend.setAttribute("aria-valuenow",String(beat.index+1));
        trend.setAttribute("aria-valuetext","Beat "+(beat.index+1)+", "+beat.summary.cycle_outflow_ml.toFixed(2)+" millilitres ejected");
        redrawTrend();
      }
    }
  };
}

