import {createStudioPlot} from "./studio-plots.js";
import {checkArchive} from "./bci-data.js";

export function bindStudioEeg(){
  const el=s=>document.getElementById("studio-"+s);
  const panel=el("eeg-panel");
  let loading=false,study,trial,index=0,raf=0,plot;
  function pause(){
    cancelAnimationFrame(raf);raf=0;
    const button=el("eeg-play");
    if(button){button.textContent="Play EEG";button.setAttribute("aria-pressed","false");}
  }
  function seek(sampleIndex){
    // A first animation frame can carry a timestamp just before the click handler ran.
    const i=Math.max(0,Math.min(trial.c3.length-1,sampleIndex));
    index=i;plot.seek(i);el("eeg-scrub").value=i;
    el("eeg-readout").textContent=(i/study.hz).toFixed(3)+" s · C3 "+trial.c3[i].toFixed(1)+" / C4 "+trial.c4[i].toFixed(1)+" "+study.unit;
  }
  function select(i){
    pause();trial=study.trials[i];
    const max=Math.max(10,10*Math.ceil(Math.max(...trial.c3.map(Math.abs),...trial.c4.map(Math.abs))/10));
    plot.configure(["c3","c4"].map((key,j)=>({min:-max,max,traces:[{values:trial[key],color:j?"#e9c47f":"#70d3be"}]})),((trial.c3.length-1)/study.hz).toFixed(3)+" s");
    el("eeg-scrub").max=trial.c3.length-1;seek(0);
  }
  function play(){
    if(raf){pause();return;}
    if(index===trial.c3.length-1)seek(0);
    const origin=performance.now()-index*1000/study.hz;
    el("eeg-play").textContent="Pause EEG";el("eeg-play").setAttribute("aria-pressed","true");
    function tick(now){
      seek(Math.min(trial.c3.length-1,Math.floor((now-origin)*study.hz/1000)));
      if(index===trial.c3.length-1)pause();else raf=requestAnimationFrame(tick);
    }
    raf=requestAnimationFrame(tick);
  }
  async function open(){
    if(study || loading)return;
    loading=true;panel.textContent="Opening recorded EEG…";
    try {
      const res=await fetch("/api/bci/archive");if(!res.ok)throw Error("EEG archive unavailable.");
      study=checkArchive(await res.json());
      panel.innerHTML='<p class="eeg-source" id="studio-eeg-source"></p><div class="eeg-controls"><label>Trial <select id="studio-eeg-trial"></select></label><button type="button" id="studio-eeg-play" aria-pressed="false">Play EEG</button></div><div class="trace-frame"><canvas id="studio-eeg-waves" role="img" aria-label="Recorded C3 above and C4 below in microvolts"></canvas></div><input type="range" id="studio-eeg-scrub" min="0" step="1" aria-label="EEG sample"><output class="eeg-readout" id="studio-eeg-readout"></output><p id="studio-eeg-provenance"></p><a href="/bci">Inspect motor imagery trials ↗</a>';
      el("eeg-source").textContent="Independent EEG recording · "+study.hz+" Hz · "+study.window_s+" s";
      el("eeg-provenance").textContent="PhysioNet · participant "+study.participant+" · run "+study.test_run+" · QNX worker "+study.receipt.worker_pid;
      const picker=el("eeg-trial");
      study.trials.forEach((t,i)=>picker.add(new Option(String(t.id).padStart(2,"0"),i)));
      plot=createStudioPlot(el("eeg-waves"),i=>{pause();seek(i);});
      picker.onchange=()=>select(Number(picker.value));
      el("eeg-scrub").oninput=event=>{pause();seek(Number(event.target.value));};
      el("eeg-play").onclick=play;select(0);
    }catch(error){study=null;panel.textContent=error.message;}
    finally{loading=false;}
  }
  document.addEventListener("visibilitychange",()=>{if(document.hidden)pause();});
  window.addEventListener("pagehide",pause);
  return {open,pause};
}
