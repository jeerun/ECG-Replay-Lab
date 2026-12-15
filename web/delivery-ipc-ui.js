import {archive} from "./organ-order-kit.js";
import {icon} from "./simulation-ui.js";
import {timingPane,mountTiming} from "./delivery-timing-ui.js";
import {limitPane,mountReplyLimit} from "./reply-limit-ui.js";
import {ipcStyles,ipcDetail,ipcHTML,ipcFiles,ipcSummary,ipcPerfetto,readReceiverIPC,ipcEvidence,maxIPCBytes,
  exampleTraces,micro} from "./delivery-ipc.js";

const qty=n=>n.toLocaleString("en-US");
export const messagePane=`
  <style>${ipcStyles}</style>
  ${limitPane}
  <section id="dv-bk-ip" aria-label="QNX message trace" hidden>
    <div class="ip-box">
      <div class="ip-head">
        <div><b id="dv-bk-ip-heading">QNX message trace</b><span id="dv-bk-ip-caption"></span></div>
        <div id="dv-bk-ip-choices" class="bk-buttons" role="group" aria-label="Select a recorded run">
          <button id="dv-bk-ip-a">Run 1</button><button id="dv-bk-ip-b">Run 2</button>
        </div>
      </div>
      <div id="dv-bk-ip-path" role="status" aria-atomic="true"></div>
      ${timingPane}
      <div class="ip-select">
        <div class="ip-index"><span id="dv-bk-ip-position"></span>
          <input type="range" id="dv-bk-ip-range" min="1" step="1" aria-label="Choose a QNX message"></div>
        <div class="bk-buttons">
          <button id="dv-bk-ip-prev" aria-label="Previous message">${icon("back")}</button>
          <button id="dv-bk-ip-next" aria-label="Next message">${icon("next")}</button>
          <button id="dv-bk-ip-jump"></button>
        </div>
      </div>
    </div>
    <p id="dv-bk-ip-explain"></p>
    <div class="bk-buttons fx-actions">
      <button id="dv-bk-ip-back">${icon("back")} Back to test</button>
      <button id="dv-bk-ip-compare" aria-controls="dv-bk-ip-timing" aria-pressed="false">Compare timing</button>
      <button id="dv-bk-ip-limit" aria-controls="dv-bk-rp" hidden>Reply limit</button>
      <button id="dv-bk-ip-csv" hidden>Timing data <small>CSV ↓</small></button>
      <button id="dv-bk-ip-kit">QNX source <small>ZIP ↓</small></button>
      <button id="dv-bk-ip-perfetto">Perfetto <small>JSON ↓</small></button>
      <button id="dv-bk-ip-report">Trace report <small>HTML ↓</small></button>
      <button id="dv-bk-ip-share" hidden>${icon("link")}<span id="dv-bk-ip-copy">Copy link</span></button>
    </div>
    <input id="dv-bk-ip-url" aria-label="Link to this recorded message" readonly hidden>
    <details class="fx-more" id="dv-bk-ip-method" hidden>
      <summary>What the two lanes measure</summary>
      <p>The client timestamp brackets MsgSend. The receiver timestamps follow MsgReceive and precede MsgReply. All four use the QNX guest’s monotonic clock. These user-space intervals include scheduling. Input age comes from the replay CSV on a separate clock.</p>
      <p>The plots share a logarithmic scale. A zero interval has a separate row. Median and p95 use the nearest rank. Select Max to inspect the slowest reply in a lane. Use Reply limit to test both runs of one build against a deadline.</p>
      <p>The CSV contains the selected pair of recordings, one row per arrival. It includes packet numbers, age, displayed values and three intervals per lane. Keep your exports private.</p>
      <pre id="dv-bk-tm-receipts" tabindex="0"></pre>
    </details>
    <details class="fx-more" id="dv-bk-ip-more">
      <summary>How the QNX capture works</summary>
      <p>The sender called <code>MsgSend</code> for each arrival. A separate process checked the sender ID and message length, ran the C receiver and called <code>MsgReply</code>. The reply echoed the request and carried the callback’s display. The sender checked every echo before continuing.</p>
      <p>Both lanes use the guest’s monotonic clock. The markers bracket the calls in user space and include scheduling. Packet age uses the original CSV timestamps. Only the display check affects the verdict.</p>
      <p id="dv-bk-ip-direct"></p>
      <pre id="dv-bk-ip-hashes" tabindex="0"></pre>
      <div id="dv-bk-ip-sample">
        <button id="dv-bk-ip-export">Get sample files <small>ZIP ↓</small></button>
        <p>To try My results, extract the ZIP and select all three JSON files together. Each run will open at the same packet.</p>
      </div>
      <p>From the developer tools folder with a configured QNX 8.0 x86-64 guest and the SDP compiler, run your own trusted header.</p>
      <pre tabindex="0">python tools/trace_receiver.py --input packets.csv --receiver new.h --qnx-ssh lab --repeat --out run</pre>
      <p>In My results, select <code>validation.json</code> with <code>trace.json</code> and <code>trace-repeat.json</code>. For a shorter capture, open the validation alone and choose Attach QNX trace. Keep your logs private.</p>
    </details>
  </section>`;

// Validate every file before showing either run. The filenames can suggest
// order for our runner's output but never supply a test ID or verdict.
export async function readIPCFiles(files,result,proof,allowPrefix=false){
  if(!files.length||files.length>2)throw Error("Select one QNX trace or a pair of runs.");
  const traces=[];
  if(files.length===2&&files[0].name==="trace-repeat.json"&&files[1].name==="trace.json")files=[files[1],files[0]];
  for(const file of files){
    if(!file.size||file.size>maxIPCBytes)throw Error("Choose QNX traces up to 4 MiB each.");
    const raw=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
    traces.push(await readReceiverIPC(raw,proof));
  }
  return {traces,evidence:ipcEvidence(traces,result,{allowPrefix})};
}

export function saveReplayFiles(download,validation,runs){
  const text=record=>JSON.stringify(record)+"\n";
  download("qnx-replay-files.zip",archive({"validation.json":text(validation),
    "trace.json":text(runs[0].record),"trace-repeat.json":text(runs[1].record)}),"application/zip");
}

export function mountMessages({$,set,show,download,proof,library,back,error,otherRuns,attach}){
  const el=k=>$("ip-"+k),write=(k,v)=>set("ip-"+k,v),visible=(k,v)=>show("ip-"+k,v);
  let runs=[],example=null,run=0,pos=0,ticket=0,total=0;
  const current=()=>runs[run];
  const shared=()=>!!example;
  const path=()=>el("path");
  const timing=mountTiming(select);
  let opposite=null,original=null,change=0,validation=null,previousLimit=null;
  const limits=mountReplyLimit({$,set,show,download,
    back:(i,attempt)=>{reset();back(i,attempt);},
    message:(i,which)=>{
      previousLimit=limits.selection().deadline;
      limits.reset();show("ip",true);mode(false);activate(which,i);
      $("validation").closest("dialog").scrollTop=0;
      el("limit").focus({preventScroll:true});
    }
  });
  function showLimit(options={}){
    if(!validation||runs.length!==2||runs[0].times.length!==total)return;
    const on=timing.active();
    if(on)mode(false);
    resetLink();
    try{
      limits.open(validation,runs,options);
    }catch(e){
      limits.reset();show("ip",true);mode(false);activate(run,pos);
      error(e.message);
    }
  }
  el("limit").onclick=()=>{
    const option=previousLimit?{us:previousLimit.us,position:pos}:null;
    // A timing comparison contains two builds. Check the selected
    // candidate twice, without silently treating the other build as a run.
    showLimit(option??{position:pos});
  };
  function resetLink(){
    change++;
    visible("url",false);el("url").value="";
    write("copy","Copy link");
  }
  el("share").onclick=async()=>{
    if(!shared())return;
    const id=change;
    const url="https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=validate"+
      (example.variant==="guard"?"&fix=guard":"")+"&trace="+(run+1)+(timing.active()?"&timing=1":"")+"&packet="+(pos+1);
    try{
      await navigator.clipboard.writeText(url);
      if(change===id)write("copy","Link copied");
    }catch{
      if(change!==id)return;
      const input=el("url");
      visible("url",true);input.value=url;input.focus();input.select();
      write("copy","Link selected");
    }
  };
  function mode(on){
    visible("timing",on);visible("path",!on);
    visible("kit",!on&&shared());visible("perfetto",!on);visible("report",!on);
    visible("csv",on);visible("more",!on);visible("method",on);
    visible("choices",runs.length===2&&(!on||shared()));
    visible("compare",runs.length===2);visible("share",shared());
    const ready=runs.length===2&&runs[0].times.length===total;
    visible("limit",ready);el("limit").disabled=false;
    write("limit",on&&shared()?"Check "+(example.variant==="trial"?"trial":"corrected")+" time":"Reply limit");
    el("compare").disabled=false;
    el("compare").setAttribute("aria-pressed",String(on));
    write("compare",on?"View message":"Compare timing");
    write("heading",on?"Round-trip time":"QNX message trace");
    if(shared())show("fx-switch",!on);
    if(on){
      original=["fx-source","fx-title","fx-intro"].map(k=>[k,$(k).textContent]);
      if(shared()){
        set("fx-source","Recorded · QNX 8.0 · Two receiver builds");
        set("fx-title",qty(runs[0].run.mismatches.length||opposite[0].run.mismatches.length)+" missed updates. All fixed.");
        set("fx-intro","Both builds ran twice on the same input. Compare a slow reply with a missed display.");
      }else{
        set("fx-title","Two QNX runs of the same program");
        set("fx-intro","Every visible reply matches the direct QNX run. Compare timing at the same arrival.");
      }
    }else{
      timing.reset();el("method").open=false;
      if(original)for(const [k,value] of original)set(k,value);
      original=null;
    }
  }
  function plot(){
    const [a,b]=shared()?(example.variant==="trial"?[runs[run],opposite[run]]:[opposite[run],runs[run]]):runs;
    timing.open(a,b,shared(),pos);
  }
  async function compare(){
    if(runs.length!==2)return;
    const id=ticket;
    error();
    el("compare").disabled=true;el("limit").disabled=true;
    write("compare","Checking logs…");
    try{
      const on=!timing.active();
      if(on&&shared()&&!opposite){
        const checked=await otherRuns(example.variant);
        if(ticket!==id)return;
        opposite=checked;
      }
      mode(on);
      if(on)plot();
      activate(run,pos);
      el("compare").focus({preventScroll:true});
      $("validation").closest("dialog").scrollTop=0;
    }catch{
      if(ticket!==id)return;
      mode(false);activate(run,pos);
      error("Could not compare these recordings. Open the message trace to check this run.");
    }
  }
  el("compare").onclick=compare;
  function reset(){
    ticket++;resetLink();
    limits.reset();previousLimit=null;validation=null;
    mode(false);
    opposite=null;
    show("ip",false);show("fx-work",true);
    $("fx-trace").disabled=false;$("fx-limit").disabled=false;
    el("more").open=false;
    if(!example){
      for(const k of ["caption","path","position","explain","direct","hashes"])write(k,"");
      el("range").removeAttribute("aria-valuetext");
      el("range").value=el("range").max="1";
    }
    pos=run=total=0;runs=[];example=null;
  }
  function select(index){
    resetLink();
    const t=current(),n=t.run.rows.length;
    pos=Math.max(0,Math.min(index,n-1));
    const row=t.run.rows[pos],m=timing.active()?timing.misses():t.run.mismatches;
    if(timing.active())timing.update(pos);
    else path().innerHTML=ipcDetail(t,pos);
    write("position",qty(pos+1)+" / "+qty(n));
    el("range").value=String(pos+1);
    el("range").setAttribute("aria-valuetext","Message "+(pos+1)+", packet "+row.seq);
    el("prev").disabled=pos===0;el("next").disabled=pos===n-1;
    visible("jump",!!m.length||shared());
    write("jump",m.length?m.length===1?"Go to error":"Next error":"Check #256");
    el("jump").disabled=m.length===1&&m[0]===pos||!m.length&&pos===255;
    if(timing.active()){
      write("explain",timing.explain());
      return;
    }
    const other=runs[1-run];
    write("explain",other?
      "The same packet took "+micro(other.times[pos].elapsed)+" in run "+(2-run)+". Both replies "+
        (row.wrong?"missed the expected value.":"matched the guard.")+" Packet age in the CSV was "+qty(row.age)+" µs.":
      "The reply matches the direct QNX recording. Packet age in the CSV was "+qty(row.age)+" µs.");
  }
  function activate(which,index){
    const switched=run!==which;
    run=which;
    if(timing.active()&&switched)plot();
    const t=current(),s=ipcSummary(t);
    el("a").setAttribute("aria-pressed",String(!run));
    el("b").setAttribute("aria-pressed",String(!!run));
    el("range").max=String(s.packets);el("range").disabled=s.packets===1;
    const partial=s.packets<total;
    const count=partial?"Prefix · "+qty(s.packets)+" of "+qty(total):qty(s.packets)+" messages";
    write("caption",timing.active()?count+" · µs, log scale":(partial?"":"Channel "+t.channel+" · ")+count);
    write("direct","Every arrival and display matches the direct receiver test for these "+qty(s.packets)+
      " messages. "+(partial?"Only the prefix was traced. ":"")+
      (runs.length===2?"Both recordings report the same QNX executable. ":"")+
      "Median "+micro(s.round_trip_ns.p50)+" · 95th percentile "+micro(s.round_trip_ns.p95)+".");
    write("hashes",["SHA-256","Receiver header   "+s.sources["receiver.h"],"Message probe     "+s.sources["receiver_ipc.c"],
      "Reported ELF      "+s.program_sha256,"Original log      "+s.log_sha256,"Display CSV       "+s.display_sha256].join("\n"));
    select(index);
  }
  async function open(result,position,attempt=1,attachment=null,files=[],startTiming=false,deadline=null){
    const id=++ticket;
    error();
    const trigger=$("fx-trace");
    const priorLabel=trigger.textContent;
    let linked=false;
    trigger.disabled=true;$("fx-limit").disabled=true;
    set("fx-trace","Checking trace…");
    try{
      let selected,code;
      if(result.example){
        const bundle=await library();
        if(ticket!==id)return;
        selected=await exampleTraces(bundle,result,proof);
        code={variant:result.example.variant,probe:bundle.probe,candidate:result.example.candidate,license:result.example.license,guard:proof.source,validation:result.example.data};
      }else{
        attachment??=await readIPCFiles(files,result,proof,true);
        selected=attachment.traces;
      }
      if(ticket!==id)return;
      validation=result;
      runs=selected;example=code??null;total=result.full.packets;
      if(attachment){attach(attachment);linked=true;}
      mode(false);visible("sample",shared());
      show("fx-work",false);show("ip",true);
      const first=runs[0].run;
      activate(attempt===2&&runs.length===2?1:0,position<first.rows.length?position:first.mismatches[0]??first.rows.length-1);
      $("validation").closest("dialog").scrollTop=0;
      el(runs.length===2?"a":"back").focus({preventScroll:true});
      if(deadline)showLimit(deadline);
      else if(startTiming)await compare();
    }catch(e){
      if(ticket!==id)return;
      error(result.example?"Could not verify the QNX traces. Reload the viewer or use the display results.":
        e.name==="Error"?e.message:"Choose an unedited trace.json from trace_receiver.py.");
      $("validation").closest("dialog").scrollTop=0;
    }finally{
      if(ticket===id){
        trigger.disabled=false;$("fx-limit").disabled=false;
        if(!linked)trigger.textContent=priorLabel;
      }
    }
  }
  el("prev").onclick=()=>select(pos-1);el("next").onclick=()=>select(pos+1);
  el("range").oninput=()=>select(Number(el("range").value)-1);
  el("a").onclick=()=>activate(0,pos);el("b").onclick=()=>activate(1,pos);
  el("jump").onclick=()=>{
    const m=timing.active()?timing.misses():current().run.mismatches;
    select(m.find(k=>k>pos)??m[0]??255);
  };
  el("back").onclick=()=>{
    const index=pos,which=run+1;
    reset();back(index,which);
  };
  el("csv").onclick=()=>download("qnx-timing-"+(shared()?"builds-"+(run+1):"runs")+".csv",timing.csv(),"text/csv;charset=utf-8");
  el("export").onclick=()=>{
    if(!example)return;
    saveReplayFiles(download,example.validation,runs);
  };
  el("kit").onclick=()=>download("qnx-receiver-source.zip",archive(ipcFiles(current(),{...example,focus:pos})),"application/zip");
  el("perfetto").onclick=()=>download("trace.perfetto.json",ipcPerfetto(current()),"application/json");
  el("report").onclick=()=>download("trace.html",ipcHTML(current(),pos),"text/html;charset=utf-8");
  function lock(blocked){
    for(const k of ["report","perfetto","kit","csv"])el(k).disabled=blocked;
    limits.lock(blocked);
  }
  return {open,reset,lock,selection:()=>limits.active()?limits.selection():runs.length?{position:pos,scope:"full",side:1,trace:run+1}:{}};
}
