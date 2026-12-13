// Every timestamp here is relative to the MsgReceive of its own request.
// Only the on-screen cursor is interpolated. Both the check and the alarm
// bit come from the original PULSE row, including ties with close.
import {inspectTrial,budgets,lanes} from "./watchdog-data.js";
import {extent} from "./organ-watchdog-plot.js";
import {startScan} from "./signal-scan.js";

const clamp=(n,a,b)=>Math.min(b,Math.max(a,n));
const pct=x=>(x*100)+"%";
const ms=(n,d=6)=>(n/1e6).toFixed(d);
const status={warn:"On time",extra:"Extra alert",late:"Late",miss:"Missed",quiet:"Quiet"};
const scale=n=>n>=1e6?ms(n,3)+" ms":n>=1000?(n/1000).toFixed(3)+" µs":n+" ns";

export function pulseWindow(guests,id,source,lane,budget){
  if(!Number.isInteger(id)||id<1||id>64||!lanes.includes(lane)||!budgets.includes(budget))throw Error("Invalid timing selection.");
  const rows=guests.map(guest=>{
    const trial=guest.cases[id-1];
    if(trial.id!==id||trial.run!==guests[0].cases[id-1].run||trial.hold!==guests[0].cases[id-1].hold)
      throw Error("Unmatched request across captures.");
    const sample=inspectTrial(trial,lane,budget);
    return {...sample,guest,pulse:sample.pair[lane]};
  });
  const row=rows.find(r=>r.guest.id===source);
  if(!row)throw Error("Unknown recording.");
  const {trial,pulse,lead}=row;
  const pad=Math.max(5,Math.ceil(Math.abs(lead)*.24));
  const start=Math.max(0,Math.min(trial.closed,pulse.checked)-pad);
  const end=Math.min(extent(row),Math.max(trial.closed,pulse.checked)+pad);
  const span=Math.max(...rows.map(extent));
  return {rows,row,span,start,end};
}

export function frameState(row,ns){
  const {pulse,trial}=row;
  const alert=pulse.alarm&&ns>=pulse.checked&&ns<trial.closed;
  const delivered=ns>=trial.returned;
  const phase=delivered?"Returned":ns>=trial.closed?"Closed":alert?"Alert raised":
    ns>=pulse.checked?"Checked":ns>=pulse.wake?"Pulse received":"Pending";
  return {alert,delivered,phase,packet:delivered?"00280":"00279"};
}

const template=`<section id="tw-view" aria-label="Timing at the selected watchdog check">
  <div class="tw-art">
    <div id="tw-volume" aria-hidden="true"></div>
    <div class="tw-source"><span>Simulated source</span><b>Heart to wrist</b></div>
    <div class="tw-packet"><span>Packet <b id="tw-packet"></b></span><strong id="tw-state"></strong></div>
  </div>
  <div class="tw-desk">
    <div class="tw-bar">
      <label>Request<select id="tw-request"></select></label>
      <label>Receiver<select id="tw-lane"><option value="shared">Shared</option><option value="separate">Separate</option></select></label>
      <label>Deadline<select id="tw-budget"></select></label>
      <button id="tw-example" aria-label="Show 8.705 µs case" title="Open the 8.705 µs interval in repeat C"><span>Show 8.705 µs case</span></button>
    </div>
    <div class="tw-summary"><span id="tw-summary"></span><span id="tw-basis">From MsgReceive</span></div>
    <div id="tw-records" role="group" aria-label="Select one QNX recording"></div>
    <div class="tw-key"><span>Pending</span><span>Target</span><span>Check</span><span id="tw-span"></span></div>
    <div id="tw-detail" class="tw-detail">
      <div class="tw-caption">
        <span id="tw-which"></span><b id="tw-scale"></b>
      </div>
      <strong id="tw-gap"></strong>
      <div class="tw-ends">
        <button id="tw-left"><span></span><b></b></button>
        <button id="tw-right"><span></span><b></b></button>
      </div>
      <div id="tw-zoom">
        <i class="tw-region"></i><i id="tw-check"></i><i id="tw-close"></i>
        <input id="tw-position" type="range" step="1" aria-label="Offset from MsgReceive in nanoseconds">
      </div>
      <div class="tw-adjust">
        <button id="tw-play">Replay gap</button>
        <button id="tw-less" aria-label="Step back one nanosecond">−1 ns</button>
        <output id="tw-clock" for="tw-position" aria-live="off"></output>
        <button id="tw-more" aria-label="Step forward one nanosecond">+1 ns</button>
      </div>
    </div>
    <div class="tw-bar tw-footer">
      <button id="tw-frame" class="primary">Open 3D frame</button>
      <button id="tw-copy">Copy link</button><button id="tw-evidence">Source rows</button>
      <span id="tw-line"></span>
    </div>
    <div class="tw-note" id="tw-resolution"></div>
  </div>
</section>`;

export function timingInspector({study,capture,selected,query,lane,budget,stamp,open,close,jump,link,active}){
  const container=document.getElementById("wt-body");
  container.innerHTML=template;
  const $=id=>document.getElementById("tw-"+id);
  const put=(id,text)=>{if($(id).textContent!==text)$(id).textContent=text;};
  const guests=[...study.guests,study.repeat];
  const stopScan=startScan($("volume"));
  const input=$("position");
  let id=Number(query.get("pair"));
  if(!Number.isInteger(id)||id<1||id>64)id=selected.trial.id;
  let source=capture.id,ns,model,animation,resetTimer;
  for(const trial of guests[0].cases)$("request").add(new Option("#"+trial.id,trial.id));
  for(const value of budgets)$("budget").add(new Option(value+" ms",value));

  function stop(){
    cancelAnimationFrame(animation);animation=0;
    put("play","Replay gap");$("play").setAttribute("aria-pressed","false");
  }
  function move(request){
    const {row,start,end,span}=model;
    ns=clamp(Math.round(request),start,end);
    const frame=frameState(row,ns);
    input.value=ns;
    input.setAttribute("aria-valuetext",ms(ns)+" ms after MsgReceive");
    put("clock","+"+ms(ns)+" ms");
    put("packet",frame.packet);put("state",frame.phase);
    $("view").dataset.alert=String(frame.alert);
    $("view").dataset.delivered=String(frame.delivered);
    $("less").disabled=ns===start;$("more").disabled=ns===end;
    $("records").style.setProperty("--tw-now",pct(ns/span));
  }
  function position(value){stop();move(value);stamp();}
  function endpoint(button,check){
    const {pulse,trial}=model.row;
    const offset=check?pulse.checked:trial.closed;
    button.dataset.role=check?"check":"close";
    button.firstElementChild.textContent=check?"Pending check":"Close";
    button.lastElementChild.textContent="+"+ms(offset)+" ms";
    button.onclick=()=>position(offset);
  }
  function populate(){
    const {row,rows,start,end,span}=model;
    const {trial:r,pair,pulse,lead,guest}=row;
    $("request").value=id;$("lane").value=lane;$("budget").value=budget;
    $("example").hidden=id===35&&source==="C"&&lane==="separate"&&budget===36;
    put("summary",`Run ${r.run} · ${r.hold} ms hold`);
    put("span","0–"+ms(span,0)+" ms");
    $("records").replaceChildren();
    for(const data of rows){
      const button=document.createElement("button");
      const {guest:g,trial,pulse:check}=data;
      button.type="button";button.className="tw-record";
      button.setAttribute("aria-pressed",String(g===guest));
      button.setAttribute("aria-label",`Capture ${g.id}, ${g.cpus} virtual CPUs. ${status[data.status]}. Check ${ms(check.checked)} ms, closed ${ms(trial.closed)} ms.`);
      button.dataset.ok=String(data.ok);
      button.innerHTML=`<b>${g.id}</b><span class="tw-cpus">${g.cpus} vCPU</span>
        <span class="tw-strip"><i style="width:${pct(trial.closed/span)}"></i>
          <i style="left:${pct(pair.due/span)}"></i><i style="left:${pct(check.checked/span)}"></i></span>
        <span class="tw-label">${status[data.status]}</span><span class="tw-length">${ms(trial.closed,3)} ms</span>`;
      button.onclick=()=>{source=g.id;select();$("records").querySelector('[aria-pressed="true"]').focus({preventScroll:true});};
      $("records").append(button);
    }
    put("which",`Capture ${guest.id} · ${pulse.alarm?"Alert recorded":"No alert"}`);
    const magnification=span/(end-start);
    put("scale",(magnification>=10?Math.round(magnification).toLocaleString("en-US"):magnification.toFixed(1))+"× zoom");
    put("gap",lead===0?"Check and close share a timestamp":
      `Checked ${scale(Math.abs(lead))} ${lead>0?"before":"after"} close`);
    const resolution=guest.resolution%1e6===0?(guest.resolution/1e6)+" ms":scale(guest.resolution);
    const below=Math.abs(lead)<guest.resolution;
    put("resolution",below?
      `Logged gap below the ${resolution} reported by clock_getres. The PULSE row supplies the alert bit. The 1 ns step controls replay.`:
      `Each capture starts at its own MsgReceive. The guest reports ${resolution} via clock_getres. The 1 ns step controls replay.`);
    put("line",`PULSE · line ${pair.line}`);
    $("evidence").title=guest.lines[pair.line-1];
    $("detail").dataset.ok=String(row.ok);
    endpoint($("left"),lead>=0);endpoint($("right"),lead<0);
    const a=(pulse.checked-start)/(end-start),b=(r.closed-start)/(end-start);
    $("check").style.left=pct(a);$("close").style.left=pct(b);
    const region=$("zoom").firstElementChild;
    region.style.left=pct(Math.min(a,b));region.style.width=pct(Math.abs(a-b));
    input.min=start;input.max=end;
  }
  function select(value){
    stop();
    model=pulseWindow(guests,id,source,lane,budget);
    populate();
    move(value!=null&&value>=model.start&&value<=model.end?value:model.row.pulse.checked);
    if(active())stamp();
  }

  $("request").onchange=()=>{id=Number($("request").value);select();};
  $("lane").onchange=()=>{lane=$("lane").value;select();};
  $("budget").onchange=()=>{budget=Number($("budget").value);select();};
  $("example").onclick=()=>{
    id=35;lane="separate";source="C";budget=36;select();$("play").focus({preventScroll:true});
  };
  $("less").onclick=()=>position(ns-1);
  $("more").onclick=()=>position(ns+1);
  input.oninput=()=>position(Number(input.value));
  const pause=()=>{if(animation){stop();stamp();}};
  const visibility=()=>{if(document.hidden)pause();};
  document.addEventListener("visibilitychange",visibility);
  $("play").onclick=()=>{
    if(animation){pause();return;}
    const began=performance.now();
    const {start,end}=model;
    put("play","Pause");$("play").setAttribute("aria-pressed","true");
    function tick(now){
      if(!active())return;
      const f=clamp((now-began)/4000,0,1);
      move(start+(end-start)*f);
      if(f<1)animation=requestAnimationFrame(tick);
      else pause();
    }
    animation=requestAnimationFrame(tick);
  };
  $("copy").onclick=async()=>{
    pause();
    const address=link().href;
    let label;
    try{await navigator.clipboard.writeText(address);label="Copied";}
    catch{label="Use address bar";}
    if(!active())return;
    clearTimeout(resetTimer);put("copy",label);
    resetTimer=setTimeout(()=>put("copy","Copy link"),2400);
  };
  function commit(){
    pause();
    jump(id,budget,model.row.guest,ns,lane);
  }
  $("frame").onclick=()=>{commit();close();};
  $("evidence").onclick=()=>open("evidence");
  const value=query.get("ns");
  select(/^(0|[1-9]\d{0,9})$/.test(value)?Number(value):null);
  return {
    commit,
    location(params){
      const {trial}=model.row;
      params.delete("flight");
      for(const [name,value] of Object.entries({vm:source,lane,deadline:budget,hold:trial.hold,run:trial.run,ns,focus:"band"}))
        params.set(name,value);
    },
    dispose(){
      cancelAnimationFrame(animation);
      clearTimeout(resetTimer);stopScan(true);
      document.removeEventListener("visibilitychange",visibility);
    }
  };
}
