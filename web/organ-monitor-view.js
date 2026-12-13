import {sequenceLine,probes,reasonLabels} from "./organ-sensor-data.js";
import {prettyMs} from "./organ-sensor-plot.js";
import {alternateFile,alternateMonitor,compareMonitors,compareReplies,maxReplies,monitorKit,monitorJUnit,
  replyIndex,replySarif} from "./organ-monitor.js";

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
    <button id="wr-ipc-explore" hidden>Inspect changes</button>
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
    <div id="wr-ipc-report" hidden><p id="wr-ipc-message" role="status"></p><button id="wr-ipc-jump" hidden>Inspect changes</button><button id="wr-ipc-xml" hidden>Save JUnit</button></div>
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

export function ipcView({tables,proof,read,download,change,openTrace}){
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
  let sample,other,pending,revision=0,local,filename;
  const inspect=differenceView({proof,download,openTrace});
  $("explore").onclick=()=>inspect(sample,compareMonitors(proof,other,sample.mode));
  $("jump").onclick=()=>{if(local)inspect(sample,local,filename);};
  function renderAlternate(){
    const {mode,ms,slot}=sample,diff=compareMonitors(proof,other,mode);
    $("state").hidden=true;$("grade").hidden=false;
    $("explore").hidden=!diff.changed;put("explore","Inspect "+num(diff.changed)+" changes");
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
    revision++;sample=value;local=null;filename=null;$("report").hidden=true;$("file").value="";
    $("explore").hidden=true;$("jump").hidden=true;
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
    local=null;filename=null;$("file").value="";$("report").hidden=false;$("xml").hidden=true;$("jump").hidden=true;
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
      filename=file.name;$("xml").hidden=false;$("jump").hidden=!local.changed;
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
  dialog.addEventListener("close",()=>{if(!dialog.open){revision++;local=null;filename=null;put("message","");}});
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

// The horizontal axis is shared by all six channels. The slider below it
// moves only between changed replies, skipping arbitrarily long quiet gaps.
const detail=`<dialog id="wr-ipc-diff" aria-labelledby="wr-ipc-diff-title">
  <div class="wr-test-head">
    <div><h2 id="wr-ipc-diff-title">Changed replies</h2><span id="wr-ipc-kind"></span></div>
    <button id="wr-ipc-return">Back to IPC</button>
  </div>
  <div class="wr-test-body">
    <div class="wr-overview">
      <strong id="wr-ipc-summary"></strong><span id="wr-ipc-total"></span>
    </div>
    <div id="wr-ipc-map" role="group" aria-label="Changed channels"></div>
    <div class="wr-axis" aria-hidden="true"><span id="wr-ipc-start"></span><span>Model time</span><span id="wr-ipc-stop"></span></div>
    <div class="wr-diff-tools">
      <b id="wr-ipc-spot" aria-live="polite"></b>
      <div><button id="wr-ipc-prev" aria-label="Previous changed reply">‹</button>
        <span id="wr-ipc-count"></span>
        <button id="wr-ipc-next" aria-label="Next changed reply">›</button></div>
    </div>
    <input type="range" min="0" step="1" id="wr-ipc-seek" aria-label="Changed reply on this channel">
    <div class="wr-mask-pair">
      <div><small>Reference mask</small><b id="wr-ipc-want"></b><span id="wr-ipc-was"></span></div>
      <div><small id="wr-ipc-side"></small><b id="wr-ipc-got"></b><span id="wr-ipc-has"></span></div>
    </div>
    <div class="wr-reply-row">
      <div><b id="wr-ipc-field"></b><span id="wr-ipc-position"></span></div>
      <code id="wr-ipc-row"></code>
    </div>
    <p id="wr-ipc-help"></p>
  </div>
  <div class="wr-test-foot"><button id="wr-ipc-sarif">Save SARIF</button>
    <button id="wr-ipc-trace" class="primary">Open reference packet ↗</button></div>
</dialog>`;

function differenceView({proof,download,openTrace}){
  $("dialog").insertAdjacentHTML("beforeend",detail);
  const pane=$("diff"),map=$("map"),seek=$("seek");
  const rows=probes.map((probe,k)=>{
    const row=document.createElement("button"),track=document.createElement("canvas");
    track.width=1440;track.height=38;track.setAttribute("aria-hidden","true");
    const label=document.createElement("span"),badge=document.createElement("b");
    label.textContent=probe.name;row.append(label,track,badge);
    map.append(row);
    row.onclick=e=>{
      const r=track.getBoundingClientRect(),list=index.changes[k];
      if(!e.detail||e.clientX<r.left||e.clientX>r.right)return select(k,0);
      const target=begin+(end-begin)*(e.clientX-r.left)/r.width;
      let lo=0,hi=list.length-1;
      while(lo<hi){
        const m=(lo+hi)>>>1;
        if((list[m]+list[m+1])*2<target)lo=m+1;else hi=m;
      }
      select(k,lo);
    };
    return {row,track,badge};
  });
  let index,point,begin,end,uri;
  const nameMask=mask=>reasonLabels(mask).join(" + ")||"No error flagged";
  function select(channel,n){
    point=index.at(channel,n);
    const {ms,slot,now,prior,line,column,row}=point;
    const list=index.changes[slot];
    const x=100*(ms-begin)/(end-begin);
    rows.forEach(({row},i)=>row.setAttribute("aria-pressed",String(i===slot)));
    map.style.setProperty("--cursor",x+"%");
    put("spot",probes[slot].name+" · "+prettyMs(ms));
    put("count",num(n+1)+" / "+num(list.length));
    put("want",prior);put("got",now);put("was",nameMask(prior));put("has",nameMask(now));
    const lost=prior&~now,added=now&~prior;
    put("field",[lost?nameMask(lost)+" cleared":"",added?nameMask(added)+" added":""].filter(Boolean).join(" · "));
    put("position","Line "+num(line)+" · Column "+column);
    const token=document.createElement("mark");
    token.textContent=String(now);
    $("row").replaceChildren(row.slice(0,column-1),token,row.slice(point.end-1));
    $("prev").disabled=n===0;$("next").disabled=n===list.length-1;
    seek.disabled=list.length===1;seek.max=list.length-1;seek.value=n;
    seek.setAttribute("aria-valuetext",prettyMs(ms)+", mask "+prior+" to "+now);
  }
  $("prev").onclick=()=>select(point.slot,point.index-1);
  $("next").onclick=()=>select(point.slot,point.index+1);
  seek.oninput=()=>select(point.slot,Number(seek.value));
  $("return").onclick=()=>pane.close();
  $("trace").onclick=()=>{
    const {ms,slot,prior,now}=point;
    const bit=(prior^now)&-(prior^now);
    pane.close();$("dialog").close();
    openTrace(ms,slot,Math.log2(bit)-1);
  };
  $("sarif").onclick=()=>download(replySarif(index,uri),"monitor.sarif","application/sarif+json");
  pane.addEventListener("close",()=>{if(!pane.open){index=point=uri=null;$("row").replaceChildren();}});
  return (sample,result,file)=>{
    index=replyIndex(proof,sample.mode,result);
    const changed=index.summaries;
    if(!changed.length)return;
    const timing=index.changes.filter(list=>list.length);
    begin=Math.floor(changed[0].ms/1000)*1000;
    end=1000*(1+Math.floor(Math.max(...timing.map(list=>list.at(-1)*4))/1000));
    const source=result.local?"Local "+result.format+" · Origin unverified":"QNX 8 · Without sequence check";
    uri=result.local?encodeURIComponent(file):"without-sequence.txt";
    put("kind",source+" · "+(sample.mode==="clean"?"Clean control":"Fault injection"));
    put("summary",num(result.changed)+" of 157,500 masks differ");
    put("total",num(result.cleared)+" no longer flagged · "+num(result.added)+" newly flagged");
    put("start",prettyMs(begin));put("stop",prettyMs(end));
    put("side",result.local?"Local mask":"Second build");
    put("help",(result.local?"Locations refer to the file you opened. ":"Locations refer to without-sequence.txt in the IPC kit. ")+
      "SARIF marks the first change per channel. The packet link opens the recorded input at the same time.");
    for(const [k,{row,track,badge}] of rows.entries()){
      const list=index.changes[k],c=track.getContext("2d"),w=track.width/(end-begin);
      c.clearRect(0,0,track.width,track.height);c.fillStyle=probes[k].color;
      for(const j of list)c.fillRect(Math.floor((j*4-begin)*w),6,Math.max(3,Math.ceil(4*w)),track.height-12);
      row.disabled=!list.length;badge.textContent=num(list.length);
      row.setAttribute("aria-label",probes[k].name+", "+num(list.length)+" changes");
      row.title=list.length?"Select a point or jump to "+prettyMs(list[0]*4):"All replies match";
    }
    const at=index.changes[sample.slot].indexOf(sample.ms/4);
    if(at<0)select(changed[0].slot,0);else select(sample.slot,at);
    pane.showModal();pane.scrollTop=0;
  };
}
