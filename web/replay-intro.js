import {startScan} from "./signal-scan.js";

// The plain public entry point plays a single, skippable shot. Explicit
// studio routes, shared cases and the desktop shell go straight to the tool.
const button=document.getElementById("play-opening");
const trace="M0 34 H47 C52 34 55 26 60 26 S68 34 72 34 H86 L92 43 101 3 111 65 120 34 H141 C151 34 156 16 168 16 S182 34 196 34 H325";
const markup=`<dialog id="opening" aria-labelledby="intro-name">
  <div class="in-scan" aria-hidden="true"></div>
  <div class="in-atlas" aria-hidden="true"></div>
  <div class="in-light"></div>
  <div class="in-graticule"></div>
  <div class="in-top">
    <div class="in-logo">
      <svg aria-hidden="true" viewBox="0 0 48 48">
        <path class="in-orbit" d="M7 17A18 18 0 0 1 41 17M41 31A18 18 0 0 1 7 31M7 9v8h8M41 39v-8h-8"/>
        <path d="M2 24h11l4-6 5 15 6-21 5 12h13"/>
      </svg>
      <span>QNX 8.0<span class="in-tools"><span class="in-slash">/</span>Host tools</span></span>
    </div>
    <a id="intro-tour" href="?tour=menu" aria-haspopup="dialog">Take a tour</a>
    <button type="button" id="intro-skip">Skip intro <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l10 7-10 7zM19 5v14"/></svg></button>
  </div>
  <div class="in-title">
    <div class="in-wave"><svg aria-hidden="true" viewBox="0 0 325 68"><path d="${trace}"/><path class="in-glow" pathLength="100" d="${trace}"/></svg></div>
    <h1 id="intro-name" tabindex="-1" autofocus><span>ECG</span><br>Replay Lab</h1>
    <div class="in-deck">
      <div><i></i><span id="intro-phase">Synthetic signal</span></div>
      <strong id="intro-label">Heart to wrist</strong>
      <div class="in-meter"><b></b></div>
    </div>
  </div>
  <div class="in-caption">
    <div><span id="intro-stream">Model time</span><b id="intro-value">2,472 ms</b></div>
    <div><span>Packet ID</span><b id="intro-packet">00279</b></div>
  </div>
  <div class="in-bottom">
    <div class="in-enter"><button id="intro-studio">Enter studio</button>
      <a id="intro-flight" href="/organ-lab?view=continuity&amp;walk=1" title="Watch a 9-second QNX routing test">Trace a QNX fault
      <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 12h17M13 5l7 7-7 7"/></svg></a>
    </div>
    <span>Simulated data path · Recorded QNX timing</span>
  </div>
  <div class="in-track" aria-hidden="true"></div>
</dialog>`;

const limit=x=>Math.min(1,Math.max(0,x));
const ease=x=>(x=limit(x),x*x*(3-2*x));
async function assets(){
  const [{signalScene},{decodeRecordings,sha256},{sensorTables},{bundledWatchdog,inspectTrial},study]=await Promise.all([
    import("./organ-flight.js"),import("./organ-data.js"),import("./organ-sensor-data.js"),
    import("./watchdog-data.js"),get("qnx-watchdog.json").then(JSON.parse)
  ]);
  const [models,[a]]=await Promise.all([decodeRecordings(get),bundledWatchdog([study.a,study.b],sha256)]);
  const chosen=inspectTrial(a.cases.find(t=>t.hold===84&&t.run===1),"separate",36);
  return {signalScene,models,tables:sensorTables(models),chosen};
}
async function get(name){
  const response=await fetch("/"+name,{redirect:"error"});
  if(!response.ok)throw Error("Missing study data.");
  return response.text();
}
let loading;
function playOpening(){
  if(!button||document.getElementById("opening"))return;
  document.body.insertAdjacentHTML("beforeend",markup);
  const dialog=document.getElementById("opening"),stage=dialog.querySelector(".in-atlas");
  const meter=dialog.querySelector(".in-meter b"),bar=dialog.querySelector(".in-track");
  const $=id=>dialog.querySelector("#intro-"+id);
  const show=(key,value)=>{if($(key).textContent!==value)$(key).textContent=value;};
  let closed=false,done=false,scene,frame,observer;
  let began=0,hiddenAt=null;
  function visibility(){
    if(document.hidden)hiddenAt=performance.now();
    else if(hiddenAt!=null){began+=performance.now()-hiddenAt;hiddenAt=null;}
  }
  const stopScan=startScan(dialog.querySelector(".in-scan"));
  function end(){
    if(closed)return;
    closed=true;done=true;cancelAnimationFrame(frame);observer?.disconnect();clearTimeout(timeout);
    clearTimeout(fade);stopScan(true);
    document.removeEventListener("visibilitychange",visibility);
    window.removeEventListener("pagehide",end);
    dialog.close();dialog.remove();scene?.dispose();
  }
  function leave(){
    if(done)return;
    done=true;dialog.classList.add("in-leave");fade=setTimeout(end,425);
  }
  let fade=0;
  // Bound a stalled download, never truncate a shot that has begun.
  const timeout=setTimeout(leave,30000);
  $("skip").onclick=$("studio").onclick=end;
  $("tour").onclick=event=>{
    const launcher=document.getElementById("tour-start");
    if(!launcher||launcher.hidden||event.ctrlKey||event.metaKey||event.shiftKey)return;
    event.preventDefault();end();launcher.click();
  };
  dialog.oncancel=event=>{event.preventDefault();end();};
  dialog.onkeydown=event=>event.stopPropagation();
  dialog.showModal();
  window.addEventListener("pagehide",end,{once:true});
  loading??=assets();
  loading.then(({signalScene,models,tables,chosen})=>{
    if(done)return;
    scene=signalScene(stage,models,tables);
    scene.render({camera:-1,model:2472,progress:1,playhead:0});
    const canvas=stage.querySelector("canvas");
    canvas.tabIndex=-1;
    const ready=()=>{
      if(done)return;
      if(stage.dataset.anatomy==="unavailable"||stage.dataset.overview==="unavailable"){leave();return;}
      if(!["ready","fallback"].includes(stage.dataset.anatomy)||stage.dataset.overview!=="ready")return;
      observer.disconnect();
      const {trial,pair,lead}=chosen;
      clearTimeout(timeout);stopScan();
      began=performance.now();
      const duration=5850;
      document.addEventListener("visibilitychange",visibility);
      visibility();
      function animate(now){
        if(done)return;
        if(hiddenAt!=null){frame=requestAnimationFrame(animate);return;}
        const f=limit((now-began)/duration);
        const link=limit((f-.315)/.365),guest=limit((f-.68)/.275);
        const phase=ease((f-.047)/.244);
        const approach=1-Math.pow(1-phase,1.14);
        const camera=link>0?link:-1+.997*approach;
        const model=2472+840*limit(f/.315)+48*link;
        const tick=Math.round(guest*trial.returned);
        const alarm=tick>=pair.separate.checked&&tick<trial.closed,delivered=tick>=trial.returned;
        const mode=f<.315?"source":f<.68?"link":delivered?"success":alarm?"alert":"wait";
        if(dialog.dataset.phase!==mode)dialog.dataset.phase=mode;
        scene.render({model,camera,progress:link||1,signal:link>0&&link<1,alarm,delivered,playhead:5.85*f});
        if(f<.68){
          show("phase",f<.315?"Aortic pressure":"Simulated link");
          show("label",f<.315?"One heartbeat":"Tracking packet 00280");
          show("value",(Math.round(model/4)*4).toLocaleString("en-US")+" ms");
        }else{
          show("phase","QNX · Separate thread");
          show("label",delivered?"Display updated":alarm?`${(lead/1e6).toFixed(1)} ms warning`:"Waiting for reply");
          show("stream","Since MsgReceive");
          show("value","+"+(tick/1e6).toFixed(3)+" ms");
          show("packet",delivered?"00280":"00279");
        }
        bar.style.transform=`scaleX(${f})`;
        meter.style.transform=`scaleX(${f<.315?f/.315:f<.68?link:guest})`;
        if(f<1)frame=requestAnimationFrame(animate);else leave();
      }
      dialog.classList.add("in-ready");
      frame=requestAnimationFrame(animate);
    };
    observer=new MutationObserver(ready);
    observer.observe(stage,{attributes:true,attributeFilter:["data-anatomy","data-overview"]});ready();
  }).catch(()=>{loading=null;leave();});
}
if(button){
  button.hidden=false;
  button.addEventListener("click",playOpening);
  if((location.pathname==="/"&&!location.search&&!location.hash)||
    new URLSearchParams(location.search).get("intro")==="1")playOpening();
}

// Keep both guided QNX experiments visible on the smallest screens.
// Without JavaScript all original navigation links remain visible.
if(button){
  const row=button.closest(".brand");
  const more=document.createElement("button");
  more.type="button";more.id="replay-more";more.textContent="More tools";
  const narrow=matchMedia("(max-width: 1670px)");
  const links=Array.from(row.querySelectorAll("a")).filter(el=>
    ["open-sensor-lab","open-body-replay","open-organ-lab","open-patch-lab","ci-job-dashboard","ci-job-offline","theatre-case-switch"].includes(el.id));
  more.setAttribute("aria-controls",links.map(a=>a.id).join(" "));
  function menu(show){
    more.setAttribute("aria-expanded",String(show));
    for(const a of links)a.hidden=narrow.matches&&!show;
    more.hidden=!narrow.matches;
    row.classList.toggle("in-compact",narrow.matches);
  }
  more.onclick=()=>menu(more.getAttribute("aria-expanded")!=="true");
  row.querySelector("#open-pulse-race").after(more);
  row.addEventListener("keydown",event=>{
    if(event.key==="Escape"&&narrow.matches&&more.getAttribute("aria-expanded")==="true"){
      menu(false);more.focus();
    }
  });
  narrow.addEventListener("change",()=>menu(false));
  menu(false);
}
