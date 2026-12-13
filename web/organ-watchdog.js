// Full-screen paired QNX replay. Only the look of the virtual display is
// modeled here. Decisions, lane events and all test counts come from WATCH1.
import {guidedReplay,tripLayout,scoreLayout} from "./organ-watchdog-tour.js";
import {enterFlight,flightScan,cancelArrival} from "./organ-arrival.js";
import {signalScene} from "./organ-flight.js";
import {timeline,pressureStrip,extent} from "./organ-watchdog-plot.js";
import {loadStudy,watchdogTools} from "./organ-watchdog-tools.js";
import {budgets,holds,lanes,sweep,chooseDeadline,milliseconds as ms} from "./watchdog-data.js";
import {reference} from "./organ-sensor-data.js";

const $=id=>document.getElementById("wd-"+id);
const put=(id,value)=>{if($(id).textContent!==String(value))$(id).textContent=value;};
const pressed=(el,yes)=>el.setAttribute("aria-pressed",String(yes));
const icon=id=>`<svg aria-hidden="true"><use href="#${id}"/></svg>`;
const svg=d=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const clock=svg("M12 6a8 8 0 1 1-.01 0M12 6V2m-2 0h4m-2 12 3-4m3-2 2-2");
const next=svg("M4 12h15m-6-6 6 6-6 6");
const back=svg("M20 12H4m7-7-7 7 7 7");
const chip=svg("M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3m7 4h-3m3 6h-3M9 19v3m6-3v3M2 9h3m-3 6h3");
const options=Array.from({length:16},(_,i)=>`<option value="${i+1}">${i+1} / 16</option>`).join("");
const layout=`<dialog id="wd-screen" aria-labelledby="wd-title">
  <div class="wd-root">
    <div class="wd-head">
      <button id="wd-back" aria-label="Back to wrist replay">${back} <span>Wrist replay</span></button>
      <h2 id="wd-title" tabindex="-1" autofocus>Signal flight</h2>
      <span class="wd-verified" id="wd-origin">Verifying captures…</span>
      <div class="wd-actions">
        <button id="wd-tour" disabled>${icon("play")}<span>Guided run</span></button>
        <button id="wd-race" aria-label="Pulse race" title="Pulse race">${svg("M4 7h16m-5-4 5 4-5 4M20 17H4m5-4-5 4 5 4")} <span>Pulse race</span></button>
        <button id="wd-timer" title="Timer check" aria-label="Timer check">${clock} <span>Timer check</span></button>
        <button id="wd-evidence">${icon("inspect")} Evidence</button>
        <button id="wd-copy" class="icon" title="Copy replay link" aria-label="Copy replay link">${icon("link")}</button>
        <button id="wd-kit" aria-label="Developer kit">${icon("down")} <span>Developer kit</span></button>
      </div>
    </div>
    <div id="wd-loading" role="status">Checking the guest recordings and C sources…</div>
    <div class="wd-main" id="wd-main" hidden>
      <section class="wd-scene" aria-label="3D signal path">
        <div class="wd-field" id="wd-field">
          <div id="wd-world" class="fl-world"></div>
          <div id="wd-scan" aria-hidden="true"></div>
          <div class="wd-upper">
            <div class="wd-live"><i></i><span id="wd-step">Virtual link</span></div>
            <div class="wd-views" role="group" aria-label="Signal camera">
              <button id="wd-wide">Body</button><button id="wd-heart">Heart</button><button id="wd-band">Band</button>
            </div>
            <button id="wd-expand" class="icon" aria-label="Expand 3D view" title="Expand 3D view">${icon("expand")}</button>
          </div>
          <div class="wd-hud">
            <span class="wd-eyebrow" id="wd-hud-label"></span>
            <strong id="wd-hud-title"></strong>
            <span id="wd-hud-detail"></span>
            <div id="wd-mini"><i></i><b></b><em></em></div>
          </div>
          ${scoreLayout}
          <div class="wd-inset" id="wd-inset" hidden><div class="wd-bar"><h4>QNX pulse timing</h4><output id="wd-slip"></output></div>
            <div id="wd-live-timing"><svg aria-hidden="true"></svg><div class="wd-cursor"></div></div>
          </div>
          <div id="wd-progress" role="status">Building the 3D scene…</div>
          <div class="wd-readout">
            <div id="wd-pressure"><div><span>Aortic pressure</span><strong><b></b> mmHg</strong></div><canvas aria-hidden="true"></canvas></div>
            <div class="wd-seq"><span>Band · Packet ID</span><strong id="wd-packet"></strong></div>
          </div>
        </div>
        ${tripLayout}
        <div class="wd-deck">
          <div class="wd-play">
            <button class="primary" id="wd-play" disabled>${icon("play")} <span>Follow signal</span></button>
            <button id="wd-reset" class="icon" title="Reset view & replay" aria-label="Reset view and replay">${icon("reset")}</button>
            <div class="wd-scrub"><input type="range" min="0" max="10000" value="0" id="wd-position" aria-label="Signal flight position">
              <div><span>Heart</span><span>Band</span><span>QNX</span></div>
            </div>
          </div>
          <div class="wd-caption"><span id="wd-caption"></span><span id="wd-counter"></span></div>
        </div>
      </section>
      <section class="wd-desk" aria-label="QNX deadline experiment">
        <div class="wd-title-row">
          <h3>Display watchdog</h3>
          <div class="wd-views" role="group" aria-label="Recording" id="wd-vms">
            <button id="wd-a">A · 2 vCPU</button><button id="wd-b">B · 1 vCPU</button>
            <button id="wd-c" title="Repeat the one-vCPU experiment">C · Repeat</button>
            <button id="wd-local" hidden>Local</button>
          </div>
        </div>
        <div class="wd-story" id="wd-story" role="status">
          <span class="wd-verdict" id="wd-verdict"></span>
          <div><strong id="wd-outcome"></strong><p id="wd-why"></p></div>
        </div>
        <div class="wd-settings">
          <div><span>Pulse receiver</span><div class="wd-views" role="group" aria-label="Watchdog receiver">
            <button id="wd-shared">Shared</button><button id="wd-separate">Separate</button>
          </div></div>
          <label>Handler hold<select id="wd-hold">${holds.map(h=>`<option value="${h}">${h} ms · ${h===84?"stall":"control"}</option>`).join("")}</select></label>
          <label>Run<select id="wd-run">${options}</select></label>
        </div>
        <div class="wd-measure">
          <div class="wd-bar"><h4>QNX message timing</h4><output id="wd-clock"></output></div>
          <div id="wd-timing" aria-label="Select time in the QNX recording">
            <svg aria-hidden="true"></svg><div class="wd-cursor"></div>
          </div>
          <div class="wd-marks" role="group" aria-label="Jump to event">
            <button id="wd-to-due"><span>Deadline</span><b></b></button>
            <button id="wd-to-check"><span>Pulse check</span><b></b></button>
            <button id="wd-to-close"><span>Close</span><b></b></button>
            <button id="wd-to-return"><span>Returned</span><b></b></button>
          </div>
        </div>
        <div class="wd-sweep">
          <div class="wd-bar"><h4>Deadline sweep</h4><span id="wd-total"></span></div>
          <div class="wd-grid" id="wd-grid" role="group" aria-label="Deadline in milliseconds">
            ${budgets.map(b=>`<button id="wd-ms-${b}"><b>${b}<small> ms</small></b><i></i><span></span></button>`).join("")}
          </div>
          <div class="wd-require"><span id="wd-count"></span><button id="wd-rules" title="Show timing contract">Test rules</button></div>
        </div>
        <div class="wd-next"><button id="wd-issue"></button><button id="wd-next" class="primary"><span></span>${next}</button></div>
      </section>
    </div>
    <div class="wd-foot" id="wd-foot"><span>${chip} <span id="wd-stamp"></span></span><span>Synthetic signals · Virtual wrist · Recorded guest timing</span></div>
  </div>
  <div id="wd-notice" hidden role="status"></div>
</dialog>`;

const limit=(v,min=0,max=1)=>Math.max(min,Math.min(v,max));
const ease=t=>(t=limit(t),t*t*(3-2*t));
const heads={
  miss:["Missed","The handler is busy when the timer expires."],
  extra:["Unwanted","The watchdog alerts during a normal hold."],
  late:["Late","The alert leaves too little time."],
  quiet:["Quiet","The control finishes without an alert."],
  warn:["On time","The watchdog catches the stall."]
};
const heartEnd=2700,linkEnd=5650,finish=11750;
const runDuration=finish-linkEnd;
const cams={wide:-1,heart:0,band:1};
const pct=v=>100*limit(v)+"%";
const interval=ns=>ns>=1e6?ms(ns,1)+" ms":ns>=1000?(ns/1000).toFixed(1)+" µs":ns+" ns";

export function watchdogView({data,tables,read,download,replaceURL,url,onBack}){
  document.body.insertAdjacentHTML("beforeend",layout);
  const screen=$("screen"),world=$("world");
  let capture,study,scene,tools,task,grade,selected,local,raceOrbit;
  let run=1,hold=84,budget=24,lane="shared",cam="wide",immersive=false;
  let guideRequest=false,tripClock=null,stopScan;
  let t=0,ns=0,anim=0,lastTick=0,ready=false,requested=false,serial=0,noticeTimer;
  const tour=guidedReplay({
    begin(){
      pause();notify("");world.inert=true;screen.classList.add("wd-guiding");$("walk").hidden=false;
      expand(true);
    },
    choose(index,receiver,deadline,delay,repeat){
      capture=[...study.guests,study.repeat][index];
      lane=receiver;budget=deadline;hold=delay;run=repeat;
      panel();return grade;
    },
    draw(index,f,clock){
      tripClock=clock;
      if(index===0){t=finish*f;cam="follow";render();return;}
      const p=selected.pair[lane].checked,limitNs=extent(selected);
      // Hold the exact check for inspection, including an alarm only a few
      // microseconds before close. Never move the measured timestamp.
      const at=f<.43?Math.round(p*ease(f/.43)):f<.74?p:
        Math.round(p+(limitNs-p)*ease((f-.74)/.26));
      t=linkEnd+runDuration*at/limitNs;cam="band";render(at);
    },
    done(showProof){
      tripClock=null;guideRequest=false;world.inert=false;screen.classList.remove("wd-guiding");
      $("walk").hidden=true;expand(false);playLabel();stamp();
      $("tour").focus({preventScroll:true});
      if(showProof)openTool("proof");
    }
  });
  const graph=timeline($("timing"),seek);
  const overlay=timeline($("live-timing"),value=>{
    if(tour.open())tour.close();
    seek(value);
  });
  const pressure=pressureStrip($("pressure"),tables);
  const getState=()=>({study,capture,grade,selected,budget,lane,run,hold});
  function notify(value){
    put("notice",value);$("notice").hidden=!value;clearTimeout(noticeTimer);
    if(value)noticeTimer=setTimeout(()=>{$("notice").hidden=true;},4700);
  }
  function link(){
    const loc=url();
    loc.search="?view=sensors&replay=watchdog";
    if(capture===local)return loc;
    if(capture.id!=="A")loc.searchParams.set("vm",capture.id);
    if(lane!=="shared")loc.searchParams.set("lane",lane);
    if(budget!==24)loc.searchParams.set("deadline",budget);
    if(run!==1)loc.searchParams.set("run",run);
    if(hold!==84)loc.searchParams.set("hold",hold);
    if(t>=linkEnd)loc.searchParams.set("ns",ns);
    else if(t>0)loc.searchParams.set("flight",Math.round(t));
    if(immersive)loc.searchParams.set("stage","3d");
    if(cam!=="follow"&&cam!=="manual"&&(cam!=="wide"||t>0))loc.searchParams.set("focus",cam);
    tools?.location(loc.searchParams);
    return loc;
  }
  function stamp(){if(screen.open&&capture&&!anim&&!screen.classList.contains("wd-guiding"))replaceURL(link());}
  function status(){
    const {trial:r,pair:p,lead,status}=selected;
    const event=p[lane],remaining=r.closed-event.checked;
    const label=heads[status];
    let why;
    if(status==="miss")why=lane==="shared"
      ?"One thread handles the request and checks its timer. The check runs after MsgReply."
      :"The check finds no pending request at the selected deadline.";
    else if(status==="late")why=`Only ${ms(lead,3)} ms remain before close. This test requires at least 12 ms.`;
    else if(status==="extra")why=`Requested ${hold} ms, actually pending for ${ms(r.closed,3)} ms. The workload rule requires silence.`;
    else if(status==="quiet")why=`The ${hold} ms control stays quiet. Check the full sweep for missed stalls.`;
    else why=`The second thread warns ${ms(remaining,3)} ms before close, while the request is still pending.`;
    $("story").dataset.pass=selected.ok?"yes":"no";
    put("verdict",label[0]);put("outcome",label[1]);put("why",why);
  }
  function nextStep(){
    if(lane==="shared")return ["Try separate thread",()=>change({lane:"separate",event:"check"})];
    if(capture===study.repeat)return ["Explain sweep",()=>openTool("proof")];
    const first=chooseDeadline(capture===local?local:study.guests[0],lane);
    if(first===null)return ["Inspect recording",()=>openTool("evidence")];
    if(budget!==first)return [(capture===local?"Find first pass":"Tune on A"),()=>change({
      capture:capture===local?local:study.guests[0],budget:first,hold:84,event:"check"})];
    if(capture===study.guests[0])return ["Test on B",()=>change({capture:study.guests[1],hold:84,event:"check"})];
    if(capture===study.guests[1])return ["Try repeat C",()=>pickRepeat()];
    return ["View test report",()=>openTool("report")];
  }
  function pickRepeat(){
    const worst=sweep(study.repeat,lane).find(g=>g.budget===budget).results
      .filter(r=>!r.ok).sort((a,b)=>b.trial.closed-a.trial.closed)[0]?.trial;
    change({capture:study.repeat,run:worst?.run??1,hold:worst?.hold??84,event:"check"});
  }
  function panel(){
    const grades=sweep(capture,lane);
    grade=grades.find(g=>g.budget===budget);
    selected=grade.results.find(r=>r.trial.hold===hold&&r.trial.run===run);
    const {trial:r,pair:p}=selected;
    for(const [i,id] of ["a","b","c","local"].entries())pressed($(id),capture===[...study.guests,study.repeat,local][i]);
    $("local").hidden=!local;
    $("race").disabled=$("copy").disabled=capture===local;
    $("copy").title=capture===local?"Local captures stay on this device":"Copy replay link";
    for(const key of lanes)pressed($(key),lane===key);
    $("run").value=run;$("hold").value=hold;
    put("origin",capture===local?"Local · Unverified":"QNX 8.0 · Recorded");
    put("stamp",`PID ${capture.server} · TID ${capture.thread} / ${capture.observer} · CLOCK_MONOTONIC`);
    status();graph.draw(selected);overlay.draw(selected);
    for(const [id,at] of Object.entries({due:p.due,check:p[lane].checked,close:r.closed,return:r.returned})){
      const btn=$("to-"+id);
      btn.querySelector("b").textContent=ms(at,3)+" ms";btn.title=ms(at,6)+" ms since MsgReceive";
      btn.onclick=()=>seek(at);
    }
    for(const g of grades){
      const b=$("ms-"+g.budget);
      pressed(b,g===grade);b.dataset.pass=g.ok?"yes":"no";
      b.querySelector("i").style.setProperty("--passed",pct(g.passed/64));
      b.querySelector("span").textContent=g.passed+"/64";
      b.title=`${g.counts.miss} missed, ${g.counts.late} late, ${g.counts.extra} unwanted alerts`;
      b.setAttribute("aria-label",`${g.budget} milliseconds. ${g.passed} of 64 tests pass. ${b.title}.`);
      b.onclick=()=>change({budget:g.budget,event:"check"});
    }
    const counts=grade.counts;
    put("total",grade.passed+"/64 passed");
    put("count",`${counts.warn}/16 on time · ${counts.extra}/48 unwanted alerts`);
    const fail=grade.results.find(r=>!r.ok);
    put("issue",fail?"First failure":"Least warning");
    $("issue").onclick=()=>{
      const item=fail||grade.results.filter(r=>r.trial.hold===84).sort((a,b)=>a.lead-b.lead)[0];
      change({run:item.trial.run,hold:item.trial.hold,event:"check"});
    };
    const [text,action]=nextStep();
    $("next").querySelector("span").textContent=text;$("next").onclick=action;
    const mini=$("mini").children;
    mini[1].style.left=pct(p.due/extent(selected));mini[2].style.left=pct(r.closed/extent(selected));
    world.dataset.lane=lane;
  }
  function render(exact=null){
    const {trial:r,pair:p}=selected;
    const measured=t>=linkEnd,heart=t<heartEnd;
    const u=limit((t-heartEnd)/(linkEnd-heartEnd));
    const progress=t===0?1:u;
    const model=heart?2472+840*limit(t/heartEnd):3312+u*48;
    const at=ns=exact??Math.round(limit((t-linkEnd)/runDuration)*extent(selected));
    const event=p[lane],checked=measured&&at>=event.checked,waiting=measured&&at<r.closed;
    const alarm=checked&&event.alarm&&waiting,delivered=measured&&at>=r.returned;
    const inView=cam==="follow"?(heart?-1+ease(t/(heartEnd*.91)):u):cams[cam]??null;
    const id=delivered?"00280":"00279";
    const preset=cam==="follow"?inView:cams[cam];
    $("field").style.setProperty("--isolate",String(immersive?ease((preset-.61)/.38)||0:0));
    scene.render({model,progress,signal:!heart&&!measured,alarm,delivered,camera:inView,
      playhead:(tripClock??t)/1000,focus:immersive,directing:tour.open()});
    pressure(heart?model:3312);
    graph.move(at);overlay.move(at);
    $("inset").hidden=!immersive||!measured;
    put("slip",`${hold} ms hold`);
    put("packet",id);
    $("field").dataset.status=alarm?"alarm":delivered?"delivered":"pending";
    put("step",measured?"QNX replay":heart?"Aortic source":"Virtual link");
    put("counter",measured?"+"+ms(at)+" ms":Math.round(model/4)*4+" ms");
    put("caption",measured?
      delivered?"MsgSend returned · Packet 00280":alarm?"Alert raised · 00279 held":waiting?"MsgSend waiting · 00279 held":"Handler closed · Awaiting return":
      heart?"Synthetic pressure · One heartbeat":"Simulated data path · 48 ms offset");
    put("clock",measured?"+"+ms(at)+" ms":"From MsgReceive");
    put("hud-label",measured?(lane==="shared"?"Shared handler":"Separate thread")+" · "+budget+" ms":
      heart?"Aortic pressure · Model time":"Synthetic data link");
    put("hud-title",measured?
      alarm?"Alert raised":delivered?"Packet delivered":waiting?"Display waiting":"Reply in progress":
      heart?"A single heartbeat":"Packet 00280");
    put("hud-detail",measured?
      (delivered&&checked?heads[selected.status][0]+" · ":alarm?interval(r.closed-at)+" to close · ":"")+"+"+ms(at)+" ms":
      heart?Math.round(model/4)*4+" ms":"Model offset · "+Math.round(u*48)+" / 48 ms");
    $("mini").hidden=!measured;
    $("mini").firstElementChild.style.width=pct(at/extent(selected));
    $("position").value=Math.round(t*10000/finish);
    $("position").setAttribute("aria-valuetext",$("caption").textContent+" at "+$("counter").textContent);
    for(const key of Object.keys(cams))pressed($(key),cam===key);
  }
  function playLabel(){
    $("play").querySelector("use").setAttribute("href",anim?"#pause":"#play");
    $("play").querySelector("span").textContent=anim?"Pause":t===0||t>=finish?"Follow signal":"Resume";
  }
  function pause(){
    requested=false;
    if(anim){cancelAnimationFrame(anim);anim=0;playLabel();stamp();}
  }
  function frame(time){
    if(!anim)return;
    if(lastTick)t=Math.min(finish,t+Math.min(110,time-lastTick));
    lastTick=time;
    render();
    if(t>=finish)pause();else anim=requestAnimationFrame(frame);
  }
  function start(){
    if(!ready){requested=true;return;}
    if(t>=finish||t===0){t=0;cam="follow";}
    lastTick=0;anim=requestAnimationFrame(frame);playLabel();
  }
  function seek(value){
    pause();
    t=linkEnd+runDuration*limit(value/extent(selected));cam="band";
    render(value);playLabel();stamp();
  }
  function change(values){
    pause();
    lane=values.lane??lane;budget=values.budget??budget;run=values.run??run;
    hold=values.hold??hold;capture=values.capture??capture;
    panel();
    if(values.event==="check")seek(values.when??selected.pair[lane].checked);
    else {render();playLabel();stamp();}
  }
  function expand(on){
    immersive=on;screen.dataset.mode=on?"stage":"desk";
    const name=on?"Exit 3D view":"Expand 3D view";
    $("expand").setAttribute("aria-label",name);$("expand").title=name;
    $("expand").querySelector("use").setAttribute("href",on?"#compress":"#expand");
    $("screen").scrollTop=0;
    if(selected)render(t>=linkEnd?ns:null);
    stamp();
  }
  function openTool(name,query){
    if(!tools||!capture)return;
    pause();guideRequest=false;tools.open(name,query);stamp();
  }
  $("position").oninput=()=>{
    pause();t=finish*Number($("position").value)/10000;cam="follow";
    render();playLabel();stamp();
  };
  $("tour").onclick=()=>{if(tour.open())tour.close();else tour.start();};
  $("play").onclick=()=>{if(anim)pause();else start();};
  $("reset").onclick=()=>{pause();t=0;cam="wide";scene.reset();render();playLabel();stamp();};
  $("expand").onclick=()=>expand(!immersive);
  for(const key of Object.keys(cams))$(key).onclick=()=>{
    cam=key;scene.reset();render(t>=linkEnd?ns:null);stamp();
  };
  for(const key of lanes)$(key).onclick=()=>change({lane:key,event:"check"});
  $("c").onclick=pickRepeat;
  ["a","b","local"].forEach((key,i)=>$(key).onclick=()=>change({capture:i===2?local:study.guests[i],event:"check"}));
  for(const key of ["hold","run"])$(key).onchange=()=>change({[key]:Number($(key).value),event:"check"});
  for(const key of ["timer","evidence","kit","rules","race"])$(key).onclick=()=>openTool(key);
  $("copy").onclick=async()=>{
    if(!capture||capture===local||!tools)return;
    pause();
    try{await navigator.clipboard.writeText(link().href);notify("Replay link copied.");}
    catch{notify("Could not copy. Use the address bar to share this replay.");}
  };
  function backToWrist(){
    cancelArrival();stopScan?.(true);tour.close();guideRequest=false;pause();serial++;notify("");screen.close();document.body.classList.remove("wd-open");onBack();
  }
  $("back").onclick=backToWrist;
  screen.addEventListener("cancel",event=>{
    if(event.target===screen){event.preventDefault();if(tour.open())tour.close();else if(immersive)expand(false);else backToWrist();}
  });
  screen.addEventListener("keydown",event=>{
    if(tour.open()){
      if(event.key===" "&&!event.target.closest("button,input")){event.preventDefault();$("guide-play").click();}
      return;
    }
    if(!capture||event.ctrlKey||event.metaKey||event.altKey||event.target.closest("input,select,textarea,canvas")||
      screen.querySelector("dialog[open]"))return;
    if(event.key===" "&&!event.target.closest("button")){event.preventDefault();$("play").click();}
    else if(event.key==="ArrowLeft"||event.key==="ArrowRight"){
      event.preventDefault();seek(limit(ns+(event.key==="ArrowRight"?1:-1)*1e6,0,extent(selected)));
    }else if(event.key==="f"||event.key==="F"){event.preventDefault();expand(!immersive);}
  });
  document.addEventListener("visibilitychange",()=>{if(document.hidden)pause();});
  window.addEventListener("pagehide",pause);
  new ResizeObserver(()=>{if(screen.open&&selected)pressure(t<heartEnd?2472+840*t/heartEnd:3312);}).observe($("pressure"));
  function checkReady(){
    if(!screen.open||!study||!world.dataset.overview||!world.dataset.anatomy||world.dataset.anatomy==="loading")return;
    stopScan?.();stopScan=null;
    ready=true;$("play").disabled=$("tour").disabled=false;
    const loaded=["ready","fallback"].includes(world.dataset.anatomy)&&world.dataset.overview==="ready";
    $("progress").hidden=loaded;
    if(!loaded)put("progress","Atlas unavailable. The recorded timing is still playable.");
    if(guideRequest&&screen.open){guideRequest=false;tour.start();}
    else if(requested&&screen.open)start();
  }
  function choose(query,key,allowed,fallback){
    const value=query.get(key);
    return allowed.find(n=>String(n)===value)??fallback;
  }
  return async function open(query=new URLSearchParams()){
    const id=++serial;
    guideRequest=false;$("tour").disabled=true;
    enterFlight(screen);
    screen.showModal();document.body.classList.add("wd-open");screen.scrollTop=0;
    $("main").hidden=true;$("loading").hidden=false;put("loading","Checking the guest recordings and C sources…");
    for(const key of ["timer","evidence","kit","copy","race"])$(key).disabled=true;
    try{
      if(!task)task=loadStudy(read);
      study=await task;
      if(id!==serial)return;
      const before=reference(tables,3348,4),after=reference(tables,3360,4);
      if(before.seq!==279||before.q!==10915131300||before.row!==195||
         after.seq!==280||after.q!==10859856500||after.row!==198)throw Error("Wrist source mismatch.");
      capture=query.get("vm")==="C"?study.repeat:study.guests[query.get("vm")==="B"?1:0];
      lane=choose(query,"lane",lanes,"shared");budget=choose(query,"deadline",budgets,24);
      hold=choose(query,"hold",holds,84);run=choose(query,"run",Array.from({length:16},(_,i)=>i+1),1);
      t=0;ns=0;cam="wide";requested=false;
      $("main").hidden=false;$("loading").hidden=true;
      guideRequest=query.get("guide")==="1"&&!query.has("panel");
      if(!ready){stopScan?.(true);stopScan=flightScan($("scan"),guideRequest?study:null);}
      for(const key of ["timer","evidence","kit","copy","race"])$(key).disabled=false;
      if(!scene){
        new MutationObserver(checkReady).observe(world,{attributes:true,attributeFilter:["data-overview","data-anatomy"]});
        scene=signalScene(world,data,tables,()=>{if(raceOrbit){raceOrbit();return;}cam="manual";for(const k of Object.keys(cams))pressed($(k),false);});
        tools=watchdogTools({screen,getState,download,stamp,link,
          raceScene(host,onOrbit){
            const parent=world.parentElement,next=world.nextSibling,saved=scene.savePose();
            raceOrbit=onOrbit;host.append(world);scene.reset();
            return {draw:scene.render,savePose:scene.savePose,restorePose:scene.restorePose,release(){
              raceOrbit=null;parent.insertBefore(world,next);scene.reset();
              render(t>=linkEnd?ns:null);
              if(cam==="manual")scene.restorePose(saved);
            }};
          },
          jump(id,deadline,source=capture,when,receiver=lane){
            const trial=source.cases[id-1];change({capture:source,run:trial.run,hold:trial.hold,budget:deadline,event:"check",when,lane:receiver});
          },
          useLocal(client){local=client;change({capture:client,hold:84,run:1,event:"check"});}
        });
      }
      panel();scene.reset();expand(query.get("stage")==="3d");
      const tick=query.get("ns"),flight=query.get("flight");
      if(!query.has("ns")&&/^[1-9]\d{0,3}$/.test(flight)&&Number(flight)<linkEnd){t=Number(flight);cam="follow";}
      if(/^(0|[1-9]\d{0,9})$/.test(tick)&&Number(tick)<=extent(selected))seek(Number(tick));
      cam=choose(query,"focus",Object.keys(cams),cam);
      render(t>=linkEnd?ns:null);playLabel();stamp();checkReady();
      if(["timer","evidence","kit","rules","report","proof","timing","race"].includes(query.get("panel")))openTool(query.get("panel"),query);
    }catch(error){
      if(id!==serial)return;
      cancelArrival();stopScan?.(true);task=null;$("main").hidden=true;$("loading").hidden=false;
      put("origin","Unavailable");put("loading","Could not verify this study. Reopen from Wrist replay or reload the page.");
      console.error(error);
    }
  };
}
