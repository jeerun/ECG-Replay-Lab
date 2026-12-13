import {sequenceLine,probes} from "./organ-sensor-data.js";
import {prettyMs} from "./organ-sensor-plot.js";
import {alternateFile,alternateMonitor,compareMonitors,compareReplies,maxReplies,monitorKit,monitorJUnit} from "./organ-monitor.js";

const $=id=>document.getElementById("wr-ipc-"+id);
const put=(id,value)=>$(id).textContent=String(value);
const num=n=>n.toLocaleString("en-US");
const panel=`<dialog id="wr-ipc-dialog" aria-labelledby="wr-ipc-title">
  <div class="wr-test-head"><div><h2 id="wr-ipc-title">QNX message passing</h2><span id="wr-ipc-clock"></span></div>
    <button id="wr-ipc-back">Back to replay</button></div>
  <div class="wr-test-body">
    <div class="wr-ipc-choose">
      <div class="sn-mode" role="group" aria-label="Recorded monitor stream">
        <button id="wr-ipc-faults">Fault injection</button><button id="wr-ipc-clean">Clean control</button>
      </div>
      <span>QNX 8.0.0 x86pc · Recorded VM runs</span>
    </div>
    <div class="wr-ipc-flow">
      <section><h3>MsgSend</h3><b id="wr-ipc-producer"></b><span id="wr-ipc-packet"></span></section>
      <section><h3>MsgReceive</h3><b id="wr-ipc-monitor"></b><span id="wr-ipc-check"></span></section>
      <section><h3>MsgReply</h3><b id="wr-ipc-answer"></b><span id="wr-ipc-outcome"></span></section>
    </div>
    <section class="wr-ipc-regression">
      <h3 id="wr-ipc-heading">What if the monitor skips one check?</h3>
      <div class="wr-ipc-source"><span id="wr-ipc-line"></span><code id="wr-ipc-removed"></code></div>
      <div id="wr-ipc-grade" hidden>
        <div class="wr-ipc-scores">
          <div>Reference flags<b id="wr-ipc-before"></b></div>
          <div>Without sequence<b id="wr-ipc-after"></b></div>
          <div>Missed flags<b id="wr-ipc-missed"></b></div>
        </div>
        <p id="wr-ipc-story"></p>
        <table aria-label="Recorded wrist mask for both monitor binaries">
          <thead><tr><th>Build</th><th>ELF SHA-256</th><th>Wrist mask</th></tr></thead>
          <tbody id="wr-ipc-builds"></tbody>
        </table>
      </div>
      <p id="wr-ipc-state" role="status">Verifying the second QNX run…</p>
    </section>
    <details id="wr-ipc-lines"><summary>Inspect the C calls and recorded reply</summary>
      <p id="wr-ipc-desc"></p><pre id="wr-ipc-code"></pre>
      <p>The call sites come from the compiled source. The VM recorded the run header and six decision masks for each request. Per-call timing was not recorded.</p>
      <pre id="wr-ipc-raw"></pre>
    </details>
    <section class="wr-ipc-local">
      <div><h3>Check your own run</h3>
        <p>Open one <code>--record</code> or <code>--dump</code> output. Files stay in this browser.</p></div>
      <input id="wr-ipc-file" type="file" hidden accept="text/plain,.txt,.log">
      <button id="wr-ipc-load">Compare rerun</button>
    </section>
    <div id="wr-ipc-report" hidden><p id="wr-ipc-message" role="status"></p><button id="wr-ipc-xml" hidden>Save JUnit</button></div>
  </div>
  <div class="wr-test-foot"><span id="wr-ipc-status">Both C monitors, recordings and JUnit</span>
    <button id="wr-ipc-save" class="primary" disabled><svg aria-hidden="true"><use href="#down"/></svg>Save IPC kit</button>
  </div>
</dialog>`;

function locate(lines,marker){
  const index=lines.findIndex(s=>s.includes(marker));
  if(index<0)throw Error("Could not locate a monitor statement.");
  return [index+1,lines[index].trim()];
}

export function ipcView({tables,proof,read,download,change}){
  document.getElementById("wr-screen").insertAdjacentHTML("beforeend",panel);
  const dialog=$("dialog"),lines=proof.code.trimEnd().split("\n");
  const [number,line]=locate(lines,sequenceLine);
  put("line","monitor.c · "+number);put("removed",line);
  const calls=["ChannelCreate(","sender = fork(","coid = ConnectAttach(","make_frame(&msg, i, clean);",
    "require(MsgSend(","id = MsgReceive(","info.pid == sender","logbook[i] = inspect(","require(MsgReply("];
  put("code",calls.map(token=>{
    const [index,src]=locate(lines,token);
    return String(index).padStart(3)+"  "+src;
  }).join("\n"));
  let sample,other,pending,revision=0,local;
  function renderAlternate(){
    const {mode,ms,slot}=sample,diff=compareMonitors(proof,other,mode);
    $("state").hidden=true;$("grade").hidden=false;
    put("before",num(diff.prior));put("after",num(diff.wrong));put("missed",num(diff.cleared));
    $("grade").classList.toggle("wr-ipc-bad",diff.cleared!==0);
    put("story",diff.changed?
      num(diff.channels[slot].changed)+" wrist replies lost their only error flag. Another "+num(diff.channels[1].changed)+
      " aortic replies still flagged other errors. Both builds checked the same 157,500 channel updates.":
      "The clean stream passes both builds. Switch to fault injection to reveal the regression.");
    $("builds").replaceChildren();
    for(const [label,build] of [["Reference",proof],["Without sequence",other]]){
      const run=build.runs.find(r=>r.mode===mode),row=document.createElement("tr");
      const hash=build.doc.executable_sha256;
      for(const text of [label,hash.slice(0,14)+"…",run.report.mask[ms*6/4+slot]]){
        const cell=document.createElement("td");cell.textContent=text;row.append(cell);
      }
      row.cells[1].title=hash;
      $("builds").append(row);
    }
    $("save").disabled=false;
  }
  function setStream(value){
    revision++;sample=value;local=null;$("report").hidden=true;$("file").value="";
    put("status","Both C monitors, recordings and JUnit");
    const {mode,ms,expected,seen,packets}=sample;
    const i=mode==="faults"?0:1,run=proof.runs[i];
    for(const name of ["faults","clean"])$(name).setAttribute("aria-pressed",String(name===mode));
    put("clock",prettyMs(ms)+" · Message "+num(ms/4+1)+" of "+num(run.messages));
    put("producer","Producer PID "+run.client);put("packet","6 packets · Wrist "+seen.seq);
    put("monitor","Monitor PID "+run.server);put("check","Channel "+run.channel+" · Expected "+expected.seq);
    const masks=packets.map(p=>p.mask).join(" ");
    put("answer",masks);
    put("outcome",sample.mask?"Wrist mask 8 · Sequence":packets[2].bad?"Wrist matches · Both lungs differ":"All channels match");
    put("desc","The reference monitor checks the sender PID and the model timestamp. The wrist payload identifies source worker "+
      expected.pid+" from an earlier recording. The current sender is "+run.client+".");
    put("raw",proof.doc.runs[i].header+"\n"+ms+" "+masks);
    if(other)renderAlternate();
  }
  for(const mode of ["faults","clean"])$(mode).onclick=()=>setStream(change(mode));
  $("back").onclick=()=>dialog.close();
  $("load").onclick=()=>$("file").click();
  $("file").onchange=async()=>{
    const file=$("file").files[0];
    if(!file)return;
    const id=++revision;
    local=null;$("file").value="";$("report").hidden=false;$("xml").hidden=true;
    put("message","Comparing channel decisions…");
    try{
      if(file.size>maxReplies)throw Error("Select one text file up to 1 MiB.");
      const raw=await file.text();
      if(id!==revision||!dialog.open)return;
      local=compareReplies(proof,sample.mode,raw);
      const d=local.first;
      const detail=d?"First change at "+prettyMs(d.ms)+" on "+probes[d.slot].name+" ("+d.prior+" → "+d.now+").":
        "All 157,500 decisions match.";
      put("message","Local file · "+num(local.changed)+" changed masks. "+detail+" Origin unverified.");
      $("xml").hidden=false;
    }catch(error){
      if(id===revision)put("message",error.message||"Unable to read the monitor output.");
    }
    if(id===revision)$("report").scrollIntoView({block:"nearest"});
  };
  $("xml").onclick=()=>{if(local)download(monitorJUnit(local),"reply-comparison.xml","application/xml");};
  $("save").onclick=async()=>{
    const snap=sample;
    $("save").disabled=true;
    try{
      const bytes=await monitorKit(tables,proof,other,snap);
      const name="ipc-"+snap.mode+"-"+snap.ms+".zip";
      download(bytes,name,"application/zip");
      if(snap===sample)put("status","Saved "+name);
    }catch{if(snap===sample)put("status","Could not create the IPC kit.");}
    finally{$("save").disabled=false;}
  };
  dialog.addEventListener("close",()=>{revision++;local=null;put("message","");});
  return async function open(value){
    $("lines").open=false;setStream(value);
    dialog.showModal();dialog.scrollTop=0;
    if(other)return;
    put("state","Verifying the second QNX run…");
    try{
      if(!pending)pending=read(alternateFile).then(text=>alternateMonitor(proof,text));
      other=await pending;
      if(dialog.open)renderAlternate();
    }catch{
      pending=null;put("state","Unable to verify the second build. Reopen this view to retry.");
    }
  };
}
