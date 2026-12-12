import {createRefreshAudit, verifyRefreshTarget} from "./refresh-data.js";
import {createRefreshLab} from "./refresh-lab.js";
import {prepareLoadMap, computeLoadMap} from "./load-map-data.js";
import {sweepRequest} from "./rule-sweep-control.js";
import {createTwinReplay} from "./twin-replay.js";

const root=document.getElementById("display-refresh");
const el=id=>document.getElementById("dr-"+id);
const hashTarget="#refresh-twin";
const twin=createTwinReplay(document.getElementById("case-twin"),seek,{backHref:"#dr-controls",backLabel:"Timing scope ↑"});
const lab=createRefreshLab(el("scope"),{onSeek:seek,onDisplay:display});
const query=new URLSearchParams(location.search);
const caseIds=query.getAll("caseId");
if(caseIds.length===1 && /^[0-9a-f]{8}$/.test(caseIds[0])){
  el("return").href="/regression-case?from=review&return=refresh&caseId="+caseIds[0]+"#case-twin";
  el("return").textContent="← Return to case";
}
let audit,proof,check,position={beat:4,timeMs:484},policy={periodMs:16,phaseMs:0,enabled:false};
let ready=false,connected=false,busy=false,source="";

function message(value){
  el("message").textContent=value;el("message").hidden=!value;
}
function controls(){
  el("live").disabled=!ready || !connected || busy;
  el("live").title=connected?"Run both cardiac workers and the phase audit on the connected guest.":"Connect a QNX guest for a fresh acquisition.";
  el("open").disabled=!ready || busy;
  el("save").disabled=!proof || busy;
  el("copy").disabled=!ready;
  el("beat").disabled=!ready;el("time").disabled=!ready;
}
function setupUrl(){
  const p=new URLSearchParams({beat:position.beat,ms:position.timeMs,period:policy.periodMs,phase:policy.phaseMs});
  if(policy.enabled)p.set("drive","1");
  return "/display-refresh?"+p+(location.hash===hashTarget?hashTarget:"");
}
function display(frame){
  if(!audit)return;
  policy={periodMs:frame.periodMs,phaseMs:frame.phaseMs,enabled:frame.enabled};
  twin.update(position,frame);
  el("view-source").value=frame.enabled?"held":"native";
  const phases=el("view-phase");
  if(phases.dataset.period!==String(frame.periodMs)){
    phases.replaceChildren();
    for(let ms=0;ms<frame.periodMs;ms+=audit.stepMs){
      const option=document.createElement("option");option.value=ms;option.textContent=ms+" ms";phases.append(option);
    }
    phases.dataset.period=frame.periodMs;
  }
  phases.value=frame.phaseMs;
  el("view-age").textContent=frame.enabled ? (frame.sampleMs===null?"Awaiting first frame":
    "Frame age "+(position.timeMs-frame.sampleMs)+" ms at native "+position.timeMs+" ms") : "Native sample "+position.timeMs+" ms";
  el("ci").textContent="node tools/refresh_audit.mjs"+(proof && source!=="recorded"?" --target refresh-capture.json":"")+
    " --beat "+position.beat+" --period "+policy.periodMs+" --phase "+policy.phaseMs+" --time "+position.timeMs+" --require-visible";
  el("permalink").href=setupUrl();
}
function seek(beat,timeMs){
  if(!audit || !Number.isInteger(beat) || beat<1 || beat>audit.beats.length ||
    !Number.isInteger(timeMs) || timeMs<0 || timeMs>audit.beatMs || timeMs%audit.stepMs!==0)return;
  position={beat,timeMs};el("beat").value=beat;el("time").value=timeMs;el("ms").textContent=timeMs+" ms";
  el("time").setAttribute("aria-valuetext","Beat "+beat+", "+timeMs+" milliseconds");
  lab.setCursor(position);
}
function readSetup(){
  const fields={beat:4,ms:484,period:16,phase:0,drive:0};
  for(const key of Object.keys(fields)){
    if(!query.has(key))continue;
    const values=query.getAll(key);
    if(values.length!==1 || !/^\d+$/.test(values[0]))throw Error("Invalid setup link.");
    fields[key]=Number(values[0]);
  }
  const {beat,ms,period,phase,drive}=fields;
  if(beat<1 || beat>audit.beats.length || ms>audit.beatMs || ms%audit.stepMs!==0 ||
     !audit.periods.includes(period) || phase>=period || phase%audit.stepMs!==0 || drive>1)throw Error("Setup is outside the sampled grid.");
  return fields;
}
function focusTwin(){
  if(!ready || location.hash!==hashTarget)return;
  twin.open();
  requestAnimationFrame(()=>document.getElementById("refresh-twin").scrollIntoView({block:"start"}));
}
window.addEventListener("hashchange",focusTwin);
el("twin-link").addEventListener("click",()=>{if(ready)twin.open();});
document.getElementById("dr-scope").addEventListener("click",event=>{
  if(ready && event.target.closest('a[href="#refresh-twin"]'))twin.open();
});
el("view-source").onchange=()=>lab.setPolicy(policy.periodMs,policy.phaseMs,el("view-source").value==="held");
el("view-phase").onchange=()=>lab.setPolicy(policy.periodMs,Number(el("view-phase").value),policy.enabled);
el("beat").onchange=()=>seek(Number(el("beat").value),position.timeMs);
el("time").oninput=()=>seek(position.beat,Number(el("time").value));
function present(file,result,origin){
  const labels={recorded:"Archived QNX audit",opened:"Opened QNX audit",live:"Live QNX audit"};
  proof=file;check=result;source=origin;
  el("origin").textContent=labels[origin];root.dataset.source=origin;
  el("pids").replaceChildren(...result.runs.map(run=>{
    const row=document.createElement("p");
    const rtt=Number(BigInt(run.replyNs)-BigInt(run.sendNs))/1e6;
    row.textContent=run.load+"% · PID "+run.callerPid+" → "+run.workerPid+" · "+rtt.toFixed(3)+" ms round trip";
    return row;
  }));
  el("digest").textContent=result.guestSystem+" · Guest stdout SHA-256 "+result.stdoutSha256;
  lab.setAudit(audit,{verified:true,label:labels[origin]+" · "+result.policies+" policies verified"});
  seek(position.beat,position.timeMs);
}
async function replaceProof(getFile,origin){
  if(busy || !ready)return;
  busy=true;controls();message(origin==="live"?"Running the 75% and 145% cardiac solvers and the phase audit on QNX…":"Checking the selected audit…");
  try{
    const file=await getFile(),result=await verifyRefreshTarget(audit,file);
    if(origin==="live" && check && result.runs.some(next=>check.runs.some(prior=>prior.stdoutSha256===next.stdoutSha256)))
      throw Error("The guest returned a previously displayed solver transaction.");
    present(file,result,origin);message("");
  }catch(error){message("Could not replace the audit. "+error.message);}
  finally{busy=false;controls();}
}
el("live").onclick=()=>replaceProof(()=>sweepRequest("/api/refresh/run",{}),"live");
el("open").onclick=()=>el("file").click();
el("file").onchange=()=>{
  const file=el("file").files[0];el("file").value="";
  if(file)replaceProof(async()=>{
    if(file.size>256*1024)throw Error("Choose a QNX refresh audit smaller than 256 KiB.");
    return JSON.parse(await file.text());
  },"opened");
};
el("save").onclick=()=>{
  if(!proof)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(proof)+"\n"],{type:"application/json"}));
  const a=document.createElement("a");a.href=url;a.download="refresh-capture.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
};
el("copy").onclick=async()=>{
  const link=el("permalink");link.href=setupUrl();
  try{await navigator.clipboard.writeText(link.href);message("Copied the beat, frame policy and native cursor.");}
  catch{link.hidden=false;link.focus();message("Use the setup link to open or copy this frame.");}
};
async function initialize(){
  const [heart,brain,connectedStatus]=await Promise.all([sweepRequest("/api/loadstep/archive"),sweepRequest("/api/brain/archive"),
    sweepRequest("/api/refresh/status").catch(()=>({live_configured:false}))]);
  connected=connectedStatus.live_configured===true;
  const sources=prepareLoadMap({heart,brain}),map=computeLoadMap(sources);
  audit=createRefreshAudit(sources[75].study.heart,sources[145].study.heart);
  twin.setCase(map);twin.cutaway();
  for(const row of audit.beats){const item=document.createElement("option");item.value=row.beat;item.textContent=row.beat;el("beat").append(item);}
  let setup,notice="";
  try{setup=readSetup();}catch(error){setup={beat:4,ms:484,period:16,phase:0,drive:0};notice=error.message+" Showing beat 4 at 484 ms.";}
  try{
    const file=await sweepRequest("/api/refresh/archive");
    present(file,await verifyRefreshTarget(audit,file),"recorded");
  }catch(error){
    el("origin").textContent="Host calculation";root.dataset.source="host";
    lab.setAudit(audit,{verified:false,label:"Host phase calculation"});
    notice=[notice,"QNX audit unavailable. "+error.message].filter(Boolean).join(" ");
  }
  lab.setPolicy(setup.period,setup.phase,Boolean(setup.drive));
  seek(setup.beat,setup.ms);ready=true;controls();message(notice);
  document.getElementById("refresh-twin").hidden=false;root.dataset.ready="true";focusTwin();
}
initialize().catch(error=>{message("Could not load the source recordings. "+error.message);el("origin").textContent="Source unavailable";});
