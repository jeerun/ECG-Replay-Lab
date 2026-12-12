import {assertDistinct,requireEvidence,sameKeys} from "./native-pair.js";
import {validateBreakpointRule} from "./studio-breakpoint-data.js";

const hitFields=["beat","startMs","triggerMs","endMs","peakMs","triggerDeltaMmhg","peakDeltaMmhg"];
const clockFields=["send_ns","receive_ns","done_ns","reply_ns"];
const proofKeys={schema:0,mode:0,backend:0,step_pct:0,rule:0,hits:0,sample_count:0,pair_fnv64:0,waveforms:0,receipt:0,stdout:0,stdout_sha256:0};
const receiptKeys={caller_pid:0,worker_pid:0,send_ns:0,receive_ns:0,done_ns:0,reply_ns:0,compute_ns:0,roundtrip_ns:0,ipc_messages:0,guest_elf_sha256:0};
const units=100000000;
const hexDigest=value=>typeof value==="string" && /^[0-9a-f]{64}$/.test(value);
const sameRule=(a,b)=>a?.direction===b.direction && a.thresholdMmhg===b.thresholdMmhg && a.holdMs===b.holdMs;

function inputFingerprint(pair){
  // FNV-1a over the published low,high pressures as alternating signed 64-bit LE words.
  let hash=14695981039346656037n,count=0;
  for(const beat of pair.beats)for(const row of beat.samples){
    for(const mmhg of [row.lowMmhg,row.highMmhg]){
      const integer=Math.round(mmhg*units);
      requireEvidence(Number.isSafeInteger(integer) && integer/units===mmhg,"Pressure differs from the native publication grid.");
      let word=BigInt.asUintN(64,BigInt(integer));
      for(let byte=0;byte<8;byte++){
        hash=BigInt.asUintN(64,(hash^(word&255n))*1099511628211n);word >>= 8n;
      }
    }
    count++;
  }
  return {count,hex:hash.toString(16).padStart(16,"0")};
}

function validateReceipt(r,archive){
  requireEvidence(sameKeys(r,receiptKeys) && r.guest_elf_sha256===archive.guest_elf_sha256 && r.ipc_messages===1,
    "The worker binary or IPC message count differs from the bundled QNX worker.");
  requireEvidence([r.caller_pid,r.worker_pid].every(n=>Number.isInteger(n) && n>0 && n<=2147483647) && r.caller_pid!==r.worker_pid,
    "The QNX request needs two distinct process IDs.");
  const stamps=clockFields.map(key=>{
    const s=r[key];
    requireEvidence(typeof s==="string" && /^[1-9][0-9]{0,19}$/.test(s) && BigInt(s)<(1n<<64n),"Invalid QNX clock at "+key+".");
    return BigInt(s);
  });
  const [sent,received,done,replied]=stamps;
  requireEvidence(sent<=received && received<=done && done<=replied &&
    Number.isSafeInteger(r.compute_ns) && BigInt(r.compute_ns)===done-received &&
    Number.isSafeInteger(r.roundtrip_ns) && BigInt(r.roundtrip_ns)===replied-sent,"The QNX receipt intervals differ from its guest clocks.");
}

async function validateTranscript(proof){
  const {stdout,receipt:r,rule}=proof;
  requireEvidence(typeof stdout==="string" && stdout.length<=384*1024 && /^[\x20-\x7e\n]+$/.test(stdout) &&
    stdout.endsWith("\n") && hexDigest(proof.stdout_sha256),"Invalid native scanner transcript.");
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(stdout));
  const hex=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("");
  requireEvidence(hex===proof.stdout_sha256,"The scanner output SHA-256 differs from its contents.");
  const lines=stdout.slice(0,-1).split("\n"),header=lines[0].split(" ");
  const prefix=["BREAKPOINT1","qnx",r.caller_pid,r.worker_pid,...clockFields.map(key=>r[key]),proof.step_pct,rule.direction].map(String);
  requireEvidence(header.length===15 && prefix.every((value,i)=>header[i]===value) &&
    /^[0-9]+(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?$/i.test(header[10]) && Number(header[10])===rule.thresholdMmhg &&
    [rule.holdMs,proof.sample_count,proof.pair_fnv64,proof.hits.length].every((value,i)=>String(value)===header[i+11]) &&
    lines.length===1+proof.hits.length,"The native reply header differs from the requested rule, clocks or counts.");
  for(const [i,hit] of proof.hits.entries()){
    const fields=lines[i+1].split(" ");
    requireEvidence(sameKeys(hit,Object.fromEntries(hitFields.map(key=>[key,0]))) && fields.length===8 && fields[0]==="H",
      "Malformed native stop "+(i+1)+".");
    requireEvidence(Number.isInteger(hit.beat) && hit.beat>=1 && hit.beat<=13 &&
      [hit.startMs,hit.triggerMs,hit.endMs,hit.peakMs].every(t=>Number.isInteger(t) && t>=0 && t<=840 && t%4===0) &&
      hit.startMs<=hit.triggerMs && hit.triggerMs<=hit.endMs && hit.startMs<=hit.peakMs && hit.peakMs<=hit.endMs,
      "Invalid native window boundaries at stop "+(i+1)+".");
    for(const [j,key] of hitFields.entries()){
      const number=Number(fields[j+1]);
      requireEvidence(Number.isSafeInteger(number) && String(number)===fields[j+1] &&
        (j>=5?number/units:number)===hit[key],"Stop "+(i+1)+" "+key+" differs from the raw QNX reply.");
    }
  }
}

// pair and scan are the locally verified study and replay; the packaged archive pins the QNX executable.
export async function verifyNativeBreakpoint(pair,stepPct,scan,proof,archive){
  requireEvidence(archive?.schema==="ecg-breakpoint-worker-archive/v1" && hexDigest(archive.guest_elf_sha256) &&
    Array.isArray(archive.cases),"The packaged QNX worker identity is unavailable.");
  requireEvidence(sameKeys(proof,proofKeys) && proof.schema==="ecg-breakpoint-proof/v1" && proof.backend==="qnx" &&
    ["live","recorded"].includes(proof.mode),"Choose a QNX breakpoint worker receipt.");
  const rule=validateBreakpointRule(proof.rule);
  requireEvidence(proof.step_pct===stepPct && [75,145].includes(stepPct) && sameRule(rule,scan.rule),
    "The QNX reply belongs to a different load or breakpoint rule.");
  requireEvidence(sameKeys(proof.waveforms,{low:0,high:0}) && ["low","high"].every(key=>
    hexDigest(proof.waveforms[key]) && proof.waveforms[key]===pair.receipts[key].waveform_sha256),
    "The cerebral waveform fingerprints differ from the selected acquisition.");
  requireEvidence(Array.isArray(proof.hits) && proof.hits.length<=2743 && proof.sample_count===2743 &&
    typeof proof.pair_fnv64==="string" && /^[0-9a-f]{16}$/.test(proof.pair_fnv64),"Invalid native pressure-pair count or fingerprint.");
  validateReceipt(proof.receipt,archive);
  await validateTranscript(proof);
  if(proof.mode==="recorded"){
    requireEvidence(archive.cases.some(c=>c.mode==="recorded" && c.stdout_sha256===proof.stdout_sha256 &&
      c.step_pct===stepPct && sameRule(c.rule,rule)),"The recorded transcript differs from the bundled case.");
  }else{
    for(const c of archive.cases)assertDistinct(proof.receipt,c.receipt);
  }
  const observed=inputFingerprint(pair);
  requireEvidence(observed.count===proof.sample_count && observed.hex===proof.pair_fnv64,
    "Paired pressure fingerprint differs · Studio "+observed.hex+" · QNX "+proof.pair_fnv64+".");
  let mismatches=0,firstMismatch=null;
  const hitCount=Math.max(proof.hits.length,scan.hits.length);
  for(let i=0;i<hitCount;i++){
    const expected=scan.hits[i],actual=proof.hits[i];
    if(expected && actual && hitFields.every(key=>expected[key]===actual[key]))continue;
    mismatches++;
    if(firstMismatch!==null)continue;
    if(!expected || !actual){
      const hit=expected||actual;firstMismatch="Stop "+(i+1)+" · beat "+hit.beat+" · "+hit.triggerMs+" ms · "+(expected?"missing from QNX":"only in QNX");
    }else{
      const key=hitFields.find(field=>expected[field]!==actual[field]);
      firstMismatch="Stop "+(i+1)+" · beat "+expected.beat+" · "+key+" · Studio "+expected[key]+" / QNX "+actual[key];
    }
  }
  return {matched:mismatches===0,mismatches,firstMismatch,sampleCount:observed.count,hitCount:proof.hits.length};
}

const ms=ns=>(ns/1000000).toFixed(3)+" ms";
export function createNativeBreakpointPanel(host,{loadArchive,acquire,save,open,onEvidence}){
  host.className="native-check";host.hidden=false;
  host.innerHTML=`
    <div class="nc-head"><div><h3>QNX cross-check</h3><span id="bp-native-mode"></span></div>
      <button type="button" id="bp-native-run">Run on QNX</button></div>
    <div id="bp-native-summary" role="status"></div>
    <div id="bp-native-metrics" class="nc-metrics" hidden>
      <div><small>Pressure pairs</small><b id="bn-pairs"></b></div>
      <div><small>Confirmed stops</small><b id="bn-hits"></b></div>
      <div><small>Guest round trip</small><b id="bn-total"></b></div>
    </div>
    <details id="bp-native-details" hidden>
      <summary><span>Worker receipt</span><span id="bn-process"></span></summary>
      <div class="nc-details-body">
        <div class="nc-times-heading"><strong>Guest IPC</strong><span id="bn-clock-type">Monotonic clock</span></div>
        <div id="bn-timebar" aria-hidden="true"><i></i><i></i><i></i></div>
        <div id="bn-stages"></div>
        <dl id="bp-native-clocks"></dl>
        <dl id="bn-fingerprints"></dl>
      </div>
    </details>
    <div class="nc-actions"><span id="bn-notice" role="status"></span>
      <button type="button" id="bp-native-open">Open proof</button>
      <button type="button" id="bp-native-save" disabled>Save proof</button></div>`;
  const find=id=>host.querySelector("#"+id);
  const run=find("bp-native-run"),saveButton=find("bp-native-save"),openButton=find("bp-native-open");
  const summary=find("bp-native-summary"),mode=find("bp-native-mode"),details=find("bp-native-details");
  const metrics=find("bp-native-metrics"),notice=find("bn-notice"),form=host.closest("dialog")?.querySelector("#bp-form");
  let context=null,active=null,connected=false,inFlight=false,revision=0,archiveTask;
  const seenLive=[];
  function archive(){
    if(!archiveTask)archiveTask=Promise.resolve().then(loadArchive).catch(error=>{archiveTask=null;throw error;});
    return archiveTask;
  }
  function changedFields(){
    if(!context || !form || !form.closest("dialog")?.open)return false;
    const rule=context.scan.rule;
    return form.querySelector("#bp-direction").value!==rule.direction ||
      form.querySelector("#bp-threshold").valueAsNumber!==rule.thresholdMmhg || form.querySelector("#bp-hold").valueAsNumber!==rule.holdMs;
  }
  function controls(){
    const edited=changedFields();
    run.disabled=!context || !connected || inFlight || edited;
    run.textContent=inFlight?"Running…":"Run on QNX";
    run.title=edited?"Apply the edited rule first.":connected?"Solve both native arms and scan on the connected QNX guest.":"Connect a QNX guest for a new cross-check.";
    saveButton.disabled=!active || inFlight || edited;
    openButton.disabled=!context || inFlight;
  }
  // The dialog repopulates these fields when reopened; re-evaluate after its own open/submit handlers.
  form?.addEventListener("input",controls);
  form?.addEventListener("submit",()=>queueMicrotask(controls));
  const dialog=host.closest("dialog");
  if(dialog)new MutationObserver(controls).observe(dialog,{attributes:true,attributeFilter:["open"]});
  function entries(target,items){
    target.replaceChildren();
    for(const [key,value] of items){
      const dt=document.createElement("dt"),dd=document.createElement("dd");
      dt.textContent=key;dd.textContent=value;target.append(dt,dd);
    }
  }
  function clear(copy){
    onEvidence?.({kind:"none",label:"No matching QNX check"});
    active=null;host.dataset.state="empty";mode.textContent="";summary.textContent=copy;
    metrics.hidden=true;details.hidden=true;details.open=false;notice.textContent="";controls();
  }
  function showVerified(proof,check,source="Saved QNX run"){
    revision++;
    active={proof,check};const r=proof.receipt;
    if(proof.mode==="live" && !seenLive.some(prior=>clockFields.every(key=>prior[key]===r[key])))seenLive.push(r);
    host.dataset.state=check.matched?"match":"different";host.dataset.mode=proof.mode;
    const kind=source==="Saved QNX run"?"saved":proof.mode;
    onEvidence?.(check.matched?{kind,label:source+" · "+check.hitCount+" matched"}:
      {kind:"mismatch",label:"QNX mismatch · "+check.mismatches+" windows"});
    mode.textContent=source;summary.textContent=check.matched?"All trigger windows match · 0 mismatches":
      check.mismatches+" mismatched windows · "+check.firstMismatch;
    metrics.hidden=false;details.hidden=false;notice.textContent="";
    find("bn-pairs").textContent=check.sampleCount.toLocaleString("en-US");
    find("bn-hits").textContent=check.hitCount;find("bn-total").textContent=ms(r.roundtrip_ns);
    find("bn-process").textContent="PID "+r.caller_pid+" → "+r.worker_pid;
    const stages=[Number(BigInt(r.receive_ns)-BigInt(r.send_ns)),r.compute_ns,Number(BigInt(r.reply_ns)-BigInt(r.done_ns))];
    const labels=["Dispatch","Compute","Return"],bar=find("bn-timebar"),stageNotes=find("bn-stages");stageNotes.replaceChildren();
    stages.forEach((ns,i)=>{
      bar.children[i].style.width=r.roundtrip_ns?(100*ns/r.roundtrip_ns)+"%":"0";
      const note=document.createElement("span");note.textContent=labels[i]+" "+ms(ns);stageNotes.append(note);
    });
    const names=["Send","Receive","Done","Reply"];
    entries(find("bp-native-clocks"),clockFields.map((key,i)=>[names[i],r[key]+" ns"]));
    entries(find("bn-fingerprints"),[["Worker ELF · SHA-256",r.guest_elf_sha256],
      ["Pressure pairs · FNV-1a",proof.pair_fnv64],["Guest stdout · SHA-256",proof.stdout_sha256]]);
    controls();
  }
  async function setContext(value){
    if(value===context)return;
    context=value;const ticket=++revision;
    clear(value?"Checking bundled QNX recording…":"Choose a paired study.");
    if(!value)return;
    try{
      const reference=await archive();
      if(ticket!==revision)return;
      const candidate=reference.cases.find(p=>p.step_pct===value.stepPct && sameRule(p.rule,value.scan.rule));
      if(!candidate){clear("No recording for this rule and load.");return;}
      const check=await verifyNativeBreakpoint(value.pair,value.stepPct,value.scan,candidate,reference);
      if(ticket===revision)showVerified(candidate,check,"Recorded QNX");
    }catch(error){if(ticket===revision){clear("Recording check failed. "+error.message);host.dataset.state="different";}}
  }
  run.onclick=async()=>{
    if(!context || !connected || inFlight || changedFields())return;
    const requested=context,ticket=++revision;
    inFlight=true;controls();notice.textContent="Waiting for the QNX worker…";
    try{
      const reference=await archive();
      if(ticket!==revision)return;
      const proof=await acquire({step_pct:requested.stepPct,rule:{...requested.scan.rule}});
      if(ticket!==revision)return;
      requireEvidence(proof?.mode==="live","QNX returned an archived transaction for a live request.");
      const check=await verifyNativeBreakpoint(requested.pair,requested.stepPct,requested.scan,proof,reference);
      if(ticket!==revision)return;
      for(const prior of seenLive)assertDistinct(proof.receipt,prior);
      showVerified(proof,check,"Live QNX");
    }catch(error){
      if(ticket===revision)notice.textContent="QNX check failed. "+error.message;
    }finally{
      inFlight=false;controls();
      if(requested!==context && !notice.textContent)notice.textContent="The earlier run belonged to a different selection.";
    }
  };
  saveButton.onclick=()=>{if(active && !inFlight && !changedFields())save(active.proof);};
  openButton.onclick=()=>open();
  clear("Choose a paired study.");
  return {setContext,showVerified,setConnected(value){connected=Boolean(value);controls();}};
}
