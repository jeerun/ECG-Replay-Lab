// Closure-triggered teaching sounds. The native event times supply the clock.
const tones=[
  {kind:"mitral_close",label:"S1",hz:58,length:.125,decay:.030},
  {kind:"aortic_close",label:"S2",hz:83,length:.095,decay:.022}
];
export function closureSignal(index,seconds){
  const {hz,length,decay}=tones[index];
  if(seconds<0 || seconds>=length)return 0;
  const t=seconds,attack=1-Math.exp(-t/.005);
  const first=Math.sin(2*Math.PI*(hz*t+6*t*t))*Math.exp(-t/decay);
  const overtone=.34*Math.sin(2*Math.PI*hz*1.68*t)*Math.exp(-t/(decay*.64));
  const second=t<.012?0:.23*Math.sin(2*Math.PI*(hz*.87)*(t-.012))*Math.exp(-(t-.012)/(decay*.75));
  return (first+overtone+second)*attack*Math.min(1,(length-t)/.012);
}

export function createPumpSounds(host){
  host.classList.add("pump-stethoscope");
  host.innerHTML=`<button type="button" id="pump-listen" aria-pressed="false" title="Play synthesized heart sounds at the native valve-closure times">Sound off</button>
    <div class="closure-strip" hidden><canvas aria-hidden="true"></canvas><i aria-hidden="true"></i></div>
    <span class="closure-caption">Synthesized S1 / S2</span>`;
  const button=host.querySelector("button"), strip=host.querySelector(".closure-strip"), canvas=host.querySelector("canvas"), marker=host.querySelector("i");
  let ctx=null,buffers=null,enabled=false,period=0,times=[],previous=null,wasPlaying=false,switching=false;
  const active=new Set();
  function reset(){
    previous=null;wasPlaying=false;
    for(const source of active){try{source.stop();}catch{}}
    active.clear();
  }
  function paint(){
    if(!period||times.length!==2)return;
    const w=strip.clientWidth,h=strip.clientHeight,dpr=Math.min(2,devicePixelRatio||1);
    if(!w||!h)return;
    canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);
    const pen=canvas.getContext("2d");if(!pen)return;
    pen.setTransform(dpr,0,0,dpr,0,0);pen.fillStyle="#192e31";pen.fillRect(0,0,w,h);
    const y=h*.68;
    pen.strokeStyle="#53726e";pen.beginPath();pen.moveTo(0,y);pen.lineTo(w,y);pen.stroke();
    times.forEach((at,i)=>{
      const start=at/period*w,length=tones[i].length;
      pen.strokeStyle=i?"#edbb9c":"#a5ded3";pen.beginPath();
      for(let n=0;n<=160;n++){const sec=length*n/160,x=start+sec*1000*w/period,dy=closureSignal(i,sec)*h*.40;
        if(n)pen.lineTo(x,y-dy);else pen.moveTo(x,y-dy);}
      pen.stroke();pen.font="9px Consolas,monospace";pen.fillStyle=pen.strokeStyle;pen.fillText(tones[i].label,start+1,9);
    });
  }
  const Ctor=window.AudioContext||window.webkitAudioContext;
  if(!Ctor){button.disabled=true;button.title="Audio is unavailable in this browser.";}
  button.addEventListener("click",async()=>{
    if(switching)return;
    if(enabled){enabled=false;reset();button.textContent="Sound off";button.setAttribute("aria-pressed","false");return;}
    switching=true;
    try{
      ctx??=new Ctor();
      await ctx.resume();
      if(ctx.state!=="running")throw new Error("unavailable");
      if(!buffers)buffers=tones.map((tone,i)=>{
        const b=ctx.createBuffer(1,Math.ceil(ctx.sampleRate*tone.length),ctx.sampleRate), out=b.getChannelData(0);
        for(let n=0;n<out.length;n++)out[n]=.25*closureSignal(i,n/ctx.sampleRate);
        return b;
      });
      reset();enabled=true;button.textContent="Sound on";button.setAttribute("aria-pressed","true");
    }catch{button.textContent="Audio unavailable";button.title="Enable audio in the device or browser and try again.";}
    finally{switching=false;}
  });
  const observer=new ResizeObserver(paint);observer.observe(strip);
  function play(i){
    if(!enabled||ctx?.state!=="running"||document.hidden)return;
    const node=ctx.createBufferSource();node.buffer=buffers[i];node.connect(ctx.destination);
    node.onended=()=>{active.delete(node);node.disconnect();};active.add(node);node.start();
  }
  return {
    setCase(c){reset();period=c?.period_ms||0;times=tones.map(t=>c?.events?.find(e=>e.kind===t.kind)?.time_ms);
      strip.hidden=!period||times.some(t=>!Number.isFinite(t));
      if(!strip.hidden)paint();},
    update(time,playing){
      if(!period||strip.hidden)return;
      marker.style.left=100*Math.max(0,Math.min(1,time/period))+"%";
      if(!playing){if(wasPlaying)reset();previous=time;return;}
      if(wasPlaying && previous!==null && previous!==time){
        times.forEach((at,i)=>{if(previous<time?previous<at&&at<=time:at>previous||at<=time)play(i);});
      }
      previous=time;wasPlaying=true;
    },reset
  };
}
