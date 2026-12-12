import {readRoundsMemo,rememberRounds,forgetRoundsMemo,matchesRound} from "./rounds-session.js";
import {saveRoundsReport} from "./rounds-report.js";

const host = document.getElementById("rounds-controls");
const stages = [
  {key:"pump", label:"Pump solve", path:"/api/pump/run", body:{resistance_pct:100}},
  {key:"doppler", label:"Doppler acquisition", path:"/api/doppler/run", body:{angle_deg:60,prf_hz:8000}},
  {key:"freshness", label:"Pressure replay", path:"/api/freshness/run", body:{}}
];
const stops = [
  {stage:"pump"}, {stage:"doppler"}, {stage:"freshness",event:"stale"},
  {stage:"freshness",event:"loss"}, {stage:"freshness",event:"recovery"}
];
const dispatch = (name,detail) => document.dispatchEvent(new CustomEvent("rounds:"+name,{detail}));

async function request(path,body) {
  const options = {cache:"no-store"};
  if (body !== undefined) Object.assign(options,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const res = await fetch(path,options);
  if (res.status===404 && path==="/api/rounds/inspect") throw Error("This server predates the rounds verifier. Open the current ECG Replay Lab app to check this session.");
  const data = await res.json().catch(()=>null);
  if (!res.ok || !data) throw Error(data?.error || "The local service returned HTTP "+res.status+".");
  return data;
}

host.innerHTML = `<div class="rc-row"><div class="rc-source"><b id="rounds-source-label">Opening session</b>
  <span id="rounds-status" role="status" aria-live="polite"></span></div>
  <div class="rc-actions"><button id="rounds-run" type="button" disabled>Run on QNX</button>
  <button id="rounds-tour" type="button" aria-pressed="false" disabled>Play walkthrough</button>
  <button id="rounds-recorded" type="button">Open recording</button>
  <button id="rounds-open" type="button">Open session</button><input id="rounds-file" hidden type="file" accept=".json,application/json">
  <button id="rounds-save" type="button" disabled>Save session</button>
  <button id="rounds-report" type="button" disabled>Export case sheet</button></div></div>`;
const el = key => document.getElementById("rounds-"+key);
let active, activeSource, sequence=0, pending=false, liveBusy=false, configured=false;
let tourTimer, tourIndex=-1;

function buttons() {
  el("run").disabled = !configured || liveBusy;
  el("run").title = configured ? "Collect three new QNX receipts in order." : "Connect a QNX target to run these stations.";
  for (const key of ["save","report","tour"]) el(key).disabled = !active || pending;
}
function status(state,message) {
  host.dataset.status=state;
  el("status").textContent=message;
}
function stopTour() {
  if(tourIndex<0)return;
  clearTimeout(tourTimer); tourIndex=-1;
  dispatch("tour-stop",{});
  el("tour").textContent="Play walkthrough"; el("tour").setAttribute("aria-pressed","false");
}
function showStop(index) {
  if (index===stops.length) {stopTour();return;}
  tourIndex=index;
  dispatch("goto",{...stops[index],walkthrough:true});
  el("tour").textContent="Stop walkthrough · "+(index+1)+"/"+stops.length;
  el("tour").setAttribute("aria-pressed","true");
  tourTimer=setTimeout(()=>showStop(index+1),index<2?6200:4800);
}
el("tour").addEventListener("click",()=>{if (tourIndex>=0) stopTour(); else if(active && !pending) showStop(0);});
for (const type of ["pointerdown","keydown"]) document.addEventListener(type,event=>{
  if(tourIndex<0 || el("tour").contains(event.target))return;
  // Let the transport finish its own Play/Pause toggle before ending the tour.
  if(event.target.id==="rounds-play" && (type==="pointerdown" || ["Enter"," "].includes(event.key)))return;
  stopTour();
},true);
document.addEventListener("click",event=>{if(event.target.id==="rounds-play")stopTour();});
document.addEventListener("visibilitychange",()=>{if(document.hidden)stopTour();});

function progress(stage,state) {dispatch("progress",{stage,state});}
async function openSession(source,label,load,position,expectedDigest=null) {
  const id=++sequence;
  let step;
  const mark = (key,state,msg) => {
    if(id!==sequence)return;
    step=key; progress(key,state);
    if(msg)status("loading",msg);
  };
  stopTour(); pending=true; buttons(); progress("verify","cleared");
  status("loading",source==="live" ? "Starting the QNX study…" : "Checking saved guest receipts…");
  try {
    const candidate=await load(id,mark);
    if(id!==sequence)return;
    if(expectedDigest!==null && !matchesRound(candidate,expectedDigest)) throw Error("This Bench rounds case is unavailable in this tab. Open its saved session or choose Open recording.");
    mark("verify","running","Checking the three receipts and their common source beat…");
    const proof=await request("/api/rounds/inspect",candidate);
    if(id!==sequence)return;
    if (source==="live" && active) {
      for (const key of ["pump","doppler","freshness"]) {
        const a=active[key].receipt,b=proof[key].receipt;
        const clock=(key==="freshness")?"start_ns":"send_ns";
        const pid=(key==="freshness")?"monitor_pid":"worker_pid";
        if (a[clock]===b[clock] && a[pid]===b[pid]) throw Error("A previous "+key+" execution was returned.");
      }
    }
    mark("verify","done");
    if(expectedDigest!==null && !matchesRound(proof,expectedDigest)) throw Error("The verified receiver transcript differs from the requested case.");
    active=proof;activeSource=source;host.dataset.source=source;el("source-label").textContent=label;
    const url=new URL(location.href);
    if(url.searchParams.has("rounds") && !matchesRound(proof,url.searchParams.get("rounds"))) {
      url.searchParams.delete("rounds");history.replaceState(null,"",url);
    }
    dispatch("proof",{proof,source,position});
    saveTab();
    status("ready","Three guest receipts verified against the same baseline beat.");
    return true;
  } catch(err) {
    if(id!==sequence)return;
    progress(step || "verify","error");
    if(!active)el("source-label").textContent="No verified session";
    status("error",(source==="live" && step ? ((stages.find(s=>s.key===step)?.label || "Receipt verification")+" failed. ") : "")+
      err.message+(active?" The previous verified session is still displayed.":""));
    return false;
  } finally {
    if(id===sequence){pending=false;buttons();}
  }
}

function recording(position,expectedDigest=null) {
  return openSession("recorded","Recorded QNX session",()=>request("/api/rounds/recording"),position,expectedDigest);
}
el("recorded").addEventListener("click",()=>recording());
el("open").addEventListener("click",()=>el("file").click());
el("file").addEventListener("change",()=>{
  const file=el("file").files[0]; el("file").value=""; if(!file)return;
  openSession("file","Opened file · "+file.name,async()=>{
    if(file.size>4*1024*1024)throw Error("Choose a session JSON up to 4 MiB.");
    try {return JSON.parse(await file.text());} catch {throw Error("The file could not be read as JSON.");}
  });
});
el("run").addEventListener("click",async()=>{
  if(liveBusy || !configured)return;
  liveBusy=true;
  try {
    await openSession("live","Fresh QNX session",async(id,mark)=>{
      const candidate={schema:"ecg-bench-rounds/v1"};
      for(const {key,label,path,body} of stages) {
        if(id!==sequence)throw Error("Study superseded.");
        mark(key,"running",label+" running on QNX…");
        candidate[key]=await request(path,body);
        mark(key,"done");
      }
      return candidate;
    });
  } finally {liveBusy=false;buttons();}
});
el("save").addEventListener("click",()=>{
  if(!active || pending)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(active,null,2)],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download="bench-rounds-"+active.freshness.receipt.monitor_pid+".json";a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
});
el("report").addEventListener("click",()=>{if(active && !pending)saveRoundsReport(active,activeSource);});
request("/api/sections/status").then(r=>{configured=r.live_configured===true;buttons();}).catch(buttons);
function saveTab() {
  if(!active)return;
  const position={stage:el("study").dataset.stage,cursor:el("cursor").valueAsNumber};
  rememberRounds(activeSource==="recorded"?null:active,position);
}
window.addEventListener("pagehide",saveTab);
async function reopenTab() {
  const memo=readRoundsMemo();
  const saved=memo?.position;
  const query=new URLSearchParams(location.search), expected=query.get("rounds");
  const compatible=saved && (!query.has("station") || query.get("station")===saved.stage) && !query.has("slot");
  const position=compatible ? saved : undefined;
  if(memo?.proof && (expected===null || matchesRound(memo.proof,expected))) {
    const result=await openSession("restored","Reopened tab session",()=>memo.proof,position,expected);
    if(result!==false)return;
    forgetRoundsMemo();
    if(expected!==null){await recording(position,expected);return;}
    if(await recording())status("ready","The saved tab could not be verified. Showing the verified bundled recording.");
    return;
  }
  await recording(position,expected);
}
reopenTab();
