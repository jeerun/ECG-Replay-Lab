import {channels,sha256,checkObservations,decodeRecordings,example,makeCase,parsePosition,readFrame,verifyCase} from "./organ-data.js";
import {button,mountPanel,pressed} from "./organ-panel.js";
import {replayLocation} from "./organ-location.js";
import {requestSchema} from "./organ-compare-data.js";
import {buildComparison} from "./organ-compare.js";
import {traceInspector} from "./organ-inspector.js";
import {maxTraceBytes,sequenceSchema} from "./organ-trace.js";
import {pairExplorer} from "./organ-cache-view.js";
import {mapSchema} from "./organ-cache-map.js";
import {mountOrder} from "./organ-order-view.js";
import {orderSchema,screenSchema} from "./organ-order.js";
import {mountKeyLab} from "./organ-key-view.js";
import {keySchema} from "./organ-keylab.js";
import {cacheReducer} from "./organ-reducer.js";
import {guestSchema} from "./organ-cache-guest.js";
import {workerTest} from "./organ-routing.js";
import {oneBitTest} from "./organ-bit.js";
import {priorityTest} from "./organ-priority.js";
import {recoveryTest} from "./organ-recovery.js";
import {packageExperiment,unpackExperiment} from "./organ-experiment.js";
import {frameScanner} from "./organ-scan.js";
import {evidencePanel} from "./organ-proof.js";
import {cancelArrival} from "./organ-arrival.js";
import {anatomyTour} from "./organ-tour.js";

const $=id=>document.getElementById(id);
const narrow=matchMedia("(max-width:980px)"),reduced=matchMedia("(prefers-reduced-motion: reduce)");
const offline=document.documentElement.hasAttribute("data-offline-start");
const query=new URLSearchParams(offline?
  (location.hash.slice(1)||decodeURIComponent(document.documentElement.dataset.offlineStart)):location.search);
const panels={},tabs={};
if(offline)window.addEventListener("hashchange",()=>location.reload());
const circuitMode=query.get("view")==="circulation";
const start=parsePosition(query);
if(circuitMode)start.fault=null;
let circuit,traces,bits,recovery,priority,pairs,reducer,explorer,keylab,orders;
let data,state=start,playing=false,raf=0,active=start.fault||"heart",focus=null,wasTested=!!start.fault;
let pulseStart,breathStart,anchor,speed=Number($("speed").value),revision=0;
const inspect=evidencePanel(save,circuitMode);
const selected=()=>$("channel").value;
const ensureTab=()=>{
  const one=narrow.matches?active:focus;
  if(one && !narrow.matches)$("models").dataset.focus=one;
  else delete $("models").dataset.focus;
  for(const key of Object.keys(panels)){
    panels[key].show(!one||one===key,!!focus);
    pressed(tabs[key],key===active);
  }
  paint();
};
function choose(key){
  active=key;
  if(focus)focus=key;
  $("channel").value=key;
  ensureTab();
}
function paint(){
  if(!data)return;
  if(circuitMode){circuit?.update(state);return;}
  const frame=readFrame(data,state);
  for(const [key,panel] of Object.entries(panels))panel.update(frame[key]);
}
function displayTest(){
  if(circuitMode)return;
  const key=state.fault||selected(),fault=!!state.fault;
  const spec=channels[key];
  $("test").classList.toggle("fail",fault);
  $("inject").textContent=fault?"Restore & retest":"Inject stale frame";
  $("comparison").hidden=!wasTested;
  $("channel").value=key;
  $("test-title").textContent="Can a stale frame look correct?";
  $("test-note").textContent="Show the previous sample for one update. Check what the rounded display hides.";
  if(!wasTested)return;
  const test=makeCase(data,state).checks[key];
  const describe=row=>row.time_ms+" ms  ·  "+row.value;
  $("expected").textContent=describe(test.expected);
  $("shown").textContent=describe(test.shown);
  $("rounded").textContent=test.shown.value.toFixed(1)+" "+spec.units+(test.sameDisplay?" · Match":" · Changed");
  $("verdict").textContent=test.passed?"PASS · Same sample":"FAIL · "+test.age_ms+" ms stale";
  $("test-title").textContent=fault?spec.name+" · Stale frame detected":"All three signals match";
  $("test-note").textContent=fault?
    "Simulated hold on the previous "+spec.metric.toLowerCase()+" sample. "+(test.sameDisplay?"Both round to "+test.shown.value.toFixed(1)+" "+spec.units+".":"The visible value also changed.") :
    "Each readout matches its recorded worker, timestamp and original value.";
}
function currentURL(){
  const url=new URL("/organ-lab",offline?"https://ecg-replay-judges.ember-hosted-preview.workers.dev":location.origin);
  for(const [key,value] of Object.entries(state))if(value!==null)url.searchParams.set(key,value);
  if(circuitMode){
    url.searchParams.set("view","circulation");
    circuit?.location(url.searchParams);
  }
  return url;
}
const replaceURL=replayLocation(offline);
function stamp(){
  if(!data || playing || $("routing").open || $("trace").open || $("bit").open || $("ipc").open || $("priority").open || $("build-diff").open || $("reduce").open || $("cache-map").open || $("keylab").open || $("reply-order").open)return;
  const url=currentURL();
  replaceURL(url);
  url.searchParams.delete("fault");
  if(circuitMode){
    for(const key of ["view","camera","edge"])url.searchParams.delete(key);
  }else url.searchParams.set("view","circulation");
  const destination=offline?"#"+url.searchParams:url;
  $(circuitMode?"to-organs":"to-circuit").href=destination;
  $("switch-view").href=destination;
}
function setPlay(on){
  playing=on;
  $("toggle").querySelector("span").textContent=on?"Pause":"Play";
  $("toggle").querySelector("use").setAttribute("href",on?"#pause":"#play");
}
function pause(){
  revision++;
  circuit?.stopTour();
  cancelAnimationFrame(raf);
  if(!playing)return;
  setPlay(false);stamp();
}
function clearMessage(){
  $("share").hidden=true;$("notice").hidden=true;
}
function notify(text,bad=false){
  $("notice").classList.toggle("alert",bad);
  $("notice").textContent=text;$("notice").hidden=false;
}
function put(next,review=false){
  pause();
  clearMessage();state=next;wasTested=review;
  paint();displayTest();stamp();
}
function animate(now){
  if(!playing)return;
  const dt=Math.max(0,now-anchor)*speed;
  // Playback rate is shared, phase is independent. The last row is the closed endpoint.
  state.beat=Math.floor(((pulseStart+dt)%840)/4)*4;
  if(!circuitMode)state.breath=Math.floor(((breathStart+dt)%5000)/20)*20;
  paint();raf=requestAnimationFrame(animate);
}
function play(){
  put({...state,fault:null});
  pulseStart=state.beat;breathStart=state.breath;anchor=performance.now();
  setPlay(true);raf=requestAnimationFrame(animate);
}
function seek(key,ms){
  if(!data)return;
  const {clock}=channels[key];
  if(ms<0 || ms>(clock==="beat"?840:5000))return;
  active=key;
  $("channel").value=key;
  put({...state,[clock]:ms,fault:null});
}
function demonstrate(key){
  put(example(data,state,key),true);
  choose(key);
  $("test").scrollIntoView({block:"nearest"});
}
function adjust(key,value){
  const updated={...state,[key==="brain"?"arm":"preset"]:value,fault:null};
  put(updated);
  choose(key);
}
function save(){
  pause();
  const report=circuitMode?circuit.csv():JSON.stringify(makeCase(data,state),null,2)+"\n";
  download(report,circuitMode?"qnx-pressure-beat-8.csv":"organ-replay-"+(state.fault||"matched")+".json",circuitMode?"text/csv":"application/json");
}
function download(report,name,type){
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([report],{type}));
  link.download=name;
  document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),10000);
}
function setupPanels(){
  const actions={seek,pause,setting:adjust,
    valve(){seek("heart",data.marks[state.arm].openSampleMs);},
    jump(key){
      const m=data.marks[state.arm];
      seek(key,key==="heart"?m.aoPeakMs:key==="brain"?m.bedPeakMs:data.marks.volumeGap);
    },
    focus(key){
      focus=focus===key?null:key;
      active=key;
      if(!state.fault)$("channel").value=key;
      ensureTab();
    }};
  for(const [key,spec] of Object.entries(channels)){
    const tab=button(spec.name,()=>{
      active=key;if(!state.fault)$("channel").value=key;
      ensureTab();
    });
    tabs[key]=tab;$("organ-tabs").append(tab);
    panels[key]=mountPanel(key,actions);
  }
  narrow.addEventListener("change",ensureTab);
  ensureTab();
}
async function offlineTemplate(){
  const response=await fetch("/downloads/organ-replay",{redirect:"error",cache:"no-store"});
  if(!response.ok)throw Error("Download failed");
  const template=await response.text();
  if(await sha256(template)!==$("portable").dataset.sha256 || !template.includes('data-offline-start=""'))
    throw Error("Unexpected offline lab");
  return template;
}
function reportTitle(view){
  if(view.record==="pair")return "Budget-sweep";
  return ({bit:"One-bit",priority:"Priority",recovery:"Recovery"})[view.test];
}
function experimentReport(prefix,selection){
  const button=$(prefix+"-report"),notice=$(prefix+"-notice");
  if(!$("portable"))return;
  button.hidden=false;
  button.onclick=async()=>{
    const {study,view}=selection();
    button.disabled=true;notice.hidden=false;
    notice.textContent="Preparing the selected experiment and 3D viewer…";
    try{
      const file=await packageExperiment(await offlineTemplate(),study,view);
      download(file,reportTitle(view)+"-report.html","text/html;charset=utf-8");
      notice.textContent="This report includes the capture. Reopen it offline to recheck the selected experiment.";
    }catch{
      notice.textContent="Could not verify the offline lab. Reload the original site and retry.";
    }finally{button.disabled=false;}
  };
}
function launchTrace(routing) {
  const back=$("binding-back"),route=$("routing"),launch=$("trace-launch");
  traces=traceInspector(data,panels,{
    download,template:$("portable")?offlineTemplate:null,
    open:()=>$("trace-file").click(),
    reduce:reducer.local,
    pause(){pause();panels.brain.stopOrbit();clearMessage();},
    finish(){
      launch.querySelector("span").textContent="Back to trace";
      clearMessage();pause();paint();stamp();
    },
    stamp(params){
      const url=new URL("/organ-lab",currentURL());
      if(params)url.search=new URLSearchParams(params);
      replaceURL(url);
    },
    replay(action,key){
      if(action.routing!==undefined){
        back.hidden=false;
        route.addEventListener("close",()=>{back.hidden=true;},{once:true});
        routing(new URLSearchParams({at:action.routing}));
        return;
      }
      const {position}=action;
      const clock=channels[key].clock;
      const setting=key==="lungs"?{preset:position.preset}:key==="brain"?{arm:position.arm}:{};
      put({...state,...setting,[clock]:position[clock],fault:position.fault},true);
      choose(key);displayTest();
      launch.focus({preventScroll:true});
      $("test").scrollIntoView({block:"nearest"});
    }
  });
  back.onclick=()=>{
    route.addEventListener("close",traces.launch,{once:true});
    route.close();
  };
  launch.disabled=false;
}
async function loadFile(file,readoutsOnly=false){
  if(!file || !traces)return;
  pause();panels.brain.stopOrbit();clearMessage();
  const id=revision;
  try{
    if(file.size>maxTraceBytes)throw Error("Choose a JSON file up to 8 MiB.");
    const raw=(await file.text()).replace(/^\uFEFF/,"");
    const payload=JSON.parse(raw);
    if(id!==revision)return;
    if(readoutsOnly || payload?.schema==="ecg-organ-observations/v1"){
      traces.load(payload);
      return;
    }
    if([orderSchema,screenSchema].includes(payload?.schema))return orders.open(new URLSearchParams(),raw);
    if(payload?.schema===keySchema)return keylab.open(new URLSearchParams(),raw);
    if(payload?.schema===mapSchema)return explorer.open(new URLSearchParams(),raw);
    if(payload?.schema===sequenceSchema)return reducer.local({input:payload});
    if(payload?.schema===guestSchema)return reducer.local({raw});
    if(payload?.schema===requestSchema)return pairs.load(payload);
    if(payload?.schema==="ecg-qnx-priority/v1")return priority(undefined,file);
    if(payload?.schema==="ecg-qnx-recovery/v1")return recovery(undefined,file);
    if(payload?.schema==="ecg-qnx-one-bit/v1")return bits(undefined,file);
    if(file.size>64000)throw Error("Invalid test.");
    const report=verifyCase(data,payload);
    put(report.position,true);choose(report.position.fault||"heart");displayTest();
    notify("Verified the saved case against the recorded QNX waveforms.");
  }catch(error){
    if(id!==revision)return;
    const msg=/^(Invalid host observation \d+\.|Choose a JSON file up to 8 MiB\.)$/.test(error.message)?
      error.message:"Could not verify this "+(readoutsOnly?"file. Choose readouts.json from a host capture.":"test. Choose an unmodified replay or host readouts JSON export.");
    if(traces.active())traces.error(msg);else notify(msg,true);
  }
}
function visibleReadouts(){
  return {schema:"ecg-organ-observations/v1",observations:Object.values(panels).flatMap(p=>p.observe(state))};
}
function viewCapture(capture){
  try{traces.load(capture,"Visible panels");}
  catch{notify("These panels have incomplete readouts. Reload the lab and retry.",true);}
}
async function wire(){
  // A direct switch during playback should preserve the sample that is on screen.
  for(const id of ["switch-view",circuitMode?"to-organs":"to-circuit"]){
    $(id).addEventListener("click",()=>{pause();stamp();});
  }
  $("toggle").onclick=()=>playing?pause():play();
  $("speed").onchange=()=>{speed=Number($("speed").value);if(playing)play();};
  $("reset-views").onclick=()=>{
    if(circuitMode){circuit.reset();return;}
    for(const panel of Object.values(panels))panel.reset();
    focus=null;ensureTab();
  };
  $("records").onclick=()=>{
    pause();panels.brain?.stopOrbit();
    if(!circuitMode){
      const trace=visibleReadouts();
      $("inspect-visible").onclick=()=>{
        $("proof").addEventListener("close",()=>viewCapture(trace),{once:true});
        $("proof").close();
      };
      const {results}=checkObservations(data,trace);
      const matched=results.filter(r=>r.passed).length;
      $("observation-status").textContent=matched+" of "+results.length+" visible readouts match their requested samples.";
      $("observations").onclick=()=>download(JSON.stringify(trace,null,2)+"\n","readouts.json","application/json");
    }
    inspect(data,{...state},circuitMode?circuit.target():state.fault||focus||active);
  };
  if(!circuitMode){
    const scan=frameScanner(download,(options,channel)=>{
      put({...state,...options,fault:channel},true);
      choose(channel);$("inject").focus({preventScroll:true});
      $("test").scrollIntoView({block:"nearest"});
    });
    $("scan").onclick=()=>{pause();panels.brain.stopOrbit();scan(data,state,selected());};
    const routing=workerTest(data,download,currentURL(),url=>{
      if(url)replaceURL(url);
      else stamp();
    });
    $("test-worker").onclick=()=>{pause();panels.brain.stopOrbit();routing();};
    const experiment={
      download,read:readRecording,experimentReport,
      pause(){pause();panels.brain.stopOrbit();clearMessage();},
      locationFor(params){const url=new URL("/organ-lab",currentURL());url.search=params;return url;},
      stamp(url){
        if(url===undefined){paint();stamp();return;}
        const target=url||currentURL();
        replaceURL(target);
      }
    };
    bits=oneBitTest({...experiment,reference:data.ventilation.obstructed.receipt});
    recovery=recoveryTest({...experiment,heart:data.pulse.heart,panel:panels.heart});
    priority=priorityTest({...experiment,heart:data.pulse.heart,panel:panels.heart});
    $("prio-launch").onclick=()=>priority();
    $("prio-launch").disabled=false;
    $("ipc-launch").onclick=()=>recovery();
    $("bit-launch").onclick=()=>bits();
    $("bit-launch").disabled=false;
    orders=mountOrder(data,panels,{...experiment,template:$("portable")?offlineTemplate:null});
    keylab=mountKeyLab(data,panels,{...experiment,template:$("portable")?offlineTemplate:null});
    experiment.design=keylab.design;
    reducer=cacheReducer(data,panels,{...experiment,explore:(...args)=>explorer.fromPair(...args)});
    explorer=pairExplorer(data,panels,{...experiment,replay:reducer.local});
    pairs=buildComparison(data,panels,{
      ...experiment,reduce:reducer.local,template:$("portable")?offlineTemplate:null,
      stamp(url){
        if(url===undefined){paint();stamp();return;}
        replaceURL(url||new URL("/organ-lab",currentURL()));
      }
    });
    launchTrace(routing);
    $("trace-visible").onclick=()=>viewCapture(visibleReadouts());
    const traceNode=$("host-trace");
    if(offline && traceNode && (traceNode.dataset.digest || traceNode.textContent)){
      try{
        await traces.restore(traceNode,!query.size || query.has("local"));
        document.title="Trace report · ECG Replay Lab";
      }catch{
        $("error").textContent="The embedded readouts failed verification. Rebuild the report from the original capture.";
        $("error").hidden=false;
      }
    }
    const embedded=$("experiment");
    if(offline && embedded && (embedded.dataset.digest || embedded.textContent)){
      try{
        const {study,view}=await unpackExperiment(data,embedded.textContent,embedded.dataset.digest);
        const launch=({bit:bits,priority,recovery})[view.test];
        if(!query.size)await launch(new URLSearchParams(view),null,study);
        document.title=reportTitle(view).replace("Budget-sweep","Budget sweep")+" report · ECG Replay Lab";
      }catch{
        $("error").textContent="Could not verify the embedded QNX experiment. Rebuild it from the original capture.";
        $("error").hidden=false;
      }
    }
    const pairNode=$("build-pair");
    if(offline && pairNode && (pairNode.dataset.digest || pairNode.textContent)){
      try{
        await pairs.restore(pairNode,!query.size || query.has("local"));
        document.title="Build comparison · ECG Replay Lab";
      }catch{
        $("error").textContent="Could not verify both captures. Rebuild the comparison from the original readouts.";
        $("error").hidden=false;
      }
    }
    const orderNode=$("order-report");
    if(offline && orderNode && (orderNode.dataset.digest || orderNode.textContent) && (!query.size || query.has("local")))
      orders.open(new URLSearchParams(),null,orderNode);
    if(query.get("test")==="order")orders.open(query);
    if(query.get("test")==="keylab")keylab.open(query);
    if(query.get("test")==="map")explorer.open(query);
    if(query.get("test")==="reduce")reducer.start(query);
    if(query.get("test")==="compare")pairs.start(query);
    if(query.get("test")==="recovery")recovery(query);
    if(query.get("test")==="priority")priority(query);
    if(query.get("test")==="bit")bits(query);
    if(query.get("test")==="routing")routing(query);
    if(query.get("test")==="trace")traces.start(query);
    for(const id of ["trace-file","case-file"]){
      $(id).onchange=e=>{
        const file=e.target.files[0];e.target.value="";
        loadFile(file,id==="trace-file");
      };
    }
    const dropping=e=>e.dataTransfer?.types.includes("Files");
    document.addEventListener("dragover",e=>{
      if(!dropping(e))return;
      e.preventDefault();e.dataTransfer.dropEffect="copy";
    });
    document.addEventListener("drop",e=>{
      if(!dropping(e))return;
      e.preventDefault();
      if($("bit").open || $("ipc").open || $("priority").open){
        const load=$("priority").open?priority:$("bit").open?bits:recovery;
        if(e.dataTransfer.files.length===1)load(undefined,e.dataTransfer.files[0]);
        return;
      }
      if(document.querySelector("dialog[open]:not(#trace)"))return;
      if(e.dataTransfer.files.length!==1){
        const message="Drop one JSON file at a time.";
        if(traces.active())traces.error(message);else notify(message,true);
        return;
      }
      loadFile(e.dataTransfer.files[0],traces.active());
    });
  }
  $("inject").onclick=()=>{
    if(state.fault)put({...state,fault:null},true);
    else demonstrate(selected());
  };
  $("channel").onchange=()=>{
    if(state.fault)demonstrate(selected());
    else {choose(selected());displayTest();}
  };
  $("copy").onclick=async()=>{
    pause();clearMessage();
    const url=currentURL().href;
    try{await navigator.clipboard.writeText(url);notify("Copied the paused replay with both sample times and test settings.");}
    catch{$("share").hidden=false;$("address").value=url;$("address").select();}
  };
  $("save").onclick=save;
  const portable=$("portable");
  if(portable)portable.onclick=async()=>{
    pause();clearMessage();portable.disabled=true;
    const position=currentURL().searchParams.toString();
    const request=revision;
    notify("Preparing the offline lab with the selected samples…");
    try{
      const template=await offlineTemplate(),slot='data-offline-start=""';
      const file=template.replace(slot,'data-offline-start="'+encodeURIComponent(position)+'"');
      download(file,"ECG-Organ-Replay.html","text/html;charset=utf-8");
      if(request===revision)notify("Open ECG-Organ-Replay.html offline to replay the saved samples and settings.");
    }catch{
      if(request===revision)notify("Could not verify the offline copy. Reload this page and retry.",true);
    }finally{portable.disabled=false;}
  };
  $("open").onclick=()=>{pause();$("case-file").click();};
  document.addEventListener("visibilitychange",()=>{if(document.hidden){pause();panels.brain?.stopOrbit();}});
  window.addEventListener("pagehide",pause);
  reduced.addEventListener("change",()=>{if(reduced.matches){pause();panels.brain?.stopOrbit();}});
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape" && !document.querySelector("dialog[open]") && focus){focus=null;ensureTab();}
  });
}
async function readRecording(name){
  const r=await fetch("/"+name);
  if(!r.ok)throw Error("Could not load "+name);
  return r.text();
}
function guidedOrgans(){
  let saved;
  const layer=key=>document.querySelector('[data-name="'+key+'"] .layers [aria-pressed="true"]');
  const section=document.querySelector('[data-name="brain"] .layers button:last-child');
  const depth=$("brain-depth");
  anatomyTour({
    query,
    begin(){
      saved={state:{...state},playing,focus,active,wasTested,depth:depth.value,
        brain:layer("brain"),heart:layer("heart"),lungs:layer("lungs")};
      pause();
      focus=null;
      const demo={...state,preset:"obstructed",fault:null};
      put(demo);
      for(const k of ["heart","lungs"]){
        const first=document.querySelector('[data-name="'+k+'"] .layers button');
        if(first!==layer(k))first.click();
      }
    },
    prepare(n){
      const key=n===1?"lungs":n===2||n===3?"brain":"heart";
      if(n<5&&state.fault)put({...state,fault:null});
      if(n===2&&layer("brain")===section)section.previousElementSibling.click();
      if(n===3&&layer("brain")!==section)section.click();
      if(n===5&&!state.fault)put(example(data,state,"heart"),true);
      if(n===6&&state.fault)put({...state,fault:null},true);
      choose(key);displayTest();
    },
    restore(reason){
      if(reason==="leave")return;
      active=saved.active;focus=saved.focus;
      for(const k of ["heart","lungs","brain"])if(saved[k]!==layer(k))saved[k]?.click();
      if(depth.value!==saved.depth){depth.value=saved.depth;depth.oninput();}
      put(saved.state,saved.wasTested);choose(active);displayTest();
      if(saved.playing&&!document.hidden)play();
    }
  });
}

async function boot(){
  const startRead=decodeRecordings(readRecording);
  if(query.get("view")==="simulation"){
    const {mountSimulation}=await import("./simulation-view.js");
    return mountSimulation(startRead,query,{read:readRecording,offline});
  }
  if(query.get("view")==="continuity"){
    const [recordings,{mountContinuity}]=await Promise.all([startRead,import("./continuity.js")]);
    return mountContinuity(recordings,query,{read:readRecording,download,replaceURL,offline,
      template:$("portable")?offlineTemplate:null});
  }
  if(query.get("view")==="sensors"&&query.get("replay")==="sync"){
    const [recordings,{mountSignalLinks}]=await Promise.all([startRead,import("./signal-link-view.js")]);
    return mountSignalLinks(recordings,query,{read:readRecording,download,replaceURL,offline});
  }
  if(query.get("view")==="sensors"){
    const [recordings,{mountSensors}]=await Promise.all([startRead,import("./organ-sensors.js")]);
    return mountSensors(recordings,query,{read:readRecording,download,replaceURL,offline,template:$("portable")?offlineTemplate:null});
  }
  if(query.get("view")==="body"){
    const [recordings,{mountBody}]=await Promise.all([startRead,import("./organ-body.js")]);
    return mountBody(recordings,query,{read:readRecording,download,replaceURL,offline,template:$("portable")?offlineTemplate:null});
  }
  if(circuitMode){
    $("models").hidden=true;$("organ-tabs").hidden=true;
    document.querySelector(".clock-note").hidden=true;
    document.querySelector("h1").textContent="Heart to brain";
    document.title="Circulation · ECG Replay Lab";
    $("test").hidden=true;$("open").hidden=true;$("trace-launch").hidden=true;$("bit-launch").hidden=true;$("ipc-launch").hidden=true;$("prio-launch").hidden=true;$("diff-launch").hidden=true;$("rd-launch").hidden=true;$("cm-launch").hidden=true;$("kl-launch").hidden=true;$("or-launch").hidden=true;$("op-launch").hidden=true;
    $("to-organs").removeAttribute("aria-current");$("to-circuit").setAttribute("aria-current","page");
    $("save").lastChild.nodeValue="Export curves";
    $("switch-view").textContent="Open three organs →";
    $("switch-view").href=offline?"#beat=404":"/organ-lab";
    $("vascular").hidden=false;$("tour-band").hidden=false;
  }
  const pending=document.querySelectorAll("main :is(button,select,input)");
  for(const node of pending)node.disabled=true;
  data=await startRead;
  if(circuitMode){
    const {mountCircuit}=await import("./organ-circuit.js");
    circuit=mountCircuit(data,state,{
      pause,seek:(ms,arm)=>put({...state,beat:ms,arm}),
      frame(ms){state.beat=ms;paint();},stamp
    });
  }else setupPanels();
  await wire();
  for(const node of pending)node.disabled=false;
  if(circuitMode){circuit.restore(query);circuit.update(state);}
  if(circuitMode||offline||query.size)stamp();
  $("status").textContent=(offline?"Offline · ":"")+"Recorded on QNX 8.0.0 · 5 worker records verified";
  $("status").className="status ok";
  $("models").setAttribute("aria-busy","false");
  for(const id of ["toggle","save","open","copy","inject","records"])$(id).disabled=false;
  paint();displayTest();
  await Promise.all(Object.values(panels).map(async panel=>{
    try{await panel.mount(data);paint();}catch{panel.failed();}
  }));
  if(!circuitMode)guidedOrgans();
  if(!offline && !circuitMode && !revision && !query.size && !reduced.matches && !document.hidden && !$("proof").open)play();
}
boot().catch(()=>{
  cancelArrival();
  $("status").textContent="Could not verify the QNX recordings.";
  $("status").className="status bad";
  $("error").textContent=offline?"Playback is unavailable. Open a fresh offline export in a modern browser.":
    "Playback is unavailable. Reload the original recording over HTTPS or localhost.";
  $("error").hidden=false;
  document.querySelectorAll("main :is(button,select,input)").forEach(el=>el.disabled=true);
});
