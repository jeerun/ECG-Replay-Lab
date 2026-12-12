import {checkArchive} from "./bci-data.js";
const el=id=>document.getElementById("bci-"+id);
const imagery={left:"Left-hand imagery",right:"Right-hand imagery"};
let study,trial,count=0,state="ready",shownCue=false,began=0,frame=0;
const charts=["c3","c4"].map((id,i)=>{
  const canvas=el(id),base=document.createElement("canvas");
  const ctx=canvas.getContext("2d"),grid=base.getContext("2d");
  const color=i===0?"#9dcddb":"#edc18b";
  let w=0,h=0,dpi=1,extent=10,source=[];
  const margin={left:38,right:12,top:9,bottom:22};
  const x=fraction=>margin.left+fraction*(w-margin.left-margin.right);
  const y=value=>margin.top+(extent-value)*(h-margin.top-margin.bottom)/(2*extent);
  function line(ax,ay,bx,by){
    grid.beginPath();grid.moveTo(ax,ay);grid.lineTo(bx,by);grid.stroke();
  }
  function cache(){
    w=canvas.clientWidth;h=canvas.clientHeight;
    if(!w || !h)return;
    dpi=Math.min(devicePixelRatio||1,2);
    canvas.width=base.width=Math.round(w*dpi);canvas.height=base.height=Math.round(h*dpi);
    grid.setTransform(dpi,0,0,dpi,0,0);grid.fillStyle="#0e2028";grid.fillRect(0,0,w,h);
    grid.font="10px Consolas,monospace";grid.lineWidth=1;
    grid.fillStyle="#becfc9";grid.textAlign="right";grid.textBaseline="middle";
    for(const value of [-extent,0,extent]){
      const yy=Math.round(y(value))+.5;grid.strokeStyle=value===0?"#456168":"#2b4248";
      line(margin.left,yy,w-margin.right,yy);grid.fillText(String(value),margin.left-5,yy);
    }
    grid.textBaseline="top";
    const end=study?.window_s||3;
    for(let sec=0;sec<=end;sec+=.5){
      const xx=Math.round(x(sec/end))+.5;grid.strokeStyle="#2a4046";
      line(xx,margin.top,xx,h-margin.bottom);grid.textAlign=sec===0?"left":sec===end?"right":"center";
      grid.fillText(sec+(sec===end?" s":""),xx,h-margin.bottom+5);
    }
    draw();
  }
  function draw(){
    if(!w || !h)return;
    ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(base,0,0);
    ctx.setTransform(dpi,0,0,dpi,0,0);
    if(!source.length)return;
    // Keep the cue and predicted direction out of the EEG display in every replay state.
    // The faint raw trace provides the complete recorded window for inspection before playback.
    function trace(length,stroke,weight){
      ctx.strokeStyle=stroke;ctx.lineWidth=weight;ctx.beginPath();
      for(let j=0;j<length;j++){
        const xx=x(j/source.length),yy=y(source[j]);
        if(j)ctx.lineTo(xx,yy);else ctx.moveTo(xx,yy);
      }
      ctx.stroke();
    }
    trace(source.length,"#567077",1);
    if(count){
      trace(count,color,1.7);
      const xx=x((count-1)/source.length),yy=y(source[count-1]);
      ctx.strokeStyle="#d6e0d6";ctx.lineWidth=1;ctx.setLineDash([3,4]);
      ctx.beginPath();ctx.moveTo(xx,margin.top);ctx.lineTo(xx,h-margin.bottom);ctx.stroke();ctx.setLineDash([]);
      ctx.fillStyle=color;ctx.beginPath();ctx.arc(xx,yy,2.6,0,Math.PI*2);ctx.fill();
    }
  }
  new ResizeObserver(cache).observe(canvas);
  return {set(samples,bound){source=samples;extent=bound;cache();},draw};
});
const unit=()=>study.unit || "µV";
function setStatus(copy){el("status").textContent=copy;}
function paint(){
  for(const chart of charts)chart.draw();
  for(const key of ["c3","c4"]){
    el(key+"-value").textContent=count?trial[key][count-1].toFixed(1)+" "+unit():"— "+unit();
  }
  const elapsed=count/study.hz;
  el("clock").textContent=elapsed.toFixed(2)+" s";
  el("progress").value=elapsed;
}
function board(){
  const decoded=state==="complete";
  const cls=decoded?trial.prediction:null;
  el("prediction").textContent=decoded?imagery[cls]:"Awaiting replay";
  el("score").textContent=decoded?Number(trial.score).toPrecision(4):"—";
  for(const [id,side] of [["yes","left"],["no","right"]]){
    const selected=cls===side;
    el(id).dataset.selected=String(selected);
    el(id).querySelector("small").textContent=selected?"Switch output":"—";
  }
  el("reveal").disabled=!decoded || shownCue;
  el("outcome").dataset.match=shownCue?String(trial.cue===cls):"";
  el("outcome").textContent=shownCue?imagery[trial.cue]+" · "+(trial.cue===cls?"Cue matched":"Cue missed"):"";
  rootState();
}
function rootState(){
  el("study").dataset.playback=state;
  el("study").dataset.revealed=String(shownCue);
  el("play").textContent=state==="playing"?"Pause":state==="paused"?"Resume trial":"Replay trial";
}
function choose(){
  cancelAnimationFrame(frame);frame=0;
  trial=study.trials[Number(el("trial").value)];
  count=0;state="ready";shownCue=false;
  const largest=Math.max(...trial.c3.map(Math.abs),...trial.c4.map(Math.abs),1);
  const order=10**Math.floor(Math.log10(largest));
  const bound=order*Math.ceil(largest/order);
  charts[0].set(trial.c3,bound);charts[1].set(trial.c4,bound);
  paint();board();setStatus("Recorded window ready. Replay the trial to see the QNX switch output.");
}
function pause(){
  if(state!=="playing")return;
  cancelAnimationFrame(frame);frame=0;state="paused";rootState();
  setStatus("Replay paused. Resume to finish the recorded window.");
}
function play(){
  if(state==="playing"){pause();return;}
  if(state==="complete")choose();
  state="playing";rootState();setStatus("Replaying the recorded EEG window.");
  began=performance.now()-count*1000/study.hz;
  function tick(now){
    const next=Math.max(0,Math.min(trial.c3.length,Math.floor((now-began)*study.hz/1000)));
    if(next!==count){count=next;paint();}
    if(count>=trial.c3.length){
      frame=0;state="complete";board();
      const side=trial.prediction;
      setStatus(imagery[side]+" selected "+(side==="left"?"Yes":"No")+". Reveal the recorded task cue to check this trial.");
      return;
    }
    frame=requestAnimationFrame(tick);
  }
  frame=requestAnimationFrame(tick);
}
async function start(){
  try{
    const response=await fetch("/api/bci/archive",{cache:"no-store"});
    if(!response.ok)throw Error("The recorded EEG study is unavailable.");
    study=checkArchive(await response.json());
    for(const [index,t] of study.trials.entries()){
      el("trial").add(new Option("Trial "+String(t.id).padStart(2,"0"),String(index)));
    }
    el("recording").textContent="Participant "+study.participant+" · run "+study.test_run;
    el("hits").textContent=study.hits+" / "+study.trials.length+" · "+(100*study.hits/study.trials.length).toFixed(1)+"%";
    el("sampling").textContent=study.hz+" Hz · "+study.window_s+" s · "+unit();
    el("progress").max=study.window_s;
    const r=study.receipt;
    el("pids").textContent=r.caller_pid+" → "+r.worker_pid;
    el("compute").textContent=(r.compute_ns/1e6).toFixed(3)+" ms";el("roundtrip").textContent=(r.roundtrip_ns/1e6).toFixed(3)+" ms";
    el("elf").textContent=r.guest_elf_sha256;
    el("method").textContent="Participant "+study.participant+". Training runs "+study.train_runs.join(" and ")+
      ". Evaluation uses every retained motor-imagery trial in held-out run "+study.test_run+". Each window starts "+study.offset_s+
      " s after the task cue and contains "+study.window_s+" s of C3 and C4 EEG. QNX computed the archived classifier decisions for the study in the guest run shown above.";
    el("workspace").hidden=false;el("loading").hidden=true;
    choose();el("study").dataset.ready="true";
  }catch(error){el("loading").textContent=error.message;}
}
el("trial").addEventListener("change",choose);el("play").addEventListener("click",play);el("reset").addEventListener("click",choose);
el("reveal").addEventListener("click",()=>{
  if(state!=="complete"||shownCue)return;
  shownCue=true;
  const option=el("trial").selectedOptions[0];
  option.textContent="Trial "+String(trial.id).padStart(2,"0")+" · reviewed";
  board();setStatus("Recorded task cue: "+imagery[trial.cue]+". "+(trial.cue===trial.prediction?"The prediction matched.":"The prediction differed."));
});
document.addEventListener("visibilitychange",()=>{if(document.hidden)pause();});
window.addEventListener("pagehide",pause);
start();
