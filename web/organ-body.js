import {createStudioScene} from "./studio-scene.js";
import {bodyLayers,animatedLungs,bodyPins} from "./organ-body-layers.js";
import {bodyTemplate} from "./organ-body-template.js";
import {bodyPlots} from "./organ-body-plots.js";
import {bodyDefaults,bodyPosition,bodyParams,bodyFrame,bodySample,spanMs,clockFile,clockSource,readClockProof} from "./organ-body-data.js";
import {clockKit,maxClockError} from "./organ-body-tools.js";
import {bodyImage,anatomyImage} from "./organ-body-image.js";
import {pressed,element} from "./organ-panel.js";

const $=id=>document.getElementById("bd-"+id);
const put=(id,value)=>{$(id).textContent=value;};
const format=n=>n.toLocaleString("en-US");
const timeLabel=n=>format(n)+" ms";
const modelTime=n=>Math.floor(n/60000)+":"+String(Math.floor(n/1000)%60).padStart(2,"0")+"."+String(n%1000).padStart(3,"0");
const reduced=matchMedia("(prefers-reduced-motion: reduce)");
const clean=ms=>Math.max(0,Math.min(spanMs-4,Math.floor(ms/4)*4));
const stages=[
  [0,1740,"body","valve","One heartbeat, one separate breath. Watch the lungs expand at different rates."],
  [4920,5560,"chest","chest","The lung producer publishes every 20 ms. The left and right volumes diverge."],
  [10000,10500,"valve","section","The aortic valve opens during ejection. Its motion follows recorded flow."],
  [15200,15860,"brain","section","The cerebral trace uses the aortic output from the same beat."],
  [20000,20120,"section","valve","The cut plane changes the view while the numerical samples stay intact."],
  [100800,101204,"body","chest","A reset every six beats selects the wrong lung row. The heart still looks right."],
  [101204,101204,"body","valve","Timestamps restore the correct breath. All 26,250 frames match the QNX reference."]
];

export async function mountBody(data,query,options){
  const {read,download,replaceURL,offline}=options;
  const state=bodyPosition(query),load=await Promise.all([read(clockFile),read(clockSource)]);
  const proof=await readClockProof(...load);
  const main=document.querySelector("main"),footer=main.querySelector("footer");
  for(const el of main.children)if(el!==footer)el.hidden=true;
  document.body.classList.add("bd-theme");
  document.title="Body replay · ECG Replay Lab";
  for(const id of ["bit-launch","trace-launch","prio-launch"])document.getElementById(id).hidden=true;
  document.getElementById("to-organs").removeAttribute("aria-current");
  document.getElementById("to-body").setAttribute("aria-current","page");
  footer.insertAdjacentHTML("beforebegin",bodyTemplate);
  if(offline)$("wrap").href="#test=order&tab=wrap";

  let frame,playing=false,touring=false,orbit=false,raf=0,previous=0,anchor=0,start=0,chapter=-1,lastDraw=0;
  const panels=[...document.querySelectorAll("[data-pose]")],lenses=[...document.querySelectorAll("[data-lens]")];
  const speed=()=>Number($("speed").value);
  function notify(text){
    put("notice",text);$("notice").hidden=!text;
  }
  function url(){
    const link=new URL("/organ-lab",offline?"https://ecg-replay-judges.ember-hosted-preview.workers.dev":location.origin);
    link.search=bodyParams(state).toString();return link;
  }
  function stamp(){
    if(playing||touring)return;
    replaceURL(url());
    const dest=new URLSearchParams({beat:frame.clock.beat,breath:frame.lung.time_ms,arm:state.arm,preset:state.preset});
    document.getElementById("to-organs").href=offline?"#"+dest:"/organ-lab?"+dest;
    dest.set("view","circulation");
    document.getElementById("to-circuit").href=offline?"#"+dest:"/organ-lab?"+dest;
  }
  let pinsOn=true;
  const pins=bodyPins($("scene"),key=>{stopGuide();setOrbit(false);pose(key);stamp();});
  function makeScene(id){
    const host=$(id);
    const scene=createStudioScene(host,{layers:bodyLayers(id==="scene"?pins.project:null),loadOverview:animatedLungs,valveCloseup:true,
      onManualCamera(){if(id==="scene")setOrbit(false);if(touring)stop();}});
    host.addEventListener("keydown",e=>{
      if(e.key!=="0"||e.ctrlKey||e.metaKey||e.altKey)return;
      e.preventDefault();e.stopPropagation();stop();
      if(id==="scene")pose("body");else detail(state.lens);
      stamp();
    },true);
    return scene;
  }
  const scene=makeScene("scene"),lens=makeScene("lens");
  const plots=bodyPlots(data,seekPlot);

  function ready(){
    const host=$("scene"),detail=$("lens");
    const failed=[host,detail].some(n=>n.dataset.anatomy==="error"||n.dataset.overview==="unavailable"||n.dataset.section==="error");
    const ok=[host,detail].every(n=>["ready","fallback"].includes(n.dataset.anatomy)&&n.dataset.overview==="ready"&&n.dataset.section!=="loading");
    $("scene-state").hidden=ok&&!failed;
    $("photo").disabled=!ok||failed||host.dataset.camera==="moving";
    $("save").disabled=!ok||failed||[host,detail].some(n=>n.dataset.camera==="moving");
    put("scene-state",failed?"A 3D reference failed to load. Reload the original lab.":"Loading 3D references…");
    $("world").dataset.ready=failed?"error":ok?"yes":"loading";
    showGhost();
  }
  const observer=new MutationObserver(ready);
  for(const id of ["scene","lens"])observer.observe($(id),{attributes:true,
    attributeFilter:["data-anatomy","data-overview","data-section","data-camera"]});

  function pose(key,animate=true){
    state.camera=key;
    if(key==="section")scene.setSection({axis:"coronal",offset:state.depth},{animate});
    else scene.setView(key==="body"?"both":key,{animate});
    for(const el of panels)pressed(el,key===el.dataset.pose);
    $("cut").hidden=key!=="section";$("pins").hidden=key!=="body";
    showGhost();
    $("depth").value=state.depth;put("offset",state.depth+" mm");
    $("layer").hidden=key==="section"||key==="valve";
    $("flow").hidden=key==="section"||key==="valve";
    $("scene").setAttribute("data-focus",key);
    ready();
  }
  function detail(key){
    state.lens=key;
    if(key==="section")lens.setSection({axis:"coronal",offset:state.depth},{animate:false});
    else lens.setView(key,{animate:false});
    for(const el of lenses)pressed(el,key===el.dataset.lens);
    ready();
  }
  function showGhost(){
    $("ghost").hidden=!frame||frame.lung.time_ms===frame.expected.time_ms||
      !state.reveal||!["body","chest"].includes(state.camera)||$("scene").dataset.anatomy!=="ready";
  }
  function paint(){
    frame=bodyFrame(data,state);
    const {ms,heart:h,brain:b,lung:l,expected:ref,clock:c}=frame;
    const compare=state.lens==="chest"&&l.time_ms!==ref.time_ms;
    scene.update(frame);lens.update(compare?{...frame,lung:ref}:frame);plots.update(frame,state);
    pins.update(frame);showGhost();
    $("world").dataset.tick=ms;
    put("heart",h.ao_mmhg.toFixed(1));put("heart-peer",h.lv_mmhg.toFixed(1)+" mmHg");
    put("brain",b.bed_mmhg.toFixed(1));put("brain-peer",b.inflow_ml_s.toFixed(1)+" mL/s");
    put("lungs",l.left_ml.toFixed(1));put("lungs-peer",l.right_ml.toFixed(1)+" mL");
    put("brain-time",timeLabel(c.beat));put("heart-time",timeLabel(c.beat));put("lungs-time",timeLabel(l.time_ms));
    put("brain-phase","Peak +"+data.marks[state.arm].peakLagMs+" ms");
    put("heart-phase",h.aortic_open?"Ejection":h.mitral_open?"Filling":"Both valves shut");
    put("lungs-phase",l.left_ml_s+l.right_ml_s>0?"Inspiration":"Expiration");
    put("current",modelTime(ms));
    put("lens-label",state.lens==="valve"?"Aortic valve · "+(h.aortic_open?"Open":"Closed"):
      compare?"QNX left · "+ref.left_ml.toFixed(1)+" mL":
      state.lens==="chest"?"Left flow · "+l.left_ml_s.toFixed(1)+" mL/s":"Coronal · "+state.depth+" mm");
    put("beat","Beat "+(Math.floor(ms/840)+1)+" / 125");
    put("breath","Breath "+(Math.floor(ms/5000)+1)+" / 21");
    if(document.activeElement!==$("time"))$("time").value=ms;
    $("slider").value=ms;$("slider").setAttribute("aria-valuetext",timeLabel(ms));
    $("prev").disabled=ms===0;$("next").disabled=ms===spanMs-4;
    const locked=state.mode==="locked",bad=l.time_ms!==ref.time_ms;
    $("work").dataset.wrong=String(bad);
    put("badge",bad?"Wrong row":locked?"Match here":"In sync");
    put("shown",timeLabel(l.time_ms));put("expected",timeLabel(ref.time_ms));
    put("summary",bad?"The six-beat reset shows "+l.left_ml.toFixed(1)+" mL on the left. The reference is "+
      ref.left_ml.toFixed(1)+" mL.":locked?"The clocks still agree here. The first wrong row is at 5,000 ms.":
      "Six beats last 5,040 ms. A breath lasts 5,000 ms. Try resetting the breath every six beats.");
    put("fault",locked?"Use timestamps":"Lock to 6 beats");
    $("fault").classList.toggle("primary",locked);
    $("arm").value=state.arm;$("preset").value=state.preset;
    pressed($("layer"),state.reveal);pressed($("flow"),state.flow);
  }
  function playState(){
    $("play").lastElementChild.textContent=playing?"Pause":"Play";
    for(const id of ["play","run-full"])$(id).querySelector("use").setAttribute("href",playing?"#pause":"#play");
    $("tour").lastElementChild.textContent=touring?"Stop guide":"Guided replay";
    $("tour").setAttribute("aria-label",$("tour").lastElementChild.textContent);
    $("guide").hidden=!touring;
  }
  function request(){if(!raf&&(playing||touring||orbit))raf=requestAnimationFrame(tick);}
  function setOrbit(on){
    orbit=on;previous=0;pressed($("orbit"),orbit);request();
  }
  function stop(){
    const wasMoving=touring||playing;
    touring=playing=false;playState();
    if(!orbit&&raf){cancelAnimationFrame(raf);raf=0;}
    if(wasMoving&&frame)stamp();
  }
  function tour(elapsed){
    const index=Math.min(stages.length-1,Math.floor(elapsed/3900));
    const [a,b,view,close,info]=stages[index];
    if(index!==chapter){
      chapter=index;state.mode=index===5?"locked":"time";
      put("guide",(index+1)+" / "+stages.length+"   ·   "+info);
      pose(view);detail(close);
    }
    state.ms=clean(a+(b-a)*Math.min(1,(elapsed-index*3900)/2950));
    paint();
    if(elapsed>=stages.length*3900)stop();
  }
  function tick(now){
    raf=0;
    const elapsed=Math.max(0,now-anchor);
    if(orbit&&previous)scene.rotate(Math.min(100,now-previous)*.00031);
    previous=now;
    if(now-lastDraw>=15){
      if(touring)tour(elapsed);
      else if(playing){
        state.ms=clean((start+elapsed*speed())%spanMs);paint();
      }
      lastDraw=now;
    }
    request();
  }
  function change(patch){
    stop();notify("");Object.assign(state,patch);
    paint();stamp();
  }
  function seek(ms){change({ms:clean(ms)});}
  function seekPlot(id,within){
    const lung=id==="lungs",period=lung?(state.mode==="locked"?5040:5000):840;
    const base=state.ms-state.ms%period;
    let desired=base+within;
    if(desired>=spanMs)desired-=period;
    seek(desired);
  }
  function evidence(){
    stop();setOrbit(false);
    const {heart,brain,lung,expected}=frame;
    const rows=$("panel-rows");rows.replaceChildren();
    put("tick","Sample at "+timeLabel(state.ms));
    put("data","Heart and brain share beat 8. The reference respiratory row is "+
      expected.time_ms/20+" at "+timeLabel(expected.time_ms)+". Indices start at zero.");
    for(const [label,run,row,step] of [["Aorta",data.pulse.heart,heart,4],["Brain",data.pulse[state.arm],brain,4],
      ["Lungs",data.ventilation[state.preset],lung,20]]){
      const p=element("p","");
      p.append(element("strong",label),element("span","PID "+run.receipt.worker_pid),
        element("span","Row "+row.time_ms/step),element("span",timeLabel(row.time_ms)));rows.append(p);
    }
    $("timings").replaceChildren();
    for(const [i,r] of proof.runs.entries()){
      const p=element("p","");
      p.append(element("strong","Run "+(i+1)),element("span",format(r.messages)+" messages"),
        element("span",r.elapsed.toFixed(3)+" ms"),element("span","26,250 / 26,250"));
      p.title="Collector "+r.parent+" · Channel "+r.channel+" · Pulse "+r.pulse+" · Lungs "+r.lung;
      $("timings").append(p);
    }
    put("digest","Source    "+proof.doc.source_sha256+"\nELF       "+proof.doc.executable_sha256+"\nRows      "+proof.hash);
    $("evidence").showModal();
  }
  function expand(on){
    $("world").classList.toggle("bd-full",on);
    document.body.classList.toggle("bd-expanded",on);
    $("focus").setAttribute("aria-label",on?"Exit expanded view":"Expand anatomy");
    $("focus").title=$("focus").getAttribute("aria-label");
    $("focus").querySelector("use").setAttribute("href",on?"#compress":"#expand");
    for(const node of document.querySelectorAll("body>header, main>:not(#bd-work), #bd-work>:not(#bd-world)"))node.inert=on;
  }
  $("play").onclick=()=>{
    if(playing){stop();return;}
    stop();start=state.ms;anchor=performance.now();playing=true;playState();request();
  };
  $("run-full").onclick=()=>$("play").click();
  $("speed").onchange=()=>{anchor=performance.now();start=state.ms;stopGuide();};
  function stopGuide(){if(touring)stop();}
  $("tour").onclick=()=>{
    if(touring){stop();return;}
    stop();setOrbit(false);
    Object.assign(state,bodyDefaults);scene.setReveal(true);chapter=-1;
    anchor=performance.now();touring=true;playState();tour(0);request();
  };
  $("arm").onchange=e=>change({arm:e.target.value});
  $("preset").onchange=e=>change({preset:e.target.value});
  $("peak").onclick=()=>seekPlot("heart",data.marks[state.arm].aoPeakMs);
  $("prev").onclick=()=>seek(state.ms-4);$("next").onclick=()=>seek(state.ms+4);
  $("slider").oninput=e=>seek(Number(e.target.value));
  $("time").onfocus=stop;
  $("time").onchange=e=>{
    const n=e.target.valueAsNumber;
    if(e.target.validity.valid&&Number.isInteger(n))seek(n);
    else notify("Choose a multiple of 4 ms from 0 to 104,996.");
    e.target.value=state.ms;
  };
  $("time").onkeydown=e=>{if(e.key==="Enter")e.target.blur();};
  $("fault").onclick=()=>{
    if(state.mode==="time")detail("chest");
    change({mode:state.mode==="time"?"locked":"time"});
  };
  $("worst").onclick=()=>{
    detail("chest");setOrbit(false);pose("chest");
    change({mode:"locked",ms:maxClockError(data,state.preset)});
  };
  $("pins").onclick=()=>{pinsOn=!pinsOn;pressed($("pins"),pinsOn);pins.set(pinsOn);};
  $("layer").onclick=()=>{
    stopGuide();state.reveal=!state.reveal;scene.setReveal(state.reveal);paint();stamp();
  };
  $("flow").onclick=()=>{stopGuide();state.flow=!state.flow;paint();stamp();};
  $("orbit").onclick=()=>{stopGuide();setOrbit(!orbit);};
  $("depth").oninput=e=>{
    stopGuide();state.depth=Number(e.target.value);pose("section",false);
    if(state.lens==="section")detail("section");
    paint();stamp();
  };
  $("home").onclick=()=>{stopGuide();setOrbit(false);pose("body");stamp();};
  $("focus").onclick=()=>expand(!$("world").classList.contains("bd-full"));
  for(const el of panels)el.onclick=()=>{stopGuide();setOrbit(false);pose(el.dataset.pose);stamp();};
  for(const el of lenses)el.onclick=()=>{stopGuide();detail(el.dataset.lens);paint();stamp();};
  $("enlarge").onclick=()=>{stopGuide();setOrbit(false);pose(state.lens);stamp();};
  $("proof").onclick=evidence;$("close").onclick=()=>$("evidence").close();
  $("sample").onclick=()=>download(bodySample(data,state,proof),"sample.json","application/json");
  $("receipt").onclick=()=>download(proof.text,clockFile,"application/json");
  $("code").onclick=()=>download(proof.code,"clock_replay.c","text/plain;charset=utf-8");
  $("package").onclick=async()=>{
    const selection={...state};
    try{download(await clockKit(data,selection,proof),"clock-replay.zip","application/zip");}
    catch{$("evidence").close();notify("Could not prepare this test kit.");}
  };
  $("copy").onclick=async()=>{
    stop();
    const link=String(url());
    try{await navigator.clipboard.writeText(link);notify("Copied the sample, signal settings and camera preset.");}
    catch{notify(link);}
  };
  if(options.template){
    $("offline").hidden=false;
    $("offline").onclick=async()=>{
      stop();setOrbit(false);$("offline").disabled=true;
      const selection=bodyParams(state).toString();
      try{
        const page=await options.template();
        const file=page.replace('data-offline-start=""','data-offline-start="'+encodeURIComponent(selection)+'"');
        download(file,"Body-replay.html","text/html;charset=utf-8");
      }catch{notify("Could not verify the offline file. Reload and retry.");}
      finally{$("offline").disabled=false;}
    };
  }
  $("photo").onclick=async()=>{
    stop();setOrbit(false);notify("");
    try{
      const name="Anatomy-"+state.camera+"-"+state.ms+"ms.png";
      download(await anatomyImage(scene),name,"image/png");
    }catch(e){notify(e.message||"Wait for the camera to settle.");}
  };
  $("save").onclick=async()=>{
    stop();setOrbit(false);notify("");
    try{
      const position={...state},ms=position.ms;
      const file=await bodyImage(data,position,frame,scene,lens);
      download(file,"Body-replay-"+position.camera+"-"+ms+"ms.png","image/png");
    }catch(e){notify(e.message||"Could not capture the image. Wait for the camera to settle.");}
  };
  function suspend(){stop();setOrbit(false);}
  document.addEventListener("visibilitychange",()=>{if(document.hidden)suspend();});
  window.addEventListener("pagehide",suspend);
  reduced.addEventListener("change",()=>{if(reduced.matches)suspend();});
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&$("world").classList.contains("bd-full")){expand(false);$("focus").focus();return;}
    if($("evidence").open||e.ctrlKey||e.altKey||e.metaKey||e.target.matches("button,input,select,a"))return;
    if(e.key===" "){e.preventDefault();$("play").click();}
  });
  pose(state.camera,false);detail(state.lens);scene.setReveal(state.reveal);lens.setReveal(true);
  setOrbit(false);playState();paint();stamp();ready();
}
