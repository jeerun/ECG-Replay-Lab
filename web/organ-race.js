// Recorded guest interleavings, with an independent application clock for the camera.
import {sha256} from "./organ-data.js";
import {startScan} from "./signal-scan.js";
import {debugControls,debuggerBody} from "./organ-race-dev.js";
import {pulseTour} from "./organ-tour.js";
import {verifyRace,raceEvents,raceOrders,raceSteps,raceReport,raceGuards,raceProgram,raceOutput,
  raceJUnit,raceSource,localRaceSteps,parseRaceRun,swapsFrom} from "./pulse-race.js";

const svg=d=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const play=svg("M6 4l13 8L6 20z"),stop=svg("M8 5v14M16 5v14");
const swap=svg("M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4");
const down=svg("M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5");
const outline=`<section id="race-view" aria-label="Controlled QNX pulse race">
  <div id="race-scene">
    <div id="race-stage"></div><div id="race-load" aria-hidden="true"></div>
    <div class="race-top">
      <span id="race-region" class="race-sim">Virtual wrist</span>
      <div class="race-cameras">
        <button id="race-body">Body</button><button id="race-wrist" title="Show the forearm surface">Wrist</button>
        <button id="race-inside" title="Show bones and arteries under the display">Inside</button>
      </div>
    </div>
    <div class="race-caption" aria-live="polite" aria-atomic="true">
      <div id="race-packet"></div>
      <strong id="race-result"></strong>
      <span id="race-explain"></span>
    </div>
  </div>
  <div id="race-desktop">
    <div class="race-row race-title">
      <label for="race-id">Order</label><select id="race-id"></select>
      <button id="race-flip">${swap}<span></span></button>
      <button id="race-debug" aria-controls="pd-view" aria-pressed="false" title="Step through recorded C events">Debug C</button>
      <button id="race-play"></button>
    </div>
    ${debuggerBody}
    <div id="race-strip">
      <div class="race-axis" aria-hidden="true"><span>Handler</span><span>Observer</span></div>
      <div id="race-steps" role="group" aria-label="Recorded QNX events">
        <svg id="race-links" viewBox="0 0 700 120" aria-hidden="true" preserveAspectRatio="none">
          <path d="M0 30h700M0 90h700"/><path id="race-route"/><path id="race-progress"/>
        </svg>
      </div>
      <div class="race-control race-row">
        <button id="race-prev" title="Previous step" aria-label="Previous step">${svg("M14 6l-6 6 6 6")}</button>
        <output id="race-step"></output>
        <button id="race-next" title="Next step" aria-label="Next step">${svg("M10 6l6 6-6 6")}</button>
        <span id="race-call"></span>
      </div>
    </div>
    <div id="race-editor">
      <div class="race-row race-code-head">
        <span>Alert condition</span><code>should_warn()</code>
        <button id="race-fix" class="primary"></button>
      </div>
      <div id="race-code" role="group" aria-label="Choose C conditions">
        <code>return</code>
        <button id="race-open" aria-label="Require a pending request">pending</button>
        <code id="race-and">&amp;&amp;</code>
        <button id="race-match" aria-label="Match the pulse ticket">pulse == active</button>
        <code>;</code>
      </div>
      <div id="race-eval"></div>
    </div>
    <div class="race-stats">
      <div><b id="race-pass"></b><span>orders pass</span></div>
      <div><b id="race-extra"></b><span>extra alerts</span></div>
      <div><b id="race-kept"></b><span>required alerts</span></div>
    </div>
    <div id="race-matrix" role="group" aria-label="Test all 22 orders"></div>
    <div class="race-row race-tools">
      <button id="race-save">${down}<span>Save C test</span></button>
      <button id="race-proof" aria-controls="race-record" aria-expanded="false">Evidence</button>
      <button id="race-ide" title="Download this replay with a local VS Code debugger" hidden>VS Code kit</button>
      <button id="race-import">Load run</button><input hidden type="file" accept=".txt,.log,text/plain" id="race-file" aria-label="Load local C test output">
      <button id="race-copy">Copy link</button>
    </div>
    <div class="race-note" id="race-note" role="status"></div>
  </div>
</section>
<section id="race-record" aria-label="Pulse race evidence" hidden>
  <div class="race-row">
    <strong id="race-header"></strong>
    <select aria-label="Recorded system" id="race-cpu"><option value="1">QNX · 1 vCPU</option><option value="2">QNX · 2 vCPUs</option><option value="0">Host · C11</option></select>
    <button id="race-log">Save output</button>
    <button id="race-json">JSON</button><button id="race-junit">JUnit</button>
  </div>
  <p id="race-intro"></p>
  <div class="race-evidence">
    <div>
      <b id="race-filename"></b>
      <pre id="race-lines"></pre>
      <p>Each STEP records the action, active ticket, pending flag, pulse, pending-only check, ticket-only check, combined check, expected bit and tested bit. Only Check steps can raise an alert.</p>
    </div>
    <div>
      <b>Run your own check</b>
      <pre id="race-command"></pre>
      <p>Edit <code>should_warn</code> in the saved C file. Compile it, then choose <b>Load run</b> to inspect the output from <code>--all</code>. Local results stay in memory and cannot be shared by link.</p>
      <p id="race-detail"></p>
    </div>
  </div>
  <details id="race-hashes"><summary>Source and program hashes</summary><pre id="race-identity"></pre></details>
  <p>The first request is open and pulse 41 is queued at the start. The handler closes 41, opens 42 and closes 42. One observer takes and checks each pulse in order. It can take pulse 42 only after open 42. These constraints admit 22 orders.</p>
  <p>QNX uses MsgSend and MsgReply for display requests and observer commands. MsgSendPulse injects an expiry at each open. The handler and observer use a mutex for the request state. Steps show order only. The earlier timer probe drains every pulse before its next request. This separate retry test does not explain capture C.</p>
</section>`;

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const smooth=n=>{const t=clamp(n,0,1);return t*t*(3-2*t);};
const cases=new WeakMap();
const number=(q,name,max,other,low=1)=>{
  const value=q.get(name);
  return /^(0|[1-9]\d?)$/.test(value)&&Number(value)<=max&&Number(value)>=low?Number(value):other;
};
function flightMarks(s){
  return [41,42].map((id,i)=>{
    if(i&&s.active!==42)return null;
    const checked=s.check&&s.pulse===id;
    if(!checked&&s.held!==id&&!s.queue.includes(id))return null;
    const tone=checked&&s.warn&&!s.expected?"bad":checked&&!s.warn?"off":i?"new":"old";
    return {tone};
  });
}

function describe(s){
  if(!s.step)return ["Two requests","Both ask for packet 280. Their tickets are 41 and 42."];
  if(!s.check){
    const [verb,id,,,explanation]=raceEvents[s.event];
    return [verb==="Take"?"Pulse "+id+" received":"Ticket "+id+(verb==="Open"?" opens":" closes"),explanation];
  }
  if(s.warn&&!s.expected)return ["Stale alert",s.pending?
    "Pulse "+s.pulse+" triggered an alert on request "+s.active+".":"Request "+s.pulse+" is closed. Its pulse still triggers an alert."];
  if(!s.warn&&s.expected)return ["Missed alert","Pulse "+s.pulse+" belongs to an open request. The check stayed quiet."];
  if(s.warn)return ["Valid alert","Pulse "+s.pulse+" matches the open request. This warning is required."];
  return ["Pulse ignored",s.pending?"Pulse "+s.pulse+" belongs to the previous request. Ticket "+s.active+" stays quiet.":
    "Request "+s.pulse+" is closed. Its pulse can be ignored."];
}

export function raceInspector({study,query,active,stamp,link,download,raceScene}){
  const root=document.getElementById("wt-body");
  const $=id=>document.getElementById("race-"+id);
  const put=(id,text)=>{if($(id).textContent!==text)$(id).textContent=text;};
  const set=(el,state)=>el.setAttribute("aria-pressed",String(state));
  let id=number(query,"order",22,16),step=number(query,"step",7,4,0);
  let guard=Object.hasOwn(raceGuards,query.get("guard"))?query.get("guard"):"pending";
  let help,scene,stopScan,observer,data,report,steps,local,debuggerView,buttons=[],cells=[],swaps=[];
  let disposed=false,motion=0,playhead=0,start=0,last=0,camera=query.get("anatomy")==="body"?"body":"wrist",notice,loadTicket=0;
  let inside=query.get("anatomy")==="inside",resume=false,guided=false,autorun=query.get("demo")==="1",verifiedScene=false;
  let manualWrist=false,transition=0,skin=null;
  const tour=document.createElement("button");
  tour.id="race-guide";tour.type="button";tour.disabled=true;
  tour.textContent="Watch fix · 20 s";
  document.getElementById("wt-heading").after(tour);
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  const now=()=>active()&&!disposed;
  const proofOpen=()=>!$("record").hidden;
  const failAt=row=>row.checks.find(c=>!c.ok)?.step??row.checks[0].step;
  root.innerHTML='<div class="race-wait" role="status">Verifying the C tests and QNX runs…</div>';
  if(!cases.has(study))cases.set(study,verifyRace(study.parts,sha256));
  cases.get(study).then(result=>{
    if(!now())return;
    data=result;
    setup();
  }).catch(()=>{
    if(!now())return;
    release();
    root.innerHTML='<div class="race-wait" role="alert">Could not verify the pulse race. Reopen the original recording.</div>';
  });
  function note(text){
    clearTimeout(notice);
    put("note",text|| (local?"Local C output · Unverified · Stored only in this view":
      "QNX 8.0 · 1 and 2 vCPUs · Recorded pulse injections · 22 controlled orders"));
    if(text)notice=setTimeout(()=>{if(now())note();},4300);
  }
  function release(){
    cancelAnimationFrame(motion);motion=0;clearTimeout(notice);endTransition();
    observer?.disconnect();stopScan?.(true);scene?.release();scene=null;
    help?.dispose();tour.remove();
    document.removeEventListener("visibilitychange",visibility);
    document.removeEventListener("keydown",key);
  }
  function endTransition(){
    cancelAnimationFrame(transition);transition=0;skin=null;
  }
  function changeView(view){
    const next=view==="inside";
    const sameWrist=view!=="body"&&inside!==next&&
      (camera==="wrist"||(camera==="manual"&&manualWrist));
    const before=skin??Number(!inside),after=Number(!next);
    endTransition();
    inside=next;
    if(!(sameWrist&&camera==="manual"))camera=next?"wrist":view;
    cancel();
    if(sameWrist&&!reduced.matches){
      // Fade the outer layer at the same camera angle, keeping the
      // recorded event, its packet and both tickets fixed.
      const began=performance.now();
      function fade(ms){
        if(!now()||inside!==next){endTransition();return;}
        const t=smooth((ms-began)/320);
        skin=before+(after-before)*t;
        if(t<1)transition=requestAnimationFrame(fade);
        else endTransition();
        draw();
      }
      fade(began);
    }else draw();
    stamp();
  }
  function draw(time=playhead){
    const s=steps[step];
    const follow=camera==="follow"&&!reduced.matches;
    const travel=guided?time*.60:time;
    const u=follow?smooth((travel-.76)/1.40):1;
    const at=camera==="manual"?null:camera==="body"?-1:follow&&travel<.76?
      -.87+.87*smooth(travel/.76):u;
    const close=at===null?!manualWrist:at<.98;
    const packet=raceOrders[id-1].slice(0,step).includes("C");
    scene.draw({camera:at,signal:follow&&u>0&&u<1,progress:u||1,playhead:time,
      delivered:packet,model:follow&&travel<.76?2472+840*smooth(travel/.76):3312+48*u,
      alarm:s.warn,wristOpacity:skin??Number(!inside),marks:close?null:flightMarks(s)});
    put("region",close?"Body atlas":inside?"Wrist atlas":"Virtual wrist");
    set($("body"),camera==="body");
    set($("wrist"),!inside&&(camera==="wrist"||(camera==="manual"&&manualWrist)||(camera==="follow"&&u===1)));
    set($("inside"),inside&&camera!=="body");
  }
  function display(){
    const s=steps[step];
    const [title,description]=describe(s);
    const tone=!s.ok?"bad":s.check?"ok":"idle";
    $("view").dataset.status=tone;
    put("result",title);put("explain",description);
    const delivered=raceOrders[id-1].slice(0,step).includes("C");
    put("packet","Packet "+(delivered?"00280":"00279")+"  /  Ticket "+s.active+(s.pending?" open":" closed"));
    put("step",step+" / 7");
    put("call",s.step?raceEvents[s.event][3]+(s.check?" · pulse "+s.pulse:""):"MsgSendPulse · 41 queued");
    $("prev").disabled=step===0;$("next").disabled=step===7;
    buttons.forEach((b,i)=>{
      b.dataset.stage=i+1<step?"past":i+1===step?"now":"future";
      b.setAttribute("aria-current",String(i+1===step));
    });
    $("progress").style.clipPath="inset(0 "+(100*(1-(step-.5)/7))+"% 0 0)";
    const verdict=s.check?(s.warn?"Alert":"Quiet")+" · expected "+(s.expected?"alert":"quiet"):
      s.held?"Pulse "+s.held+" held by observer":s.queue.length?"Queued "+s.queue.join(", "):"Queue empty";
    put("eval",(s.pending?"Open ":"Closed ")+s.active+"   /   "+verdict);
    debuggerView.show(id,guard,step,local);
    if(proofOpen())source();
  }
  function player(){
    const text=motion?"Pause":resume?"Resume":"Replay";
    $("play").innerHTML=(motion?stop:play)+text;
    $("play").setAttribute("aria-label",text+" race");
    tour.textContent=guided?"Exit demo":"Watch fix · 20 s";tour.hidden=Boolean(local);help?.hide(Boolean(local));
    set($("play"),Boolean(motion));
  }
  function cancel(){
    cancelAnimationFrame(motion);motion=0;resume=false;guided=false;autorun=false;
    if(camera==="follow")camera="wrist";
    player();
  }
  function pause(){
    if(motion){cancelAnimationFrame(motion);motion=0;resume=true;}
    player();stamp();
  }
  function pick(n){
    cancel();step=n;playhead=n*1.1;
    draw();display();stamp();
  }
  function tick(ms){
    if(!now())return;
    motion=requestAnimationFrame(tick);
    if(ms-last<30)return;
    last=ms;
    const end=guided?20:9.5;
    playhead=clamp((ms-start)/1000,0,end);
    const at=guided?[0,2.55,4.2,6.1,8.15,14.65,16.1,18.75].findLastIndex(v=>v<=playhead):
      clamp(Math.floor((playhead-.8)/1.12)+1,0,7);
    if(guided&&playhead>=11.55&&guard!=="both"){
      guard="both";load(4,true);
    }
    if(step!==at){step=at;display();}
    if(playhead>=end){
      const demo=guided;
      cancel();
      if(demo){step=4;display();note("Ticket matched. All 22 orders pass and all 9 required alerts remain.");}
      draw();stamp();return;
    }
    draw();
  }
  function toggle(){
    if(motion){pause();return;}
    if(!resume){playhead=0;step=0;display();}
    resume=false;
    start=performance.now()-1000*playhead;last=0;
    camera="follow";motion=requestAnimationFrame(tick);player();stamp();
  }
  function guide(){
    if(guided){cancel();draw();stamp();return;}
    if(!verifiedScene||document.hidden||local)return;
    cancel();inside=false;debuggerView.close();loadTicket++;id=16;guard="pending";guided=true;
    if(proofOpen()){$("record").hidden=true;$("proof").textContent="Evidence";$("proof").setAttribute("aria-expanded","false");}
    document.getElementById("wt-tool").scrollTop=0;
    load(0);toggle();
  }
  function visibility(){
    if(document.hidden&&motion)pause();
    else if(autorun&&verifiedScene&&!document.hidden)guide();
  }
  function key(e){
    if(!now()||help?.active()||e.ctrlKey||e.altKey||e.metaKey||e.target.closest("input,select,textarea,canvas,summary"))return;
    if(e.key==="ArrowRight"||e.key==="ArrowLeft"){
      e.preventDefault();pick(clamp(step+(e.key==="ArrowRight"?1:-1),0,7));
    }else if(e.key===" "&&!e.target.closest("button")){e.preventDefault();toggle();}
  }
  function changeOrder(next,focus=null){
    cancel();id=next;
    if(camera==="follow")camera="wrist";
    load(focus);
  }
  function changeGuard(next){
    const index=step;
    cancel();local=null;guard=next;loadTicket++;load(index,true);
  }
  function load(focus,keepPose=false){
    report=raceReport(data,guard,id,local);
    const current=report.orders[id-1];
    steps=local?localRaceSteps(local,id):raceSteps(id,guard);
    step=focus??failAt(current);
    if(!keepPose)playhead=0;
    $("id").value=String(id);
    swaps=swapsFrom(id);
    let route="";
    buttons.forEach((b,i)=>{
      const s=steps[i+1],[verb,n,lane]=raceEvents[s.event];
      const observer=lane==="Observer";
      b.className="race-event "+(observer?"race-observer":"race-handler");
      b.dataset.test=s.check?(s.ok?"pass":"fail"):"off";
      b.style.gridColumn=i+1;
      b.innerHTML=`<span>${verb}</span><b>${n}</b>`;
      b.setAttribute("aria-label","Step "+(i+1)+", "+lane+" · "+verb+" "+n+
        (s.check?(s.warn?", alert":", quiet")+(s.ok?", correct":", incorrect"):""));
      route+=(i?"L":"M")+(i*100+50)+" "+(observer?90:30);
    });
    $("route").setAttribute("d",route);$("progress").setAttribute("d",route);
    const distance=report.shortest_flip.length-1;
    $("flip").disabled=distance<1;
    $("flip").lastElementChild.textContent=distance<1?(report.passed?"All pass":"All fail"):
      (report.orders[id-1].pass?"Fail":"Pass")+" in "+distance+(distance===1?" swap":" swaps");
    $("flip").title=distance>0?"Shortest sequence of legal swaps: "+report.shortest_flip.join(" → "):"All orders have the same result.";
    for(const b of $("steps").querySelectorAll(".race-swap")){
      const left=Number(b.dataset.left),item=swaps.find(e=>e.left===left);
      b.hidden=!item;
      b.dataset.flip=String(item&&item.order===report.shortest_flip[1]);
      if(item){
        b.title="Swap steps "+left+" and "+(left+1)+" · order "+item.order;
        b.setAttribute("aria-label",b.title);
      }
    }
    const a=guard==="pending"||guard==="both",b=guard==="ticket"||guard==="both";
    set($("open"),a);set($("match"),b);
    $("and").dataset.enabled=String(a&&b);
    put("and",a||b?"&&":"1");
    $("code").setAttribute("aria-label","Alert condition, return "+raceGuards[guard]);
    $("code").hidden=Boolean(local);
    $("fix").textContent=local?"Return to QNX":guard==="both"?"Undo fix":"Apply fix";
    $("save").disabled=$("copy").disabled=Boolean(local);
    $("import").textContent=local?"Load another":"Load run";
    $("view").dataset.pass=String(report.passed===22);
    put("pass",report.passed+" / 22");put("extra",String(report.extra));
    put("kept",report.kept+" / "+report.required);
    for(const [i,c] of report.orders.entries()){
      const b=cells[i];
      b.dataset.pass=String(c.pass);b.setAttribute("aria-current",String(c.id===id));
      const label="Order "+c.id+" · "+(c.pass?"pass":"fail");
      b.setAttribute("aria-label",label);b.title=label;
    }
    player();note();draw();display();stamp();
  }

  function output(){
    return local?local.text:raceOutput(data,id,guard,Number($("cpu").value));
  }
  function source(){
    const cpu=Number($("cpu").value);
    const run=raceProgram(data,id,guard);
    const name="race-"+id+"-"+guard;
    const lines=output().trimEnd().split("\n");
    const i=local?local.start+(id-1)*8:cpu?3:1;
    $("cpu").hidden=$("hashes").hidden=$("log").hidden=Boolean(local);
    put("header",local?"Local run · order "+id:"Recorded C test · order "+id);
    put("intro",local?"Unverified local output. The protocol and all fixed columns match the experiment.":
      "Both guests ran the same QNX executable. The host ran the portable C model. Each produced the same decisions.");
    put("filename",local?"Local output":(cpu?"QNX 8.0 · "+cpu+" vCPU"+(cpu===2?"s":""):"Host C11")+" · exit "+run.exit);
    const code=$("lines");
    code.replaceChildren();
    for(let j=i;j<=i+7;j++){
      const row=document.createElement("span");
      row.textContent=String(j+1).padStart(3," ")+"  "+lines[j]+(j<i+7?"\n":"");
      if(j-i===step)row.className="race-highlight";
      code.append(row);
    }
    put("command","cc -std=c11 -O2 "+name+".c -o race\n./race --all > run.txt");
    put("detail",local?"The recorded presets return when you leave this view. Use Return to QNX to save a fresh C test.":
      "On a QNX 8 x86-64 target, cross-build with qcc -Vgcc_ntox86_64. Running without --all exercises only order "+id+
      ". Exit code 1 indicates a guard failure.");
    put("identity",local?"":"C  "+run.source+"\nQNX ELF  "+run.elf+"\nOutput  "+run[cpu===1?"single":cpu===2?"dual":"host"]);
  }
  function walkthrough(){
    let saved;
    function proof(show){
      if(proofOpen()!==show)$("proof").click();
    }
    return pulseTour({after:tour,query,
      start(){
        if(local||!now())return false;
        saved={id,step,guard,inside,proof:proofOpen(),debug:debuggerView.checkpoint(),camera,playhead,
          manualWrist,pose:camera==="manual"?scene.savePose():null};
        endTransition();
        loadTicket++;cancel();
        camera="wrist";inside=false;id=16;
        return true;
      },
      stage(n){
        proof(false);
        inside=n>0;guard=n>=6?"both":"pending";
        debuggerView.restore({enabled:n>=2&&n<=7,breakpoints:n>=3?[33]:[]});
        load(n===4?3:n>=7?6:4);
        proof(n===9);
      },
      restore(reason){
        if(!now())return;
        proof(false);
        endTransition();
        if(reason==="complete"){
          debuggerView.restore({enabled:true,breakpoints:[33]});
          load(6);
          note("Ticket 42 · Correct warning. VS Code kit includes both versions of this test.");
          return;
        }
        ({id,guard,camera,playhead,inside,manualWrist}=saved);
        debuggerView.restore(saved.debug);
        load(saved.step,true);proof(saved.proof);
        if(saved.pose)scene.restorePose(saved.pose);
      }
    });
  }
  function setup(){
    root.innerHTML=outline;
    debuggerView=debugControls({data,extension:study.parts.pulseExtension,query,pick,note,download,stamp,active:now,pause});
    scene=raceScene($("stage"),()=>{
      if(camera!=="manual")manualWrist=camera==="wrist"||
        (camera==="follow"&&$("wrist").getAttribute("aria-pressed")==="true");
      camera="manual";cancel();set($("body"),false);set($("wrist"),false);stamp();
    });
    const world=$("stage").querySelector(".fl-world");
    function ready(){
      if(!now())return;
      const {overview,anatomy}=world.dataset;
      if(overview==="ready"&&["ready","fallback"].includes(anatomy)){
        stopScan?.(true);stopScan=null;$("load").hidden=true;
        observer?.disconnect();
        verifiedScene=true;tour.disabled=false;
        if(autorun&&steps)guide();
      }else if(overview==="unavailable"||anatomy==="unavailable"){
        stopScan?.(true);stopScan=null;$("load").hidden=true;
        observer?.disconnect();note("3D unavailable. QNX checks are still playable.");
        verifiedScene=true;tour.disabled=false;
        if(autorun&&steps)guide();
      }else if(!stopScan)stopScan=startScan($("load"));
    }
    observer=new MutationObserver(ready);
    observer.observe(world,{attributes:true,attributeFilter:["data-anatomy","data-overview"]});
    ready();
    for(const i of raceOrders.keys()){
      $("id").add(new Option("#"+(i+1)+"   /   22",i+1));
      const cell=document.createElement("button");
      cell.type="button";cell.textContent=String(i+1);
      cell.onclick=()=>changeOrder(i+1);
      cells.push(cell);$("matrix").append(cell);
    }
    for(let n=1;n<=7;n++){
      const b=document.createElement("button");
      b.type="button";b.onclick=()=>pick(n);buttons.push(b);$("steps").append(b);
      if(n===7)continue;
      const swapper=document.createElement("button");
      swapper.className="race-swap";swapper.dataset.left=n;
      swapper.setAttribute("aria-label","Swap steps "+n+" and "+(n+1));
      swapper.innerHTML=swap;swapper.style.left=n/7*100+"%";
      swapper.onclick=()=>{
        const item=swaps.find(s=>s.left===n);
        if(item)changeOrder(item.order);
      };
      $("steps").append(swapper);
    }
    $("id").onchange=()=>changeOrder(Number($("id").value));
    $("play").onclick=toggle;tour.onclick=guide;
    $("prev").onclick=()=>pick(Math.max(0,step-1));
    $("next").onclick=()=>pick(Math.min(7,step+1));
    $("flip").onclick=()=>{
      const path=report.shortest_flip;
      if(path.length<2)return;
      changeOrder(path[path.length-1]);note("Adjacent swaps · "+path.join(" → "));
    };
    for(const view of ["body","wrist","inside"])$(view).onclick=()=>changeView(view);
    $("fix").onclick=()=>changeGuard(local?guard:guard==="both"?"pending":"both");
    $("open").onclick=$("match").onclick=e=>{
      const enabled=k=>($(k).getAttribute("aria-pressed")==="true")!==($(k)===e.currentTarget);
      changeGuard(enabled("open")?(enabled("match")?"both":"pending"):(enabled("match")?"ticket":"always"));
    };
    $("proof").onclick=()=>{
      pause();
      const show=!proofOpen();
      $("record").hidden=!show;
      $("proof").setAttribute("aria-expanded",String(show));
      $("proof").textContent=show?"Hide evidence":"Evidence";
      if(show){source();$("record").scrollIntoView({block:"nearest"});}
      else document.getElementById("wt-tool").scrollTop=0;
    };
    $("cpu").onchange=()=>{debuggerView.recording(Number($("cpu").value));source();};
    $("save").onclick=()=>{
      if(local)return;
      pause();download(raceSource(data.source,id,guard),"race-"+id+"-"+guard+".c","text/plain");
      note("Edit should_warn, compile and run ./race --all > run.txt");
    };
    $("log").onclick=()=>{if(!local)download(output(),"race-"+id+"-"+guard+"-cpu"+$("cpu").value+".txt","text/plain");};
    $("json").onclick=()=>download(JSON.stringify(report,null,2)+"\n","pulse-race.json","application/json");
    $("junit").onclick=()=>download(raceJUnit(report),"pulse-race.xml","application/xml");
    $("import").onclick=()=>{pause();$("file").click();};
    $("file").onchange=async()=>{
      const file=$("file").files[0];$("file").value="";
      const token=++loadTicket;
      if(!file)return;
      try{
        if(file.size>16384)throw Error("Use a text run of at most 16 KiB.");
        const parsed=parseRaceRun(new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer()));
        if(!now()||token!==loadTicket)return;
        cancel();local=parsed;load(null);
      }catch(error){if(now()&&token===loadTicket)note(error.message);}
    };
    $("copy").onclick=async()=>{
      if(local)return;
      pause();
      try{await navigator.clipboard.writeText(link().href);if(now()&&!local)note("Link copied.");}
      catch{if(now()&&!local)note("Copy the address from your browser.");}
    };
    document.addEventListener("visibilitychange",visibility);
    document.addEventListener("keydown",key);
    load(step);
    help=walkthrough();
    if(autorun&&verifiedScene)guide();
  }
  return {
    commit(){},
    location(params){
      if(local)return;
      if(autorun||guided&&motion){params.set("demo",1);return;}
      params.set("guard",guard);params.set("order",id);params.set("step",step);
      if(inside||camera==="body")params.set("anatomy",inside?"inside":"body");
      debuggerView?.params(params);
    },
    dispose(){disposed=true;release();}
  };
}
