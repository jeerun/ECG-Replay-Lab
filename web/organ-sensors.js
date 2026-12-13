import {diagnosticKit,packetLocation} from "./organ-sensor-diagnostics.js";
import {sha256} from "./organ-data.js";
import {unitFile,verifyUnits} from "./organ-sensor-policy.js";
import {traceView} from "./organ-sensor-trace.js";
import {wristView} from "./organ-wrist-view.js";
import {guardView} from "./organ-sensor-guard.js";
import {sensorTemplate} from "./organ-sensor-template.js";
import {probes,faultBook,incidentAt,human,full,sensorFile,sensorSource,sensorTables,sensorParams,
  sensorPosition,parsePackets,packetText,maxTraffic,audit,reference,observe,reasonLabels} from "./organ-sensor-data.js";
import {sensorProof,sensorKit,sensorSample,sensorJUnit} from "./organ-sensor-tools.js";
import {prettyMs,probeSeries,sensorPlots} from "./organ-sensor-plot.js";
import {manikinLayers,manikinMeshes,sensorPins} from "./organ-manikin.js";
import {createStudioScene} from "./studio-scene.js";
import {bodyFrame,spanMs} from "./organ-body-data.js";
import {anatomyImage} from "./organ-body-image.js";
import {sensorImage} from "./organ-sensor-image.js";

const $=id=>document.getElementById("sn-"+id);
const put=(id,s)=>{if($(id).textContent!==s)$(id).textContent=s;};
const pressed=(el,on)=>el.setAttribute("aria-pressed",String(on));
const format=n=>n.toLocaleString("en-US");
const end=spanMs-4,trim=ms=>Math.max(0,Math.min(end,Math.round(ms/4)*4));
const reduced=matchMedia("(prefers-reduced-motion: reduce)");
const cams=["brain","chest","chest","chest","wrist","ankle"];
const fields=["route","pid","seq","row","q","label"];

function packetValues(pkt){
  if(!pkt)return ["—","—","—","—","—","Missing"];
  return [probes[pkt.slot].name,String(pkt.pid),String(pkt.seq),String(pkt.row),full(pkt.q),human(pkt.q)];
}
function element(tag,text){
  const node=document.createElement(tag);node.textContent=text;return node;
}
function clock(ms){
  return Math.floor(ms/60000)+":"+String(Math.floor(ms/1000)%60).padStart(2,"0")+"."+String(ms%1000).padStart(3,"0");
}
function eventIndex(events,ms){
  let a=0,b=events.length;
  while(a<b){
    const h=(a+b)>>>1;
    if(events[h].start<=ms)a=h+1;else b=h;
  }
  return a-1;
}

export async function mountSensors(data,query,options){
  const {read,offline,download,replaceURL}=options;
  const state=sensorPosition(query),tables=sensorTables(data);
  const [record,source,unitRecord]=await Promise.all([read(sensorFile),read(sensorSource),read(unitFile)]);
  const proof=await sensorProof(tables,record,source);
  const units=await verifyUnits(tables,proof.runs[0].report,unitRecord,sha256);
  const main=document.querySelector("main"),footer=main.querySelector("footer");
  for(const el of main.children)if(el!==footer)el.hidden=true;
  document.body.classList.add("bd-theme","sn-theme");
  document.title="Sensor lab · ECG Replay Lab";
  for(const id of ["bit-launch","trace-launch","prio-launch"])document.getElementById(id).hidden=true;
  document.getElementById("to-organs").removeAttribute("aria-current");
  document.getElementById("to-sensors").setAttribute("aria-current","page");
  footer.insertAdjacentHTML("beforebegin",sensorTemplate);
  const tracks=[...document.querySelectorAll("[data-track]")];
  const cameraButtons=[...document.querySelectorAll("[data-scene]")];
  const channels=tracks.map(t=>t.querySelector("strong"));
  const pins=sensorPins($("scene"),choosePin);
  const scene=createStudioScene($("scene"),{layers:manikinLayers(pins.project),loadOverview:manikinMeshes,
    onManualCamera(){setSpin(false);if(tour)stop();}});
  const plots=sensorPlots(seek);
  let report,series,local=null,localReport=null,readouts=[],playing=false,spinning=false,flow=true;
  let tour=false,page=0,begin=0,origin=0,last=0,raf=0,drawn=0,tourStep=-1,ready=false;
  let fileVersion=0;
  const isLocal=()=>typeof state.mode!=="string";
  function url(){
    const link=new URL("/organ-lab",offline?"https://ecg-replay-judges.ember-hosted-preview.workers.dev":location.origin);
    link.search=isLocal()?"view=sensors":sensorParams(state).toString();return link;
  }
  function stamp(){
    if(playing||tour)return;
    replaceURL(url());
    const a="/organ-lab?view=body&ms="+state.ms;
    document.getElementById("to-body").href=$("body").href=offline?"#"+a.split("?")[1]:a;
  }
  function notify(message=""){
    put("notice",message);$("notice").hidden=!message;
  }
  function readiness(){
    const {anatomy,overview,camera}=$("scene").dataset;
    const failed=anatomy==="error"||overview==="unavailable";
    ready=!failed&&["ready","fallback"].includes(anatomy)&&overview==="ready";
    $("world").dataset.ready=ready?"yes":failed?"error":"loading";
    $("loading").hidden=ready;
    put("loading",failed?"Could not verify anatomy. Replay and packet checks remain available.":"Loading reference anatomy…");
    $("photo").disabled=$("save").disabled=!ready||camera==="moving";
  }
  new MutationObserver(readiness).observe($("scene"),{attributes:true,
    attributeFilter:["data-anatomy","data-overview","data-camera"]});
  function pose(cam,animate=true){
    state.cam=cam;
    scene.setView(cam,{animate});
    for(const b of cameraButtons)pressed(b,b.dataset.scene===cam);
    $("camera").value=cams.includes(cam)?cam:"";
    $("context").hidden=!["abdomen","ankle","wrist"].includes(cam);
    put("context",cam==="abdomen"?"Posterior view · kidneys, liver and spleen · landmarks only":
      cam==="wrist"?"Left wrist · 48 ms software delay":"Right ankle · 112 ms software delay");
    $("world").dataset.focus=cam;readiness();
  }
  function summary(){
    put("proof-name",isLocal()?"Local checks":"QNX ↔ Host");
    put("proof-score",format(report.total));
    put("failed",format(report.wrong));put("hidden",format(report.hidden));
    $("failed").classList.toggle("sn-warn",report.wrong>0);
    $("local").hidden=!local;$("wrist").hidden=isLocal();
    pressed($("faults"),state.mode==="faults");pressed($("clean"),state.mode==="clean");pressed($("local"),isLocal());
    $("tour").disabled=$("prior-event").disabled=$("next-event").disabled=report.events.length===0;
    $("share").disabled=isLocal();$("share").title=isLocal()?"Local packets are private.":"Copy this replay position";
    $("offline").hidden=!options.template||isLocal();
    put("caption",isLocal()?"Local trace · Browser checks only · No upload":"QNX 8.0 replay · 6 synthetic channels · 105 s");
  }

  function drawEvents(index){
    const area=$("events"),all=report.events;
    area.replaceChildren();
    if(!all.length){
      const ok=element("strong","No mismatches in 157,500 channel checks.");
      area.append(ok,element("span","All six channels match the timestamped reference."));return;
    }
    page=Math.max(0,Math.min(Math.floor((all.length-1)/7),Math.floor(index/7)));
    function offset(sign){
      const button=element("button",sign===1?"→":"←");
      button.setAttribute("aria-label",sign===1?"Next incidents":"Previous incidents");
      button.disabled=sign===1?page*7+7>=all.length:page===0;
      button.onclick=()=>jump((page+sign)*7);area.append(button);
    }
    if(all.length>7)offset(-1);
    all.slice(page*7,page*7+7).forEach((item,j)=>{
      const i=page*7+j,b=document.createElement("button");
      b.dataset.event=i;
      b.append(element("span",prettyMs(item.start)),element("b",item.title));
      b.title=probes[item.slot].name+" · "+item.wrong+" failed checks";
      b.onclick=()=>jump(i);
      area.append(b);
    });
    if(all.length>7)offset(1);
  }
  function highlight(){
    const i=eventIndex(report.events,state.ms);
    const active=i>=0&&report.events[i].end>state.ms?i:-1;
    if(active>=0&&Math.floor(active/7)!==page)drawEvents(active);
    for(const btn of $("events").querySelectorAll("[data-event]"))pressed(btn,+btn.dataset.event===active);
    return report.events[active];
  }

  const cells=fields.slice(0,5).map((field,i)=>{
    const button=element("button","");button.className="sn-raw-cell";
    const row=$("diff-"+field);
    button.title="Show "+row.cells[0].textContent.toLowerCase()+" in packets.txt";
    button.onclick=()=>openTrace(i);
    row.cells[2].append(button);
    return button;
  });
  function inspector(event){
    const {slot,ms}=state,{expected,seen,mask,bad}=readouts[slot];
    const a=packetValues(expected),b=packetValues(seen);
    const entry=state.mode==="faults"&&event?incidentAt(ms):null;
    const note=entry?.detail??(event?"The imported packets differ from the reference. Compare the highlighted fields in the selected channel.":
      "The latest published sample on each channel matches its reference. Holding a slower channel between updates is valid.");
    put("status",event?"Fault":"Match");
    $("inspect").classList.toggle("sn-bad",Boolean(event));
    put("title",event?event.title:"All channels match");
    put("at",event?prettyMs(event.start):"");put("why",note);
    put("selected",probes[slot].name+" · "+probes[slot].units);
    put("check",!bad?"Packet matches":b[5]===a[5]?"Same display, wrong packet":mask===1?"No packet received":"Display differs");
    $("check").classList.toggle("sn-warn",bad);
    put("find",state.cam===cams[slot]?"Full body ↗":"View probe ↗");
    for(const [i,field] of fields.entries()){
      const row=$("diff-"+field);
      if(row.cells[1].textContent!==a[i])row.cells[1].textContent=a[i];
      const value=cells[i]??row.cells[2];
      if(value.textContent!==b[i])value.textContent=b[i];
      row.classList.toggle("sn-different",a[i]!==b[i]);
    }
    $("mobile").classList.toggle("sn-bad",Boolean(event));
    put("short",event?event.title:"All channels match");put("short-ms",prettyMs(event?event.start:ms));
    const summary=event?event.title+" · "+prettyMs(event.start):"";
    put("onstage",summary);$("onstage").hidden=!event;
    $("world").dataset.incident=event?event.id:"none";
  }

  function paint(){
    const {ms,slot,mode}=state;
    const f=bodyFrame(data,{ms,arm:"high",preset:"obstructed",mode:"time",flow});
    readouts=probes.map((p,k)=>{
      const expected=reference(tables,ms,k),seen=observe(tables,ms,mode,k,expected);
      const mask=report.mask[ms/4*6+k],bad=mask!==0,label=seen?human(seen.q):"Lost";
      const t=tracks[k];
      t.classList.toggle("sn-error",bad);t.classList.toggle("sn-selected",slot===k);
      pressed(t.firstElementChild,slot===k);
      if(channels[k].textContent!==label)channels[k].textContent=label;
      return {expected,seen,mask,bad,label};
    });
    f.packets=readouts;scene.update(f);
    if(["wrist","ankle"].includes(state.cam)){
      const k=state.cam==="wrist"?4:5;
      const r=readouts[k];
      put("context",probes[k].name+" · Loopback sequence "+(r.seen?.seq??"lost")+" / expected "+r.expected.seq);
    }
    pins.update(readouts,slot);plots.update(ms);
    inspector(highlight());
    put("clock",clock(ms));
    $("scrub").value=ms;
    if(document.activeElement!==$("time"))$("time").value=ms;
    $("world").dataset.tick=ms;
    $("prev").disabled=!ms;$("next").disabled=ms===end;
  }
  function load(mode){
    stop();notify();state.mode=mode;
    report=isLocal()?localReport:proof.runs[mode==="faults"?0:1].report;
    series=probeSeries(tables,mode,report);
    plots.load(series);summary();drawEvents(eventIndex(report.events,state.ms));
    paint();stamp();
  }
  function seek(ms,slot=state.slot){
    stop();state.ms=trim(ms);state.slot=slot;paint();stamp();
  }
  function jump(i,slot=report.events[i].slot){
    if(state.cam!=="figure")pose(cams[slot]);
    seek(report.events[i].start,slot);
  }
  function skipEvent(dir){
    const {events}=report;
    if(!events.length)return;
    const i=eventIndex(events,state.ms);
    const j=dir===1?i+1:i>=0&&state.ms>=events[i].end?i:i-1;
    jump((j+events.length)%events.length);
  }
  $("prior-event").onclick=()=>skipEvent(-1);
  $("next-event").onclick=()=>skipEvent(1);
  const small=matchMedia("(max-width:1120px)");
  function pastAnatomy(){
    const r=$("world").getBoundingClientRect();
    return r.bottom<=Math.min(150,innerHeight*.3);
  }
  window.addEventListener("scroll",()=>{
    if(small.matches)put("destination",pastAnatomy()?"Body ↑":"Inspect ↓");
  },{passive:true});
  $("jump").onclick=()=>{
    const node=pastAnatomy()?$("world"):$("inspect");
    window.scrollBy({top:node.getBoundingClientRect().top-$("mobile").offsetHeight-6,behavior:"instant"});
  };
  function choosePin(k){
    const events=report.events;
    const i=events.findIndex(e=>e.slots&(1<<k)&&e.end>state.ms);
    const target=i>=0?i:events.findIndex(e=>e.slots&(1<<k));
    if(target>=0)jump(target,k);else seek(state.ms,k);
  }

  function controls(){
    $("play").setAttribute("aria-label",playing?"Pause":"Play");
    $("play").querySelector("use").setAttribute("href",playing?"#pause":"#play");
    $("tour").querySelector("span").textContent=tour?"Stop replay":"Replay faults";
    $("tour").querySelector("use").setAttribute("href",tour?"#pause":"#play");
    $("speed").disabled=tour;
    $("world").dataset.running=playing?"play":tour?"tour":"no";
  }
  function stop(){
    if(!playing&&!tour)return;
    playing=tour=false;controls();stamp();
  }
  function request(){if(!raf&&(playing||tour||spinning))raf=requestAnimationFrame(tick);}
  function setSpin(on){
    spinning=on;pressed($("spin"),on);
    if(on){last=performance.now();request();}
  }
  function tourFrame(elapsed){
    const step=Math.floor(elapsed/3500),events=report.events;
    if(step>=events.length){
      stop();pose("figure");paint();stamp();notify("Replay complete. "+format(events.length)+" incidents, "+
        format(report.hidden)+" failed checks with identical display values.");return;
    }
    const event=events[step],dt=elapsed%3500;
    if(step!==tourStep){
      state.slot=event.slot;tourStep=step;
      pose(step%3===0?"figure":cams[state.slot]);
    }
    // Freeze exactly on the first offending publication, then follow it.
    const offset=dt<1100?-260*(1-dt/1100):dt<2700?0:(dt-2700)/800*(event.end-event.start-4);
    state.ms=trim(event.start+offset);paint();
  }
  function tick(now){
    raf=0;
    if(spinning){scene.rotate(Math.max(0,Math.min(80,now-last))*.00034);last=now;}
    if(now-drawn>=31){
      drawn=now;
      const elapsed=Math.max(0,now-begin);
      if(tour)tourFrame(elapsed);
      else if(playing){
        const target=trim(origin+elapsed*Number($("speed").value));
        const next=report.events[eventIndex(report.events,state.ms)+1];
        if(next&&next.start<=target&&$("break").checked){
          state.ms=next.start;state.slot=next.slot;
          if(state.cam!=="figure")pose(cams[next.slot]);
          stop();
        }else{
          state.ms=target;
          if(target===end)stop();
        }
        paint();
      }
    }
    request();
  }
  $("play").onclick=()=>{
    if(playing){stop();return;}
    stop();notify();if(state.ms===end)state.ms=0;
    playing=true;origin=state.ms;begin=performance.now();controls();paint();request();
  };
  $("tour").onclick=()=>{
    if(tour){stop();return;}
    stop();setSpin(false);notify();begin=performance.now();tourStep=-1;tour=true;controls();tourFrame(0);request();
  };
  $("speed").onchange=()=>{origin=state.ms;begin=performance.now();};
  $("prev").onclick=()=>seek(state.ms-4);$("next").onclick=()=>seek(state.ms+4);
  $("scrub").oninput=()=>seek(+$("scrub").value);
  $("time").onfocus=stop;
  $("time").onchange=()=>{
    const value=$("time").valueAsNumber;
    if(Number.isFinite(value))seek(value);
    $("time").value=state.ms;
  };
  $("time").onkeydown=e=>{if(e.key==="Enter")$("time").blur();};
  $("faults").onclick=()=>load("faults");$("clean").onclick=()=>load("clean");$("local").onclick=()=>load(local);
  for(const t of tracks)t.firstElementChild.onclick=()=>seek(state.ms,+t.dataset.track);
  function setCamera(key){stop();setSpin(false);pose(key);stamp();paint();}
  for(const b of cameraButtons)b.onclick=()=>setCamera(b.dataset.scene);
  $("camera").onchange=()=>setCamera($("camera").value);
  $("find").onclick=()=>setCamera(state.cam===cams[state.slot]?"figure":cams[state.slot]);
  $("home").onclick=()=>setCamera("figure");
  $("spin").onclick=()=>{if(tour)stop();setSpin(!spinning);};
  for(const [id,set] of [["labels",on=>pins.set(on)],["ray",on=>scene.setReveal(on)],["flow",on=>{flow=on;paint();}]]){
    $(id).onclick=()=>{const on=$(id).getAttribute("aria-pressed")!=="true";set(on);pressed($(id),on);};
  }
  function expand(on){
    $("world").classList.toggle("sn-full",on);
    $("focus").querySelector("use").setAttribute("href",on?"#compress":"#expand");
    $("focus").title=on?"Exit full screen":"Expand anatomy";$("focus").setAttribute("aria-label",$("focus").title);
    document.body.classList.toggle("sn-expanded",on);
  }
  $("focus").onclick=()=>expand(!$("world").classList.contains("sn-full"));
  $("scene").addEventListener("keydown",e=>{
    if(e.key!=="0"||e.ctrlKey||e.metaKey||e.altKey)return;
    e.preventDefault();e.stopPropagation();setCamera("figure");
  },true);
  document.addEventListener("keydown",e=>{
    if(document.querySelector("dialog[open]"))return;
    if(e.key==="Escape"&&$("world").classList.contains("sn-full")){expand(false);$("focus").focus();return;}
    if(e.target.matches("input,button,select,a")||e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.key===" "){e.preventDefault();$("play").click();}
  });
  function suspend(){stop();setSpin(false);}
  document.addEventListener("visibilitychange",()=>{if(document.hidden)suspend();});
  window.addEventListener("pagehide",suspend);
  reduced.addEventListener("change",()=>{if(reduced.matches)suspend();});

  $("open").onclick=()=>{suspend();$("file").click();};
  $("file").onchange=async()=>{
    const file=$("file").files[0],version=++fileVersion;
    $("file").value="";
    if(!file)return;
    try{
      if(file.size>maxTraffic)throw Error("Choose a packets file smaller than 7.2 MB.");
      const raw=await file.text();
      if(version!==fileVersion)return;
      const input=parsePackets(raw);
      const analysis=audit(tables,input);
      local=input;localReport=analysis;
      state.ms=analysis.events[0]?.start??0;state.slot=analysis.events[0]?.slot??0;
      pose("figure");load(input);
      notify("Local trace · "+format(analysis.events.length)+" incidents. Sharing and offline copies are disabled for local packets.");
    }catch(error){notify(error.message+" Open QNX evidence to generate a compatible file.");}
  };
  $("share").onclick=async()=>{
    suspend();if(isLocal())return;
    const link=url().href;
    try{await navigator.clipboard.writeText(link);notify("Copied the link to this frame.");}
    catch{notify(link);}
  };
  async function saveImage(photo){
    suspend();notify();
    const at=state.ms;
    try{
      const image=photo?await anatomyImage(scene):await sensorImage(scene,state,series,readouts,report,plots.window());
      download(image,(photo?"Anatomy-":"Sensor-report-")+state.cam+"-"+at+"ms.png","image/png");
    }catch(e){notify(e.message||"Wait for the camera to settle and retry.");}
  }
  $("save").onclick=()=>saveImage(false);$("photo").onclick=()=>saveImage(true);
  function evidence(focus){
    suspend();put("result","");
    const sample=sensorSample(tables,state,proof),packet=JSON.parse(sample).panels[state.slot];
    put("json",sample);
    put("source-title",probes[state.slot].name+" at "+prettyMs(state.ms));
    $("source").replaceChildren(element("code",packet.expected.source_file+" · "+packet.expected.source_path),
      element("p",packet.mask?"Failed fields · "+reasonLabels(packet.mask).join(", "):"All fields match."));
    if(packet.mask){
      const loc=packetLocation(state.ms,state.slot,readouts.map(r=>r.seen),packet.mask);
      $("source").append(element("code","packets.txt · line "+loc.line+" · column "+loc.column));
    }
    $("runs").replaceChildren();
    for(const {mode,client,server,messages,channel,elapsed,report:run} of proof.runs){
      const section=element("div","");
      section.append(element("strong",mode==="faults"?"Fault injection":"Clean control"),
        element("span","PID "+client+" → "+server+" · channel "+channel),
        element("span",format(messages)+" requests · "+elapsed.toFixed(3)+" ms"),
        element("span",format(run.wrong)+" mismatches"));
      $("runs").append(section);
    }
    $("sweeps").replaceChildren(...proof.sweeps.map(run=>{
      const record=element("div","");
      record.append(element("strong",run.mode+"  /  157,500"),element("span","PID "+run.client+" → "+run.server+
        " · "+run.elapsed.toFixed(3)+" ms"));
      return record;
    }));
    $("evidence").showModal();
    $("evidence").scrollTop=focus?$("source-title").offsetTop-70:0;
  }
  const guard=guardView({tables,state,download,units,seek:(ms,k)=>{if(state.cam!=="figure")pose(cams[k]);seek(ms,k);}});
  $("guard").onclick=()=>{suspend();guard.open(report);};
  const workspace=document.querySelector('meta[name="packet-workspace"]')?.content;
  if(!offline&&workspace){
    for(const [btn,feedback] of [[$("workspace"),$("result")],
      [document.getElementById("sg-workspace"),document.getElementById("sg-import")]]){
      btn.hidden=false;
      btn.onclick=async()=>{
        btn.disabled=true;feedback.textContent="Checking the wrist workspace…";
        try{
          const response=await fetch("/downloads/packet-debugger.zip",{redirect:"error",cache:"no-store"});
          if(!response.ok)throw Error();
          const bytes=await response.arrayBuffer();
          const hash=await crypto.subtle.digest("SHA-256",bytes);
          if(Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("")!==workspace)throw Error();
          download(bytes,"ECG-Packet-Debugger.zip","application/zip");
          feedback.textContent="Unzip the wrist example. Open its folder in VS Code and run ECG: Inspect injected trace. Requires Node.js 22+.";
        }catch{
          feedback.textContent="Could not verify the editor kit. Reload and try again.";
        }finally{btn.disabled=false;}
      };
    }
  }
  const trace=traceView({tables,state,seek:(ms,k)=>{if(state.cam!=="figure")pose(cams[k]);seek(ms,k);},
    guard:()=>$("guard").click(),save:async()=>{
      const blob=await diagnosticKit(tables,state.mode,report);
      download(blob,"packet-issues.zip","application/zip");
    }});
  function openTrace(field=-1){suspend();trace.open(report,field);}
  $("wire").onclick=()=>openTrace();
  $("proof").onclick=()=>evidence(false);$("receipt").onclick=()=>evidence(true);
  $("close").onclick=()=>$("evidence").close();
  $("evidence").onclose=()=>{$("json").textContent="";};
  const save=(key,name,type,get)=>{
    $(key).onclick=async()=>{
      $(key).disabled=true;
      try{download(await get(),name,type);put("result","Saved "+name);}
      catch(e){put("result",e.message||"Could not create this export.");}
      finally{$(key).disabled=false;}
    };
  };
  save("sample","sensor-sample.json","application/json",()=>sensorSample(tables,state,proof));
  save("raw",sensorFile,"application/json",()=>proof.text);
  save("code","sensor_guard.c","text/plain",()=>proof.code);
  save("packets","packets.txt","text/plain",()=>packetText(tables,state.mode));
  save("junit","sensors.xml","application/xml",()=>sensorJUnit(report));
  save("diagnostics","packet-issues.zip","application/zip",()=>diagnosticKit(tables,state.mode,report));
  save("kit","sensor-regression.zip","application/zip",()=>sensorKit(tables,state,proof));
  save("offline","Sensor-lab.html","text/html;charset=utf-8",async()=>{
    const selection=sensorParams(state).toString(),page=await options.template();
    return page.replace('data-offline-start=""','data-offline-start="'+encodeURIComponent(selection)+'"');
  });
  const openWrist=wristView({data,tables,proof,read,download,replaceURL,url,onReturn:stamp,
    onTrace(ms,mode,slot,field){
      state.ms=ms;state.slot=slot;pose(cams[slot],false);load(mode);openTrace(field);
    }});
  $("wrist").onclick=()=>{suspend();openWrist(state);};
  pose(state.cam,false);load(state.mode);controls();readiness();
  if(query.get("replay")==="wrist"||query.get("replay")==="watchdog")openWrist(state,query);
}
