import {mountValveAudit} from "./motion-valve.js";
import {mountMotionInspector} from "./motion-inspector.js";
import {motionFile,motionHash,organNames,routeFrame,verifyMotion,maxMotion} from "./motion-data.js";
import {displayPose} from "./motion-scene.js";
import {incidentCard} from "./continuity-card.js";
import {sourceDebug} from "./continuity-debug.js";
import {kernelInspector,kernelStart} from "./continuity-inspector.js";
import {attachKernel,kernelCatalog,maxKernel} from "./continuity-kernel.js";
import {continuityFile,repeatFile,recordings,verifyContinuity,displayImpact,frameAt,stageAt,compareFrame,period,slots} from "./continuity-data.js";
import {filmViewer} from "./continuity-film.js";
import {continuityScene} from "./continuity-scene.js";
import {$,put,template,icon,cameras,number,shortTime,ms,sec,graphDisplay,delayDisplay} from "./continuity-display.js";
import {continuityTools,sequenceView} from "./continuity-tools.js";

const on=(el,value)=>el.setAttribute("aria-pressed",String(value));
const reduced=()=>matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const publicHost="https://ecg-replay-judges.ember-hosted-preview.workers.dev";
const paths=["E","P"];
const speeds=[.1,.25,.5,1,2];
const pathName=id=>id==="E"?"QNX pulse":"1 s poll";
const mid=run=>Math.round((run.workers.E.first.received+run.workers.P.first.received)/2);

function incident(run,gap){
  const {mark,workers:{E,P}}=run;
  const inspect=gap?.ns??Math.max(E.first.received,P.first.received);
  const done=Math.min(run.end,Math.max(E.first.received,P.first.received)+1350000000);
  const peak=displayImpact(run).peak[3];
  const showLungs=gap&&peak&&peak.ns>=inspect&&peak.delta[3]!==0;
  const story=[
    [2750,mark-2300000000,mark-1,"E","One publisher feeds both displays.","The QNX supervisor acknowledges each frame with MsgReply."],
    [1900,mark,mark,"P","The primary process exits.","Both displays hold the last sample. Only one listens for a closed channel."],
    [2100,E.check.received,E.check.received,"E","QNX delivers a disconnect pulse.","The supervisor receives _PULSE_CODE_COIDDEATH after "+shortTime(E.notice)+"."],
    [2050,E.arm.reply,E.arm.reply,"E","The application starts its standby.","ConnectServerInfo confirmed the disconnect. The standby replied to MsgSend with "+number(E.first.seq)+"."],
    [2700,E.first.received,inspect,"P",gap?"The polling display is still waiting.":"Check both receivers.",
      gap?"Its timer checks the connection once per second. Missing samples stay blank.":"The QNX timer triggers one check per second. Each standby uses the same sequence clock."],
    [2900,inspect,inspect,"E",gap?"Same instant, different displays.":"Compare message timing.",
      !gap?"There is no pulse-only frame inside a polling gap in this run.":gap.camera==="valve"?
      "The valve differs because polling still shows the last shared frame.":"Compare the delivered lung volumes on the two paths."],
    [2850,showLungs?peak.ns:inspect,done,"E",gap?"The polling standby catches up.":"Both standbys are active.",
      "Polling resumes at "+number(P.first.seq)+". Each trace shows only frames received on that path."],
    [2100,done,done,"E",
      "Same exit. Two outcomes.","Pulse missed "+E.missed+" frames. Polling missed "+P.missed+". Open QNX evidence to inspect the handoff."]
  ];
  if(showLungs){
    const value=f=>(f.samples[3]/100).toFixed(2);
    story.splice(6,0,[3250,peak.ns,peak.ns,"E","One gap affects both lungs.",
      "Right lung ΔV is "+value(peak.a)+" mL on the pulse path and "+value(peak.b)+" mL on the polling display.","lungs"]);
  }
  return story;
}

export async function mountContinuity(data,query,{read,download,replaceURL,offline,template:offlineTemplate}){
  async function instrumented(profile){
    const [app,trace]=await Promise.all([read(recordings[profile][0]),read(kernelCatalog[profile][0])]);
    return attachKernel(await verifyContinuity(app,data,{profile}),trace);
  }
  const [motion,original,repeat,traced,shifted]=await Promise.all([
    read(motionFile).then(text=>verifyMotion(text,data)),
    read(continuityFile).then(text=>verifyContinuity(text,data)),
    read(repeatFile).then(text=>verifyContinuity(text,data,{repeat:true})),
    instrumented("K"),instrumented("T")
  ]);
  const studies={A:original,B:repeat,K:traced,T:shifted};
  const requested=query.get("recording");
  let recheck;
  async function verifyRecheck(){
    recheck??=Promise.all([instrumented("K2"),instrumented("T2")]);
    try{
      const [K2,T2]=await recheck;
      Object.assign(studies,{K2,T2});
      return {K2,T2};
    }catch(error){recheck=null;throw error;}
  }
  if(requested==="K2"||requested==="T2")await verifyRecheck();
  let kernel=query.get("panel")==="kernel";
  let study=Object.hasOwn(studies,requested)?studies[requested]:kernel?traced:original;
  const embedded=offline&&document.getElementById("continuity-import");
  if(embedded?.textContent){
    if(embedded.textContent.length>500000)throw Error("Invalid embedded QNX trace.");
    const capture=await verifyContinuity(atob(embedded.textContent),data,{bundled:false});
    if(capture.identity!==embedded.dataset.digest)throw Error("Invalid embedded QNX trace.");
    const extra=document.getElementById("kernel-import");
    if(extra?.textContent){
      if(extra.textContent.length>maxKernel*1.34)throw Error("Kernel trace too large.");
      await attachKernel(capture,atob(extra.textContent),{bundled:false});
      if(capture.kernel.identity!==extra.dataset.digest)throw Error("Invalid embedded kernel trace.");
    }
    if(!capture.bundled)studies.local=capture;
    if(requested==="local")study=studies[capture.recording];
  }
  if(kernel&&!study.kernel){
    if(!requested||requested==="K")study=traced;
    else kernel=false;
  }
  let run=study.runs[query.get("case")==="late"?1:0];
  const main=document.querySelector("main"),footer=main.querySelector("footer");
  for(const el of main.children)if(el!==footer)el.hidden=true;
  document.body.classList.add("ct-theme");document.title="QNX stream failover · ECG Replay Lab";
  for(const id of ["bit-launch","trace-launch","prio-launch"])document.getElementById(id).hidden=true;
  document.getElementById("to-organs").removeAttribute("aria-current");
  document.getElementById("to-continuity").setAttribute("aria-current","page");
  footer.insertAdjacentHTML("beforebegin",template);
  const all=k=>[...document.querySelectorAll("[data-ct-"+k+"]")];
  const tabs=all("camera"),selectors=all("path"),stops=all("stop");
  let id=query.get("stream")==="poll"?"P":"E";
  let gap=compareFrame(run,data),paired=Boolean(gap&&query.get("compare")==="1");
  let code=query.get("panel")==="source",preferred=null,debug;
  let timing=query.get("panel")==="timing",ipc=code||query.get("panel")==="ipc",sequence;
  const panel=()=>kernel?"kernel":timing?"timing":ipc?code?"source":"ipc":"signals";
  let position=Number(query.get("ns")),speed=Number(query.get("rate"));
  if(!speeds.includes(speed))speed=.5;
  const start=()=>run.workers.M.frames[0].received;
  const focus=()=>run.workers.E.frames.filter(f=>f.received>=run.workers.E.first.received&&
    f.received<run.workers.P.first.received).reduce((p,f)=>p&&p.samples[0]>=f.samples[0]?p:f,null)?.received??mid(run);
  const peakBreath=()=>displayImpact(run).peak[3]?.ns??gap?.ns??focus();
  if(!Number.isSafeInteger(position)||position<start()||position>run.end){
    if(kernel){
      const next=query.get("trace")==="wake"?{id,ns:run.workers[id].check.received}:kernelStart(run,id);
      id=next.id;position=next.ns;
    }else position=paired?gap.ns:timing?run.workers[id].peak.received:ipc?run.workers[id].check.received:focus();
  }
  if(paired&&!kernel&&query.get("camera")==="film"&&!query.has("ns"))position=peakBreath();
  let camera=Object.hasOwn(cameras,query.get("camera"))?query.get("camera"):paired?gap.camera:"both";
  let peel=query.has("wall")?Number(query.get("wall")):53;
  if(!Number.isInteger(peel)||peel<0||peel>100)peel=53;
  let depth=Number(query.get("depth"));
  if(!query.has("depth")||!Number.isInteger(depth)||depth< -45||depth>50)depth=6;
  let reveal=query.get("inside")!=="0",playing=false,touring=false,raf=0,previous=null;
  let looping=false;
  let guided=[],chapter=-1,elapsed=0,lastSeq=null,alertTimer,ready=false,tools;
  let auto=query.get("demo")==="1";
  let batch=motion,inspector,walk=0,walkMs=0;
  const motionSlot=offline&&document.getElementById("motion-import");
  if(motionSlot?.textContent){
    if(motionSlot.textContent.length>maxMotion*1.34)throw Error("Oversized motion capture.");
    batch=await verifyMotion(atob(motionSlot.textContent),data,{bundled:false});
    if(batch.identity!==motionSlot.dataset.digest)throw Error("Unexpected embedded motion capture.");
  }
  let autoWalk=!auto&&query.get("walk")==="1";
  let caseGuide=autoWalk?query.get("guide")!=="0":query.get("guide")==="1",resumeGuide=0;
  const caseLink=autoWalk||query.get("fault")==="1"||(caseGuide&&!query.has("ns"));
  let organ=auto||paired||camera==="film"?null:caseLink?"R":
    Object.hasOwn(organNames,query.get("inspect"))?query.get("inspect"):null;
  let unsafe=!!(organ==="R"&&caseLink&&query.get("guard")!=="1");
  if(organ&&caseLink){
    // Start loading on the first delivered pose, before revealing the fault.
    const lead=autoWalk&&!reduced()&&run.workers.E.bySeq.has(179);
    if(lead)unsafe=false;
    id="E";position=run.workers.E.bySeq.get(lead?179:routeFrame)?.received??focus();
    if(!query.has("camera"))camera="lungs";
  }else autoWalk=false;
  caseGuide=caseGuide&&organ==="R"&&id==="E"&&camera==="lungs"&&
    run.workers.E.bySeq.has(179)&&run.workers.E.bySeq.has(routeFrame)&&
    position>=run.workers.E.bySeq.get(179).received&&position<=run.workers.E.bySeq.get(routeFrame).received;
  const cameraOrgan=key=>({heart:"H",valve:"H",brain:"B",section:"B",lungs:"LR".includes(organ)?organ:"R"})[key];
  const heading=document.querySelector(".ct-title h1");
  const modeName=()=>{
    const active=!!organ;
    $("shell").dataset.motion=active?"on":"off";
    heading.textContent=active?"QNX organ inspector":"Stream failover";
    document.title=active?"QNX organ inspector · ECG Replay Lab":"QNX stream failover · ECG Replay Lab";
    put("organs",active?"Signal monitor":"Organ inspector");on($("organs"),active);
    $("demo").querySelector("span").textContent=active?"Show failover":"Replay incident";
    $("organs").title=active?"Return to the stream failover monitor":"Select an organ to inspect its QNX messages";
    $("copy").disabled=!study.bundled||active&&batch.identity!==motionHash;
    if(!active)inspector?.hide();
  };
  let peer,lastPeer=null,mirroring=false,priorCamera="both";
  const manual=()=>{if(touring||walk)pause();};
  function mirror(target,pose){
    if(!target||!paired||mirroring)return;
    mirroring=true;
    try{target.applyPose(pose);}finally{mirroring=false;}
  }
  const scene=continuityScene($("scene"),manual,p=>mirror(peer,p),item=>{
    if($("viewer").classList.contains("ct-expanded"))enlarge(false);
    choose(item,true);
  },lungs=>inspector?.attach(lungs));
  const treeButtons=all("tree");
  const mask=/^(?!0000)[01]{4}$/.test(query.get("tree"))?query.get("tree"):"1111";
  const tissues=Object.fromEntries(treeButtons.map((b,i)=>[b.dataset.ctTree,mask[i]==="1"]));
  function treeState(){
    const count=Object.values(tissues).filter(Boolean).length;
    for(const b of treeButtons){
      const pressed=tissues[b.dataset.ctTree];
      on(b,pressed);b.disabled=pressed&&count===1;
      b.title=b.disabled?"Keep at least one layer visible":(pressed?"Hide ":"Show ")+b.textContent.toLowerCase();
    }
    scene.showPulmonary(tissues);peer?.showPulmonary(tissues);
  }
  for(const b of treeButtons)b.onclick=()=>{
    if(touring)pause();
    const key=b.dataset.ctTree;
    tissues[key]=!tissues[key];treeState();sync();
  };
  treeState();
  const film=filmViewer({data,read,query,sync,onReady:()=>{if(camera==="film")readyState();},download,
    show:()=>{pause();tools.open("film");},
    showScan:()=>{pause();tools.open("scan");},
    compare:(ns=peakBreath())=>{
      stop();position=ns;priorCamera="film";
      setPair(!!gap,"film");paint();sync();
      if(matchMedia("(max-width:800px)").matches&&!$("viewer").classList.contains("ct-expanded"))
        $("viewer").scrollIntoView({block:"center"});
    }
  });
  const filmContext=()=>({run,id,ns:position,paired,gap});
  const graph=graphDisplay(study,seek);
  const delays=delayDisplay(seq=>{
    const f=run.workers[id].bySeq.get(seq);
    if(f)seek(f.received);
    else tools.open("frames",seq);
  });
  const notify=(s,delay=4200)=>{
    clearTimeout(alertTimer);put("notice",s);$("notice").hidden=!s;
    if(delay)alertTimer=setTimeout(()=>{$("notice").hidden=true;},delay);
  };

  function url(){
    const u=new URL("/organ-lab",offline?publicHost:location.origin);
    u.search=new URLSearchParams({view:"continuity",recording:study.recording,panel:panel(),compare:+paired,case:run.name,ns:position,stream:id==="E"?"pulse":"poll",
      camera,wall:peel,depth,inside:+reveal,rate:speed,tree:Object.values(tissues).map(Number).join(""),...film.state()});
    if(organ){
      u.searchParams.set("inspect",organ);
      if(caseGuide)u.searchParams.set("guide","1");
      if(organ==="R"&&frameAt(run,id,position)?.seq===routeFrame&&unsafe)u.searchParams.set("fault","1");
    }
    return u;
  }
  function sync(){
    if(!playing&&!touring&&(!organ||batch.identity===motionHash)&&(study.bundled||embedded?.textContent))replaceURL(url());
  }
  function fitKernel(){
    if(!kernel||!matchMedia("(max-width:800px)").matches||$("viewer").classList.contains("ct-expanded"))return;
    const viewer=$("viewer"),waves=$("waves");
    const span=waves.getBoundingClientRect().bottom-viewer.getBoundingClientRect().top;
    const space=window.innerHeight-document.querySelector(".ct-transport").offsetHeight-22;
    if(span<=space)viewer.scrollIntoView({block:"start"});
    else waves.scrollIntoView({block:"end"});
  }
  const drawKernel=kernelInspector({
    move:(key,ns)=>{id=key;seek(ns);},
    test:()=>{pause();tools.open("phase");}
  });
  function info(){
    const first=run.workers.E,second=run.workers.P;
    $("case").value=run.name;$("speed").value=String(speed);
    $("position").max=run.end;$("position").min=start();
    $("copy").disabled=!study.bundled||!!organ&&batch.identity!==motionHash;
    $("recording").querySelector('[value="local"]').hidden=!studies.local;
    for(const key of ["K2","T2"])$("recording").querySelector('[value="'+key+'"]').hidden=!studies[key];
    $("recording").value=study.recording;
    put("origin",!study.bundled?"Imported trace · Unattested":study.kernel?"QNX 8.0 · Kernel trace"+(study.offsetNs?" · Poll +10 ms":""):"Recorded on QNX 8.0");
    for(const key of paths){
      const w=run.workers[key];
      put("detect"+key,shortTime(w.confirm)+" to confirm");
      put("lost"+key,w.missed+" missed");
      put("total"+key,w.delivered+" / "+slots);
    }
    put("texit",sec(run.mark));put("tpulse","+"+shortTime(first.notice));
    put("tbackup","+"+ms(first.resume));put("tpoll","+"+ms(second.resume));
    const times=[run.mark,first.check.received,first.first.received,second.first.received];
    for(const [i,el] of stops.entries()){
      el.title=sec(times[i],9)+" · Jump to event";
      el.onclick=()=>{id=i===3?"P":"E";seek(times[i]);};
    }
    $("laneE").parentElement.title="2 seconds around the exit · "+ms(first.interval,3)+" between messages";
    $("laneP").parentElement.title="2 seconds around the exit · "+ms(second.interval,3)+" between messages";
    gap=compareFrame(run,data);
    if(!gap)paired=false;
    $("gap").disabled=!gap;$("loop").disabled=!gap;
    guided=incident(run,gap);
    function follow(e){id=e.id;seek(e.at);}
    sequence=sequenceView(run,follow,e=>{follow(e);tools.open("events");});
    preferred=null;
    debug=sourceDebug(study,run,e=>{
      if(e.path!=="M")id=e.path;
      seek(e.at,e);
    });
  }
  function explain(stage,selected){
    if(touring&&guided[chapter])return guided[chapter].slice(4);
    if(stage==="shared")return ["One publisher, two observers.","The application watches a QNX channel and also checks it once a second."];
    if(stage==="waiting")return id==="P"?
      ["Polling holds "+number(run.last)+".","The publisher exited. Its standby waits for the next timer check."]:
      ["Publisher exited.","The supervisor is waiting for a QNX disconnect pulse."];
    if(stage==="notice")return id==="E"?
      ["QNX delivered a disconnect pulse.","The application must confirm that the connection is dead."]:
      ["The poll timer fired.","The supervisor checks the original connection."];
    if(stage==="confirmed")return ["Dead connection confirmed.","ConnectServerInfo returned _NTO_COF_DEAD. The application arms its standby."];
    if(stage==="armed")return ["Standby ready.","The application received the activation reply. Waiting for "+number(selected.first.seq)+"."];
    if(id==="P")return ["Polling resumed at "+number(selected.first.seq)+".","The standby starts on the next scheduled frame. Missing samples stay blank."];
    if(position<run.workers.P.first.received)return ["Backup publishing.","QNX signaled the closed channel. The app confirmed it and switched to PID "+selected.pid+"."];
    return ["Both standbys are publishing.","The QNX pulse path missed "+selected.missed+" frames. Polling missed "+run.workers.P.missed+"."];
  }
  function paint(){
    const selected=run.workers[id],ns=position,f=frameAt(run,id,ns);
    if(!f)return;
    const w=run.workers[f.id],stage=stageAt(run,id,ns);
    const hold=selected.missed>0&&ns>=run.mark&&ns<selected.first.received&&ns>=(run.last+1)*period;
    if(lastSeq!==f.seq){
      lastSeq=f.seq;
      if(f.seq!==routeFrame||organ!=="R")unsafe=false;
      const frame=displayPose(data,organ?batch:motion,f.seq,!!organ&&unsafe);
      if(camera!=="film")scene.update(frame);
      put("seq",number(f.seq));put("sample",sec(f.seq*period)+" model");
      const [a,b,l,r]=f.samples.map(n=>(n/100).toFixed(1));
      put("value0",a);put("value1",b);put("value2","L "+l);put("right","R "+r);
      put("function",frame.heart.aortic_open?"Ejection":frame.heart.mitral_open?"Filling":"Valves closed");
      put("breath",frame.lung.left_ml_s+frame.lung.right_ml_s>0?"Inspiration":"Expiration");
    }
    const root=$("shell");
    const canSelect=!paired&&camera!=="film"&&!touring;
    if(caseGuide&&(organ!=="R"||camera!=="lungs"||paired||id!=="E"))caseGuide=false;
    const brief=caseGuide?"on":"off";
    if(root.dataset.guide!==brief)root.dataset.guide=brief;
    scene.enablePicker(canSelect,{pins:!!organ&&(!walk||caseGuide)});
    if(organ){
      inspector.paint({batch,organ,unsafe:unsafe&&f.seq===routeFrame&&organ==="R",study,run,f,id,hold,walk,guide:caseGuide,resume:resumeGuide});
      root.dataset.policy=unsafe&&f.seq===routeFrame?"sequence":"route";
    }else delete root.dataset.policy;
    root.dataset.stream=id;root.dataset.frame=f.seq;root.dataset.stage=stage;root.dataset.hold=String(hold);
    for(const el of selectors)on(el,el.dataset.ctPath===id);
    $("held").hidden=!hold;
    if(hold)put("age",ms(ns-f.received,0));
    put("publisher",(f.id==="M"?"Primary":"Backup")+" · PID "+w.pid);
    put("health",ns>=selected.exit.mark?"Complete":hold?"Frame held":stage==="shared"?"Publishing":stage==="resumed"?"Receiving":"Switching");
    const [message,explanation]=explain(stage,selected);
    put("event",message);put("caption",explanation);
    $("guide").hidden=!touring;
    if(touring)put("guide",(chapter+1)+" / "+guided.length+"   "+message+" "+explanation);
    put("gap",paired?"Single view":"Compare gap");
    on($("gap"),paired);
    $("gap").title=paired?"Restore the single anatomy view":"Freeze both displays at the same QNX time";
    if(paired)paintPair(ns);
    if(camera==="film")film.update(filmContext());
    put("time",sec(position));put("relative",organ?pathName(id)+" · "+number(f.seq):ns===run.mark?"Exit marker":
      shortTime(Math.abs(ns-run.mark))+(ns<run.mark?" before exit":" after exit"));
    $("position").value=position;
    $("position").setAttribute("aria-valuetext",sec(position,6)+", "+pathName(id)+", frame "+f.seq);
    for(const el of stops)on(el,el.dataset.ctStop===(
      ns===run.mark?"exit":ns===run.workers.E.check.received?"pulse":ns===run.workers.E.first.received?"backup":
        ns===run.workers.P.first.received?"poll":""));
    $("prev").disabled=ns<=start();$("next").disabled=ns>=selected.frames.at(-1).received;
    root.dataset.panel=panel();
    $("kernel").hidden=!kernel;
    on($("kbutton"),kernel);put("kbutton",kernel?"Signals":"Kernel");
    $("kbutton").title=kernel?"Return to signal traces":study.kernel?"Trace this frame in the QNX kernel":"Switch to the QNX kernel trace in recording K";
    $("kbutton").setAttribute("aria-expanded",String(kernel));
    if(kernel)drawKernel(run,id,f,ns);
    $("wave-pane").hidden=timing||ipc||kernel;$("delays").hidden=!timing;
    $("sequence").hidden=!ipc||code;
    $("debug").hidden=!ipc||!code;
    on($("step"),ipc&&code);put("step",ipc&&code?"IPC map":"Step C");
    $("step").title=ipc&&code?"Return to the QNX handoff":"Step through recorded C timestamps";
    if(ipc&&code)debug(ns,preferred);
    else if(ipc)sequence(ns);
    on($("ipc"),ipc);
    $("ipc").setAttribute("aria-expanded",String(ipc));
    $("ipc").setAttribute("aria-label",ipc?"Back to signal traces":"QNX IPC sequence");
    const link=$("ipc").querySelector("span"),ipcText=ipc?"Signals":"IPC";
    if(link.textContent!==ipcText)link.textContent=ipcText;
    $("ipc").title=ipc?"Return to signal traces":"Step through QNX messages and the C code";
    on($("clock"),timing);
    $("clock").setAttribute("aria-expanded",String(timing));
    $("clock").dataset.warn=String(selected.late.length>0&&!timing);
    const action=timing?"Signals":"Timing"+(selected.late.length?" · "+selected.late.length+" late":"");
    if($("clock").querySelector("span").textContent!==action)$("clock").querySelector("span").textContent=action;
    $("clock").title=timing?"Return to signal traces":"Inspect scheduled time to QNX receipt";
    if(timing)delays(selected,f);
    graph(run,id,ns);
  }
  function pose(next,animate=true){
    const wasFilm=camera==="film",projection=next==="film";
    if(organ&&(projection||paired))leaveInspector();
    const role=cameraOrgan(next);
    if(organ&&role&&role!==organ){organ=role;unsafe=false;lastSeq=null;}
    camera=next;
    const chest=next==="both"||next==="chest",cut=next==="section";
    const go=animate&&!reduced()&&!paired&&!wasFilm;
    mirroring=true;
    try{
      if(!projection)for(const item of paired?[scene,peer]:[scene]){
        if(cut)item.setSection({axis:"coronal",offset:depth},{animate:go});
        else item.setView(next,{animate:go});
      }
    }finally{mirroring=false;}
    film.update(projection?filmContext():null,true);
    if(wasFilm&&!projection){
      lastSeq=lastPeer=null;
      paint();
    }else if(paired)paintPair(position);
    for(const el of tabs)on(el,el.dataset.ctCamera===next);
    $("peel-label").hidden=$("peel").hidden=$("open").hidden=!chest&&!cut;
    $("peel").min=cut?-45:0;$("peel").max=cut?50:100;$("peel").value=cut?depth:peel;
    put("peel-label",cut?"Section depth":"Chest window");put("open",cut?depth+" mm":peel+"%");
    $("trees").hidden=next!=="lungs";
    $("valve-test").hidden=next!=="valve"&&next!=="heart";
    $("loop").hidden=(chest||cut||next==="lungs"||projection)&&!paired;
    $("reveal").hidden=cut||next==="valve"||next==="lungs"||projection;
    put("reveal",chest?"Airways":next==="heart"?"Chambers":"Vessels");
    $("viewer").dataset.view=next;
    if(wasFilm||projection)readyState();
    if(inspector&&!paired&&!touring)paint();
    sync();
  }
  function preparePair(){
    if(peer)return;
    peer=continuityScene($("peer"),manual,p=>mirror(scene,p));
    peer.showPulmonary(tissues);
    new MutationObserver(readyState).observe($("peer"),{attributes:true,
      attributeFilter:["data-anatomy","data-overview","data-section"]});
  }
  function setPair(value,next){
    paired=Boolean(value&&gap);
    $("viewer").dataset.pair=String(paired);
    $("peer").hidden=$("paired").hidden=!paired;
    lastPeer=lastSeq=null;
    if(paired){
      preparePair();peer.expose(peel);peer.setReveal(reveal);
    }
    pose(next,false);readyState();
  }
  function paintPair(at){
    const frames={E:frameAt(run,"E",at),P:frameAt(run,"P",at)};
    if(!frames.E||!frames.P)return;
    for(const path of paths){
      const item=frames[path];
      const f=displayPose(data,motion,item.seq);
      if(camera!=="film"&&path!==id&&lastPeer!==item.seq){peer.update(f);lastPeer=item.seq;}
      put("id"+path,number(item.seq));
      const type=camera==="valve"?(f.heart.aortic_open?"Valve open":"Valve closed"):
        camera==="brain"||camera==="section"?"Cerebral bed":camera==="lungs"||camera==="film"?"L / R ΔV":camera==="chest"?"Left lung":"Aortic pressure";
      const value=camera==="valve"?f.heart.aortic_ml_s.toFixed(1)+" mL/s":
        camera==="lungs"||camera==="film"?item.samples.slice(2).map(v=>(v/100).toFixed(1)).join(" / ")+" mL":
        camera==="chest"?(item.samples[2]/100).toFixed(1)+" mL":
        (item.samples[camera==="brain"||camera==="section"?1:0]/100).toFixed(1)+" mmHg";
      put("type"+path,type);put("read"+path,value);
    }
    const delta=(frames.E.seq-frames.P.seq)*20;
    put("delta",delta===0?"Same model sample":(delta>0?"Poll":"Pulse")+" trails by "+Math.abs(delta)+" ms of model time");
    $("paired").dataset.skew=String(delta!==0);
  }
  function playback(){
    $("play").innerHTML=icon(playing?"pause":"play");
    $("play").setAttribute("aria-label",playing?"Pause":"Play");
    $("play").title=(playing?"Pause":"Play")+" (Space)";
    $("demo").querySelector("span").textContent=touring?"End replay":organ?"Show failover":"Replay incident";
    $("demo").querySelector("use").setAttribute("href",touring?"#pause":"#play");
    $("speed").disabled=touring||looping||!!walk;
    $("speed").value=walk?"1":looping?"0.25":String(speed);
    on($("loop"),looping);put("loop",looping?"Stop loop":"Loop handoff · ¼×");
    $("shell").dataset.transport=touring?"incident":looping?"loop":playing?"playing":"paused";
  }
  function stop(){
    $("after").hidden=true;
    autoWalk=false;walk=0;resumeGuide=0;
    auto=false;playing=touring=looping=false;previous=null;chapter=-1;cancelAnimationFrame(raf);playback();
  }
  function pause(){
    const keep=caseGuide&&walkMs<8870?walk||resumeGuide:0;
    stop();resumeGuide=keep;paint();sync();
  }
  function seek(value,observation=null){
    preferred=observation;
    if(playing||auto||autoWalk)stop();
    $("after").hidden=true;
    position=Math.round(clamp(value,start(),run.end));paint();sync();
  }
  function step(direction){
    const list=run.workers[id].frames;
    const f=direction>0?list.find(f=>f.received>position):list.findLast(f=>f.received<position);
    seek(f?.received??position);
  }
  function tick(now){
    if(!playing)return;
    const dt=previous===null?0:Math.max(0,Math.min(170,now-previous));previous=now;
    if(walk){
      walkMs+=dt;
      if(walk===1){
        const i=179+Math.min(121,Math.floor(walkMs/20));
        position=run.workers.E.bySeq.get(i)?.received??position;
        if(walkMs>=2420){walk=2;unsafe=true;lastSeq=null;}
      }
      if(walk===2&&walkMs>=6120){walk=3;unsafe=false;lastSeq=null;}
      if(walkMs>=8870){pause();return;}
    }else if(touring){
      elapsed+=dt;
      if(elapsed>=guided[chapter][0]){
        if(chapter===guided.length-1){
          pause();
          const {E,P}=run.workers;
          put("summary","Missed · Pulse "+E.missed+" / Poll "+P.missed);
          $("show-film").hidden=!gap;
          $("show-kernel").title=study.kernel?"Open this recording’s QNX events":"Open recording K, a separate instrumented run";
          $("after").hidden=false;
          return;
        }
        elapsed-=guided[chapter++][0];
        ipc=chapter>=1&&chapter<=3;code=chapter===3;
        if(chapter===4&&gap){priorCamera=camera;setPair(true,gap.camera);}
        if(guided[chapter][6]==="lungs"&&paired)pose("lungs",false);
        if(chapter===guided.length-1&&paired)setPair(false,priorCamera);
      }
      const [duration,a,b,choice]=guided[chapter];
      id=choice;position=Math.round(a+(b-a)*(elapsed/duration));
    }else if(looping){
      const a=run.mark-215000000,b=Math.min(run.end,run.workers.P.first.received+335000000);
      position=a+(position-a+Math.round(dt*250000))%(b-a);
    }else{
      position=Math.min(run.end,position+Math.round(dt*speed*1e6));
      if(position>=run.end){pause();return;}
    }
    paint();raf=requestAnimationFrame(tick);
  }
  function play(guide=false){
    stop();
    if(guide)leaveInspector();
    playing=true;touring=guide;
    if(guide){
      kernel=timing=ipc=code=false;chapter=elapsed=0;position=guided[0][1];id="E";
      if(paired)setPair(false,priorCamera);
      if(gap)preparePair();
    }
    else if(position>=run.end)position=start();
    playback();paint();raf=requestAnimationFrame(tick);
  }
  function readyState(){
    if(camera==="film"){
      const status=film.status();
      ready=status==="yes";$("loading").hidden=ready;
      if(!ready)put("loading",status==="error"?"Projection unavailable. Select another view or retry X-ray.":"Checking QNX projection…");
      $("viewer").dataset.ready=status;
      if((ready||status==="error")&&auto&&!document.hidden)play(true);
      return;
    }
    const sets=(paired?[$("scene"),$("peer")]:[$("scene")]).map(el=>el.dataset);
    const failed=sets.some(set=>set.anatomy==="error"||set.overview==="unavailable"||set.section==="error");
    ready=sets.every(set=>["fallback","ready"].includes(set.anatomy)&&set.overview==="ready"&&set.section!=="loading")&&!failed;
    $("loading").hidden=ready;
    if(!ready)put("loading",failed?"3D reference unavailable. The recorded signals are still available.":"Loading 3D anatomy…");
    $("viewer").dataset.ready=ready?"yes":failed?"error":"loading";
    if((ready||failed)&&auto&&!document.hidden)play(true);
    else if((ready||failed)&&autoWalk&&!document.hidden)trial();
  }
  new MutationObserver(readyState).observe($("scene"),{attributes:true,
    attributeFilter:["data-anatomy","data-overview","data-section"]});
  function enlarge(value){
    $("viewer").classList.toggle("ct-expanded",value);
    document.body.classList.toggle("ct-large",value);
    $("enlarge").setAttribute("aria-label",value?"Restore monitor":"Expand anatomy");
    $("enlarge").title=value?"Restore monitor":"Expand anatomy";
    $("enlarge").innerHTML=icon(value?"compress":"expand");
    for(const el of document.querySelectorAll("header,.ct-bar,.ct-console,footer"))el.inert=value;
  }
  for(const el of tabs)el.onclick=()=>{if(touring||walk)pause();pose(el.dataset.ctCamera);};
  for(const el of all("focus"))el.onclick=()=>{if(touring)pause();pose(el.dataset.ctFocus);};
  for(const el of selectors)el.onclick=()=>{
    if(touring)stop();
    id=el.dataset.ctPath;paint();sync();
  };
  $("peel").oninput=()=>{
    if(touring)pause();
    if(camera==="section"){
      depth=+$("peel").value;pose(camera,false);
      put("open",depth+" mm");
    }else{
      peel=+$("peel").value;scene.expose(peel);peer?.expose(peel);put("open",peel+"%");
    }
    sync();
  };
  $("enlarge").onclick=()=>enlarge(!$("viewer").classList.contains("ct-expanded"));
  $("reset").onclick=()=>camera==="film"?film.reset():pose(camera);
  $("reveal").onclick=()=>{scene.setReveal(reveal=!reveal);peer?.setReveal(reveal);on($("reveal"),reveal);sync();};
  $("play").onclick=()=>playing?pause():play();
  $("demo").onclick=()=>touring?pause():play(true);
  $("prev").onclick=()=>step(-1);$("next").onclick=()=>step(1);
  function selectRun(name){
    stop();leaveInspector();const keep=paired;
    kernel=kernel&&Boolean(study.kernel);
    run=study.runs[name==="late"?1:0];lastSeq=null;info();
    if(kernel){
      const next=kernelStart(run,id);position=next.ns;id=next.id;
    }else position=paired?gap.ns:timing?run.workers[id].peak.received:ipc?run.workers[id].check.received:focus();
    if(keep&&camera==="film"){
      if(!kernel)position=peakBreath();
      setPair(paired,"film");
    }else if(keep)setPair(paired,paired?gap.camera:priorCamera);
    seek(position);
  }
  $("case").onchange=()=>selectRun($("case").value);
  $("recording").onchange=()=>{study=studies[$("recording").value];selectRun(run.name);};
  $("show-film").onclick=()=>film.inspectGap();
  $("show-kernel").onclick=()=>{
    const change=!study.kernel;
    if(change)study=traced;
    kernel=true;timing=ipc=code=false;
    selectRun(run.name);
    if(change)notify("Recording K · Separate QNX kernel capture. The original recording remains in the selector.");
    fitKernel();
  };
  $("kbutton").onclick=()=>{
    stop();timing=ipc=code=false;kernel=!kernel;
    if(kernel&&!study.kernel){
      study=traced;selectRun(run.name);
      notify("Recording K · Instrumented QNX run. The original recordings remain in the selector.");
    }else{paint();sync();}
    fitKernel();
  };
  $("clock").onclick=()=>{stop();kernel=ipc=false;timing=!timing;paint();sync();};
  $("ipc").onclick=()=>{stop();kernel=timing=code=false;ipc=!ipc;paint();sync();};
  $("step").onclick=()=>{
    stop();code=!(ipc&&code);ipc=true;kernel=timing=false;paint();sync();
    if(matchMedia("(max-width:800px)").matches)$("waves").scrollIntoView({block:"center"});
  };
  $("peak").onclick=()=>seek(run.workers[id].peak.received);
  $("late").onclick=()=>{
    const list=run.workers[id].late;
    if(list.length)seek((list.find(f=>f.received>position)??list[0]).received);
  };
  $("message").onclick=()=>{pause();tools.open("frames");};
  $("speed").onchange=()=>{speed=+$("speed").value;sync();};
  $("position").oninput=()=>seek(+$("position").value);
  $("loop").onclick=()=>{
    if(looping){pause();return;}
    stop();leaveInspector();position=run.mark-215000000;
    if(!paired&&gap){priorCamera=camera;setPair(true,camera);}
    looping=playing=true;playback();paint();raf=requestAnimationFrame(tick);
  };
  $("gap").onclick=()=>{
    stop();leaveInspector();
    if(paired)setPair(false,camera==="film"?"film":priorCamera);
    else if(camera==="film"&&gap){
      position=peakBreath();priorCamera=camera;setPair(true,"film");
    }else if(gap){
      priorCamera=camera;kernel=timing=ipc=false;position=gap.ns;id="P";
      setPair(true,gap.camera);
    }
    paint();sync();
  };
  $("copy").onclick=async()=>{
    pause();
    try{await navigator.clipboard.writeText(url().href);notify("Replay link copied. It opens on this QNX timestamp.");}
    catch{notify("Copy this replay link: "+url().href,0);}
  };
  tools=continuityTools({data,download,film,offlineTemplate,original,traced,shifted,verifyRecheck,query,
    current:()=>({study,run,id,ns:position,query:url().searchParams.toString(),link:study.bundled?url().href:null}),
    jump:(path,ns)=>{id=path;seek(ns);},
    investigate:target=>{
      stop();leaveInspector();lastSeq=null;
      if(target.study)study=target.study;
      kernel=Boolean(target.kernel&&study.kernel);
      run=study.runs.find(r=>r.name===target.case);info();
      timing=target.timing;ipc=false;id=target.id;position=target.ns;priorCamera="both";
      setPair(target.paired,target.camera);
      seek(position);
      if(timing)$("message").focus({preventScroll:true});
      if(kernel)fitKernel();
      else if(!matchMedia("(min-width:801px)").matches)
        $(timing?"waves":"viewer").scrollIntoView({block:"center"});
    },
    install:async value=>{
      if(["K2","T2"].includes(value.recording))await verifyRecheck();
      if(!value.bundled)studies.local=value;
      study=studies[value.recording];kernel=Boolean(study.kernel);timing=ipc=code=false;id="E";selectRun("early");
      notify(study.bundled?"Bundled recording restored.":"Imported locally. The structure and payloads match. Origin is not authenticated.");
    },
    card:()=>{
      const other=id==="E"?"P":"E";
      const projections={[id]:camera==="film"?film.snapshot(id):scene.snapshot(1440,paired?1:1.63)};
      if(paired)projections[other]=camera==="film"?film.snapshot(other):peer.snapshot(1440,1);
      return incidentCard({study,run,id,ns:position,camera,projections,data});
    },
    snapshot:()=>camera==="film"?film.snapshot(id,true):scene.snapshot(1970,1)
  });
  $("delta").onclick=()=>{pause();tools.open("impact");};
  $("trace").onclick=()=>{pause();tools.open("events");};
  $("inspect").onclick=()=>{if(organ)inspector.proof("tx");else{pause();tools.open(timing?"frames":"events");}};
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden&&playing)pause();
    else if(!document.hidden)readyState();
  });
  document.addEventListener("keydown",e=>{
    if(e.ctrlKey||e.metaKey||e.altKey||document.querySelector("dialog[open]"))return;
    if(e.key==="Escape"){
      if($("viewer").classList.contains("ct-expanded")){enlarge(false);$("enlarge").focus();}
      else if(touring||walk)pause();
      return;
    }
    if(e.target.matches("input,select,textarea")||e.target.closest("#ct-scene"))return;
    if(caseGuide){
      if(e.key===" "&&!e.target.closest("button,a")){e.preventDefault();guidePlay();}
      if(e.key==="ArrowLeft"||e.key==="ArrowRight"){
        e.preventDefault();
        const stage=Number(document.getElementById("mv-guide").dataset.step);
        const target=clamp(stage+(e.key==="ArrowLeft"?-1:1),1,3);
        guideAction(target);
        document.getElementById("mv-steps").children[target-1].focus({preventScroll:true});
      }
      return;
    }
    if(e.key===" "&&!e.target.closest("button,a")){e.preventDefault();playing?pause():play();}
    else if(e.key==="ArrowLeft"||e.key==="ArrowRight"){e.preventDefault();step(e.key==="ArrowLeft"?-1:1);}
  });
  function leaveInspector(){
    if(!organ)return;
    organ=null;unsafe=false;caseGuide=false;lastSeq=null;modeName();
  }
  function choose(next,picked=false){
    stop();
    if(paired)setPair(false,camera==="film"?"both":camera);
    if(camera==="film")pose("both",false);
    if(next!==organ)unsafe=false;
    organ=next;lastSeq=null;modeName();
    const isolated=cameraOrgan(camera);
    if(!picked&&isolated&&isolated!==next)pose(({H:"heart",B:"brain",L:"lungs",R:"lungs"})[next]);
    paint();sync();
    if(picked&&matchMedia("(max-width:800px)").matches)
      document.getElementById("mv-dock").scrollIntoView({block:"nearest"});
  }
  function policy(useSequence){
    stop();unsafe=useSequence;lastSeq=null;paint();sync();
  }
  function guideAction(step){
    stop();
    caseGuide=step!==-1;
    if(caseGuide){
      const selected=organ==="R"&&id==="E"?frameAt(run,id,position)?.seq:null;
      const keep=!step&&selected>=179&&selected<routeFrame&&camera==="lungs";
      if(!step)step=selected===routeFrame?(unsafe?2:3):1;
      if(!run.workers.E.bySeq.has(179)||!run.workers.E.bySeq.has(routeFrame)){
        study=original;run=study.runs[0];info();
      }
      organ="R";id="E";unsafe=step===2;modeName();
      if(!keep)position=run.workers.E.bySeq.get(step===1?179:routeFrame).received;
      if(!tissues.lobes){tissues.lobes=true;treeState();}
      if(camera!=="lungs")pose("lungs",false);
    }
    lastSeq=null;paint();sync();
  }
  function guidePlay(){
    if(walk){pause();return;}
    if(resumeGuide){
      walk=resumeGuide;resumeGuide=0;playing=true;previous=null;
      playback();paint();raf=requestAnimationFrame(tick);
    }else trial(true);
  }
  function trial(manualStart=false){
    if(walk){pause();return;}
    stop();id="E";
    if(!run.workers.E.bySeq.has(routeFrame)){
      study=original;run=study.runs[0];info();
    }
    organ="R";unsafe=false;modeName();
    const moving=(manualStart||!reduced())&&run.workers.E.bySeq.has(179);
    position=run.workers.E.bySeq.get(moving?179:routeFrame).received;
    if(!tissues.lobes){tissues.lobes=true;treeState();}
    if(paired)setPair(false,"lungs");
    else pose("lungs",false);
    walkMs=0;walk=moving?1:0;playing=moving;unsafe=!moving;lastSeq=null;
    playback();paint();
    if(moving)raf=requestAnimationFrame(tick);else sync();
  }
  const audit=mountValveAudit({download,pause,compare:ns=>{
    stop();id="E";position=ns;
    if(!paired)priorCamera=camera;
    setPair(true,"valve");paint();sync();
    if(matchMedia("(max-width:800px)").matches)$("viewer").scrollIntoView({block:"center"});
  }});
  const valve=()=>audit(study,run,organ?batch:motion,!!gap);
  $("valve-test").onclick=valve;
  $("organs").onclick=()=>{
    if(organ){stop();leaveInspector();paint();sync();}
    else choose(cameraOrgan(camera)??"H");
  };
  inspector=mountMotionInspector({data,offline,offlineTemplate,bundled:motion,download,pause,choose,focus:pose,trial,policy,valve,guideAction,guidePlay,
    jump:receipt=>{stop();lastSeq=null;unsafe=false;seek(receipt.received);},
    replace:value=>{batch=value;lastSeq=null;modeName();paint();sync();}});
  modeName();
  scene.expose(peel);scene.setReveal(reveal);on($("reveal"),reveal);
  info();setPair(paired,camera);paint();playback();readyState();
  if(query.get("test")==="valve"){
    stop();pose("valve",false);audit(study,run,organ?batch:motion,!!gap);
  }else if(query.get("test")==="projection"){stop();tools.open("film");}
  else if(query.get("test")==="scan"){stop();tools.open("scan");}
  else if(query.get("test")==="timer"){stop();tools.open("phase");}
  else if(kernel&&!auto)requestAnimationFrame(fitKernel);
}
