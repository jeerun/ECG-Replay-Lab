import {$,put,number,ms,sec,shortTime} from "./continuity-display.js";
import {attachKernel,maxKernel,kernelCSV,kernelTrace} from "./continuity-kernel.js";
import {phaseStudy} from "./continuity-inspector.js";
import {displayImpact,compareFrame,maxCapture,frameAt,period,verifyContinuity} from "./continuity-data.js";
import {impactCSV,investigation,continuityKit,continuityFiles,continuityJUnit,continuityReport,continuityCSV,continuityTrace} from "./continuity-report.js";

const label={M:"Primary",E:"Pulse standby",P:"Poll standby"};
const json=v=>JSON.stringify(v,null,2)+"\n";
const offset=ns=>!ns?"0 ms":(ns<0?"−":"+")+ms(Math.abs(ns),6);
const row=(name,value)=>"<div><span>"+name+"</span><b>"+value+"</b></div>";
const stamp=ns=>ms(ns,6);
const panelNames={events:"Handoff",frames:"Frames",impact:"Impact",film:"Projection",scan:"Run scan",phase:"Timer test",gate:"CI check",files:"Files"};
const safeSource="https://github.com/jeerun/ECG-Replay-Lab/blob/main/native/continuity.c";

function cExcerpt(study,phrase,count=2){
  const lines=study.doc.source.split("\n"),index=lines.findIndex(l=>l.includes(phrase));
  if(index<0)throw Error("Source line not found.");
  return {number:index+1,body:lines.slice(index,index+count).map((s,j)=>(index+j+1)+"  "+s.trim()).join("\n")};
}
function codeBlock(study,name,n){
  const source=cExcerpt(study,name,n);
  const root=document.createElement("div");
  root.className="ct-code";
  root.innerHTML=`<a target="_blank" rel="noopener noreferrer" href="${safeSource}#L${source.number}">continuity.c · line ${source.number} ↗</a><pre></pre>`;
  root.querySelector("pre").textContent=source.body;
  return root;
}

export function handoffEvents(run){
  const {workers:{M,E,P},mark,shared}=run;
  const event=(id,at,line,title,owner,detail,code,n)=>({id,at,line,title,owner,detail,code,n});
  // Actor columns: primary, QNX kernel, supervisor, pulse and polling
  // standbys. A row marks the observed end of an operation. Row spacing
  // expresses order only. Labels carry the measured relative times.
  const routes=[
    [0,2,"Receive "+number(shared.seq)],[0,0,"Exit marker"],
    [1,2,"COIDDEATH"],[1,2,"Confirm dead"],
    [3,2,"Arm reply"],[3,2,"Receive "+number(E.first.seq)],
    [1,2,"Poll confirms"],[4,2,"Arm reply"],[4,2,"Receive "+number(P.first.seq)]
  ];
  return [
    event("E",shared.received,shared.line,"Last shared frame","Supervisor",
      "Both paths receive frame "+number(shared.seq)+" from the same process. The supervisor checks the sender, sequence and all four values before replying.",
      "need(MsgReply(rc, 0, &seq",1),
    event("E",mark,M.exit.line,"Primary exit marker","Primary",
      "After the last acknowledgement, PID "+M.pid+" timestamps its own planned exit. Status 42 is deliberate. This mark precedes kernel teardown.",
      "const uint64_t marker = now()",3),
    event("E",E.check.received,E.check.line,"Disconnect pulse","QNX → supervisor",
      "The supervisor receives _PULSE_CODE_COIDDEATH (code "+E.check.code+") for connection "+M.coid+". Only the publisher channel has closed. The application still has to choose a replacement.",
      "if (code == _PULSE_CODE_COIDDEATH",2),
    event("E",E.check.checked,E.check.line,"Connection confirmed dead","Supervisor",
      "ConnectServerInfo returns the original connection ID with _NTO_COF_DEAD set. The application checks both the ID and the flag so a recycled number alone cannot trigger a switch.",
      "const int found = ConnectServerInfo",4),
    event("E",E.arm.reply,E.arm.line,"Standby acknowledges","Application IPC",
      "The application sends the common clock origin to PID "+E.pid+" with MsgSend. Its MsgReply selects the next slot, "+number(E.first.seq)+". The process was already waiting.",
      "need(MsgSend(s.coid",2),
    event("E",E.first.received,E.first.line,"First backup frame","Pulse standby",
      "Frame "+number(E.first.seq)+" arrives "+stamp(E.interval)+" after the last shared sample. The application missed "+E.missed+" frames on this path.",
      "const struct frame f =",4),
    event("P",P.check.checked,P.check.line,"Poll detects exit","Timer → supervisor",
      "The independent 1 s monotonic timer prompts a check of the same connection. It reports the dead channel on poll "+P.checks.length+".",
      "const struct itimerspec spec",2),
    event("P",P.arm.reply,P.arm.line,"Poll standby acknowledges","Application IPC",
      "The second standby uses the same epoch and computes the next scheduled slot. It never fills the gap with old values.",
      "int first = k == PRIMARY",2),
    event("P",P.first.received,P.first.line,"Polling path resumes","Poll standby",
      "Frame "+number(P.first.seq)+" arrives from PID "+P.pid+". Polling missed "+P.missed+" of the 420 scheduled frames. The interval between messages was "+stamp(P.interval)+".",
      "int rc = MsgReceive(inbox",3)
  ].map((e,i)=>({...e,route:routes[i]})).sort((a,b)=>a.at-b.at);
}

export function sequenceView(run,jump,showCode){
  const items=handoffEvents(run),area=$("sequence"),{M,E,P}=run.workers;
  let current=-2;
  const actors=[["Main",M.pid],["QNX","Kernel"],["App",run.pid],["Pulse",E.pid],["Poll",P.pid]];
  area.innerHTML=`<div class="ct-actors">
    <span>From exit</span><button id="ct-ipc-code" type="button" title="Show C source for the selected event">View C →</button>
    ${actors.map(([label,pid])=>`<span><b>${label}</b><small>${pid}</small></span>`).join("")}
  </div>`;
  const code=$("ipc-code");
  code.onclick=()=>showCode(items[Math.max(0,current)]);
  const rows=items.map((e,i)=>{
    const [from,to,action]=e.route,delta=e.at-run.mark,d=Math.abs(delta);
    const time=delta===0?"0 ms":(delta>0?"+":"−")+
      (d<1000000?(d/1000).toFixed(3)+" µs":ms(d,d<1e9?3:2));
    const row=document.createElement("button");
    row.type="button";row.className="ct-hop";row.dataset.flow=e.id;
    row.dataset.hop=String(i);
    row.setAttribute("aria-label",e.title+", "+time+" from exit. Show in replay.");
    row.title=e.title+" · "+offset(delta)+" · line "+e.line+" · Click to seek";
    const direction=from===to?"end":from<to?"right":"left";
    const x=Math.min(from,to)*20+10,w=Math.abs(from-to)*20;
    row.innerHTML=`<time>${time}</time><b>${action}</b>
      <span class="ct-lifelines" aria-hidden="true"><i class="ct-${direction}" style="left:${x}%;width:${w}%"></i></span>`;
    row.onclick=()=>{row.focus({preventScroll:true});jump(e);};
    row.onkeydown=ev=>{
      const move={ArrowDown:1,ArrowUp:-1,Home:-items.length,End:items.length};
      if(!Object.hasOwn(move,ev.key))return;
      ev.preventDefault();ev.stopPropagation();
      const next=Math.max(0,Math.min(items.length-1,i+move[ev.key]));
      rows[next].focus({preventScroll:true});jump(items[next]);
    };
    area.append(row);
    return row;
  });
  return ns=>{
    const active=items.findLastIndex(e=>e.at<=ns);
    if(current===active)return;
    current=active;
    rows.forEach((b,i)=>{
      b.setAttribute("aria-current",String(i===current));
      b.dataset.future=String(i>current);
    });
    code.disabled=current<0;
    code.title=current<0?"No event yet":"View C · "+items[current].title;
  };
}

function eventsTab(body,{study,run,ns},jump){
  const items=handoffEvents(run);
  body.innerHTML=`<div class="ct-event-grid">
    <div class="ct-steps" role="group" aria-label="Events relative to exit"></div>
    <div id="ct-details"></div>
  </div>
  <p class="ct-note">Times are relative to the primary exit marker. These are application observations on a QNX 8.0.0 x86pc VM. They include scheduling and application work.</p>`;
  const list=body.querySelector(".ct-steps");
  function select(i){
    const e=items[i];
    for(const [j,b] of [...list.children].entries())b.setAttribute("aria-pressed",String(i===j));
    const active=list.children[i];
    requestAnimationFrame(()=>{
      if(list.isConnected&&list.scrollWidth>list.clientWidth)
        list.scrollLeft=active.offsetLeft-list.firstElementChild.offsetLeft-(list.clientWidth-active.offsetWidth)/2;
    });
    const details=$("details");
    details.innerHTML=`<div class="ct-eyebrow">${e.owner}</div>
      <h3>${e.title}</h3><strong class="ct-diff">${offset(e.at-run.mark)}</strong>
      <p>${e.detail}</p>
      <div class="ct-source-row">${run.name}.txt · line ${e.line}</div>
      <pre></pre><div id="ct-snippet"></div>
      <button id="ct-locate" class="primary">Show in replay →</button>`;
    details.querySelector("pre").textContent=run.lines[e.line-1];
    $("snippet").append(codeBlock(study,e.code,e.n));
    $("locate").onclick=()=>jump(e.id,e.at);
  }
  for(const [i,e] of items.entries()){
    const b=document.createElement("button");
    b.innerHTML="<span>"+e.title+"</span><small>"+offset(e.at-run.mark)+"</small>";
    b.onclick=()=>select(i);list.append(b);
  }
  const exact=items.findIndex(e=>e.at===ns);
  select(exact>=0?exact:items.findIndex(e=>e.title==="Disconnect pulse"));
}

function frameTab(body,{study,run,id,ns},jump,seq){
  const selected=frameAt(run,id,ns);
  let k=seq??selected.seq;
  body.innerHTML=`<div class="ct-frame-search">
    <label for="ct-index">Frame</label>
    <button id="ct-index-prev" aria-label="Previous scheduled frame">−</button>
    <input type="number" inputmode="numeric" min="0" max="419" step="1" id="ct-index">
    <button id="ct-index-next" aria-label="Next scheduled frame">+</button>
    <button id="ct-first-gap">First gap</button>
    <button id="ct-peak-link">Worst delay</button>
  </div>
  <div class="ct-frame-grid" id="ct-frames"></div>
  <div id="ct-packet"></div>
  <p class="ct-note">The target sends hundredths of mmHg and mL. The first interval includes any work before the publisher timestamp. It does not isolate a scheduler delay. The reply stamp is taken just before MsgReply.</p>`;
  const index=$("index");
  function draw(value){
    if(!Number.isInteger(value)||value<0||value>=420){index.value=k;return;}
    k=value;index.value=k;
    $("index-prev").disabled=!k;$("index-next").disabled=k===419;
    $("first-gap").disabled=!run.workers.P.missed;
    const w=run.workers[id],frame=w.bySeq.get(k)??run.workers.E.bySeq.get(k)??run.workers.P.bySeq.get(k);
    $("frames").replaceChildren();
    for(const key of ["E","P"]){
      const f=run.workers[key].bySeq.get(k),panel=document.createElement("div");
      panel.className="ct-flow";panel.dataset.warn=String(!f||f.delay>period);
      panel.innerHTML=`<div class="ct-heading"><h3>${key==="E"?"QNX pulse":"1 s poll"}</h3>
        <span>${!f?"Missing":f.delay>period?"Over 20 ms":"Received"}</span></div>
        <p>${f?label[f.id]+" · PID "+run.workers[f.id].pid:"No DATA message for this slot"}</p>
        <div class="ct-facts">
          ${row("Scheduled",sec(k*period))}
          ${row("Before send",f?stamp(f.dispatch):"—")}
          ${row("Send to receipt",f?stamp(f.transit):"—")}
          ${row("Total delay",f?stamp(f.delay):"—")}
        </div>
        <button>${f?"Go to receipt":"Show held display"} →</button>`;
      panel.querySelector("button").onclick=()=>jump(key,f?.received??Math.max(k*period,run.mark));
      $("frames").append(panel);
    }
    const packet=$("packet");packet.replaceChildren();
    if(frame){
      const [ao,bed,l,r]=frame.samples.map(n=>(n/100).toFixed(2));
      packet.innerHTML=`<h3>Frame ${number(k)} · ${label[frame.id]}</h3>
        <p>Aortic ${ao} mmHg · Cerebral ${bed} mmHg · Left lung ${l} mL · Right lung ${r} mL</p>
        <div class="ct-source-row">${run.name}.txt · line ${frame.line} · EPOCH ${run.epoch} ns</div><pre></pre>`;
      packet.querySelector("pre").textContent=run.lines[frame.line-1];
      packet.append(codeBlock(study,"const struct frame f =",4));
    }else packet.textContent="Neither path delivered this slot.";
  }
  index.onchange=()=>draw(index.valueAsNumber);
  index.onkeydown=e=>{if(e.key==="Enter")draw(index.valueAsNumber);};
  $("index-next").onclick=()=>draw(k+1);$("index-prev").onclick=()=>draw(k-1);
  $("first-gap").onclick=()=>draw(run.last+1);$("peak-link").onclick=()=>draw(run.workers[id].peak.seq);
  draw(k);
}

function impactPlot(result,k,peak){
  const {begin,end,segments}=result;
  const x=ns=>((ns-begin)/(end-begin)*300).toFixed(3);
  const values=segments.flatMap(s=>[s.a.samples[k],s.b.samples[k]]);
  const lo=Math.min(...values),hi=Math.max(...values);
  const y=v=>(42-34*(v-lo)/Math.max(1,hi-lo)).toFixed(3);
  const path=id=>segments.map((s,i)=>(i?"V":"M0 ")+y(s[id].samples[k])+"H"+x(s.until)).join("");
  return `<svg viewBox="0 0 300 50" preserveAspectRatio="none" aria-hidden="true">
    <path d="M0 8H300M0 25H300M0 42H300" stroke="#26404e" stroke-width=".8"/>
    <path d="${path("b")}" stroke="#ffc17a" stroke-width="2.1"/>
    <path d="${path("a")}" stroke="#7de9d1" stroke-width="1.7"/>
    <path d="M${x(peak.ns)} 0V50" stroke="#d0e1ed" stroke-dasharray="3 2"/>
  </svg>`;
}

function impactTab(body,{run,study},{investigate,download,data},close){
  const result=displayImpact(run);
  const pair=Boolean(compareFrame(run,data));
  body.innerHTML=`<div class="ct-impact-head">
    <div><h3>Where the displays disagree</h3>
    <p>From the exit marker until the supervisor receives a frame from each standby. Select a row to inspect its largest difference.</p></div>
    <button id="ct-impact-file">Impact CSV</button>
  </div>
  <div class="ct-impact-summary">
    <div><small>Different frames for</small><b>${ms(result.split,3)}</b></div>
    <div><small>Max model time gap</small><b>${ms(result.maxSkew,0)}</b></div>
    <div><small>Final shared frame</small><b>${number(run.last)}</b></div>
  </div>
  <div class="ct-impact-legend">
    <span>QNX pulse</span><span>1 s poll</span><small>First peak per signal · Pulse − poll</small>
  </div>
  <div id="ct-plots"></div>
  <p class="ct-note">Each signal has its own vertical scale. A flat line holds the last received value. The raw stream still has a gap. Lung volumes are relative to model equilibrium at PEEP.</p>`;
  $("impact-file").onclick=()=>download(impactCSV(run),"QNX-"+study.recording+"-"+run.name+".impact.csv","text/csv");
  const plots=$("plots");
  if(!result.split){
    plots.textContent="The displays showed the same frame throughout this interval.";return;
  }
  const fmt=v=>(v/100).toFixed(2);
  for(const [k,title] of ["Aortic pressure","Cerebral bed","Left lung ΔV","Right lung ΔV"].entries()){
    const peak=result.peak[k],unit=k<2?"mmHg":"mL";
    const b=document.createElement("button");
    b.className="ct-difference";b.dataset.peak=k;
    const change=(peak.delta[k]>0?"+":"")+fmt(peak.delta[k]);
    b.innerHTML=`<span class="ct-diff-name"><b>${title}</b><small>+${ms(peak.ns-run.mark,3)}</small></span>
      ${impactPlot(result,k,peak)}
      <span class="ct-diff-values">
        <span>${number(peak.a.seq)} <b>${fmt(peak.a.samples[k])}</b></span>
        <span>${number(peak.b.seq)} <b>${fmt(peak.b.samples[k])}</b></span>
      </span><span class="ct-diff-max"><b>${change}</b> ${unit} →</span>`;
    b.title="Jump to "+number(peak.a.seq)+" vs "+number(peak.b.seq)+" · "+run.name+".txt lines "+peak.a.line+" and "+peak.b.line;
    b.onclick=()=>{
      close();
      investigate({ns:peak.ns,id:"E",paired:pair,timing:false,case:run.name,camera:["heart","section","lungs","lungs"][k]});
    };
    plots.append(b);
  }
}

function gateTab(body,{study},state,{download,data,investigate},close){
  body.innerHTML=`<p>Check the same publisher exit at two points in a one-second polling cycle. Both runs must pass.</p>
    <div class="ct-gate-options">
      <label>Display path<select id="ct-policy"><option value="pulse">QNX pulse</option><option value="poll">1 s poll</option></select></label>
      <label>Max missed per run<input id="ct-limit" type="number" min="0" max="419" step="1" required></label>
      <label>Max delay (ms)<input id="ct-budget" type="number" min="0" max="1000" step="1" required></label>
      <label class="ct-loss"><input type="checkbox" id="ct-loss"> ${study.kernel?"Ignore delay":"Check loss only"}</label>
      <label class="ct-loss" ${study.kernel?"":"hidden"}><input type="checkbox" id="ct-block"> Fail on any SEND block</label>
    </div>
    <div id="ct-result" role="status"></div>
    <div id="ct-results"></div>
    <div id="ct-command">
      <div class="ct-source-row">Run this check from the repository root</div><pre></pre>
      <div class="ct-files">
        <button id="ct-copy-command">Copy command</button>
        <button id="ct-junit">JUnit XML</button>
        <button id="ct-report">Result JSON</button>
      </div>
    </div>
    <p class="ct-note">Delay is measured from the scheduled slot to supervisor receipt. The monitor always marks arrivals over one 20 ms period. These thresholds affect the CI report only.</p>`;
  $("policy").value=state.policy;$("limit").value=state.limit;
  $("block").checked=Boolean(study.kernel&&state.reject);
  $("budget").value=state.budget??20;$("loss").checked=state.budget===null;
  function update(){
    const off=$("loss").checked;
    $("budget").disabled=off;
    const invalid=!$("limit").validity.valid||(!off&&!$("budget").validity.valid);
    $("command").hidden=invalid;$("results").replaceChildren();
    if(invalid){
      $("result").dataset.pass="false";
      put("result","Use whole numbers from 0 to 419 frames and 0 to 1,000 ms.");return;
    }
    state.policy=$("policy").value;state.limit=$("limit").valueAsNumber;
    state.budget=off?null:$("budget").valueAsNumber;
    state.reject=Boolean(study.kernel&&$("block").checked);
    const report=continuityReport(study,state.policy,state.limit,state.budget,state.reject);
    put("result",(report.pass?"PASS":"FAIL")+"  ·  "+report.cases.filter(c=>c.pass).length+" of 2 runs passed");
    $("result").dataset.pass=String(report.pass);
    for(const c of report.cases){
      const outcome=c[state.policy],el=document.createElement("div");
      el.className="ct-flow";el.dataset.warn=String(!c.pass);
      el.innerHTML=`<div class="ct-heading"><h3>${c.case==="early"?"Exit just after poll":"Exit just before poll"}</h3><span>${c.pass?"Pass":"Fail"}</span></div>
        <div class="ct-facts">
          ${row("Received",outcome.received+" / 420")}
          ${row("Missing",outcome.missed)}
          ${row("Late",off?"Off":outcome.late)}
          ${row("Peak delay",ms(outcome.worst_delay_ns,3)+" · "+number(outcome.worst_seq))}
          ${c.kernel?row("SEND blocked",c.kernel.send_blocked+" / "+c.kernel.frames+" · all publishers"):""}
        </div>`;
      const target=investigation(study.runs.find(r=>r.name===c.case),data,report);
      const button=document.createElement("button");
      button.textContent=target.label+" →";button.dataset.locate=c.case;
      button.onclick=()=>{close();investigate(target);};
      el.append(button);
      $("results").append(el);
    }
    const source=study.bundled?"--recording "+study.recording:"--input capture.json"+(study.kernel?" --kernel kernel.json":"");
    const command="node tools/check_continuity.mjs "+source+" --policy "+state.policy+" --max-missed "+
      state.limit+" --max-delay-ms "+(state.budget??"off")+(state.reject?" --reject-queued":"")+" --junit result.xml";
    const code=$("command").querySelector("pre");code.textContent=command;
    $("copy-command").onclick=async()=>{
      try{await navigator.clipboard.writeText(command);put("copy-command","Copied");}
      catch{window.getSelection().selectAllChildren(code);put("copy-command","Selected");}
    };
    put("copy-command","Copy command");
    $("junit").onclick=()=>download(continuityJUnit(report),"continuity.junit.xml","application/xml");
    $("report").onclick=()=>download(json(report),"continuity-result.json","application/json");
  }
  for(const name of ["policy","limit","budget","loss","block"])$(name).oninput=update;
  update();
}

export function pinInvestigation(page,study,target,report){
  const gate=report?{reject:+Boolean(report.reject_queued),policy:report.policy,
    max_delay:report.max_delay_ms??"off",max_missed:report.max_missed_per_run}:{};
  const query=new URLSearchParams({view:"continuity",recording:study.recording,case:target.case,
    panel:target.kernel?"kernel":target.timing?"timing":"signals",...gate,stream:target.id==="E"?"pulse":"poll",
    compare:+target.paired,ns:target.ns,camera:target.camera}).toString();
  return pinReplay(page,{study,query});
}

export function pinReplay(page,context){
  const slot='data-offline-start=""';
  if(page.split(slot).length!==2)throw Error("Missing offline replay address.");
  const file=page.replace(slot,'data-offline-start="'+encodeURIComponent(context.query)+'"');
  if(context.study.bundled)return file;
  function embed(page,id,data){
    const element='<script id="'+id+'-import" type="application/octet-stream" data-digest="">';
    if(page.split(element).length!==2)throw Error("Missing embedded trace slot.");
    return page.replace(element,element.slice(0,-2)+data.identity+'">'+btoa(data.text));
  }
  const app=embed(file,"continuity",context.study);
  return context.study.kernel?embed(app,"kernel",context.study.kernel):app;
}

function filesTab(body,ctx,state,{download,offlineTemplate,install,original,data,snapshot,card},close){
  const {study,run}=ctx,name="QNX-"+study.recording+"-"+run.name;
  body.innerHTML=`<h3>Reproduce this incident</h3>
    <p>The developer kit contains C source, its input table, two raw transcripts, frame tables, trace events, CI results and a checksum list.</p>
    <div class="ct-files">
      <button class="primary" id="ct-kit">Developer kit · ZIP</button>
      <button id="ct-portable" ${offlineTemplate?"":"hidden"}>Offline replay · HTML</button>
      <button id="ct-card">Incident report · PNG</button>
      <button id="ct-image">Anatomy · PNG</button>
    </div>
    <div class="ct-source-row">Current exit · ${run.name} · ${run.lines.length} lines</div>
    <div class="ct-files">
      <button id="ct-stdout">Raw stdout</button><button id="ct-csv">Frame CSV</button>
      <button id="ct-perfetto">Trace events</button><button id="ct-capture">Capture JSON</button>
    </div>
    ${run.kernel?`<div class="ct-source-row">QNX kernel · CPU 0 · ${run.kernel.events.length.toLocaleString("en-US")} events</div>
    <div class="ct-files">
      <button id="ct-kevents">Kernel JSON</button><button id="ct-kcsv">Message CSV</button>
      <button id="ct-kperfetto">Perfetto · kernel</button><button id="ct-ktext">Traceprinter lines</button>
    </div>`:""}
    <div id="ct-io" role="status" hidden></div>
    <div class="ct-file-section"><h3>Open a QNX capture</h3>
      <p>Import a JSON pair from the same probe. Processing stays in this tab. Checks verify the data structure and consistency, not the identity of the machine.</p>
      <pre>python tools/capture_continuity.py --qnx-ssh ALIAS --out capture.json</pre>
      <p>For an instrumented run, select both capture.json and kernel.json together.</p>
      <div class="ct-files"><input id="ct-import-file" type="file" accept=".json,application/json" multiple hidden>
        <button id="ct-import">Choose capture…</button>
        <button id="ct-restore" ${study.bundled?"hidden":""}>Restore bundled study</button>
      </div>
    </div>
    <details><summary>Recording and source hashes</summary><dl>
      <dt>Platform</dt><dd>QNX 8.0.0 x86pc · ${study.bundled?"Recording "+study.recording:"Imported, origin unknown"}</dd>
      <dt>Supervisor</dt><dd>PID ${run.pid} · channel ${run.channel} · CLOCK_MONOTONIC</dd>
      <dt>Primary connection</dt><dd>${run.workers.M.coid}</dd>
      <dt>Capture SHA-256</dt><dd>${study.identity}</dd>
      <dt>Source SHA-256</dt><dd>${study.doc.source_sha256}</dd>
      <dt>ELF SHA-256</dt><dd>${study.doc.elf_sha256}</dd>
      <dt>Input table SHA-256</dt><dd>${study.doc.table_sha256}</dd>
    </dl></details>
    <p class="ct-note">The VM recordings are examples. Differences between A and B cannot isolate the effect of processor count. The 3D motion is illustrative. Heart and brain use one model beat repeated at 840 ms. The independent lung model repeats every 5 s.</p>`;
  const message=t=>{put("io",t);$("io").hidden=false;};
  function task(key,start,work){
    const b=$(key);
    b.onclick=async()=>{
      b.disabled=true;message(start);
      try{await work();message("Export ready.");}catch(error){message(error.message);}
      finally{b.disabled=false;}
    };
  }
  $("stdout").onclick=()=>download(study.doc.runs[study.runs.indexOf(run)].stdout,run.name+".txt","text/plain");
  $("csv").onclick=()=>download(continuityCSV(run),name+".csv","text/csv");
  $("perfetto").onclick=()=>download(json(continuityTrace(run)),name+".trace.json","application/json");
  $("capture").onclick=()=>download(study.text,"capture.json","application/json");
  if(run.kernel){
    $("kevents").onclick=()=>download(study.kernel.text,"kernel.json","application/json");
    $("kcsv").onclick=()=>download(kernelCSV(run.kernel),name+".kernel.csv","text/csv");
    $("kperfetto").onclick=()=>download(json(kernelTrace(run.kernel)),name+".kernel.trace.json","application/json");
    $("ktext").onclick=()=>download(run.kernel.raw.events,name+".kernel.txt","text/plain");
  }
  task("kit","Preparing the developer kit…",async()=>{
    const files=continuityFiles(study,state.policy,state.limit,state.budget,Boolean(study.kernel&&state.reject));
    files["selection.json"]=json({schema:"ecg-continuity-selection/v1",case:run.name,ns:ctx.ns,
      source:ctx.id==="E"?"pulse":"poll",frame:frameAt(run,ctx.id,ctx.ns).seq,link:ctx.link});
    download(await continuityKit(files),name+"-developer.zip","application/zip");
  });
  task("portable","Verifying the offline viewer…",async()=>{
    const params=new URLSearchParams(ctx.query);
    params.set("reject",+Boolean(study.kernel&&state.reject));
    params.set("policy",state.policy);params.set("max_delay",state.budget??"off");params.set("max_missed",state.limit);
    const file=pinReplay(await offlineTemplate(),{...ctx,query:params.toString()});
    download(file,name+"-replay.html","text/html;charset=utf-8");
  });
  task("card","Rendering the incident report…",async()=>{
    const canvas=card();
    const png=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
    if(!png)throw Error("Could not export the report.");
    download(png,name+"-report-"+ctx.ns+".png","image/png");
  });
  task("image","Rendering the selected frame…",async()=>{
    const canvas=snapshot();
    const png=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
    if(!png)throw Error("Could not export the image.");
    download(png,name+"-frame-"+frameAt(run,ctx.id,ctx.ns).seq+".png","image/png");
  });
  $("import").onclick=()=>$("import-file").click();
  $("restore").onclick=()=>{install(original);close();};
  $("import-file").onchange=async e=>{
    const files=Array.from(e.target.files);if(!files.length)return;
    const indicator=$("io");
    try{
      message("Checking both runs…");
      if(files.length>2)throw Error("Choose a single capture and an optional kernel excerpt.");
      let raw,extra;
      for(const file of files){
        if(file.size>maxKernel)throw Error("File too large.");
        const text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
        if(text.includes('"ecg-kernel/v1"')&&extra===undefined)extra=text;
        else if(file.size<=maxCapture&&raw===undefined)raw=text;
        else throw Error("Expected one capture and an optional kernel excerpt.");
      }
      if(!raw)throw Error("Select capture.json together with kernel.json.");
      const value=await verifyContinuity(raw,data,{bundled:false});
      if(extra)await attachKernel(value,extra,{bundled:false});
      if(!indicator.isConnected||!indicator.closest("dialog")?.open)return;
      await install(value);close();
    }catch(error){
      if(indicator.isConnected)message("Capture not loaded. "+error.message);
    }finally{e.target.value="";}
  };
}

export function continuityTools(options){
  const {current,jump,download}=options;
  const dialog=$("drawer");
  const params=options.query;
  function integerOption(name,cap,fallback){
    const val=params.get(name);
    return /^\d{1,4}$/.test(val)&&+val<=cap?+val:fallback;
  }
  const state={policy:"pulse",limit:integerOption("max_missed",419,0),
    budget:params.get("max_delay")==="off"?null:integerOption("max_delay",1000,20),
    reject:params.get("reject")==="1"};
  let pinned=["pulse","poll"].includes(params.get("policy"))?params.get("policy"):null;
  const close=()=>dialog.close();
  function go(id,at){close();jump(id,at);}
  function open(tab="events",seq=null){
    const ctx=current(),{study,run}=ctx;
    state.policy=pinned??(ctx.id==="E"?"pulse":"poll");
    dialog.innerHTML=`
      <div class="ct-modal-title"><div><h2 id="ct-drawer-heading">QNX evidence</h2>
        <p>${study.bundled?"Recording "+study.recording:"Imported trace"} · ${run.name==="early"?"Exit just after poll":"Exit just before poll"} · Supervisor PID ${run.pid}</p></div>
        <button id="ct-close" autofocus>Close</button>
      </div>
      <div class="ct-drawer-tabs" role="group" aria-label="Evidence tools"></div>
      <div id="ct-proof"></div>`;
    $("close").onclick=close;
    const tabs=dialog.querySelector(".ct-drawer-tabs");
    function show(name){
      for(const el of tabs.children)el.setAttribute("aria-pressed",String(el.dataset.pane===name));
      const body=$("proof");
      if(name==="events")eventsTab(body,ctx,go);
      if(name==="frames")frameTab(body,ctx,go,seq);
      if(name==="impact")impactTab(body,ctx,options,close);
      if(name==="film")options.film.proof(body,ctx,close);
      if(name==="scan")options.film.scan(body,ctx);
      if(name==="phase"){
        const phase=document.createElement("div");
        body.replaceChildren(phase);
        phaseStudy(phase,ctx,options,close);
      }
      if(name==="gate"){pinned=null;gateTab(body,ctx,state,options,close);}
      if(name==="files")filesTab(body,ctx,state,options,close);
      body.scrollTop=0;
    }
    for(const [key,label] of Object.entries(panelNames)){
      const b=document.createElement("button");b.textContent=label;b.dataset.pane=key;
      b.onclick=()=>show(key);tabs.append(b);
    }
    show(tab);dialog.showModal();
  }
  return {open};
}
