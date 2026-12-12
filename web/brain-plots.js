const colors=["#f4b27e","#86ddcc","#b4a8d1"];
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));

function axisBounds(signals){
  let min=Infinity,max=-Infinity;
  for(const rows of signals)for(const value of rows){min=Math.min(min,value);max=Math.max(max,value);}
  const target=Math.max((max-min)/3,.05),scale=10**Math.floor(Math.log10(target));
  const multiple=[1,2,2.5,5,10].find(n=>n*scale>=target);
  const step=multiple*scale,bottom=Math.floor(min/step)*step,top=Math.ceil(max/step)*step;
  return {bottom,top:Math.max(top,bottom+step),step};
}

// Each vertex is a QNX sample. A cached raster keeps both plots responsive while scrubbing.
export function createBrainPlot(canvas,keys,onSeek){
  const ctx=canvas.getContext("2d"),layer=document.createElement("canvas"),base=layer.getContext("2d");
  let samples=[],signals=[],axis,period=840,w=0,h=0,dpr=1,cursor=0;
  const margin={left:36,right:13,top:8,bottom:23};
  const plotWidth=()=>Math.max(1,w-margin.left-margin.right);
  const x=t=>margin.left+plotWidth()*t/period;
  const y=v=>margin.top+(h-margin.top-margin.bottom)*(axis.top-v)/(axis.top-axis.bottom);
  function grid(){
    if(!w || !h || !samples.length)return;
    base.setTransform(dpr,0,0,dpr,0,0);base.fillStyle="#0e1f28";base.fillRect(0,0,w,h);
    base.lineWidth=1;base.strokeStyle="#2b414b";base.font='10px Consolas, monospace';base.fillStyle="#aabdc1";
    base.textAlign="right";base.textBaseline="middle";
    for(let v=axis.bottom;v<=axis.top+axis.step*.01;v+=axis.step){
      const yy=Math.round(y(v))+.5;
      base.beginPath();base.moveTo(margin.left,yy);base.lineTo(w-margin.right,yy);base.stroke();
      base.fillText(String(Number(v.toFixed(2))),margin.left-5,yy);
    }
    base.textBaseline="top";
    const marks=w>=420?[0,140,280,420,560,700,period]:[0,210,420,630,period];
    for(const t of marks){
      const xx=Math.round(x(t))+.5;
      base.beginPath();base.moveTo(xx,margin.top);base.lineTo(xx,h-margin.bottom);base.stroke();
      base.textAlign=t===period?"right":t===0?"left":"center";
      base.fillText(t===period?t+" ms":String(t),xx,h-margin.bottom+5);
    }
    for(const index of [2,0,1]){
      base.strokeStyle=colors[index];base.lineWidth=index===2?1.5:2;
      base.setLineDash(index===2?[5,4]:[]);base.beginPath();
      for(let i=0;i<samples.length;i++){
        const xx=x(samples[i].time_ms),yy=y(signals[index][i]);
        if(i)base.lineTo(xx,yy);else base.moveTo(xx,yy);
      }
      base.stroke();
    }
    base.setLineDash([]);draw();
  }
  function draw(){
    if(!samples.length || !w || !h)return;
    ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(layer,0,0);
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const xx=x(samples[cursor].time_ms);ctx.strokeStyle="#e7e7d9";ctx.lineWidth=1;ctx.setLineDash([3,3]);
    ctx.beginPath();ctx.moveTo(xx,margin.top);ctx.lineTo(xx,h-margin.bottom);ctx.stroke();ctx.setLineDash([]);
    for(const index of [2,0,1]){
      ctx.beginPath();ctx.arc(xx,y(signals[index][cursor]),index===2?2.1:3.1,0,Math.PI*2);
      ctx.fillStyle=colors[index];ctx.fill();ctx.strokeStyle="#14292e";ctx.stroke();
    }
  }
  function resize(){
    w=canvas.clientWidth;h=canvas.clientHeight;if(!w||!h)return;dpr=Math.min(2,devicePixelRatio||1);
    canvas.width=layer.width=Math.round(w*dpr);canvas.height=layer.height=Math.round(h*dpr);grid();
  }
  function pick(event){
    if(!samples.length)return;
    const box=canvas.getBoundingClientRect(),fraction=(event.clientX-box.left-margin.left)/plotWidth();
    onSeek(Math.round(clamp(fraction,0,1)*(samples.length-1)));
  }
  canvas.addEventListener("pointerdown",event=>{if(event.button!==0)return;canvas.focus({preventScroll:true});canvas.setPointerCapture(event.pointerId);pick(event);});
  canvas.addEventListener("pointermove",event=>{if(canvas.hasPointerCapture(event.pointerId))pick(event);});
  canvas.addEventListener("keydown",event=>{
    if(!samples.length)return;
    const jump=event.shiftKey?10:1;
    const targets={ArrowLeft:cursor-jump,ArrowRight:cursor+jump,Home:0,End:samples.length-1};
    if(Object.hasOwn(targets,event.key)){event.preventDefault();onSeek(clamp(targets[event.key],0,samples.length-1));}
  });
  const observer=new ResizeObserver(resize);observer.observe(canvas);
  canvas.setAttribute("aria-valuemin","0");
  return {
    setBeat(beat,other){
      samples=beat.samples;period=samples.at(-1).time_ms;cursor=clamp(cursor,0,samples.length-1);
      signals=keys.map((key,i)=>(i===2?other:beat).samples.map(s=>s[key]));
      const otherSource=other.samples.map(s=>s[keys[0]]);
      axis=axisBounds([...signals,otherSource,other.samples.map(s=>s[keys[1]])]);
      canvas.setAttribute("aria-valuemax",String(period));resize();
    },
    seek(index){
      if(!samples.length)return;cursor=index;
      canvas.setAttribute("aria-valuenow",String(samples[cursor].time_ms));
      canvas.setAttribute("aria-valuetext",samples[cursor].time_ms+" milliseconds into the selected beat");draw();
    },
    dispose(){observer.disconnect();}
  };
}
