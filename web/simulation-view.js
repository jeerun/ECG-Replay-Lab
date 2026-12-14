import {sha256} from "./organ-data.js";
import {sensorSource,sensorTables} from "./organ-sensor-data.js";
import {linkFile,verifyLinks,channels,events,linkOf,blocked,step,endMs,describe,BINDING} from "./signal-link-data.js";
import {initialState,simulationParams,inspectionParams,advance,cameras,views,channelNames,clampMs,
  reading,summary,incident,traceRows,binding} from "./simulation-data.js";
import {monitorPlots,stripWindow,flowPlot} from "./simulation-plots.js";
import {shell,icon,colors} from "./simulation-ui.js";
import {mountDebugger} from "./simulation-debug.js";

const $=name=>document.getElementById("sm-"+name);
const put=(el,value)=>{if(el.textContent!==value)el.textContent=value;};
const set=(name,value)=>put($(name),value);
const flag=(el,active)=>el.setAttribute("aria-pressed",String(active));
const sec=ms=>(ms/1000).toFixed(3)+" s";
const type=["Pressure","Pressure","Δ volume","Δ volume","48 ms copy","112 ms copy","Optical"];
const guide=[
  ["Explore the chest","Drag to rotate. Try Heart close-up. The timeline moves the model and all seven signals together.","image","chest"],
  ["Look inside a vessel","Aortic flow from the replay drives these simulated cells. Select Side view to see the vessel wall.","image","vessel"],
  ["Follow a signal","The brain and aorta share a clock. Drag the Slice slider to look inside the brain.","image","brain"],
  ["Spot a wrong wrist ID","SpO₂ reads 98%, but its wrist ID is one beat old. Open QNX trace to see why the value was held.","monitor","wrist"],
  ["Check the QNX evidence","Replay IPC steps through the QNX messages. Choose Test a fix to try four display rules on both runs.","proof","wrist"]
];
const label=(el,text)=>{el.title=text;el.setAttribute("aria-label",text);};

async function loadProof(startRead,read,offline){
  const imported=offline&&document.getElementById("links-import");
  const external=Boolean(imported?.textContent);
  const [data,raw,guard]=await Promise.all([startRead,
    external?atob(imported.textContent):read(linkFile),read(sensorSource)]);
  const proof=await verifyLinks(raw,guard,sensorTables(data),{bundled:!external});
  if(external&&proof.hash!==imported.dataset.digest)throw Error("Unexpected imported replay.");
  return {data,runs:proof.runs,proof,external};
}

export async function mountSimulation(startRead,query,{read,offline,model,scan,endPreview}){
  const hosted=!!document.querySelector("meta[name=hosted-replay]")||!!document.getElementById("portable");
  const home=offline?"#view=simulation":hosted?"/":"/anatomy";
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  const narrow=matchMedia("(max-width: 840px)");
  const pending=loadProof(startRead,read,offline);
  const anatomy=model||import("./simulation-scene.js");
  const mark=document.querySelector(".brand img")?.src||"/app-icon.png";
  const root=document.createElement("div");
  root.className="sm-app";root.id="sm-app";
  root.innerHTML=shell({offline,hosted});
  document.body.classList.add("sm-page");
  document.title="Simulation · ECG Replay Lab";
  for(const el of document.body.children)if(!["SCRIPT","STYLE","LINK"].includes(el.tagName))el.hidden=true;
  document.body.append(root);
  if(scan)$("loading").prepend(scan);
  $("logo").src=mark;
  if($("sources")){
    for(const [name,path,file] of [
      ["Heart","heart-credits","HEART-CREDITS.txt"],["Lungs","lung-credits","LUNG-CREDITS.txt"],
      ["Brain","brain-credits","BRAIN-CREDITS.txt"],["Three.js","THREE-LICENSE.txt","THREE-LICENSE.txt"]
    ]){
      const a=document.createElement("a");
      a.textContent=name;a.target="_blank";a.rel="noopener";
      // The portable loader has already assigned these links local blob URLs.
      const href=offline?document.querySelector('[data-credit="'+file+'"]')?.href:"/"+path;
      if(href){a.href=href;$("sources").append(a);}
    }
  }
  $("home").href=home;
  if(offline)$("home").onclick=e=>{if(location.hash===home){e.preventDefault();location.reload();}};
  const cameraButtons=[...root.querySelectorAll("[data-cam]")];
  const slots=channels.map((_,k)=>root.querySelector('[data-channel="'+k+'"]'));
  const values=slots.map((_,k)=>$("value-"+k));
  const pins=[1,2,3].map(k=>[k,$("pin-"+k)]);
  const trialLink=query.get("panel")==="trial";
  const state=initialState(trialLink&&!query.has("ms")?new URLSearchParams({mode:"faults"}):query,reduced.matches);
  let runs,data,proof,scene,plots,ready=false,external=false;
  let frame=0,last=0,position=state.ms,stop=null,wasPlaying=false;
  const debug=mountDebugger(root,reduced);
  $("messages").onclick=()=>{seek(state.ms);debug(runs[state.mode],state.ms);};
  let trace=trialLink||query.get("panel")==="trace",expanded=false,saved=null,tour=-1;
  let clear,queued=["quick","play"].includes(query.get("tour")),requestedFault=false,rendererState="loading";
  const current=()=>runs[state.mode].rows[state.ms/step];
  const drawFlow=flowPlot($("flow"));

  function notice(message){
    clearTimeout(clear);set("notice",message);
    clear=setTimeout(()=>set("notice",""),3100);
  }
  function menu(open){
    $("tools").setAttribute("aria-expanded",String(open));$("menu").hidden=!open;
  }
  $("tools").onclick=()=>menu($("menu").hidden);
  document.addEventListener("click",e=>{
    if(!$("menu").hidden&&!e.target.closest("#sm-menu,#sm-tools"))menu(false);
  });
  $("menu").addEventListener("focusout",e=>{
    if(e.relatedTarget&&!e.currentTarget.contains(e.relatedTarget)&&e.relatedTarget!==$("tools"))menu(false);
  });

  const delivery=$("delivery");
  let liveAttempt=0,openDelivery;
  async function liveTest(args=null){
    if(!ready){notice("Wait for recording verification to finish.");return;}
    setAuto(false);menu(false);seek(state.ms);
    if(openDelivery){openDelivery(args);return;}
    const request=++liveAttempt;
    delivery.innerHTML='<div class="dv-pending"><b id="dv-title">Checking the QNX timing examples…</b><button>Close</button></div>';
    delivery.querySelector("button").onclick=()=>delivery.close();
    delivery.showModal();
    try{
      const {prepareDelivery}=await import("./delivery-view.js");
      const mount=await prepareDelivery(read);
      if(!delivery.open||request!==liveAttempt)return;
      openDelivery=mount(delivery,{template:$("offline")?offlineCopy:null});
      openDelivery(args);
    }catch{
      if(request!==liveAttempt)return;
      openDelivery=null;
      if(delivery.open)delivery.querySelector("#dv-title").textContent="Timing check unavailable. Open an unmodified copy of the viewer.";
    }
  }
  $("live").onclick=()=>liveTest();
  $("check").onclick=()=>liveTest(new URLSearchParams({case:"limit"}));
  for(const key of ["compare-entry","file-entry","check-entry","check-menu"])$(key).onclick=e=>{
    if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
    e.preventDefault();
    liveTest(new URLSearchParams(e.currentTarget.getAttribute("href").slice(1)));
  };
  const trialDialog=$("trial");
  let openTest,returnTest,attempt=0;
  async function testFix(params){
    if(!ready){notice("Wait for recording verification to finish.");return;}
    setAuto(false);menu(false);seek(state.ms);
    if(openTest){openTest(params);return;}
    const currentAttempt=++attempt;
    trialDialog.innerHTML=`<div class="wt-pending">
      <p id="wt-title" role="status">Checking 4,200 display ticks against QNX…</p>
      <button type="button">Close</button></div>`;
    trialDialog.querySelector("button").onclick=()=>trialDialog.close();
    trialDialog.showModal();
    try{
      const {prepareTrial}=await import("./simulation-trial.js");
      const create=await prepareTrial(read,proof);
      if(!trialDialog.open||currentAttempt!==attempt)return;
      openTest=create(trialDialog,{home,offline,external,reduced,template:$("offline")?offlineCopy:null,view({ms,mode,link}){
        if(tour>=0)exitTour();
        returnTest={ms,mode,link};
        Object.assign(state,{camera:"wrist",slot:6,mode,detail:false,playing:false,ms});
        setExpand(false);showPanel(true);seek(ms);
        $("fix").focus({preventScroll:true});
        alignProof();
      }});
      openTest(params);
    }catch{
      if(currentAttempt!==attempt)return;
      openTest=null;
      if(trialDialog.open)trialDialog.querySelector("#wt-title").textContent="Wrist test unavailable. Reload to verify the original QNX files.";
    }
  }
  $("fix").onclick=()=>{
    if(returnTest?.ms===state.ms&&returnTest.mode===state.mode)return testFix(returnTest.link);
    testFix(state.ms===binding.start&&state.mode==="faults"?null:simulationParams(state));
  };
  $("rule-entry").onclick=e=>{
    if(e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||!ready)return;
    e.preventDefault();$("tools").focus();testFix();
  };

  function showStatus(value){
    rendererState=value;
    const error=value==="error",loading=value==="loading"||!ready;
    if(root.dataset.ready==="error")return;
    $("loading").hidden=!(loading||error);
    if(!loading)endPreview?.();
    set("loading-text",!ready?"Checking the QNX recording…":error?"3D view unavailable. The signal checks still work.":"Loading reference anatomy…");
    set("render",value==="simplified"?"Simplified view":value==="fallback"?"Software view":"");
    root.dataset.render=value;
  }
  function pointTo(el,block="nearest"){
    if(narrow.matches){
      const rect=el.getBoundingClientRect();
      if(rect.top<0||rect.bottom>innerHeight)el.scrollIntoView({behavior:reduced.matches?"instant":"smooth",block});
    }
  }
  function alignProof(animate=true){
    if(tour<0&&narrow.matches)root.querySelector(".sm-monitor").scrollIntoView({
      behavior:animate&&!reduced.matches?"smooth":"instant",block:"end"
    });
  }
  function showPanel(value,bring=false){
    trace=value;
    $("proof").hidden=!trace;$("rows").hidden=trace;
    flag($("signals"),!trace);flag($("trace"),trace);
    plots?.show(!trace);
    control();if(ready)paint();
    if(bring)pointTo(root.querySelector(".sm-monitor"));
  }
  function setExpand(value){
    expanded=value;root.classList.toggle("sm-expanded",value);
    $("expand").innerHTML=icon(value?"unfit":"fit");label($("expand"),value?"Restore monitor":"Expand model");
    flag($("expand"),value);
    if(value)pointTo(root.querySelector(".sm-image"),"start");
  }
  function control(){
    const playing=state.playing;
    root.dataset.playing=String(playing);
    $("toggle").innerHTML=icon(playing?"pause":"play");
    label($("toggle"),playing?"Pause replay":"Play replay");
    $("speed").value=String(state.rate).replace(/^0\./,".");
    $("speed").disabled=!ready||stop!==null;
    $("fault").title=stop!==null?"Pause on the wrong wrist ID":state.mode==="faults"?"Restore clean signals at this time":"Catch the wrong wrist ID at 6.720 s";
    put($("fault").querySelector("span"),stop!==null?"Skip to fault":state.mode==="faults"?"Clean run":"Replay fault");
    put($("evidence").firstChild,trace?"Signals ":"QNX trace ");
    for(const el of cameraButtons)flag(el,el.dataset.cam===(state.camera==="valve"?"chest":state.camera));
    for(const [k,el] of slots.entries())flag(el,k===state.slot);
    const view=views[state.camera];
    $("depth").hidden=!(state.detail&&state.camera==="brain");
    $("cut").value=String(state.cut);set("offset",state.cut+" mm");
    $("flux").hidden=!["valve","vessel"].includes(state.camera);
    $("valve").hidden=!(state.camera==="chest"&&state.detail||!$("flux").hidden);
    set("valve",state.camera==="valve"?"Heart close-up":"Aortic valve");
    $("detail").hidden=!view.extra;
    if(view.extra){
      flag($("detail"),state.detail);
      put($("detail").querySelector("span"),state.detail?
        ({chest:"Heart & lungs",wrist:"Wristband",brain:"Whole brain",vessel:"Inside vessel"})[state.camera]:view.extra);
    }
    root.dataset.camera=state.camera;
    root.dataset.detail=String(state.detail);
    root.dataset.mode=state.mode;
    root.dataset.panel=trace?"trace":"signals";
    $("drag").hidden=!$("flux").hidden||!$("depth").hidden;
  }
  function drawCaption(row,pose,issue){
    const {camera:k,detail:d,slot}=state;
    const beat=Math.floor(row.ms/840)+1;
    const pressure="Beat "+beat+" / 10";
    const torso=slot===2||slot===3;
    const o=row.o;
    const top={
      chest:[d?"Heart close-up":torso?channelNames[slot]:views.chest.title,pressure,
        d?"The reference ventricle contracts with each recorded beat.":torso?
        "The two volume changes share a 20 ms breath sample.":"A QNX monitor checked 7 synthetic signals. Pick a waveform to see its source."],
      wrist:[d?"Inside the wrist":"Wrist sensor",row.seen[4]?"ID #"+row.seen[4].seq:"No packet",
        slot===6?"The band shows the wrist packet ID. SpO₂ uses it to find the matching sample.":"Wrist pressure copies the aorta with a 48 ms test delay."],
      brain:[d?"Brain cross-section":"Brain",pressure,"Brain and aorta use the same beat phase, sampled every 4 ms."],
      valve:["Aortic valve",pose?pose.heart.aortic_open?"Valve open":"Valve closed":pressure,
        "The leaflet animation follows the valve state in the recorded beat."],
      vessel:[d?"Vessel cutaway":"Inside a vessel",pressure,
        "Illustrative cell motion follows the recorded aortic flow."],
      ankle:["Ankle sensor",row.seen[5]?"ID #"+row.seen[5].seq:"No packet",
        "The ankle copies aortic pressure with a 112 ms test delay."],
      figure:["Full body","7 signals","Choose any signal to move to its source."]
    }[k];
    if(placedFault(row)){
      top[0]="Right value, wrong beat";top[1]=o.pct+"% held";
      top[2]="SpO₂ points to wrist #"+o.wristId+". This packet needs #"+row.ref.wristId+".";
    }else if(stop!==null){
      top[0]="Watching the wrist";top[2]="Follow the wrist ID. Replay will stop at "+sec(stop)+".";
    }else if(issue){
      top[0]=issue.title;top[1]="Held";top[2]=issue.detail;
    }
    set("title",top[0]);set("readout",top[1]);set("hint",top[2]);
  }
  function placedFault(row){return row.results[4]===BINDING;}
  const tags=$("tags");
  tags.innerHTML="<div><span></span><b></b></div><div><span></span><b></b></div>";
  function drawProof(run,row,issue){
    const slot=issue&&!blocked(row.results[linkOf[state.slot]])?issue.slot:state.slot;
    const info=describe(run.rows,row,slot);
    set("finding",info.title);set("explain",info.text);
    set("trace-time",sec(row.ms)+" model");
    for(const [i,text] of [info.one,info.x,info.two,info.y].entries())
      put(tags.children[i>>1].children[i%2],text);
    const rows=traceRows(run,row);
    for(const [i,ipc] of rows.entries()){
      const cells=$("ipc-"+i).children;
      for(const [j,field] of ["send","receive","reply"].entries())put(cells[j+1],"L"+ipc[field]);
      put(cells[4],ipc.us+" µs");
    }
    set("pids","Server PID "+run.server+" · Optical at "+sec(rows[1].ms)+" model time");
    $("inspect").href=(offline?"#":"/organ-lab?")+inspectionParams({...state,slot});
    set("compare",state.mode==="faults"?"Compare clean":"Compare faults");
    $("case").value=issue?.id&&issue.id!=="upstream"?issue.id:"";
  }

  function paint(){
    if(!ready)return;
    const row=current(),issue=incident(row),checks=summary(row);
    root.dataset.ms=String(row.ms);
    root.dataset.fault=issue?.id||"";
    const pose=scene?.update(data,row,state);
    drawCaption(row,pose,issue);
    if(!$("flux").hidden&&pose){
      set("rate",pose.heart.aortic_ml_s.toFixed(1)+" mL/s");drawFlow(pose);
    }
    const time=sec(row.ms);
    set("time",time);
    $("timebar").value=String(row.ms);
    $("timebar").setAttribute("aria-valuetext",time+" model time");
    $("timebar").style.setProperty("--progress",100*row.ms/endMs+"%");
    $("prev").disabled=row.ms===0;$("next").disabled=row.ms===endMs;
    set("links",checks.missing?"Waiting for history":checks.valid+"/5 linked");
    set("profile",(external?"Imported · ":"")+(state.mode==="faults"?"Fault run":"Clean run"));
    set("context",checks.packets+"/7 packets valid · "+(checks.missing?"Filling delay history":issue?
      checks.failed+" failed link"+(checks.failed===1?"":"s"):"Send → Receive → Reply"));
    for(let k=0;k<slots.length;k++){
      put(values[k],reading(row,k));
      slots[k].classList.toggle("sm-held",blocked(row.results[linkOf[k]]));
    }
    if(trace)drawProof(runs[state.mode],row,issue);
    else{
      const {start,end}=stripWindow(row.ms);
      set("strip",(start/1000).toFixed(2)+" – "+(end/1000).toFixed(2)+" s");
      plots.draw(state.mode,row.ms);
    }
  }

  function cancel(){
    cancelAnimationFrame(frame);frame=0;last=0;wasPlaying=false;
  }
  function tick(now){
    frame=0;
    if(!state.playing||document.hidden)return;
    const elapsed=last?Math.min(150,now-last):0;last=now;
    const next=advance(position,elapsed,stop===null?state.rate:.25,stop);
    position=next.position;
    if(next.done){jump(binding);return;}
    if(next.ms!==state.ms){state.ms=next.ms;paint();}
    frame=requestAnimationFrame(tick);
  }
  function sync(){
    cancel();control();paint();
    if(!state.playing||!ready)return;
    if(document.hidden){wasPlaying=true;return;}
    frame=requestAnimationFrame(tick);
  }
  function choose(camera,slot=views[camera].slots[0],detail=false){
    Object.assign(state,{camera,slot,detail});control();paint();
  }
  function seek(ms){
    stop=null;state.playing=false;
    position=state.ms=clampMs(ms);sync();
  }
  function toggle(){
    state.playing=!state.playing;sync();
  }
  function jump(event){
    if(!ready){requestedFault=true;return;}
    stop=null;
    Object.assign(state,{mode:"faults",playing:false,slot:event.slot,camera:cameras[event.slot],detail:false,ms:event.start});
    position=state.ms;
    setExpand(false);showPanel(true);sync();
    alignProof();
  }
  function replay(){
    if(!ready){
      requestedFault=true;queued=false;notice("Verifying the recording before replay…");return;
    }
    if(stop!==null){jump(binding);return;}
    if(state.mode==="faults"){
      stop=null;state.mode="clean";state.playing=false;showPanel(false);sync();
      notice("Clean run at "+sec(state.ms));return;
    }
    if(reduced.matches){jump(binding);return;}
    stop=binding.start;position=stop-504;
    Object.assign(state,{mode:"faults",playing:true,camera:"wrist",detail:false,slot:6,ms:position});
    setExpand(false);showPanel(false);sync();
    pointTo(root.querySelector(".sm-image"));
  }

  // Automatic steps use visible reading time, independent of the model clock.
  // Any manual input hands control back. Leave the final evidence on screen.
  let auto=false,autoFrame=0,autoLast=0,elapsed=0;
  const autoButton=$("auto");
  function setAuto(active){
    cancelAnimationFrame(autoFrame);
    auto=active;autoLast=0;
    flag(autoButton,auto);
    autoButton.innerHTML=icon(auto?"pause":"play")+"<span>"+(auto?"Pause":"Auto-play")+"</span>";
    autoButton.title=auto?"Pause the tour":"Play the tour automatically";
    if(auto)autoFrame=requestAnimationFrame(autoStep);
  }
  function demonstrate(progress){
    if(reduced.matches||rendererState==="error"||state.camera!==guide[tour][3])return;
    // Keep the highlighted instructions in view as the actual controls move.
    if((tour===0||tour===1)&&!state.detail&&progress>=.5){
      choose(state.camera,state.slot,true);
      set("guide-text",tour===0?
        "Watch the ventricle contract. Blood leaves through the aortic valve on each beat.":
        "The cutaway shows the same cells from the side. Their motion follows the recorded flow curve.");
    }else if(tour===2&&state.detail&&rendererState==="ready"){
      // Discrete millimetre sections also work when the replay is paused.
      const f=Math.min(1,Math.max(0,(progress-.16)/.76));
      const cut=Math.round(3-24*Math.sin(Math.PI*f)**2);
      if(cut!==state.cut)moveSlice(cut);
    }
  }
  function autoStep(now){
    if(!auto)return;
    const visible=!document.hidden&&rendererState!=="loading";
    if(visible&&autoLast)elapsed+=Math.min(now-autoLast,200);
    autoLast=visible?now:0;
    const progress=elapsed/7000;
    autoButton.style.setProperty("--read",Math.min(progress,1));
    if(visible)demonstrate(progress);
    if(progress>=1)guideStep(tour+1);
    if(auto)autoFrame=requestAnimationFrame(autoStep);
  }
  function interrupt(e){
    if(auto&&!autoButton.contains(e.target))setAuto(false);
  }
  root.addEventListener("pointerdown",interrupt,true);
  root.addEventListener("click",interrupt,true);
  document.addEventListener("keydown",e=>{
    if(auto&&(!autoButton.contains(e.target)||![" ","Enter"].includes(e.key)))setAuto(false);
  });
  root.addEventListener("wheel",interrupt,{passive:true});
  autoButton.onclick=()=>setAuto(!auto);

  function guideStep(index){
    if(root.dataset.ready==="error")return;
    if(!ready){queued=true;requestedFault=false;notice("Opening tour when the recording is verified…");return;}
    if(index>=guide.length){exitTour();return;}
    if(index<2)scene?.preloadSection();
    if(!saved)saved={state:{...state},trace,expanded,stop,position,pose:scene?.save()};
    tour=index;stop=null;menu(false);
    elapsed=0;autoLast=0;autoButton.style.setProperty("--read",0);
    autoButton.hidden=index===guide.length-1;
    if(autoButton.hidden)setAuto(false);
    setExpand(false);
    const [title,text,target,camera]=guide[index];
    root.dataset.teach=target;root.dataset.step=String(index+1);
    $("guide").hidden=false;$("tour").setAttribute("aria-expanded","true");
    put($("tour").querySelector("span"),"End tour");$("tour").title="End tour (Escape)";
    $("guide-back").disabled=index===0;
    set("guide-n",(index+1)+" / "+guide.length);
    set("guide-title",title);set("guide-text",text);
    set("guide-next",index===guide.length-1?"Finish":"Next");
    Object.assign(state,{ms:index>=3?binding.start:[1976,1880,2352][index],
      playing:!reduced.matches&&index<3,camera,slot:views[camera].slots[0],detail:index===2,cut:3,
      mode:index>=3?"faults":"clean",rate:index===1?.25:.5});
    position=state.ms;
    showPanel(index===4);sync();
    if(!auto)$("guide-next").focus({preventScroll:true});
    root.scrollIntoView({block:"start"});
  }
  function exitTour(){
    if(!saved)return;
    setAuto(false);
    Object.assign(state,saved.state);
    position=saved.position;stop=saved.stop;
    $("guide").hidden=true;$("tour").setAttribute("aria-expanded","false");
    put($("tour").querySelector("span"),"Take a tour");$("tour").title="Take a tour (?)";
    delete root.dataset.teach;delete root.dataset.step;
    tour=-1;
    setExpand(saved.expanded);showPanel(saved.trace);
    scene?.restore(saved.pose);saved=null;sync();$("tour").focus({preventScroll:true});
    if(narrow.matches)root.scrollIntoView({block:"start"});
  }
  $("tour").onclick=()=>tour>=0?exitTour():guideStep(0);
  $("guide-next").onclick=()=>guideStep(tour+1);
  $("guide-back").onclick=()=>guideStep(Math.max(0,tour-1));
  $("exit").onclick=exitTour;
  $("signals").onclick=()=>showPanel(false);
  $("trace").onclick=()=>{
    if(tour===3){guideStep(4);return;}
    seek(state.ms);showPanel(true);
  };
  $("evidence").onclick=()=>{
    if(tour===3&&!trace){guideStep(4);return;}
    if(expanded)setExpand(false);
    if(!trace)seek(state.ms);
    showPanel(!trace,true);control();
  };
  $("compare").onclick=()=>{
    const row=current(),issue=incident(row);
    if(issue&&!blocked(row.results[linkOf[state.slot]]))choose(cameras[issue.slot],issue.slot);
    state.mode=state.mode==="faults"?"clean":"faults";seek(state.ms);
  };
  $("case").onchange=e=>{
    const event=events.find(item=>item.id===e.target.value);
    if(event)jump(event);
  };
  $("fault").onclick=replay;
  $("toggle").onclick=toggle;
  $("prev").onclick=()=>seek(state.ms-step);
  $("next").onclick=()=>seek(state.ms+step);
  $("speed").onchange=e=>{state.rate=Number(e.target.value);sync();};
  $("timebar").oninput=e=>seek(Number(e.target.value));
  $("timebar").onpointerdown=()=>seek(state.ms);
  $("reset").onclick=()=>scene?.reset();
  function moveSlice(value){
    state.cut=value;$("cut").value=String(value);set("offset",value+" mm");paint();
  }
  $("cut").oninput=e=>moveSlice(Number(e.target.value));
  $("valve").onclick=()=>state.camera==="valve"?choose("chest",1,true):choose("valve");
  $("expand").onclick=()=>setExpand(!expanded);
  $("detail").onclick=()=>choose(state.camera,state.slot,!state.detail);
  for(const button of cameraButtons)button.onclick=()=>{
    stop=null;choose(button.dataset.cam);sync();
  };
  for(const [k,el] of slots.entries()){
    set("type-"+k,type[k]);
    el.title="Show "+channelNames[k]+" on the model";
    el.onclick=()=>{
      stop=null;choose(cameras[k],k);sync();
      if(!saved)pointTo(root.querySelector(".sm-image"),"start");
    };
  }
  for(const [k,el] of pins)el.onclick=()=>choose("chest",k,k===1);
  async function offlineCopy(link){
    const digest=document.querySelector("meta[name=simulation-pack]")?.content||document.getElementById("portable")?.dataset.sha256;
    const response=await fetch("/downloads/organ-replay",{redirect:"error",cache:"no-store"});
    if(!response.ok)throw Error("Unavailable viewer.");
    const template=await response.text(),slot='data-offline-start=""';
    if(await sha256(template)!==digest||template.split(slot).length!==2)throw Error("Unexpected viewer.");
    return template.replace(slot,'data-offline-start="'+encodeURIComponent(link.toString())+'"');
  }
  if($("offline"))$("offline").onclick=async()=>{
    if(!ready){notice("Wait for verification to finish.");return;}
    menu(false);seek(state.ms);
    const button=$("offline"),link=simulationParams(state);
    if(trace)link.set("panel","trace");
    button.disabled=true;notice("Checking the offline viewer…");
    try{
      const html=await offlineCopy(link);
      const a=document.createElement("a");
      a.href=URL.createObjectURL(new Blob([html],{type:"text/html;charset=utf-8"}));
      a.download="ECG-Replay-"+link.get("camera")+"-"+link.get("ms")+"ms.html";
      root.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
      notice("Offline replay verified. Open the saved HTML in a browser.");
    }catch{notice("Offline viewer unavailable. Reload the site and try again.");}
    finally{button.disabled=false;}
  };
  $("copy").onclick=async()=>{
    seek(state.ms);
    const link=simulationParams(state);
    if(trace)link.set("panel","trace");
    const url=offline?new URL("https://ecg-replay-lab.pages.dev/"):new URL(home,location.origin);
    url.search=link;
    try{
      await navigator.clipboard.writeText(url.href);
      notice("Link copied · "+sec(state.ms));
    }catch{window.prompt("Copy this replay link",url.href);}
  };
  document.addEventListener("keydown",e=>{
    if(e.ctrlKey||e.metaKey||e.altKey||e.defaultPrevented||$("ipc").open||trialDialog.open||delivery.open)return;
    if(e.key==="Escape"){
      if(!$("menu").hidden){menu(false);$("tools").focus();}
      else if(tour>=0)exitTour();
      else if(expanded)setExpand(false);
      else if(trace){showPanel(false);control();$("signals").focus();}
      return;
    }
    if(e.target.closest("input,select,textarea,[contenteditable]"))return;
    if(e.key==="?"){e.preventDefault();$("tour").click();}
    else if(tour>=0&&["ArrowLeft","ArrowRight"].includes(e.key)){
      e.preventDefault();guideStep(Math.max(0,tour+(e.key==="ArrowLeft"?-1:1)));
    }else if(e.code==="Space"&&!e.target.closest("button,a")&&ready){
      e.preventDefault();toggle();
    }
  });
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden){
      autoLast=0;
      const resume=state.playing;cancel();wasPlaying=resume;
    }else if(wasPlaying)sync();
  });
  reduced.addEventListener("change",()=>{if(reduced.matches){setAuto(false);seek(state.ms);}});

  const inputs=[...root.querySelectorAll(".sm-main :is(button,select,input)")].filter(el=>el!==$("fault"));
  for(const el of inputs)el.disabled=true;
  control();
  const setup=anatomy.then(({mountAnatomy})=>{
    scene=mountAnatomy($("scene"),$("vessel"),pins,showStatus);
    if(tour>=0&&tour<2)scene.preloadSection();
    if(ready)paint();
  }).catch(()=>{scene=null;showStatus("error");});
  try{
    ({data,runs,proof,external}=await pending);
    plots=monitorPlots(slots.map((_,k)=>$("plot-"+k)),runs,colors);
  }catch{
    root.dataset.ready="error";root.dataset.render="error";
    endPreview?.();$("loading").hidden=false;set("loading-text","Could not verify the QNX recordings. Reload the original files.");
    set("profile","Verification failed");set("title","Replay unavailable");set("hint","No values released.");
    $("fault").disabled=true;$("tour").disabled=true;return;
  }
  for(const el of inputs)el.disabled=false;
  if(external){
    $("copy").hidden=true;
    root.querySelector(".sm-proof-head span").textContent="Imported QNX capture";
  }
  ready=true;root.dataset.ready="true";showStatus(rendererState);
  if(queued||requestedFault){clearTimeout(clear);set("notice","");}
  if(queued){
    guideStep(0);
    if(query.get("tour")==="play"&&!reduced.matches)setAuto(true);
  }
  else if(requestedFault)replay();
  else {
    showPanel(trace);sync();
    if(trace)alignProof(false);
    if(trialLink)testFix(query);
    if(query.get("panel")==="delivery")liveTest(query);
  }
  await setup;
}
