import {inspectQueueMicroscope} from "./queue-microscope-data.js";
import {verifyQueueProbe} from "./queue-probe-proof.js";
import {queueIpcTrace} from "./queue-ipc-trace.js";
import {sweepRequest} from "./rule-sweep-control.js";

const cost = us => (us / 1000).toFixed(2);
const ms = ns => Number((ns / 1e6).toFixed(6)) + " ms";
const time = ns => (ns / 1e6).toFixed(6) + " ms";
function elapsedUs(start,end) {
  const ns=BigInt(end)-BigInt(start);
  return (ns/1000n)+"."+String(ns%1000n).padStart(3,"0")+" µs";
}
const slot = value => value === null ? "—" : "#" + value;
const valueNames = {read:"Receiver reads", start:"Paint starts", present:"Presented", replace:"Replaced", promotion:"Would start without replacement"};
const sideName = {lower:"A", upper:"B", both:""};
const svgNs = "http://www.w3.org/2000/svg";
const colors = {measured:"#85dacc", lower:"#8dbcf0", upper:"#edb47f", neutral:"#536a72", ink:"#d8e7e7", held:"#8eabba"};

function eventName(event) {
  return event.marks.map(mark => [sideName[mark.side],valueNames[mark.kind],slot(mark.slot)].filter(Boolean).join(" ")).join(" · ");
}
function svgNode(name, attrs, text) {
  const node = document.createElementNS(svgNs,name);
  for (const [key,val] of Object.entries(attrs)) node.setAttribute(key,val);
  if (text !== undefined) node.textContent = text;
  return node;
}
function tracePlot(svg,report,index) {
  const w = Math.max(240,svg.clientWidth), x0 = w < 440 ? 57 : 85, x1 = w-13;
  const start = report.windowStartNs, end = report.windowEndNs;
  const span = Math.max(1,end-start), pos = ns => x0 + (x1-x0) * (ns-start) / span;
  const lanes = report.lowerUs === report.upperUs ? [["lower","A"]] : [["lower","A"],["upper","B"]];
  const trackY = i => 74+i*35, axisY = trackY(lanes.length-1)+30, height = axisY+26;
  svg.setAttribute("viewBox","0 0 "+w+" "+height);
  svg.style.height = height+"px";
  svg.replaceChildren(svgNode("title",{},"Measured QNX pulse reads above modeled paint service intervals. Use the event selector or arrow buttons to inspect a queue state."));
  const add = (name,attrs,text) => svg.append(svgNode(name,attrs,text));
  const line = (x1,y1,x2,y2,stroke,more={}) => add("line",{x1,y1,x2,y2,stroke,...more});
  const label = (x,y,text,fill=colors.held,anchor="start") => add("text",{x,y,fill,"text-anchor":anchor},text);
  const ticks = w < 420 ? 3 : 5;
  for (let i=0;i<ticks;i++) {
    const t = start + span*i/(ticks-1), x = pos(t);
    line(x,20,x,axisY,"#314950");
    label(x,axisY+15,(t/1e6).toFixed(span < 1e5 ? 4 : 1),colors.held,i===0?"start":i===ticks-1?"end":"middle");
  }
  label(4,axisY+15,"ms");
  label(4,46,"QNX");
  line(x0,43,x1,43,colors.neutral);
  for (const r of report.receipts) {
    const x=pos(r.readNs), watched=r.slot===report.tag.slot || r.order===report.next?.order;
    line(x,watched?27:34,x,45,colors.measured,{"stroke-width":watched?2:1});
  }
  label(x0,17,"#"+report.tag.slot+" read",colors.measured);
  const next=report.next;
  if(next && pos(next.readNs)-x0>70) label(pos(next.readNs),17,"#"+next.slot+" read",colors.measured,pos(next.readNs)>x1-30?"end":"middle");
  for (const [i,[key,letter]] of lanes.entries()) {
    const lane=report[key], y=trackY(i);
    label(4,y+4,letter+" "+cost(lane.costUs),colors[key]);
    for (const job of lane.intervals) {
      const left=pos(Math.max(start,job.startNs)), right=pos(Math.min(end,job.finishNs));
      if (right<=left) continue;
      const isTag=job.slot===report.tag.slot;
      add("rect",{x:left,y:y-9,width:Math.max(.4,right-left-.8),height:18,fill:isTag?colors[key]:"#2c424a",stroke:colors[key],"stroke-width":isTag?1.2:.55});
      if (right-left>29) label((left+right)/2,y+4,slot(job.slot),isTag?"#102127":colors.ink,"middle");
    }
    if (lane.replacedNs!==null) {
      const x=pos(lane.replacedNs);
      line(x-4,y-14,x+4,y-6,"#f3b389",{"stroke-width":2}); line(x+4,y-14,x-4,y-6,"#f3b389",{"stroke-width":2});
    }
  }
  const x=pos(report.events[index].ns);
  line(x,23,x,axisY,"#f5e8cd",{"stroke-dasharray":"2 3","stroke-width":"1.3"});
  add("path",{d:"M "+(x-3.5)+" 20 h 7 l -3.5 5 z",fill:"#f5e8cd"});
  return {start,span,x0,x1};
}
function causalText(lane, report) {
  if (!report.next) return "Last receiver read. "+(lane.finishNs===null?"":"Tag 30 presents at "+ms(lane.finishNs)+".");
  const who = slot(report.next.slot);
  if (report.policy==="fifo") return "FIFO retains #30. Its service starts at "+ms(lane.startNs)+" and finishes at "+ms(lane.finishNs)+".";
  if (lane.marginNs<0) return who+" arrives "+ms(-lane.marginNs)+" before #30 could start. It replaces the waiting frame.";
  if (lane.marginNs===0) return "#30 already occupies the renderer when "+who+" is processed at the same timestamp.";
  return "#30 starts "+ms(lane.marginNs)+" before "+who+" is read. The active frame completes at "+ms(lane.finishNs)+".";
}
function disposition(lane, report) {
  if (lane.replacedNs!==null) return "Replaced by "+slot(lane.bySlot);
  return lane.finishNs>report.beatEndNs ? "Presents after beat" : "Presented";
}
function snapshotCard(letter,lane,snapshot,report) {
  const node=document.createElement("article");
  const list=snapshot.pendingSlots;
  node.className="qm-card qm-"+letter;
  node.dataset.active=String(snapshot.activeSlot??"");
  node.dataset.held=String(snapshot.heldSlot??"");
  node.dataset.pending=list.join(",");
  node.innerHTML='<header><b>'+letter+' <span>'+cost(lane.costUs)+' ms</span></b><small>'+disposition(lane,report)+'</small></header>';
  const details=document.createElement("dl");
  for (const [name,val] of [["Painting",slot(snapshot.activeSlot)],["Waiting",list.length ? list.map(slot).join(" → ") : "—"],["On display",slot(snapshot.heldSlot)]]) {
    const dt=document.createElement("dt"),dd=document.createElement("dd");
    dt.textContent=name;dd.textContent=val;
    details.append(dt,dd);
  }
  const why=document.createElement("p");why.textContent=causalText(lane,report);
  node.append(details,why);
  return node;
}

export function createQueueMicroscope(host,{showAnatomy,download,writeLink}) {
  host.innerHTML=`<header class="qm-heading"><div><h2>Queue microscope</h2><p>Follow the 484 ms payload from the QNX receiver through each renderer.</p></div><output id="qm-context"></output></header>
    <div class="qm-main"><div class="qm-scope"><div class="qm-title"><h3>Receiver and paint timeline</h3><span id="qm-window"></span></div>
    <div class="qm-key"><span>Measured pulse read</span><span>Modeled paint</span><span>× Replaced</span></div>
    <svg id="qm-timeline" role="slider" tabindex="0" aria-label="Step through queue events" aria-valuemin="1" aria-valuemax="1" aria-valuenow="1"></svg>
    <div class="qm-nav"><button type="button" id="qm-prev" disabled aria-label="Previous queue event">←</button><label>Event<select id="qm-event" disabled></select></label><button type="button" id="qm-next" disabled aria-label="Next queue event">→</button></div>
    <div id="qm-detail"><div class="qm-title"><h3>Queue state</h3><output id="qm-clock"></output></div><label class="qm-phase">Inspect<select id="qm-phases"></select></label>
    <div class="qm-actions"><button id="qm-anatomy" type="button" disabled>Valve at event ↗</button><button id="qm-witness" type="button" disabled>Valve difference ↗</button></div></div></div>
    <div id="qm-cards"></div></div>
    <footer><div><h3>QNX IPC cross-check</h3><p id="qm-proof" role="status" data-state="idle">Opening receiver capture…</p>
    <details id="qm-calls" hidden><summary>IPC receipt</summary><div id="qm-call-rows"></div></details></div>
    <div class="qm-actions"><button type="button" id="qm-probe" disabled>Check pair on QNX</button><button type="button" id="qm-open-proof" disabled>Open IPC receipt</button><input type="file" id="qm-proof-file" accept=".json,application/json" hidden><button type="button" id="qm-save-proof" disabled>Save IPC receipt</button><button type="button" id="qm-trace" disabled>Export IPC trace</button><button type="button" id="qm-save" disabled>Save queue report</button></div></footer>`;
  const el = id => host.querySelector("#qm-"+id);
  let report,clock,rawClock,witness,connected=false,locked=true,index=0,phase="event",plot,activeProof,verifiedProof;
  let revision=0,probing=false;
  let archived;
  function buttons() {
    const blocked=locked || !report;
    el("prev").disabled=blocked || index===0;
    el("next").disabled=blocked || index===report?.events.length-1;
    el("event").disabled=blocked;
    el("phases").disabled=blocked || el("phases").options.length<=1;
    el("anatomy").disabled=blocked || report.events[index].ns>report.beatEndNs;
    el("anatomy").title=el("anatomy").disabled && report ? "Anatomical replay ends at 840 ms." : "";
    el("witness").disabled=blocked || witness===null;
    el("save").disabled=blocked;
    el("open-proof").disabled=blocked || probing;
    el("save-proof").disabled=blocked || !activeProof;
    el("trace").disabled=blocked || !activeProof;
    el("probe").disabled=blocked || !connected || probing;
    el("probe").title=connected?"Replay these costs in a QNX IPC worker.":"Connect a QNX guest to repeat this cross-check.";
    el("timeline").setAttribute("aria-disabled",String(blocked));
  }
  function draw(){if(report)plot=tracePlot(el("timeline"),report,index);}
  function selectionPhases(event) {
    const options=[["event","After all events at this time"]];
    for(const [key,read] of [["atTag",report.tag],["atNext",report.next]]) if(read && read.readNs===event.ns) {
      options.push([key+"-before","Before read "+slot(read.slot)],[key+"-after","After read "+slot(read.slot)]);
    }
    return options;
  }
  function show() {
    const event=report.events[index], options=selectionPhases(event);
    if(!options.some(([v])=>v===phase))phase="event";
    el("event").value=String(index);
    el("event").title=eventName(event);
    el("clock").textContent=time(event.ns);
    el("phases").replaceChildren(...options.map(([value,label])=>new Option(label,value)));
    el("phases").value=phase;
    const cards=[];
    for (const [key,letter] of (report.lowerUs===report.upperUs?[["lower","A"]]:[["lower","A"],["upper","B"]])) {
      const lane=report[key], [read,when]=phase.split("-");
      cards.push(snapshotCard(letter,lane,phase==="event"?event[key]:lane[read][when],report));
    }
    el("cards").replaceChildren(...cards);
    host.dataset.eventNs=event.ns;host.dataset.phase=phase;
    el("timeline").setAttribute("aria-valuemax",report.events.length);
    el("timeline").setAttribute("aria-valuenow",index+1);
    el("timeline").setAttribute("aria-valuetext",time(event.ns)+" · "+eventName(event));
    draw();buttons();
  }
  function step(i) {
    if(locked || !report) return;
    index=Math.max(0,Math.min(report.events.length-1,i));
    phase="event";show();writeLink();
  }
  el("prev").onclick=()=>step(index-1);el("next").onclick=()=>step(index+1);
  el("event").onchange=()=>step(Number(el("event").value));
  el("phases").onchange=()=>{phase=el("phases").value;show();writeLink();};
  el("timeline").onkeydown=e=>{
    const keys={ArrowLeft:index-1,ArrowRight:index+1,Home:0,End:report?.events.length-1};
    if(Object.hasOwn(keys,e.key)){e.preventDefault();step(keys[e.key]);}
  };
  el("timeline").onpointerdown=e=>{
    if(e.button!==0 || locked || !plot) return;
    const x=e.clientX-el("timeline").getBoundingClientRect().left;
    const ns=plot.start+plot.span*(x-plot.x0)/(plot.x1-plot.x0);
    let nearest=0;
    for(const [i,ev] of report.events.entries()) if(Math.abs(ev.ns-ns)<Math.abs(report.events[nearest].ns-ns))nearest=i;
    step(nearest);
  };
  new ResizeObserver(draw).observe(host);
  el("anatomy").onclick=()=>showAnatomy(report.events[index].ns);
  el("witness").onclick=()=>showAnatomy(witness);
  el("save").onclick=()=>download("queue-microscope.json",JSON.stringify(report)+"\n","application/json");
  el("trace").onclick=()=>{
    if(!activeProof)return;
    try {download("queue-ipc.trace.json",JSON.stringify(queueIpcTrace(report,activeProof,verifiedProof))+"\n","application/json");}
    catch(error){proofStatus("error","Could not export the IPC trace. "+error.message);}
  };
  el("save-proof").onclick=()=>{if(activeProof)download("queue-probe.json",JSON.stringify(activeProof)+"\n","application/json");};

  function proofStatus(state,text) {
    el("proof").dataset.state=state;
    el("proof").textContent=text;
  }
  function matches(proof) {
    return proof && proof.clock_sha256===report.clockSha256 && proof.run===report.runId && proof.policy===report.policy &&
      proof.lower_us===report.lowerUs && proof.upper_us===report.upperUs;
  }
  async function accept(proof, version, origin) {
    const {runId,policy,lowerUs,upperUs}=report;
    const verified=await verifyQueueProbe(clock,proof,{runId,policy,lowerUs,upperUs});
    if(revision!==version)return;
    activeProof=proof;verifiedProof=verified;
    const lines=[["Clock SHA-256",verified.clockSha256],["IPC stdout SHA-256",verified.stdoutSha256]];
    for(const call of verified.calls) {
      lines.push([cost(call.costUs)+" ms paint","Round trip "+elapsedUs(call.sentNs,call.returnedNs)+" · worker "+elapsedUs(call.receivedNs,call.repliedNs)]);
    }
    const dl=document.createElement("dl");
    for(const [key,value] of lines) {
      const dt=document.createElement("dt"),dd=document.createElement("dd");
      dt.textContent=key;dd.textContent=value;dl.append(dt,dd);
    }
    el("call-rows").replaceChildren(dl);el("calls").hidden=false;
    proofStatus("verified",origin+" · "+verified.jobs+" modeled jobs checked · caller PID "+verified.callerPid+" → worker PID "+verified.workerPid);
    buttons();
  }
  function clearProof() {
    activeProof=null;verifiedProof=null;el("calls").hidden=true;el("calls").open=false;
    buttons();
  }
  el("open-proof").onclick=()=>el("proof-file").click();
  el("proof-file").onchange=async()=>{
    const file=el("proof-file").files[0];el("proof-file").value="";
    if(!file || locked || probing)return;
    const version=++revision;probing=true;clearProof();
    proofStatus("checking","Verifying the selected IPC receipt…");
    try {
      if(file.size>128*1024)throw Error("Choose a JSON receipt of at most 128 KiB.");
      const proof=JSON.parse(await file.text());
      if(revision!==version)return;
      await accept(proof,version,"Opened guest check");
    } catch(error){if(revision===version)proofStatus("error","Could not open IPC receipt. "+error.message);}
    finally{if(revision===version){probing=false;buttons();}}
  };
  function resetProof() {
    revision++;probing=false;clearProof();
    proofStatus("unchecked","The 640-row budget audit covers this clock. A separate IPC receipt checks both queue snapshots and the per-frame decisions.");
    if(!archived) archived=sweepRequest("/api/frame-budget/probe/archive").catch(()=>null);
    const version=revision;
    archived.then(async file=>{
      if(revision!==version || !matches(file))return;
      try {await accept(file,version,"Archived guest check");}
      catch(error){if(revision===version)proofStatus("error","Archived IPC check failed. "+error.message);}
    });
  }
  el("probe").onclick=async()=>{
    if(locked || !connected || probing)return;
    const version=++revision;probing=true;clearProof();
    proofStatus("checking","Waiting for the QNX worker…");
    try {
      const file=await sweepRequest("/api/frame-budget/probe",{clock:rawClock,run:report.runId,policy:report.policy,lower_us:report.lowerUs,upper_us:report.upperUs});
      if(revision!==version)return;
      await accept(file,version,"Live guest check");
    } catch(error){if(revision===version)proofStatus("error","QNX check failed. "+error.message);}
    finally{if(revision===version){probing=false;buttons();}}
  };
  return {
    update(sweep,query,guestAudit,raw,atWitness) {
      const first=!report;
      if(!first && rawClock===raw && report.beat===query.beat && report.runId===query.runId && report.policy===query.policy &&
          report.lowerUs===query.lowerUs && report.upperUs===query.upperUs && report.auditSha256===guestAudit.stdoutSha256)return;
      report=inspectQueueMicroscope(sweep,query,guestAudit);clock=sweep.clock;rawClock=raw;witness=atWitness;
      const defaultNs=report.next?.readNs ?? report.tag.readNs;
      index=report.events.findIndex(e=>e.ns===defaultNs);
      phase=report.next?"atNext-after":"atTag-after";
      if(first && location.hash==="#fb-microscope") {
        const params=new URLSearchParams(location.search),ns=params.get("eventNs");
        const linked=ns===null?-1:report.events.findIndex(e=>String(e.ns)===ns);
        if(linked>=0){index=linked;phase=params.get("phase")||"event";}
      }
      el("context").textContent=(query.runId==="stall"?"Stalled receiver":"Reference receiver")+" · "+(query.policy==="fifo"?"FIFO":"Keep latest")+" · Beat "+query.beat;
      el("window").textContent=ms(report.windowEndNs-report.windowStartNs)+" window";
      el("event").replaceChildren(...report.events.map((ev,i)=>new Option((i+1)+" / "+report.events.length+" · "+eventName(ev),String(i))));
      resetProof();show();
      if(first && location.hash==="#fb-microscope")requestAnimationFrame(()=>{if(location.hash==="#fb-microscope")host.scrollIntoView({block:"start"});});
    },
    setLocked(value,live) {locked=value;connected=live;buttons();},
    link(params) {
      if(!report || location.hash!=="#fb-microscope")return;
      params.set("eventNs",report.events[index].ns);
      params.set("phase",phase);
    }
  };
}
