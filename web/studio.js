import {casePanel,bindCaseReturn,loadMapUrl,readLoadLink} from "./studio-load-link.js";
import {loadStudio, selectStudio, archiveLoad, studioSourceName, selectLiveStudio, repositionStudio, sampleStudio, tourFrame, TOUR_CHAPTERS, TOUR_DURATION_MS} from "./studio-data.js";
import {createStudioScene} from "./studio-scene.js";
import {createBrainSection} from "./circulation-section.js";
import {createStudioPlot, circulationLanes} from "./studio-plots.js";
import {createReceiptInspector} from "./studio-trace.js";
import {bindStudioEeg} from "./studio-eeg.js";
import {compareStudioPair} from "./studio-pair-data.js";
import {createPairPanel} from "./studio-pair-view.js";
import {openPairPoint,savePairPoint} from "./studio-pair-point.js";
import {DEFAULT_BREAKPOINT_RULE,validateBreakpointRule,scanBreakpoints} from "./studio-breakpoint-data.js";
import {createBreakpointView} from "./studio-breakpoint-view.js";
import {makeBreakpointReport,openBreakpointReport} from "./studio-breakpoint-report.js";
import {createTriggerScope} from "./studio-trigger-scope.js";
import {makeTriggerScope,triggerScopeCsv,nearestEvent} from "./studio-trigger-scope-data.js";
import {createNativeBreakpointPanel} from "./studio-native-breakpoint.js";
import {nativeCheckFile,openNativeCheck} from "./studio-native-check.js";
import {acquireCirculation, arms, recordedStudy, rememberCirculation} from "./circulation-data.js";

const root=document.getElementById("studio"), el=s=>document.getElementById("studio-"+s);
const caseId=bindCaseReturn(el("return"),location.search),returnPanel=casePanel(location.search);
const views=["both","heart","brain","section"];
const titles=["Overview","Aortic ejection","Cerebral response","Coronal section"];
const memoKey="ecgReplayLab.studio.v1",workbenchKey="ecgReplayLab.circulation.v1";
const seen=new Set(), reduced=matchMedia("(prefers-reduced-motion: reduce)");
let data,view,liveStudy,slice,lastSample,selectedCamera="both",chapter=-1;
let animation=0,mode="paused",tourTime=0,canAcquire=false,busy=false;
const plot=createStudioPlot(el("waves"),index=>{if(view){interrupt();draw(sampleStudio(view,index*view.sampleMs));}});
const scene=createStudioScene(el("scene"),{onManualCamera:()=>{if(view)interrupt(false);}});
const eeg=bindStudioEeg(),inspectReceipt=createReceiptInspector(root,handoff);
const panelNames=["signals","pair","scope","eeg"],panelHashes={signals:"",pair:"#compare",scope:"#trigger-scope",eeg:"#eeg"};
const usesPair=()=>panelName==="pair" || panelName==="scope";
let panelName="signals",pair,pairKey,pairBeat,importTicket=0;
const pairPanel=createPairPanel(el("pair-panel"),{
  onSeek:index=>inspectTime(index*view.sampleMs),
  onPeak:()=>inspectTime(pair.beats[view.beat-1].peak.timeMs),
  onBeat:beat=>{
    interrupt(false);
    present(repositionStudio(data,view,view.complianceMilli,beat),pair.beats[beat-1].peak.timeMs);
  },
  onInspect:arm=>{pause();inspectReceipt(view,arm);},
  onSave:savePoint,onOpen:()=>el("point-file").click()
});

let rule=DEFAULT_BREAKPOINT_RULE,scan,scopeScan,scopeStudy;
const triggerScope=createTriggerScope(el("scope-panel"),{
  onEvent:selectHit,
  onSample(beat,timeMs){
    if(!view || busy)return;
    interrupt(false);goToModelTime(beat,timeMs);
  },
  onInspectRule:()=>breakpointUI.open(),
  onExport(){
    if(!scopeStudy || busy)return;
    download("qnx-trigger-scope-"+(view.run??"capture")+".csv",triggerScopeCsv(scopeStudy),"text/csv;charset=utf-8");
    status("Exported "+scopeStudy.events.length+" trigger-aligned sweeps.");
  }
});
const breakpointUI=createBreakpointView(root,{
  onRule(value){
    const checked=scanBreakpoints(pair,value);
    interrupt(false);rule=checked.rule;setScan(checked);updateBreakpointCursor();
  },
  onContinue:continueToHit,onSelect:selectHit,onStop:()=>pause(false),
  onSave:()=>saveEvidence("report"),onOpen:()=>el("breakpoint-file").click(),
  onScope:()=>{
    const entering=panelName!=="scope";
    showPanel("scope",true);
    if(entering)alignScopeToCursor(true);
    el("scope-tab").focus();
  }
});
let workerArchive;
function loadWorkerArchive(){
  workerArchive??=request("/api/breakpoint/archive").catch(error=>{workerArchive=null;throw error;});
  return workerArchive;
}
const nativePanel=createNativeBreakpointPanel(document.getElementById("bp-native"),{
  loadArchive:loadWorkerArchive,
  acquire:requestRule=>request("/api/breakpoint/run",requestRule),
  save:proof=>saveEvidence("native",proof),
  open:()=>el("native-file").click(),
  onEvidence:state=>triggerScope.setProof(state)
});
function setScan(value){
  scan=value;pairPanel.setBreakpoints(scan);
  updateMapLink();
  if(panelName==="scope")syncScope();
  nativePanel.setContext({pair,stepPct:view.study.heart.step_pct,scan});
}
function syncScope(){
  if(scopeScan===scan)return;
  scopeStudy=makeTriggerScope(pair,scan);
  triggerScope.setStudy(scopeStudy);scopeScan=scan;
}
function alignScopeToCursor(seek=false){
  if(!scan || !lastSample)return;
  const nearest=nearestEvent(scan.hits,view.beat,lastSample.timeMs);
  if(nearest<0)return;
  if(seek)selectHit(nearest);
  else triggerScope.selectEvent(nearest);
}
function nextHitIndex(){
  return scan.hits.findIndex(hit=>hit.beat>view.beat || (hit.beat===view.beat && hit.triggerMs>lastSample.timeMs));
}
function updateBreakpointCursor(){
  if(!usesPair() || !scan || !lastSample)return;
  if(panelName==="scope")triggerScope.setCursor(view.beat,lastSample.timeMs);
  const selectedIndex=scan.hits.findIndex(hit=>hit.beat===view.beat && hit.triggerMs===lastSample.timeMs);
  breakpointUI.render(scan,{beat:view.beat,timeMs:lastSample.timeMs,running:mode==="breakpoint",nextIndex:nextHitIndex(),selectedIndex});
}
function goToModelTime(beat,ms){
  if(view.beat!==beat)present(repositionStudio(data,view,view.complianceMilli,beat),ms);
  else if(ms!==lastSample.timeMs)draw(sampleStudio(view,ms));
}
function selectHit(index){
  const hit=scan?.hits[index];if(!hit || busy)return;
  interrupt(false);goToModelTime(hit.beat,hit.triggerMs);
  if(panelName==="scope")triggerScope.selectEvent(index);
  updateBreakpointCursor();
}
function continueToHit(){
  if(busy || !view || panelName!=="pair" || !scan)return;
  if(mode==="breakpoint"){pause(false);return;}
  const hit=scan.hits[nextHitIndex()];if(!hit)return;
  interrupt(false);mode="breakpoint";labels();
  updateBreakpointCursor();
  const speed=Number(el("speed").value),period=view.periodMs,start=performance.now();
  const origin=(view.beat-1)*period+lastSample.timeMs,stop=(hit.beat-1)*period+hit.triggerMs;
  function tick(now){
    if(mode!=="breakpoint")return;
    const at=origin+Math.max(0,now-start)*speed;
    if(at>=stop){
      goToModelTime(hit.beat,hit.triggerMs);pause(false);return;
    }
    const beat=Math.floor(at/period)+1;
    // Show only samples whose model time has elapsed, even if a host frame is late.
    const ms=Math.floor((at-(beat-1)*period)/view.sampleMs)*view.sampleMs;
    goToModelTime(beat,ms);animation=requestAnimationFrame(tick);
  }
  animation=requestAnimationFrame(tick);
}

function inspectTime(time){
  if(!view || busy)return;
  interrupt(false);draw(sampleStudio(view,time));
}
function syncPair(){
  if(!usesPair() || !view)return;
  if(!pairKey || arms.some(arm=>pairKey[arm]!==view.study[arm])){
    pair=compareStudioPair(view.study);pairKey=view.study;pairBeat=null;
    setScan(scanBreakpoints(pair,rule));
  }
  if(panelName==="scope")syncScope();
  if(panelName==="pair" && pairBeat!==view.beat){pairPanel.configure(pair,view.beat);pairBeat=view.beat;}
}
function showPanel(name,writeHash=false){
  if(!panelNames.includes(name))return;
  if(name!==panelName && mode==="breakpoint")pause(false);
  const enteringScope=name==="scope" && panelName!==name;
  panelName=name;root.dataset.panel=name;
  for(const id of panelNames){
    const active=id===name,tab=el(id+"-tab");
    el(id+"-panel").hidden=!active;tab.tabIndex=active?0:-1;tab.setAttribute("aria-selected",String(active));
  }
  el("model-arm").hidden=!usesPair();
  if(name==="eeg")eeg.open();else eeg.pause();
  if(usesPair() && view){
    syncPair();
    if(name==="pair")pairPanel.seek(lastSample.index);
    if(enteringScope)alignScopeToCursor();
    updateBreakpointCursor();
  }
  if(writeHash)history.replaceState(null,"",location.pathname+location.search+panelHashes[name]);
}
for(const [i,id] of panelNames.entries()){
  const tab=el(id+"-tab");tab.onclick=()=>showPanel(id,true);
  tab.onkeydown=event=>{
    const next={Home:0,End:panelNames.length-1,ArrowRight:(i+1)%panelNames.length,ArrowLeft:(i+panelNames.length-1)%panelNames.length}[event.key];
    if(next===undefined)return;
    event.preventDefault();showPanel(panelNames[next],true);el(panelNames[next]+"-tab").focus();
  };
}
function panelFromUrl(){
  return ["#breakpoints","#qnx-check"].includes(location.hash)?"pair":panelNames.find(id=>panelHashes[id]===location.hash);
}
function followPanelUrl(){
  showPanel(panelFromUrl() || "signals");
  if(location.hash==="#qnx-check" && view)breakpointUI.open();
}
window.addEventListener("hashchange",followPanelUrl);
function capturePosition(){
  return {timeMs:lastSample.timeMs,camera:selectedCamera,plane:Number(el("slice-offset").value)};
}
function download(name,content,type){
  const url=URL.createObjectURL(new Blob([content],{type})),link=document.createElement("a");
  link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function savePoint(){saveEvidence("point");}
function saveEvidence(kind,proof){
  if(!view || busy)return;
  interrupt(false);const report=kind!=="point",label=kind==="native"?"native breakpoint proof":report?"breakpoint report":"comparison point";
  try{
    let value=report?makeBreakpointReport(data,view,capturePosition(),rule):savePairPoint(data,view,capturePosition());
    if(kind==="native")value=nativeCheckFile(value,proof);
    const name="qnx-"+(kind==="native"?"native-breakpoint":report?"breakpoints":"pair")+"-"+(view.run??"capture")+"-beat-"+view.beat+"-"+lastSample.timeMs+"ms.json";
    download(name,JSON.stringify(value,null,2)+"\n","application/json");
    status("Saved the "+label+" and its "+(kind==="native"?"four":"three")+" QNX receipts.");
  }catch(error){status("Could not save the "+label+". "+error.message);}
}
function restorePoint(point){
  interrupt(false);
  if(point.run===null){liveStudy=point.study;rememberCirculation(liveStudy,seen);addLive();}
  present(point.view,point.timeMs);
  el("slice-offset").value=point.plane;el("slice-mm").textContent=point.plane+" mm";
  camera(point.camera,false,true);showPanel(panelName==="scope"?"scope":"pair",true);
  if(panelName==="scope")alignScopeToCursor();
}
async function openEvidence(input,kind){
  const file=input.files[0];input.value="";
  if(!file || busy || !data)return;
  const ticket=++importTicket,report=kind!=="point",label=kind==="native"?"native breakpoint proof":report?"breakpoint report":"comparison point";
  try{
    const limit=kind==="native"?1024:report?512:64;
    if(file.size>limit*1024)throw Error("Choose a saved file of "+limit+" KiB or less.");
    const text=await file.text();if(ticket!==importTicket || busy)return;
    const value=JSON.parse(text);
    let point,restored;
    if(report){
      restored=kind==="native"?await openNativeCheck(data,value,await loadWorkerArchive()):openBreakpointReport(data,value);
      if(ticket!==importTicket || busy)return;
      point=restored.point;rule=restored.result.rule;pairKey=null;
    }else point=openPairPoint(data,value);
    restorePoint(point);
    if(kind==="native")nativePanel.showVerified(restored.proof,restored.check);
    const action=kind==="native" && !restored.check.matched?"Opened divergent ":"Verified ";
    status(action+label+" · beat "+point.beat+" · "+point.timeMs+" ms.");
    if(report)breakpointUI.open(el("status").textContent);
  }catch(error){if(ticket===importTicket)status("Could not open the "+label+". "+error.message);}
}
el("point-file").onchange=event=>openEvidence(event.currentTarget,"point");
el("breakpoint-file").onchange=event=>openEvidence(event.currentTarget,"report");
el("native-file").onchange=event=>openEvidence(event.currentTarget,"native");
for(const button of el("model-arm").querySelectorAll("button"))button.onclick=()=>{
  if(view && !busy)change(view.run,button.dataset.arm==="low"?80:320,view.beat);
};

function status(message){el("status").textContent=message;breakpointUI.message(message);}
function setAvailability(){
  const disabled=!view || busy;
  el("pair-panel").inert=disabled;el("scope-panel").inert=disabled;el("model-arm").inert=disabled;
  nativePanel.setConnected(!disabled && canAcquire);
  el("run").disabled=disabled || !canAcquire;
  el("run").title=canAcquire?"Acquire three new transactions on the configured QNX guest.":"Connect a QNX guest for a new acquisition.";
  for(const id of ["profile","beat","time","speed","play","tour","low","high"])el(id).disabled=disabled;
  el("prev").disabled=disabled || view.beat===1;el("next").disabled=disabled || view.beat===13;
  for(const button of root.querySelectorAll("[data-chapter],button[data-view]"))button.disabled=disabled;
}
function labels(){
  root.dataset.playback=mode;
  el("play").textContent=mode==="beat"?"Pause":"Play beat";
  el("tour").textContent=mode==="tour"?"Pause tour":tourTime>0 && tourTime<TOUR_DURATION_MS?"Resume tour":"Play tour";
  el("play").setAttribute("aria-pressed",String(mode==="beat"));el("tour").setAttribute("aria-pressed",String(mode==="tour"));
}
function pause(stopCamera=true){
  cancelAnimationFrame(animation);animation=0;mode="paused";labels();
  if(stopCamera)scene.cancelCamera();
  updateBreakpointCursor();
}
function chapterNote(i){
  const m=view.landmarks;
  return [
    "Beat "+view.beat+" · "+view.heartBeat.phase+" · "+view.heartBeat.resistance_pct+"% resistance",
    "Valve opens at "+m.openMs+" ms · root pressure peaks at "+m.aoPeakMs+" ms",
    "Bed pressure peaks at "+m.bedPeakMs+" ms · signed offset from root peak "+(m.peakLagMs>0?"+":"")+m.peakLagMs+" ms",
    "Move the coronal plane to inspect the same anatomy in the 3D cut and the cross-section."
  ][i];
}
function markChapter(i){
  chapter=i;root.dataset.chapter=String(i);
  for(const button of el("chapters").querySelectorAll("button"))button.setAttribute("aria-pressed",String(Number(button.dataset.chapter)===i));
  el("chapter-title").textContent=i<0?"Manual replay":titles[i];
  el("chapter-note").textContent=chapterNote(i<0?0:i);
}
function interrupt(stopCamera=true){
  tourTime=0;pause(stopCamera);if(view)markChapter(-1);
}
function position(){
  return {beat:view.beat,time_ms:lastSample.timeMs,compliance_milli:view.complianceMilli};
}
function updateMapLink(){
  if(view && lastSample)el("load-map").href=loadMapUrl(view.study.heart.step_pct,view.beat,lastSample.timeMs,rule,caseId,returnPanel);
}
function draw(sample){
  lastSample=sample;const {index,timeMs,heart,brain}=sample;
  if (el("echo")) el("echo").href="/echo?"+new URLSearchParams({load:view.study.heart.step_pct,beat:view.beat,ms:timeMs});
  updateMapLink();
  root.dataset.timeMs=timeMs;el("time").value=timeMs;el("clock").textContent=timeMs+" ms";
  el("time").setAttribute("aria-valuetext",timeMs+" milliseconds into beat "+view.beat);
  el("outflow").textContent=heart.aortic_ml_s.toFixed(1);el("ao").textContent=heart.ao_mmhg.toFixed(2);
  el("bed").textContent=brain.bed_mmhg.toFixed(2);el("runoff").textContent=brain.runoff_ml_s.toFixed(2);
  if(panelName==="pair")pairPanel.seek(index);
  updateBreakpointCursor();
  plot.seek(index);scene.update({heart,brain,phase:timeMs/view.periodMs,beat:view.beat,period_ms:view.periodMs,
    events:view.heartBeat.events,heartBeat:view.heartBeat,brainBeat:view.brainBeat});
}
function camera(preset,animate=true,refocus=false){
  selectedCamera=preset;const cut=preset==="section",options={animate:animate && !reduced.matches,refocus};
  el("slice-wrap").hidden=!cut;
  if(cut){
    const offset=Number(el("slice-offset").value);
    slice ||=createBrainSection(el("slice"));slice.setPlane("coronal",offset);
    scene.setSection({axis:"coronal",offset},options);
  }else{
    scene.setSection(null,{...options,restore:false});scene.setView(preset,options);
  }
  for(const b of root.querySelectorAll("button[data-view]"))b.setAttribute("aria-pressed",String(b.dataset.view===preset));
}
function receipts(){
  const host=el("receipts");host.replaceChildren();
  const names={heart:"Cardiac solver",low:"Cerebral · 0.08",high:"Cerebral · 0.32"};
  for(const key of arms){
    const r=view.receipts[key],row=document.createElement("div");
    row.dataset.arm=key;row.dataset.selected=String(key===view.arm);
    for(const [tag,copy] of [["strong",names[key]],["span",(r.roundtrip_ns/1e6).toFixed(3)+" ms"],
      ["small","PID "+r.caller_pid+" → "+r.worker_pid]]){
      const item=document.createElement(tag);item.textContent=copy;row.append(item);
    }
    const button=document.createElement("button");button.className="inspect-call";button.type="button";
    button.setAttribute("aria-label","Inspect "+names[key]+" IPC receipt");button.title=button.getAttribute("aria-label");
    button.onclick=()=>{pause();inspectReceipt(view,key);};row.append(button);host.append(row);
  }
}
function choose(run,arm,beat,time){
  const next=run===null?selectLiveStudio(data,liveStudy,arm,beat):selectStudio(data,run,arm,beat);
  present(next,time);
}
function present(next,time){
  view=next;const {run,beat,complianceMilli:arm}=view;
  root.dataset.beat=beat;root.dataset.complianceMilli=arm;root.dataset.run=run??"live";
  el("profile").value=run??"live";el("beat").value=beat;
  el("source").textContent=archiveLoad(run)?studioSourceName(run):run===null?"Captured QNX study":"Recorded QNX study";
  el("low").setAttribute("aria-pressed",String(arm===80));el("high").setAttribute("aria-pressed",String(arm===320));
  el("time").max=view.periodMs;el("time").step=view.sampleMs;
  for(const button of el("model-arm").querySelectorAll("button"))button.setAttribute("aria-pressed",String(button.dataset.arm===view.arm));
  syncPair();plot.configure(circulationLanes(view),view.periodMs+" ms");draw(sampleStudio(view,time));
  receipts();markChapter(-1);setAvailability();
}
function renderTour(elapsed,animate=true){
  const frame=tourFrame(view,elapsed);tourTime=frame.elapsedMs;
  if(frame.chapterIndex!==chapter || selectedCamera!==views[frame.chapterIndex]){
    camera(views[frame.chapterIndex],animate);markChapter(frame.chapterIndex);
  }
  if(lastSample.index!==frame.index)draw(frame);
  if(frame.finished)pause(false);
}
function tour(){
  if(mode==="tour"){pause();return;}
  pause(false);if(tourTime>=TOUR_DURATION_MS)tourTime=0;
  mode="tour";labels();
  const start=performance.now()-tourTime;
  const prior=chapter;renderTour(tourTime);
  if(chapter===prior)camera(views[chapter],true,true);
  function tick(now){
    renderTour(now-start);
    if(mode==="tour")animation=requestAnimationFrame(tick);
  }
  animation=requestAnimationFrame(tick);
}
function playBeat(){
  if(mode==="beat"){pause();return;}
  interrupt();mode="beat";labels();
  const speed=Number(el("speed").value),origin=performance.now()-lastSample.timeMs/speed;
  function tick(now){
    const next=sampleStudio(view,(now-origin)*speed%view.periodMs);
    if(next.index!==lastSample.index)draw(next);
    animation=requestAnimationFrame(tick);
  }
  animation=requestAnimationFrame(tick);
}
function change(run,arm,beat){
  const time=lastSample.timeMs;interrupt(false);
  if(run===view.run)present(repositionStudio(data,view,arm,beat),time);else choose(run,arm,beat,time);
}
function compact(){
  return {step:view.study.heart.step_pct,mode:view.study.heart.mode,receipts:view.receipts,position:position(),opened:true};
}
function save(){
  if(!view)return;
  try{sessionStorage.setItem(memoKey,JSON.stringify({run:view.run,pos:position(),camera:selectedCamera,
    plane:Number(el("slice-offset").value),speed:el("speed").value,breakpointRule:rule,live:view.run===null?compact():null}));}catch{}
}
function handoff(arm=view?.arm){
  if(!view)return;
  try{
    let previous;try{previous=JSON.parse(sessionStorage.getItem(workbenchKey));}catch{}
    sessionStorage.setItem(workbenchKey,JSON.stringify({...compact(),reference:previous?.reference,studioArm:arm}));
  }catch{}
}
function addLive(){if(!el("profile").querySelector('option[value="live"]'))el("profile").add(new Option("Captured on QNX","live"));}
async function request(path,body){
  const options={cache:"no-store"};
  if(body)Object.assign(options,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const res=await fetch(path,options), value=await res.json().catch(()=>null);
  if(!res.ok || !value)throw Error(value?.error || "Service returned HTTP "+res.status+".");
  return value;
}
async function acquire(){
  if(!canAcquire || busy || !view)return;
  interrupt();importTicket++;busy=true;setAvailability();
  try{
    const step=view.study.heart.step_pct;
    const fresh=await acquireCirculation(data.archives,step,(arm,expected)=>{
      status(arm==="heart"?"1 / 3 · Acquiring cardiac model on QNX…":(arm==="low"?"2 / 3":"3 / 3")+" · Acquiring cerebral response on QNX…");
      return arm==="heart"?request("/api/loadstep/run",{step_pct:step}):
        request("/api/brain/run",{step_pct:step,compliance_milli:expected.compliance_milli});
    },seen,position);
    selectLiveStudio(data,fresh,view.complianceMilli,view.beat);
    liveStudy=fresh;addLive();choose(null,view.complianceMilli,view.beat,lastSample.timeMs);
    status("Three new QNX replies verified against the reference waveforms.");
  }catch(error){status("Acquisition stopped. "+error.message);}
  finally{busy=false;setAvailability();}
}
async function init(){
  setAvailability();
  Promise.all(["/api/loadstep/status","/api/brain/status"].map(path=>request(path))).then(s=>{
    canAcquire=s.every(item=>item.live_configured===true);setAvailability();
  }).catch(()=>{});
  try{
    data=await loadStudio();
    for(const [i,receipts] of data.analysis.profile.runs.entries()){
      const label="Run "+String(i+1).padStart(2,"0")+(i+1===data.defaultRun?" · peak IPC":"");
      el("profile").add(new Option(label,i+1));
      rememberCirculation(Object.fromEntries(arms.map(key=>[key,{mode:"live",receipt:receipts[key]}])),seen);
    }
    for(let i=1;i<=13;i++)el("beat").add(new Option(String(i),i));
    for(const load of [75,145])el("profile").add(new Option("Source · "+load+"%","archive-"+load));
    let linked,linkError="";
    try{linked=readLoadLink(location.search);}catch(error){linkError=error.message;}
    let restored=false;
    try{
      const memo=JSON.parse(sessionStorage.getItem(memoKey));
      if(memo && !linked){
        if(memo.run===null && memo.live){
          const ref=recordedStudy(data.archives,memo.live.step,memo.pos);
          for(const key of arms)ref[key]={...ref[key],mode:"live",receipt:memo.live.receipts[key]};
          selectLiveStudio(data,ref,memo.pos.compliance_milli,memo.pos.beat);liveStudy=ref;rememberCirculation(ref,seen);addLive();
        }
        if(memo.breakpointRule){try{rule=validateBreakpointRule(memo.breakpointRule);}catch{rule=DEFAULT_BREAKPOINT_RULE;}}
        choose(memo.run,memo.pos.compliance_milli,memo.pos.beat,memo.pos.time_ms);
        el("slice-offset").value=Number(memo.plane) || 0;el("slice-mm").textContent=el("slice-offset").value+" mm";
        if(["0.25","0.5","1"].includes(memo.speed))el("speed").value=memo.speed;
        camera(views.includes(memo.camera)?memo.camera:"both",false);restored=true;
      }
    }catch{}
    if(linked){
      rule=linked.rule;choose("archive-"+linked.stepPct,320,linked.beat,linked.timeMs);
      camera(new URLSearchParams(location.search).get("from")==="echo"?"heart":"brain",false);restored=true;
    }else if(!restored){choose(data.defaultRun,data.defaultComplianceMilli,8,320);camera("both",false);}
    followPanelUrl();
    if(!restored && panelName==="scope")alignScopeToCursor(true);
    root.dataset.ready="true";status(linkError);labels();
  }catch(error){root.dataset.ready="error";status("Could not open the QNX study. "+error.message);}
}
el("play").onclick=playBeat;el("tour").onclick=tour;el("run").onclick=acquire;
el("time").oninput=()=>{interrupt();draw(sampleStudio(view,Number(el("time").value)));};
el("speed").onchange=()=>{
  if(mode==="beat"){pause(false);playBeat();}
  else if(mode==="breakpoint"){pause(false);continueToHit();}
};
el("beat").onchange=()=>change(view.run,view.complianceMilli,Number(el("beat").value));
el("prev").onclick=()=>change(view.run,view.complianceMilli,view.beat-1);el("next").onclick=()=>change(view.run,view.complianceMilli,view.beat+1);
el("low").onclick=()=>change(view.run,80,view.beat);el("high").onclick=()=>change(view.run,320,view.beat);
el("profile").onchange=()=>{
  const source=el("profile").value;
  change(archiveLoad(source)?source:source==="live"?null:Number(source),view.complianceMilli,view.beat);
};
for(const b of root.querySelectorAll("button[data-view]"))b.onclick=()=>{interrupt();camera(b.dataset.view);};
for(const b of el("chapters").querySelectorAll("button"))b.onclick=()=>{
  pause();const i=Number(b.dataset.chapter);renderTour(TOUR_CHAPTERS[i].startMs);labels();
};
el("slice-offset").oninput=()=>{
  interrupt(false);el("slice-mm").textContent=el("slice-offset").value+" mm";camera("section",false);
};
el("workbench").href="/circulation#qnx-timeline";el("workbench").onclick=()=>handoff();
const full=el("full");
full.hidden=!document.fullscreenEnabled;full.onclick=async()=>{
  try{if(document.fullscreenElement)await document.exitFullscreen();else await root.requestFullscreen();}
  catch(error){status(error.message);}
};
document.addEventListener("fullscreenchange",()=>{
  const active=!!document.fullscreenElement;full.setAttribute("aria-pressed",String(active));
  const label=active?"Exit full screen":"Full screen";full.setAttribute("aria-label",label);full.title=label;full.querySelector(".screen-word").textContent=label;
});
document.addEventListener("visibilitychange",()=>{if(document.hidden){pause();save();}});
window.addEventListener("pagehide",()=>{pause();save();});
init();
