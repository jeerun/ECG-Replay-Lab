import {inspectReceiptRace, heldRaceFrame} from "./receipt-race-data.js";
import {verifyReceiptRace} from "./receipt-race-proof.js";
import {createExposureStrip} from "./race-exposure-view.js";
import {sweepRequest} from "./rule-sweep-control.js";

const ns = value => value === null ? "—" : value.toLocaleString("en-US") + " ns";
function ms(value) {
  if (value === null) return "—";
  const n=BigInt(value), magnitude=n<0n?-n:n;
  return (n<0n?"−":"")+(magnitude/1000000n)+"."+String(magnitude%1000000n).padStart(6,"0")+" ms";
}
const costLabel = us => (us / 1000).toFixed(2) + " ms";
const statuses = {presented:"Presented in beat",late:"Presents after beat",replaced:"Replaced"};
const svgNS = "http://www.w3.org/2000/svg";
function element(name, attrs, text) {
  const node=document.createElementNS(svgNS,name);
  for (const [k,v] of Object.entries(attrs)) node.setAttribute(k,v);
  if(text!==undefined) node.textContent=text;
  return node;
}

// Both tracks use the same horizontal scale. The phase buttons retain exact
// integer-nanosecond resolution when adjacent values occupy the same pixel.
function drawRace(chart,r) {
  chart.replaceChildren();
  if (!r.challenger) {chart.setAttribute("aria-label","No subsequent read");return;}
  const w=Math.max(270,chart.clientWidth), left=w<500?75:122, right=w-14;
  chart.setAttribute("viewBox","0 0 "+w+" 123");
  chart.setAttribute("aria-label","Original read "+ns(r.challenger.readNs)+", retimed read "+ns(r.atNs)+", promotion "+ns(r.promotionNs));
  const earliest=Math.min(r.promotionNs,r.challenger.readNs,r.atNs);
  const latest=Math.max(r.promotionNs,r.challenger.readNs,r.atNs);
  const padding=Math.max(2,Math.round((latest-earliest)/5));
  const lo=Math.max(0,earliest-padding), hi=Math.min(Number.MAX_SAFE_INTEGER,latest+padding);
  const inset=6, x=t=>left+inset+(t-lo)/(hi-lo)*(right-left-2*inset);
  const append=(name,attrs,text)=>chart.append(element(name,attrs,text));
  const line=(x1,y1,x2,y2,cls)=>append("line",{x1,y1,x2,y2,class:cls});
  const label=(xx,yy,text,anchor="start",cls="rr-tick")=>append("text",{x:xx,y:yy,"text-anchor":anchor,class:cls},text);
  for(let i=0;i<5;i++) {const xx=left+(right-left)*i/4;line(xx,22,xx,91,"rr-gridline");}
  const cutX=x(r.promotionNs);
  line(cutX,17,cutX,92,"rr-cut-line");
  label(Math.max(left+35,Math.min(right-35,cutX)),12,"Promotion","middle","rr-cut-label");
  for (const [name,at,y,cls] of [["Recorded",r.challenger.readNs,43,"rr-recorded"],["Retimed",r.atNs,75,"rr-retimed"]]) {
    line(left,y,right,y,"rr-track");
    line(x(Math.max(lo,r.tag.readNs)),y,x(at),y,cls);
    if(r.tag.readNs>=lo&&r.tag.readNs<=hi)append("circle",{cx:x(r.tag.readNs),cy:y,r:2.5,class:"rr-start"});
    append("path",{d:"M "+x(at)+" "+(y-6)+" l 6 6 -6 6 -6 -6 Z",class:cls});
    label(5,y+4,name,"start",cls+" rr-lane-label");
    const margin=at-r.promotionNs, signed=(margin>0?"+":"")+ns(margin);
    const rightSide=x(at)<(left+right)/2;
    label(x(at)+(rightSide?9:-9),y-8,margin===0?"At promotion":signed,rightSide?"start":"end",cls+" rr-lane-label");
  }
  label(left,110,ms(lo));if(hi!==lo)label(right,110,ms(hi),"end");
}

function row(parent,name,value) {
  const dt=document.createElement("dt"),dd=document.createElement("dd");
  dt.textContent=name;dd.textContent=value;parent.append(dt,dd);
}
function showOutcome(card, outcome, title, readNs, tag) {
  card.querySelector("h3").textContent=title;
  const result=card.querySelector("strong"), dl=card.querySelector("dl");dl.replaceChildren();
  result.dataset.outcome=outcome?.status||"";
  result.textContent=outcome ? statuses[outcome.status] : "Unavailable";
  if(!outcome)return;
  row(dl,"Next read",ms(readNs));
  row(dl,"Tag "+tag+" paint start",ms(outcome.startNs));
  if(outcome.replacedNs!==null)row(dl,"Replaced by #"+outcome.bySlot,ms(outcome.replacedNs));
  else row(dl,"Presentation",ms(outcome.finishNs));
}
function signature(p,r) {
  return p?.clock_sha256===r.clockSha256 && p.run===r.runId && p.policy===r.policy &&
    p.cost_us===r.costUs && p.at_ns===r.atNs;
}

export function createReceiptRace(host,{showAnatomy,getStudies,onChange,onLineageChange,onScanUpdate,download}) {
  host.innerHTML=`<header class="rr-heading"><div><h2>Receipt race</h2><p>Move one pulse read while the other 63 keep their recorded times.</p></div>
    <label>Paint cost <select id="rr-cost" disabled></select></label></header>
  <div class="rr-main"><div class="rr-instrument">
    <div class="rr-plot-title"><h3>Read versus queue promotion</h3><output id="rr-context"></output></div>
    <svg id="rr-plot" role="img"></svg>
    <div class="rr-adjust"><form id="rr-form"><label for="rr-at">Retimed read (ns)</label><div><button id="rr-minus" type="button" aria-label="Subtract one nanosecond">−1</button>
      <input id="rr-at" type="number" step="1" required><button id="rr-plus" type="button" aria-label="Add one nanosecond">+1</button><button id="rr-apply">Apply</button></div></form>
      <button id="rr-original" type="button">Use recorded read</button></div>
    <p id="rr-bounds"></p>
    <div class="rr-edges" aria-label="Boundary cases">${[["before","1 ns before"],["tie","At promotion"],["after","1 ns after"]].map(([id,label])=>
      '<button type="button" id="rr-'+id+'"><span>'+label+'</span><strong>—</strong></button>').join("")}</div>
  </div><div class="rr-comparison">
    <div class="rr-result-title"><h3>Tag 30 outcome</h3><output id="rr-delta"></output></div>
    <div class="rr-case" id="rr-baseline"><header><h3>Recorded input</h3><strong></strong></header><dl></dl></div>
    <div class="rr-case" id="rr-candidate"><header><h3>Retimed input</h3><strong></strong></header><dl></dl></div>
    <p id="rr-rule"></p></div></div>
  <div id="rr-exposure"></div><div class="rr-witness"><output id="rr-witness-note"></output><button id="rr-valve" type="button">View valve difference ↗</button></div>
  <footer><div><h3>QNX replay check</h3><p id="rr-proof" role="status" data-state="idle">Waiting for the receiver capture…</p>
    <details id="rr-receipt" hidden><summary>Transaction timings</summary><div id="rr-call-rows"></div></details></div>
    <div class="rr-actions"><button id="rr-probe" type="button">Check on QNX</button><button id="rr-open-proof" type="button">Open receipt</button>
      <input id="rr-proof-file" type="file" accept=".json,application/json" hidden><button id="rr-save-proof" type="button">Save receipt</button>
      <button id="rr-save" type="button">Save race report</button></div></footer><p id="rr-notice" role="status" hidden></p>`;
  const el = key=>host.querySelector("#rr-"+key);
  for(let us=250;us<=40000;us+=250)el("cost").add(new Option(costLabel(us),us));
  const lineageEnabled = host.hasAttribute("data-frame-lineage");
  const exposure = createExposureStrip(el("exposure"),showAnatomy,getStudies,lineageEnabled ? onLineageChange : null);
  // A policy trial links to a particular checked worker transcript.
  let linkedProof = new URLSearchParams(location.search).get("trialProof");
  if (!/^[a-f0-9]{64}$/.test(linkedProof)) linkedProof=null;
  let sweep,raw,audit,query,report=null,connected=false,locked=true,version=0,proofBusy=false,activeProof=null,verifiedProof=null,archive;
  function notice(text){el("notice").textContent=text;el("notice").hidden=!text;}
  function status(state,text){el("proof").textContent=text;el("proof").dataset.state=state;}
  function controls() {
    const blocked=locked||!report, unavailable=blocked||!report?.challenger;
    el("cost").disabled=el("save").disabled=blocked;
    for(const key of ["at","apply","original"])el(key).disabled=unavailable;
    el("minus").disabled=unavailable||report.atNs<=report.bounds.minNs;
    el("plus").disabled=unavailable||report.atNs>=report.bounds.maxNs;
    el("valve").disabled=blocked||!report.witness;
    el("probe").disabled=unavailable||!connected||proofBusy;
    el("probe").title=connected?"Repeat the recorded and retimed inputs on QNX.":"Connect a QNX guest to repeat this check.";
    el("save-proof").disabled=blocked||!activeProof;
    el("open-proof").disabled=unavailable||proofBusy;
    for(const name of ["before","tie","after"])el(name).disabled=unavailable||!report.probes.find(p=>p.name===name)?.feasible;
  }
  function display(){
    const r=report,moved=r.challenger;
    host.dataset.costUs=r.costUs;host.dataset.atNs=r.atNs??"";host.dataset.promotionNs=r.promotionNs??"";
    el("cost").value=String(r.costUs);
    el("context").textContent=(r.runId==="reference"?"Reference":"Stalled")+" · "+(r.policy==="fifo"?"FIFO":"Keep latest")+" · Beat "+r.beat;
    el("at").value=r.atNs??"";
    el("at").min=r.bounds?.minNs??"";el("at").max=r.bounds?.maxNs??"";
    el("bounds").textContent=moved?"Allowed #"+moved.slot+" read: "+ns(r.bounds.minNs)+" – "+ns(r.bounds.maxNs)+". Promotion: "+ns(r.promotionNs)+".":"Tag 30 was the final measured read. There is no following receipt to move.";
    el("delta").textContent=r.deltaNs===null?"":(r.deltaNs>0?"+":"")+ns(r.deltaNs)+" from recorded";
    for(const name of ["before","tie","after"]){
      const b=el(name),point=r.probes.find(p=>p.name===name);
      b.querySelector("strong").textContent=point?.feasible?statuses[point.outcome.status]:"Outside bounds";
      b.title=point?ns(point.readNs):"Unavailable";
      b.setAttribute("aria-label",b.querySelector("span").textContent+" · "+b.title+" · "+b.querySelector("strong").textContent);
      b.setAttribute("aria-pressed",String(Boolean(point?.feasible&&point.readNs===r.atNs)));
      b.dataset.outcome=point?.outcome?.status||"";
    }
    showOutcome(el("baseline"),r.baseline,"Recorded input",moved?.readNs??null,r.tag.slot);
    showOutcome(el("candidate"),r.candidate,"Retimed input",r.atNs,r.tag.slot);
    el("rule").textContent=!moved?"The original queue can still be inspected in Queue microscope." :
      r.policy==="fifo"?"FIFO retains waiting frames when a new read arrives." :
      !r.probes.some(p=>p.feasible)?"The promotion lies outside the permissible arrival interval for this read." :
      "At equal time the renderer completes and promotes its waiting frame before handling the new read.";
    el("witness-note").textContent=r.witness?"Valve states differ at "+ms(r.witness.cursorNs)+" · "+r.witness.load+"% resistance." :
      !moved?"No retimed case for this read order.":"Both displays have the same valve state throughout this beat.";
    drawRace(el("plot"),r);
    exposure.update(r,sweep.clock);
    el("valve").title=r.witness?"Open both simulated valves at the same replay instant.":"No differing valve state on this beat.";
    controls();
  }
  function clearProof(){
    activeProof=verifiedProof=null;
    exposure.setProof(null);
    onScanUpdate?.(sweep,report,audit,null);
    el("receipt").hidden=true;el("receipt").open=false;
  }
  async function accept(file,v,origin){
    const verify = lineageEnabled ? (await import("./race-lineage-proof.js")).verifyLineageProof : verifyReceiptRace;
    if(v!==version)return;
    const verified=await verify(sweep.clock,file,report);
    if(v!==version)return;
    activeProof=file;verifiedProof=verified;
    onScanUpdate?.(sweep,report,audit,verified);
    if(lineageEnabled)exposure.setProof(verified);
    const table=document.createElement("table");
    const header=table.createTHead().insertRow();
    for(const text of ["Read (ns)","Caller → worker","IPC round trip"]){const th=document.createElement("th");th.scope="col";th.textContent=text;header.append(th);}
    for(const call of verified.calls){
      const tr=table.insertRow();
      for(const text of [String(call.atNs),call.callerPid+" → "+call.workerPid,(BigInt(call.returnedNs)-BigInt(call.sentNs)).toString()+" ns"])tr.insertCell().textContent=text;
    }
    el("call-rows").replaceChildren(table);el("receipt").hidden=false;
    status("verified",origin+" · "+verified.calls.length+" IPC replays · "+verified.jobs+" job decisions checked.");controls();
  }
  function resetProof(){
    const v=++version;proofBusy=false;clearProof();
    if(!report.challenger){status("unavailable","No following read to verify.");return;}
    status("unchecked","Check this recorded clock and timing adjustment against the QNX worker.");
    if (linkedProof) {
      const digest=linkedProof;
      (async()=>{
        try {
          let saved;
          try {saved=JSON.parse(sessionStorage.getItem("ecg.policy-trial.job."+digest));} catch {}
          if (!saved) {
            const bundled=await sweepRequest("/api/policy-trial/archive");
            saved=bundled.proofs[report.policy];
            if (v!==version) return;
            if (saved.stdout_sha256!==digest && bundled.study.clock.stdout_sha256===report.clockSha256) {
              const windowFile=await sweepRequest("/api/policy-window/archive");
              saved=windowFile.points.find(point=>point.costUs===report.costUs)?.proofs[report.policy];
            }
          }
          if (v!==version) return;
          if (saved?.stdout_sha256!==digest || !signature(saved,report)) throw Error("Open the matching trial case and choose Trace this frame again.");
          await accept(saved,v,"Policy trial receipt");
        } catch(error){if(v===version)status("error","Linked receipt unavailable. "+error.message);}
      })();
      return;
    }
    archive??=sweepRequest("/api/frame-budget/race/archive").catch(()=>null);
    archive.then(async file=>{
      if(v!==version||!signature(file,report))return;
      try{await accept(file,v,"Archived QNX receipt");}
      catch(error){if(v===version)status("error","Archived receipt rejected. "+error.message);}
    });
  }
  function recalculate(atNs) {
    const previous=report;
    report=inspectReceiptRace(sweep,{...query,...(atNs===undefined?{}:{atNs})},audit);
    if (previous && (previous.clockSha256!==report.clockSha256 || previous.policy!==report.policy ||
        previous.runId!==report.runId || previous.costUs!==report.costUs || previous.atNs!==report.atNs)) linkedProof=null;
    // A different cardiac beat uses the same verified queue when the replay input is identical.
    if (verifiedProof && signature(activeProof,report)) onScanUpdate?.(sweep,report,audit,verifiedProof);
    else resetProof();
    display();
  }
  function selectTime(atNs){
    if(locked||!report?.bounds)return;
    if(!Number.isSafeInteger(atNs)||atNs<report.bounds.minNs||atNs>report.bounds.maxNs){
      notice("Enter a whole nanosecond inside the allowed interval.");return;
    }
    el("at").value=String(atNs);notice("");
    if(atNs!==report.atNs){recalculate(atNs);onChange();}
  }
  el("cost").onchange=()=>{
    if(locked||!report)return;
    query={...query,costUs:Number(el("cost").value)};notice("");recalculate();onChange();
  };
  el("form").onsubmit=event=>{event.preventDefault();selectTime(el("at").valueAsNumber);};
  el("plus").onclick=()=>selectTime(report.atNs+1);el("minus").onclick=()=>selectTime(report.atNs-1);
  el("original").onclick=()=>selectTime(report.challenger.readNs);
  for(const name of ["before","tie","after"])el(name).onclick=()=>selectTime(report.probes.find(p=>p.name===name).readNs);
  el("valve").onclick=()=>{if(report?.witness)showAnatomy(report.witness.cursorNs,report.witness.load);};
  el("save").onclick=()=>download("receipt-race-report.json",JSON.stringify(report)+"\n","application/json");
  el("save-proof").onclick=()=>{if(activeProof)download("receipt-race-qnx.json",JSON.stringify(activeProof)+"\n","application/json");};
  el("open-proof").onclick=()=>el("proof-file").click();
  async function getProof(loader,origin){
    if(locked||!report?.challenger||proofBusy)return;
    const v=++version;proofBusy=true;clearProof();controls();status("checking",origin==="Live QNX receipt"?"Waiting for the QNX replay worker…":"Verifying the receipt…");
    try{const file=await loader();if(v===version)await accept(file,v,origin);}
    catch(error){if(v===version)status("error","Receipt check failed. "+error.message);}
    finally{if(v===version){proofBusy=false;controls();}}
  }
  el("probe").onclick=()=>getProof(()=>sweepRequest("/api/frame-budget/race",{
    clock:raw,run:report.runId,policy:report.policy,cost_us:report.costUs,at_ns:report.atNs
  }),"Live QNX receipt");
  el("proof-file").onchange=()=>{
    const file=el("proof-file").files[0];el("proof-file").value="";if(!file)return;
    getProof(async()=>{if(file.size>512*1024)throw Error("Choose a receipt up to 512 KiB.");return JSON.parse(await file.text());},"Opened QNX receipt");
  };
  new ResizeObserver(()=>{if(report)drawRace(el("plot"),report);}).observe(el("plot"));
  controls();
  return {
    update(nextSweep,selection,nextAudit,nextRaw){
      const first=!report, sameStudy=raw===nextRaw, samePair=query?.upperUs===selection.upperUs&&query?.lowerUs===selection.lowerUs;
      if(sameStudy&&samePair&&query?.runId===selection.runId&&query?.policy===selection.policy&&query?.beat===selection.beat)return;
      const costUs=samePair&&query?query.costUs:selection.upperUs;
      let atNs=sameStudy&&samePair&&query?.runId===selection.runId&&query?.policy===selection.policy?report.atNs:undefined;
      sweep=nextSweep;raw=nextRaw;audit=nextAudit;query={...selection,costUs};
      notice("");
      if(first && ["#fb-race","#fb-anatomy","#fb-lineage","#fb-beat-scan","#fb-pressure-residual"].includes(location.hash)){
        const p=new URLSearchParams(location.search), cost=p.get("raceCost"), at=p.get("raceAt");
        if(cost!==null&&/^\d+$/.test(cost)&&Number(cost)>=250&&Number(cost)<=40000&&Number(cost)%250===0)query.costUs=Number(cost);
        if(at!==null&&/^\d+$/.test(at)&&Number.isSafeInteger(Number(at)))atNs=Number(at);
      }
      try{recalculate(atNs??undefined);}
      catch(error){
        if(atNs===undefined||atNs===null)throw error;
        recalculate();notice("The linked read time is outside this capture. Showing the closest feasible promotion.");
      }
      host.dataset.ready="true";
      if(first && lineageEnabled && location.hash==="#fb-lineage" && report.candidate){
        const params=new URLSearchParams(location.search), value=params.get("traceNs");
        const fallback=report.witness?.cursorNs ?? Math.min(report.beatEndNs,report.promotionNs);
        const target=value!==null && /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value)<=report.beatEndNs ? Number(value) : fallback;
        exposure.openLineage(target,[75,145].includes(Number(params.get("load"))) ? Number(params.get("load")) : report.witness?.load ?? 75);
      }
      if(first&&location.hash==="#fb-race")requestAnimationFrame(()=>{if(location.hash==="#fb-race")host.scrollIntoView({block:"start"});});
    },
    setLocked(value,live){locked=value;connected=live;controls();},
    openLineage(ns,load){exposure.openLineage(ns,load);},
    get report(){return report;},
    frames(t){return [heldRaceFrame(report.baseline.frames,t),heldRaceFrame(report.candidate.frames,t)];},
    link(params,anatomy){if(report&&(["#fb-race","#fb-lineage","#fb-beat-scan","#fb-pressure-residual"].includes(location.hash)||anatomy)){
      if(location.hash==="#fb-lineage"){
        exposure.link(params);
        if (linkedProof) params.set("trialProof",linkedProof);
      }
      params.set("raceCost",report.costUs);if(report.atNs!==null)params.set("raceAt",report.atNs);if(anatomy)params.set("raceView","1");
    }}
  };
}
