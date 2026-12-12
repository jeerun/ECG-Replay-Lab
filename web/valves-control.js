import {checkValvePair, checkValveRun, requirePairPosition, valvePair} from "./valve-pair.js";

const host=document.getElementById("valve-acquisition");
host.innerHTML=`<div class="va-bar"><div class="va-status"><b id="valve-source">Opening QNX recordings</b>
  <span id="valve-status" role="status" aria-live="polite"></span></div><div class="va-actions">
  <button type="button" id="valve-run" disabled>Run both on QNX</button>
  <button type="button" id="valve-recorded" disabled>Open recording</button>
  <button type="button" id="valve-open" disabled>Open pair</button>
  <input type="file" id="valve-file" accept=".json,application/json" hidden>
  <button type="button" id="valve-save" disabled>Save pair</button></div></div>`;
const el=key=>document.getElementById("valve-"+key);
const tabKey="ecgReplayLab.valveComparison.v1";
let references, active, sourceName, lastLive, generation=0, configured=false, busy=false, pending=false;

function status(state,message) {host.dataset.status=state;el("status").textContent=message;}
function controls() {
  el("run").disabled=!references || !configured || busy;
  el("run").title=configured?"Acquire the lower load, then the higher load, on QNX.":"Connect the QNX target to acquire a new pair.";
  el("recorded").disabled=!references;
  el("open").disabled=!references;
  el("save").disabled=!active || pending;
}
async function request(path,body) {
  const options={cache:"no-store"};
  if(body!==undefined)Object.assign(options,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const response=await fetch(path,options);
  const data=await response.json().catch(()=>null);
  if(!response.ok || !data)throw Error(data?.error || "The local service returned HTTP "+response.status+".");
  return data;
}
function cursor() {
  const beat=Number(el("beat")?.value), time_ms=Math.round(Number(el("time")?.value)*4)/4;
  return requirePairPosition({beat,time_ms},active.low);
}
function publish(pair,source,label,position) {
  active=pair; sourceName=source;
  host.dataset.source=source; el("source").textContent=label;
  document.dispatchEvent(new CustomEvent("valves:pair",{detail:{low:pair.low,high:pair.high,source,position}}));
  status("ready","Both native experiments share the same baseline and executable.");
}
function fail(error) {
  status("error",error.message+(active?" The previous verified pair is still displayed.":""));
}
function record(position) {
  generation++;pending=false;
  publish(references,"recorded","Recorded QNX comparison",position);controls();
}
el("recorded").addEventListener("click",()=>record());
el("run").addEventListener("click",async()=>{
  if (busy || !configured || !references) return;
  busy=true;pending=true;
  const id=++generation; controls();
  try {
    status("loading","Acquiring the 75% resistance experiment on QNX…");
    const low=await request("/api/loadstep/run",{step_pct:75});
    if(id!==generation)return;
    if(low.mode!=="live")throw Error("The lower load did not return a new QNX acquisition.");
    checkValveRun(low,references.low,lastLive?.low);
    status("loading","75% acquired. Acquiring the 145% experiment on QNX…");
    const high=await request("/api/loadstep/run",{step_pct:145});
    if(id!==generation)return;
    if(high.mode!=="live")throw Error("The higher load did not return a new QNX acquisition.");
    checkValveRun(high,references.high,lastLive?.high);
    const pair=checkValvePair(valvePair(low,high,cursor()),references);
    lastLive=pair;
    publish(pair,"live","Fresh QNX comparison",pair.position);
  } catch(error) {
    if(id===generation)fail(error);
  } finally {
    busy=false;if(id===generation)pending=false;controls();
  }
});
el("open").addEventListener("click",()=>el("file").click());
el("file").addEventListener("change",async()=>{
  const file=el("file").files[0];el("file").value="";if(!file)return;
  const id=++generation;pending=true;controls();
  status("loading","Checking both runs and the saved cursor…");
  try {
    if(file.size>4*1024*1024)throw Error("Choose a valve pair JSON up to 4 MiB.");
    const content=await file.text();
    if(id!==generation)return;
    let value;
    try {value=JSON.parse(content);} catch {throw Error("The file could not be read as JSON.");}
    const pair=checkValvePair(value,references);
    publish(pair,"file","Opened pair · "+file.name,pair.position);
  } catch(error) {if(id===generation)fail(error);}
  finally {if(id===generation)pending=false;controls();}
});
el("save").addEventListener("click",()=>{
  if(!active || pending)return;
  const pair=valvePair(active.low,active.high,cursor());
  const url=URL.createObjectURL(new Blob([JSON.stringify(pair)],{type:"application/json"}));
  const link=document.createElement("a");
  link.href=url;link.download="valve-pair-"+active.high.receipt.worker_pid+".json";link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
});
function clearMemo(){try{sessionStorage.removeItem(tabKey);}catch{}}
window.addEventListener("pagehide",()=>{
  if(!active)return;
  try {
    const position=cursor();
    const pair=sourceName==="recorded"?null:valvePair(active.low,active.high,position);
    sessionStorage.setItem(tabKey,JSON.stringify({position,pair}));
  } catch {clearMemo();}
});
async function start() {
  request("/api/loadstep/status").then(data=>{configured=data.live_configured===true;controls();}).catch(()=>{});
  try {
    const archive=await request("/api/loadstep/archive");
    const low=archive.cases.find(r=>r.step_pct===75), high=archive.cases.find(r=>r.step_pct===145);
    if(!low || !high)throw Error("Both bundled load experiments are required.");
    references={low,high};
    checkValvePair(valvePair(low,high,{beat:1,time_ms:0}),references);
    let memo;
    try {memo=JSON.parse(sessionStorage.getItem(tabKey));} catch {clearMemo();}
    const query=new URLSearchParams(location.search);
    const explicit=query.has("beat") || query.has("ms");
    if(memo){
      try {
        const savedPosition=requirePairPosition(memo.position,low);
        if(memo.pair) {
          const pair=checkValvePair(memo.pair,references);
          publish(pair,"restored","Reopened tab comparison",explicit?undefined:savedPosition);
        }else record(explicit?undefined:savedPosition);
        controls();return;
      }catch{clearMemo();}
    }
    record();
  } catch(error){fail(error);controls();}
}
start();
