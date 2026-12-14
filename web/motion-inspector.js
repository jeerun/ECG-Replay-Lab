import {organNames,organOrder,routeFrame,maxMotion,verifyMotion,motionHash} from "./motion-data.js";
import {motionSummary,motionCSV,motionJUnit,motionTrace,motionSteps,motionSarif,pinMotion} from "./motion-report.js";
import {mountPhaseLoop} from "./motion-loop.js";
import {compareBases,plotBases} from "./motion-scene.js";
import {mountGuide} from "./motion-guide.js";
import {mountMotionCopilot} from "./motion-copilot.js";

const $=id=>document.getElementById("mv-"+id);
const text=(id,s)=>{const el=$(id);if(el.textContent!==s)el.textContent=s;};
const pressed=(el,v)=>el.setAttribute("aria-pressed",String(!!v));
const units={H:"mL",B:"mmHg",L:"mL",R:"mL"};
const measures={H:"Left ventricle",B:"Cerebral bed",L:"Left lung ΔV",R:"Right lung ΔV"};
const rates={H:"Aortic outflow",B:"Cerebral inflow",L:"Airflow",R:"Airflow"};
const palette={H:"#ff9b80",B:"#f1c774",L:"#94c5fa",R:"#76e0cb"};
const view={H:"heart",B:"brain",L:"lungs",R:"lungs"};
const micro=ns=>(ns/1000).toFixed(3)+" µs";
const cent=n=>(n/100).toFixed(2);
const asSeq=i=>"#"+String(i).padStart(3,"0");
const tabs={tx:"Application",kernel:"Kernel",step:"Step through C",source:"C source",display:"Display",export:"Verify & export"};
const chip=(id,name)=>`<button type="button" id="mv-${id}">${name}</button>`;
const organButtons=organOrder.map(k=>`<button type="button" data-mv-organ="${k}"><i style="background:${palette[k]}"></i>${organNames[k]}</button>`).join("");
const layout=`
<section id="mv-dock" class="ct-panel" aria-label="QNX organ inspector" hidden>
  <div class="mv-head">
    <div class="mv-organs" role="group" aria-label="Inspect a worker">${organButtons}</div>
    <button type="button" id="mv-case-guide" aria-controls="mv-guide">Case guide</button>
    <button type="button" id="mv-fault" title="Play an injected wrong-worker request on QNX">Trace a fault</button>
  </div>
  <div id="mv-instrument">
    <div id="mv-sample">
      <span id="mv-metric"></span>
      <div><strong id="mv-value"></strong> <span id="mv-unit"></span></div>
      <span id="mv-rate"></span><b id="mv-flow"></b>
    </div>
    <div id="mv-trend">
      <div class="mv-flex"><span id="mv-trend-label">Model input</span><span id="mv-frame"></span></div>
      <canvas id="mv-chart" role="img"></canvas>
      <div class="mv-flex mv-range"><span>0 s</span><span>2</span><span>4</span><span>6</span><span>8 s</span></div>
    </div>
    <button type="button" id="mv-profile" aria-haspopup="dialog" title="Compare geometry at the right lung base" hidden>
      <span>Base detail ↗</span><canvas id="mv-crop" width="390" height="160"></canvas><b id="mv-mm"></b>
    </button>
  </div>
  <div id="mv-case">
    <div>
      <h2 id="mv-headline"></h2>
      <p id="mv-context"></p>
    </div>
    <div class="mv-gate" role="group" aria-label="Commit policy for frame 300" hidden>
      ${chip("sequence","Sequence only")}${chip("guard","Check & retry")}
    </div>
    ${chip("focus","Focus 3D")}
  </div>
  <div id="mv-route">
    <div class="mv-flex mv-subhead"><strong>QNX message passing</strong><span id="mv-tx"></span>${chip("walk","Step through C ↗")}</div>
    <div id="mv-nodes">
      <button type="button" id="mv-router"><span>Router</span><strong id="mv-parent"></strong></button>
      <button type="button" id="mv-ipc"><span>MsgSend</span><strong id="mv-channel"></strong></button>
      <button type="button" id="mv-worker"><span id="mv-dest"></span><strong id="mv-pid"></strong></button>
      <button type="button" id="mv-reply"><span>MsgReply</span><strong id="mv-round"></strong></button>
    </div>
  </div>
  <section id="mv-lanes" aria-label="QNX kernel timing">
    <div class="mv-flex mv-subhead"><strong>Kernel trace <small>· CPU 0</small></strong>
      <span id="mv-span"></span>${chip("raw","Raw<span> events</span> ↗")}</div>
    <div id="mv-events"></div>
  </section>
  <div class="mv-bottom">
    <div id="mv-links">
      <button type="button" id="mv-origin" title="Show the separate display capture"></button>
      <button type="button" id="mv-export">Verify & export</button>
    </div>
    <button type="button" id="mv-ask" aria-haspopup="dialog"><span class="mv-prompt" aria-hidden="true">›_</span> Debug Copilot</button>
  </div>
</section>`;
const proofLayout=`<dialog id="mv-geometry" class="mv-modal" aria-labelledby="mv-section-title">
  <div class="mv-modal-title"><div><span>Synthetic geometry · Frame #300</span><h2 id="mv-section-title">Right lung · coronal section</h2></div>
    ${chip("done","Close")}</div>
  <div id="mv-section-body">
    <div class="mv-flex"><b id="mv-before"></b><b id="mv-after"></b></div>
    <canvas id="mv-section" width="740" height="640" aria-label="Coronal intersections of the two simulated right lung surfaces"></canvas>
    <p id="mv-measure"></p>
    <p>Each line intersects the same three fitted lobes at z = 45 mm. The ruler samples the lowest edge at x = −78 mm. Distances describe the rendered mesh only.</p>
    ${chip("section-tx","Open QNX receipts")}
  </div>
</dialog>
<dialog id="mv-proof" class="mv-modal" aria-labelledby="mv-proof-title">
  <div class="mv-flex mv-modal-title"><div><span>QNX 8.0 · Motion batch</span><h2 id="mv-proof-title">Frame evidence</h2></div>
    ${chip("close","Close")}</div>
  <div id="mv-pages" role="group" aria-label="Evidence type">${Object.entries(tabs).map(([id,name])=>
    `<button type="button" data-mv-page="${id}">${name}</button>`).join("")}</div>
  <div id="mv-print">
    <section id="mv-stepper" aria-label="Follow a message through the C program" hidden>
      <div class="mv-step-toolbar">
        <strong id="mv-which"></strong>
        <div role="group" aria-label="Compare the rejected and accepted transactions">
          ${chip("prior-tx","Rejected")}${chip("next-tx","Retry")}
        </div>
      </div>
      <div id="mv-hop" aria-label="Related C calls and kernel events" role="group"></div>
      <div id="mv-step-detail" aria-live="polite">
        <div class="mv-step-title"><b id="mv-what"></b><span id="mv-offset"></span></div>
        <p id="mv-why"></p>
        <div class="mv-step-file"><b id="mv-site"></b><span id="mv-actor"></span></div>
        <pre id="mv-snippet" tabindex="0"></pre>
        <button type="button" id="mv-evidence"><span id="mv-kind"></span><code id="mv-observation"></code></button>
      </div>
      <div class="mv-step-nav">
        ${chip("prev-step","← Back")}<span id="mv-count"></span>${chip("next-step","Next →")}
      </div>
      <p class="mv-step-note">The trace identifies events. The highlighted C lines show related calls. Only kernel events have time offsets from the send.</p>
    </section>
    <p id="mv-explain"></p>
    <pre id="mv-lines" tabindex="0"></pre>
    <div id="mv-files" hidden>
      <div>${chip("json","Check JSON")}${chip("junit","JUnit XML")}${chip("sarif","SARIF")}${chip("csv","IPC CSV")}${chip("trace","Perfetto trace")}${chip("capture","QNX capture")}${chip("html","Offline fault replay")}</div>
      <div>${chip("import","Open a local motion capture…")}${chip("restore","Restore bundled run")}
        <input type="file" id="mv-file" accept=".json,application/json" hidden></div>
      <p role="status" id="mv-import-status"></p>
    </div>
    <p id="mv-digest"></p>
  </div>
</dialog>`;

function chart(canvas){
  const ctx=canvas.getContext("2d");
  let key="",bg=null,drawNow;
  function paint(c){
    const {batch,organ:k,t}=c;
    const width=canvas.clientWidth,height=canvas.clientHeight;
    if(width<1||height<1)return;
    const ratio=Math.min(2,window.devicePixelRatio||1);
    const token=[batch.identity,k,width,height,ratio].join("/");
    const x=i=>5+(width-10)*i/(batch.poses.length-1);
    if(key!==token){
      key=token;
      const values=batch.poses.map(p=>p[k].value);
      const min=Math.min(...values),max=Math.max(...values);
      const y=v=>5+(height-10)*(1-(v-min)/(max-min||1));
      canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
      const plane=document.createElement("canvas");
      plane.width=canvas.width;plane.height=canvas.height;
      const pen=plane.getContext("2d");pen.scale(ratio,ratio);
      pen.lineWidth=1;pen.strokeStyle="#23414f";
      pen.beginPath();
      for(let i=0;i<=400;i+=25){pen.moveTo(x(i),0);pen.lineTo(x(i),height);}
      for(let i=1;i<4;i++){pen.moveTo(0,height*i/4);pen.lineTo(width,height*i/4);}
      pen.stroke();
      const color=palette[k],gradient=pen.createLinearGradient(0,0,0,height);
      gradient.addColorStop(0,color+"35");gradient.addColorStop(1,color+"03");
      pen.lineWidth=1.6;pen.lineJoin="round";pen.strokeStyle=color;pen.fillStyle=gradient;
      pen.beginPath();values.forEach((v,i)=>pen.lineTo(x(i),y(v)));
      pen.stroke();pen.lineTo(x(values.length-1),height);pen.lineTo(x(0),height);pen.fill();
      bg={plane,y};
    }
    ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(bg.plane,0,0);
    ctx.scale(ratio,ratio);
    const px=x(t.i);
    ctx.strokeStyle="#ddedf588";ctx.beginPath();ctx.moveTo(px,0);ctx.lineTo(px,height);ctx.stroke();
    const dot=(v,color)=>{
      const yy=bg.y(v);ctx.beginPath();ctx.arc(px,yy,4,0,2*Math.PI);
      ctx.fillStyle=color;ctx.fill();ctx.strokeStyle="#10222d";ctx.stroke();
    };
    if(c.incident){
      ctx.lineWidth=2;ctx.strokeStyle="#ffc18a";
      ctx.beginPath();ctx.moveTo(px,bg.y(batch.rejected.value));ctx.lineTo(px,bg.y(batch.retry.value));ctx.stroke();
      dot(batch.rejected.value,"#ffb179");dot(batch.retry.value,palette.R);
    }else dot(t.value,palette[k]);
    canvas.setAttribute("aria-label",measures[k]+" over 420 input samples. Selected "+cent(t.value)+" "+units[k]+".");
  }
  new ResizeObserver(()=>{if(drawNow)paint(drawNow);}).observe(canvas);
  return c=>{drawNow=c;paint(c);};
}

function kernelLanes(host,open){
  const labels=["MsgSend","Reply blocked","Worker runs","MsgReceive","MsgReply"];
  const rows=labels.map((label,i)=>{
    const el=document.createElement("button");el.type="button";
    el.innerHTML=`<span>${label}</span><i><em></em></i><b></b>`;
    el.addEventListener("click",()=>open("kernel",i));host.append(el);
    return el;
  });
  return ({trace})=>{
    const {start,wait,running,receipt,reply,span,cycles}=trace;
    [start,wait,running,receipt,reply].forEach((ev,i)=>{
      const el=rows[i],fraction=(ev.cycles-start.cycles)/cycles;
      const label=i===1&&wait.name==="THSEND"?"Send blocked":labels[i];
      el.firstElementChild.textContent=label;
      el.style.setProperty("--at",(fraction*100).toFixed(4)+"%");
      // THRUNNING is a transition, not an uninterrupted CPU interval.
      const end=i===1?(wait.name==="THSEND"?trace.block:reply):ev;
      el.style.setProperty("--length",Math.max(0,100*((end.cycles-ev.cycles)/cycles)).toFixed(4)+"%");
      el.lastElementChild.textContent=micro(Math.round(fraction*span));
      el.title=ev.name+" · PID "+ev.pid+" · traceprinter L"+ev.line;
    });
  };
}

// Stay within the selected frame. Both paths at the fault use their
// original receipts, and navigation through the proof never edits playback.
function mountSteps(){
  const host=$("stepper"),rail=$("hop");
  const toggle=$("prior-tx").parentElement;
  let group,tx,steps,index,source;
  function render(){
    const item=steps[index],ev=item.event;
    const fail=!tx.accepted,worker=item.origin==="Worker";
    host.dataset.tx=String(tx.index+1);host.dataset.step=item.label;
    host.dataset.reject=String(fail);
    text("which","TX "+(tx.index+1)+" · "+organNames[tx.want]+" → "+organNames[tx.via]);
    toggle.hidden=!group.incident;
    pressed($("prior-tx"),fail);pressed($("next-tx"),!fail);
    for(const [j,b] of [...rail.children].entries()){
      pressed(b,j===index);b.dataset.past=String(j<index);
    }
    text("what",item.title);text("offset",ev?"+"+micro(item.ns):"Application");
    text("why",item.detail);
    text("site","native/motion.c · L"+item.from+(item.to===item.from?"":"–"+item.to));
    text("actor",item.origin+" · PID "+(worker?tx.w.pid:group.batch.pid));
    const pre=$("snippet");pre.replaceChildren();
    for(let n=item.from-2;n<=item.from+4;n++){
      const row=document.createElement(n>=item.from&&n<=item.to?"mark":"span");
      const number=document.createElement("i");
      number.textContent=String(n);row.append(number,source[n-1]);pre.append(row);
    }
    pre.scrollLeft=0;
    text("kind",ev?"traceprinter · L"+ev.line+" ↗":"Application receipt · L"+tx.line+" ↗");
    text("observation",ev?ev.raw:group.batch.lines[tx.line-1]);
    $("prev-step").disabled=index===0&&tx!==group.batch.retry;
    $("next-step").disabled=index===steps.length-1&&tx!==group.batch.rejected;
    text("prev-step",!index&&tx===group.batch.retry?"← Rejection":"← Back");
    text("next-step",index===steps.length-1&&fail?"Retry →":"Next →");
    text("count","Step "+(index+1)+" of "+steps.length);
  }
  function load(t,at){
    tx=t;steps=motionSteps(group.batch,tx);
    index=at==="last"?steps.length-1:Math.max(0,steps.findIndex(x=>x.label===at));
    // Retain the navigation buttons and focus when the next tx has the same steps.
    while(rail.children.length>steps.length)rail.lastElementChild.remove();
    for(const [n,item] of steps.entries()){
      const b=rail.children[n]||document.createElement("button");
      b.type="button";b.textContent=item.label;
      b.title=item.title+" · C line "+item.from;b.dataset.kernel=String(!!item.event);
      b.onclick=()=>{index=n;render();};
      if(!b.parentElement)rail.append(b);
    }
    render();
  }
  function step(amount){
    const n=index+amount;
    if(n===steps.length&&tx===group.batch.rejected)load(group.batch.retry);
    else if(n<0&&tx===group.batch.retry)load(group.batch.rejected,"last");
    else if(n>=0&&n<steps.length){index=n;render();}
  }
  $("prior-tx").onclick=()=>load(group.batch.rejected,steps[index].label);
  $("next-tx").onclick=()=>load(group.batch.retry,steps[index].label);
  $("prev-step").onclick=()=>step(-1);
  $("next-step").onclick=()=>step(1);
  $("proof").addEventListener("keydown",ev=>{
    if(host.hidden||ev.target===$("snippet")||ev.altKey||ev.ctrlKey||ev.metaKey)return;
    if(["ArrowLeft","ArrowRight"].includes(ev.key)){
      ev.preventDefault();step(ev.key==="ArrowLeft"?-1:1);
    }
  });
  $("evidence").onclick=()=>{
    const ev=steps[index].event;
    openProof(ev?"kernel":"tx",{...group,t:tx},ev?{event:ev}:undefined);
    $("pages").querySelector('[aria-pressed="true"]').focus({preventScroll:true});
  };
  return (c,at)=>{
    group=c;source=c.batch.doc.source.trimEnd().split("\n");
    if(steps&&tx&&at==="resume")render();
    else load(c.t,at);
  };
}

function openProof(page,c,focus){
  const {batch,t,organ,study,run,f,id,hold}=c;
  const wrong=batch.rejected,correct=batch.retry;
  const list=c.incident?[wrong,correct]:[t];
  let lines=[],description="",highlight=null;
  $("stepper").hidden=page!=="step";
  $("explain").hidden=$("lines").hidden=page==="step";
  if(page==="step"){
    // The interactive source view builds its own rows.
  }else if(page==="kernel"){
    description="Dots mark recorded events. The amber bar runs from the router’s wait event to the reply or the next wait state. The worker’s running event marks a transition. The PID and receive ID link send to receive.";
    for(const tx of list){
      const k=tx.trace;
      lines.push("Frame "+asSeq(tx.i)+"  "+organNames[tx.via]+"  "+(tx.accepted?"accepted":"rejected")+
        "  "+k.cycles+" cycles / "+batch.kernel.hz+" Hz  "+micro(k.span));
      if(tx===t&&Number.isInteger(focus))highlight=[k.start,k.wait,k.running,k.receipt,k.reply][focus]?.line;
      for(const e of k.events)lines.push("L"+e.line+"  "+e.raw);
      lines.push("");
    }
    if(focus?.event&&t.trace.events.includes(focus.event))highlight=focus.event.line;
    if(!highlight)highlight=t.trace.start.line;
  }else if(page==="tx"){
    description="Application receipts from QNX. Each row includes the requested and actual organ, ConnectServerInfo endpoint, echoed worker identity, timestamps, pose controls and both policy results.";
    lines=[batch.lines[0],batch.lines[1],"L3  "+batch.lines[2]];
    for(const m of Object.values(batch.workers))lines.push("L"+m.line+"  "+batch.lines[m.line-1]);
    lines.push("","TX  index want got pid chid coid replyPid replyCh rcvid sent received done",
      "    value rate A B C sequenceOK routeOK","","Time in ns. Values ×100, controls ×10000. H heart · B brain · L/R lungs.");
    for(const tx of list)lines.push("","L"+tx.line+"  "+batch.lines[tx.line-1],
      "     "+organNames[tx.want]+" → "+organNames[tx.via]+"    "+micro(tx.roundtrip)+" round trip    "+
      (tx.accepted?"ACCEPT":"REJECT"));
    highlight=t.line;
  }else if(page==="source"){
    description="Captured native/motion.c. The router checks the actual QNX endpoint and the worker reply against its registry before using the pose.";
    const source=batch.doc.source.trimEnd().split("\n"),line=source.findIndex(l=>l.includes("row->accepted ="))+1;
    lines=source.map((s,i)=>"L"+(i+1)+"  "+s);
    highlight=line;
  }else if(page==="display"){
    description="This is a separate failover recording. The host joins the last delivered frame to the motion batch by index and verified waveform inputs. The two clocks are independent.";
    const source=run.workers[f.id];
    lines=["Display capture "+(study.bundled?study.recording:"imported")+" / "+run.name+" / "+(id==="P"?"1 s poll":"QNX pulse"),
      "Last delivery "+asSeq(f.seq)+"  "+(hold?"HELD":"RECEIVED")+"   publisher PID "+source.pid+"  supervisor PID "+run.pid,
      "L"+f.line+"  "+run.lines[f.line-1],"",
      "Input check      Aorta   Brain   Left ΔV   Right ΔV   (×100)",
      "Display          "+f.samples.join("    "),
      "Motion table     "+batch.rows[f.seq].slice(0,4).join("    "),"",
      "Display SHA-256  "+study.identity,"Motion SHA-256   "+batch.identity];
    highlight=f.line;
  }else{
    const policy=c.unsafe?"sequence":"route",summary=motionSummary(batch,policy);
    description="Run both checks in the repository. Sequence only returns exit 1 on the injected reply. The route check returns 0. Each export uses the current batch.";
    const input=batch.identity===motionHash?"":" --input qnx-motion.json";
    lines=["node tools/check_motion.mjs"+input+" --policy sequence",
      "node tools/check_motion.mjs"+input+" --policy route --junit check.xml --trace motion.trace.json","",
      "Policy       "+policy+"  "+(summary.pass?"PASS":"FAIL"),
      "Verified     "+summary.transactions+" transactions · "+summary.frames+" frames · 4 workers",
      "Fault        #300 · right lung request, left worker reply",
      "Difference   "+cent(summary.delta_centi_ml)+" mL on the selected policy",
      "Source       "+batch.doc.source_sha256,"Input table  "+batch.doc.table_sha256,
      "QNX ELF      "+batch.doc.elf_sha256,"Transcript   "+batch.doc.stdout_sha256,
      "KEV          "+batch.doc.kernel.kev_sha256,"Excerpt      "+batch.doc.kernel.events_sha256];
  }
  text("proof-title",organNames[organ]+" · "+asSeq(t.i)+" · "+tabs[page]);
  text("explain",description);
  const pre=$("lines");pre.replaceChildren();
  let mark;
  for(const l of lines){
    if(highlight&&l.startsWith("L"+highlight+" ")){
      mark=document.createElement("mark");mark.textContent=l;pre.append(mark,"\n");
    }else pre.append(l+"\n");
  }
  $("files").hidden=page!=="export";
  $("restore").hidden=batch.identity===motionHash;
  text("digest",(batch.identity===motionHash?"Bundled capture":"Local capture · provenance unverified")+" · SHA-256 "+batch.identity);
  for(const el of $("pages").children)pressed(el,el.dataset.mvPage===page);
  if(!$("proof").open)$("proof").showModal();
  $("print").scrollTop=0;pre.scrollLeft=0;pre.scrollTop=0;
  if(mark)pre.scrollTop=Math.max(0,mark.offsetTop-pre.clientHeight*.46);
}

export function mountMotionInspector({data,offline,offlineTemplate,bundled,download,pause,choose,focus,trial,policy,replace,jump,valve,guideAction,guidePlay}){
  const host=document.querySelector(".ct-console");
  host.insertAdjacentHTML("beforeend",layout);
  document.getElementById("ct-shell").insertAdjacentHTML("beforeend",proofLayout);
  const dock=$("dock"),plot=chart($("chart")),gates=dock.querySelector(".mv-gate");
  const organs=[...dock.querySelectorAll("[data-mv-organ]")];
  const pins=[...document.querySelectorAll(".mv-pin")];
  let c,last=null,selected,lungs,profiles,profileBatch;
  function profile(){
    if(!c?.incident||!lungs){$("profile").hidden=true;return;}
    if(profileBatch!==c.batch){
      profiles=compareBases(lungs,c.batch);profileBatch=c.batch;
    }
    $("profile").hidden=!profiles;
    if(profiles){
      text("mm",profiles.distance.toFixed(2)+" mm shift");
      plotBases($("crop"),profiles,c.unsafe);
    }
  }
  $("profile").onclick=()=>{
    pause();
    if(!profiles)return;
    text("before","Left reply · "+cent(c.batch.rejected.value)+" mL");
    text("after","Right retry · "+cent(c.batch.retry.value)+" mL");
    text("measure","The base moves "+profiles.distance.toFixed(2)+" model mm between these two replies at the same frame.");
    plotBases($("section"),profiles,c.unsafe,true);$("geometry").showModal();
  };
  $("done").onclick=()=>$("geometry").close();
  $("section-tx").onclick=()=>{$("geometry").close();proof("tx");};
  const steps=mountSteps();
  let stepped=false;
  const proof=(page="tx",index,target)=>{
    if(page==="valve"){valve();return;}
    pause();
    selected=target&&target!==c.t?{...c,t:target,organ:target.want,incident:target.want==="R"&&target.i===routeFrame}:c;
    stepped=page==="step";
    if(stepped)steps(selected,index);
    text("import-status","");openProof(page,selected,index);
  };
  const lanes=kernelLanes($("events"),proof);
  const phase=mountPhaseLoop({data,download,pause,jump});
  const copilot=mountMotionCopilot({offline,proof,trial,policy});
  $("ask").onclick=()=>{pause();copilot.open(c);};
  const simple=mountGuide({change:guideAction,run:guidePlay,inspect:proof,ask:()=>$("ask").click()});
  $("close").onclick=()=>$("proof").close();
  for(const el of $("pages").children)el.onclick=()=>{
    const page=el.dataset.mvPage;
    if(page==="step"){
      steps(selected,stepped?"resume":undefined);
      stepped=true;
    }
    openProof(page,["display","export"].includes(page)?c:selected);
  };
  for(const el of organs)el.onclick=()=>choose(el.dataset.mvOrgan);
  $("walk").onclick=()=>proof("step");
  $("fault").onclick=()=>trial();
  $("focus").onclick=()=>focus(view[c.organ]);
  $("sequence").onclick=()=>policy(true);
  $("guard").onclick=()=>policy(false);
  for(const [id,page] of Object.entries({raw:"kernel",router:"source",ipc:"tx",worker:"tx",reply:"kernel",
    export:"export",origin:"display"}))$(id).onclick=()=>proof(page);
  const report=()=>motionSummary(c.batch,c.unsafe?"sequence":"route");
  const json=o=>JSON.stringify(o,null,2)+"\n";
  const label=()=>"motion-"+(c.unsafe?"sequence":"route");
  $("json").onclick=()=>download(json(report()),label()+".json","application/json");
  $("junit").onclick=()=>download(motionJUnit(report()),label()+".xml","application/xml");
  $("sarif").onclick=()=>download(json(motionSarif(c.batch,report().policy)),label()+".sarif","application/sarif+json");
  $("csv").onclick=()=>download(motionCSV(c.batch),"motion-ipc.csv","text/csv");
  $("trace").onclick=()=>download(JSON.stringify(motionTrace(c.batch))+"\n","motion.trace.json","application/json");
  $("capture").onclick=()=>download(c.batch.text,"qnx-motion.json","application/json");
  $("html").hidden=offline||!offlineTemplate;
  $("html").onclick=async()=>{
    const {batch,unsafe}=c;
    const policyName=unsafe?"sequence":"route";
    $("html").disabled=true;text("import-status","Preparing the offline replay…");
    try{
      const html=pinMotion(await offlineTemplate(),batch,policyName);
      download(html,"Motion-"+policyName+".html","text/html;charset=utf-8");
      text("import-status","Reopen the HTML offline at frame 300. No remote AI request is required.");
    }catch{text("import-status","Could not load the matching offline template. Save the capture and use the CLI instead.");}
    finally{$("html").disabled=false;}
  };
  $("import").onclick=()=>$("file").click();
  $("restore").onclick=()=>{replace(bundled);proof("export");};
  $("file").onchange=async()=>{
    const file=$("file").files?.[0];$("file").value="";
    if(!file)return;
    $("import").disabled=$("restore").disabled=true;
    text("import-status","Checking local receipts and kernel events…");
    try{
      if(file.size>maxMotion)throw Error("Unexpected capture size.");
      const raw=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
      const run=await verifyMotion(raw,data,{bundled:false});
      if(!$("proof").open)return;
      replace(run);proof("export");
      text("import-status","All 1,681 transactions verified locally. No file was sent.");
    }catch{
      text("import-status","Could not verify this motion capture. The current batch is unchanged.");
    }finally{$("import").disabled=$("restore").disabled=false;}
  };
  return {
    attach(m){lungs=m;profile();},
    hide(){simple.hide();dock.hidden=true;last=null;},
    proof,
    paint(state){
      dock.hidden=false;
      const {batch,organ:k,f,study,hold,walk,unsafe}=state;
      const incident=k==="R"&&f.seq===routeFrame;
      const t=incident&&unsafe?batch.rejected:batch.poses[f.seq][k];
      c={...state,incident,t};
      const key=[batch.identity,k,f.seq,study.identity,state.id,hold,walk,unsafe,state.run.name,state.guide,state.resume].join("/");
      if(last===key)return;
      last=key;
      dock.dataset.organ=k;
      dock.dataset.verdict=incident?unsafe?"rejected":"retried":hold?"held":"normal";
      dock.dataset.pid=t.w.pid;dock.dataset.seq=String(f.seq);
      dock.style.setProperty("--mv-color",palette[k]);
      for(const el of organs)pressed(el,el.dataset.mvOrgan===k);
      for(const pin of pins)pressed(pin,pin.dataset.organ===k);
      text("metric",measures[k]);text("value",cent(t.value));text("unit",units[k]);
      text("rate",rates[k]);text("flow",cent(t.rate)+" mL/s");
      text("trend-label",incident?"First "+cent(batch.rejected.value)+" · retry "+cent(batch.retry.value):"QNX input · "+organNames[k].toLowerCase());
      text("frame",(hold?"Held · ":"")+asSeq(f.seq)+" · "+(f.seq/50).toFixed(2)+" s");
      text("parent","PID "+batch.pid);text("pid","PID "+t.w.pid);
      text("channel","COID "+t.w.coid);text("dest",organNames[t.via]+" · ch "+t.w.channel);
      text("round",micro(t.roundtrip));text("tx","TX "+(t.index+1)+" / "+batch.transactions.length);
      text("span",micro(t.trace.span)+" send → reply");
      text("origin",(batch.identity===motionHash?"Motion batch":"Local · unverified origin")+
        " + display "+(study.bundled?study.recording:"local")+" ↗");
      text("fault",walk?"Stop replay":incident?"Replay fault":"Trace a fault");
      $("focus").hidden=incident||!!walk;
      gates.hidden=!incident;
      pressed($("sequence"),unsafe);pressed($("guard"),!unsafe);
      if(incident){
        const delta=cent(batch.retry.value-batch.rejected.value);
        text("headline",unsafe?"Same frame, wrong lung":"Right worker confirmed");
        text("context",unsafe?
          "The left lung replied. Checking only the frame would show "+delta+" mL too little.":
          "The app rejected the left reply and retried. The difference was "+delta+" mL.");
      }else if(walk){
        text("headline","Follow the right lung request");
        text("context","At frame 300 the test router will send it to the left worker once.");
      }else if(hold){
        text("headline","Waiting for the polling standby");
        text("context","The last delivered pose stays on screen. The motion index has not advanced.");
      }else{
        text("headline",organNames[k]+" · worker matched");
        text("context","QNX delivered the request to the expected process. Select another organ or trace a fault.");
      }
      simple.paint(c);
      if(!state.guide){profile();phase(c);plot(c);lanes(t);}
    }
  };
}
