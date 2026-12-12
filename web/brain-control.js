import {brainPair, checkBrainPair, referencesFor} from "./brain-pair.js";

const host=document.getElementById("brain-acquisition");
host.innerHTML=`<div class="va-bar"><div class="va-status"><b id="brain-source">Opening QNX recordings</b>
<span id="brain-status" role="status" aria-live="polite"></span></div><div class="va-actions">
<label for="brain-step">Afterload</label><select id="brain-step" disabled><option value="75">75%</option><option value="145" selected>145%</option></select>
<button id="brain-run" type="button" disabled>Run pair on QNX</button><button id="brain-recorded" type="button" disabled>Open recording</button>
<button id="brain-open" type="button" disabled>Open study</button><input type="file" accept=".json,application/json" hidden id="brain-file">
<button id="brain-save" type="button" disabled>Save study</button></div></div>`;
const field=id=>document.getElementById("brain-"+id);
const tabKey="ecgReplayLab.cerebral.v1";
const previous=new Map();
let archive,active,configured=false,busy=false;
function controls() {
  for(const id of ["step","recorded","open"])field(id).disabled=busy || !archive;
  field("run").disabled=busy || !configured || !archive;
  field("run").title=configured?"Acquire both compliance settings on the guest.":"Connect a QNX target to acquire new runs.";
  field("save").disabled=busy || !active;
}
function message(state,copy) {
  host.dataset.status=state;
  field("status").textContent=copy;
}
async function get(path,body) {
  const options={cache:"no-store"};
  if(body)Object.assign(options,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const response=await fetch("/api/brain/"+path,options);
  const data=await response.json().catch(()=>null);
  if(!response.ok || !data)throw Error(data?.error || "The local cerebral service returned HTTP "+response.status+".");
  return data;
}
function cursor() {
  const state=field("study").dataset;
  return {beat:Number(state.beat),time_ms:Number(state.timeMs),compliance_milli:Number(state.complianceMilli)};
}
function present(pair,source,label,position) {
  active=pair;
  field("step").value=String(pair.low.step_pct);
  host.dataset.source=source;field("source").textContent=label;
  document.dispatchEvent(new CustomEvent("brain:pair",{detail:{low:pair.low,high:pair.high,source,position}}));
  message("ready","Two compliance settings share the same native aortic waveform.");
  controls();
}
function showRecord(step,position) {
  const pair=referencesFor(archive,step);
  present(pair,"recorded","Recorded QNX study",position);
}
async function perform(operation) {
  if(busy)return;
  busy=true;controls();
  try {await operation();}
  catch(error){message("error",error.message+(active?" The displayed study is still available.":""));}
  finally{busy=false;controls();}
}
field("step").addEventListener("change",()=>showRecord(Number(field("step").value),cursor()));
field("recorded").addEventListener("click",()=>showRecord(active.low.step_pct,cursor()));
field("run").addEventListener("click",()=>perform(async()=>{
  const step=active.low.step_pct;
  message("loading","Acquiring 0.08 mL/mmHg on the QNX guest…");
  const low=await get("run",{step_pct:step,compliance_milli:80});
  if(low.step_pct!==step || low.compliance_milli!==80)throw Error("The guest returned different settings to the request.");
  if(low.mode!=="live")throw Error("The guest did not return a fresh lower-compliance run.");
  message("loading","First reply received. Acquiring 0.32 mL/mmHg…");
  const high=await get("run",{step_pct:step,compliance_milli:320});
  const pair=checkBrainPair(brainPair(low,high,cursor()),archive,previous.get(step));
  previous.set(step,pair);present(pair,"live","Fresh QNX study",pair.position);
}));
field("open").addEventListener("click",()=>field("file").click());
field("file").addEventListener("change",()=>perform(async()=>{
  const input=field("file"), file=input.files[0];input.value="";if(!file)return;
  message("loading","Checking stored pressure, flow and QNX receipts…");
  if(file.size>4*1024*1024)throw Error("Choose a study JSON up to 4 MiB.");
  const pair=checkBrainPair(JSON.parse(await file.text()),archive);
  present(pair,"file","Opened study · "+file.name,pair.position);
}));
field("save").addEventListener("click",()=>{
  try {
    const pair=checkBrainPair(brainPair(active.low,active.high,cursor()),archive);
    const url=URL.createObjectURL(new Blob([JSON.stringify(pair)],{type:"application/json"}));
    const anchor=document.createElement("a");
    anchor.href=url;anchor.download="cerebral-study-"+pair.low.step_pct+"-"+pair.high.receipt.worker_pid+".json";
    anchor.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
  }catch(error){message("error",error.message);}
});
window.addEventListener("pagehide",()=>{
  if(!active)return;
  try{
    const position=cursor();
    const pair=host.dataset.source==="recorded"?null:brainPair(active.low,active.high,position);
    sessionStorage.setItem(tabKey,JSON.stringify({step:active.low.step_pct,pair,position}));
  }catch{try{sessionStorage.removeItem(tabKey);}catch{}}
});
async function start() {
  get("status").then(data=>{configured=data.live_configured===true;controls();}).catch(()=>{});
  try{
    archive=await get("archive");
    for(const step of [75,145]){
      const ref=referencesFor(archive,step);
      checkBrainPair(brainPair(ref.low,ref.high,{beat:1,time_ms:0,compliance_milli:80}),archive);
    }
    try{
      const memo=JSON.parse(sessionStorage.getItem(tabKey));
      if(memo){
        const ref=referencesFor(archive,memo.step);
        const pair=checkBrainPair(memo.pair || brainPair(ref.low,ref.high,memo.position),archive);
        present(pair,memo.pair?"file":"recorded",memo.pair?"Reopened tab study":"Recorded QNX study",pair.position);
        return;
      }
    }catch{}
    showRecord(145);
  }catch(error){archive=null;message("error",error.message);controls();}
}
start();
