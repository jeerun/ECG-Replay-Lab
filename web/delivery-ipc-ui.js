import {archive} from "./organ-order-kit.js";
import {icon} from "./simulation-ui.js";
import {ipcStyles,ipcDetail,ipcHTML,ipcFiles,ipcSummary,ipcPerfetto,readReceiverIPC,ipcEvidence,maxIPCBytes,
  exampleTraces,micro} from "./delivery-ipc.js";

const qty=n=>n.toLocaleString("en-US");
export const messagePane=`
  <style>${ipcStyles}</style>
  <section id="dv-bk-ip" aria-label="QNX message trace" hidden>
    <div class="ip-box">
      <div class="ip-head">
        <div><b>QNX message trace</b><span id="dv-bk-ip-caption"></span></div>
        <div id="dv-bk-ip-choices" class="bk-buttons" role="group" aria-label="Select a recorded run">
          <button id="dv-bk-ip-a">Run 1</button><button id="dv-bk-ip-b">Run 2</button>
        </div>
      </div>
      <div id="dv-bk-ip-path" role="status" aria-atomic="true"></div>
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
      <button id="dv-bk-ip-kit">QNX source <small>ZIP ↓</small></button>
      <button id="dv-bk-ip-perfetto">Perfetto <small>JSON ↓</small></button>
      <button id="dv-bk-ip-report">Trace report <small>HTML ↓</small></button>
    </div>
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

export function mountMessages({$,set,show,download,proof,library,back,error,attach}){
  const el=k=>$("ip-"+k),write=(k,v)=>set("ip-"+k,v),visible=(k,v)=>show("ip-"+k,v);
  let runs=[],example=null,run=0,pos=0,ticket=0,total=0;
  const current=()=>runs[run];
  const shared=()=>!!example;
  const path=()=>el("path");
  function reset(){
    ticket++;
    show("ip",false);show("fx-work",true);
    $("fx-trace").disabled=false;
    el("more").open=false;
    if(!example){
      for(const k of ["caption","path","position","explain","direct","hashes"])write(k,"");
      el("range").removeAttribute("aria-valuetext");
      el("range").value=el("range").max="1";
    }
    pos=run=total=0;runs=[];example=null;
  }
  function select(index){
    const t=current(),n=t.run.rows.length;
    pos=Math.max(0,Math.min(index,n-1));
    const row=t.run.rows[pos],m=t.run.mismatches;
    path().innerHTML=ipcDetail(t,pos);
    write("position",qty(pos+1)+" / "+qty(n));
    el("range").value=String(pos+1);
    el("range").setAttribute("aria-valuetext","Message "+(pos+1)+", packet "+row.seq);
    el("prev").disabled=pos===0;el("next").disabled=pos===n-1;
    visible("jump",!!m.length||shared());
    write("jump",m.length?m.length===1?"Go to error":"Next error":"Check #256");
    el("jump").disabled=m.length===1&&m[0]===pos||!m.length&&pos===255;
    const other=runs[1-run];
    write("explain",other?
      "The same packet took "+micro(other.times[pos].elapsed)+" in run "+(2-run)+". Both replies "+
        (row.wrong?"missed the expected value.":"matched the guard.")+" Packet age in the CSV was "+qty(row.age)+" µs.":
      "The reply matches the direct QNX recording. Packet age in the CSV was "+qty(row.age)+" µs.");
  }
  function activate(which,index){
    run=which;
    const t=current(),s=ipcSummary(t);
    el("a").setAttribute("aria-pressed",String(!run));
    el("b").setAttribute("aria-pressed",String(!!run));
    el("range").max=String(s.packets);el("range").disabled=s.packets===1;
    const partial=s.packets<total;
    write("caption",partial?"Prefix · "+qty(s.packets)+" of "+qty(total):"Channel "+t.channel+" · "+qty(s.packets)+" messages");
    write("direct","Every arrival and display matches the direct receiver test for these "+qty(s.packets)+
      " messages. "+(partial?"Only the prefix was traced. ":"")+
      (runs.length===2?"Both recordings report the same QNX executable. ":"")+
      "Median "+micro(s.round_trip_ns.p50)+" · 95th percentile "+micro(s.round_trip_ns.p95)+".");
    write("hashes",["SHA-256","Receiver header   "+s.sources["receiver.h"],"Message probe     "+s.sources["receiver_ipc.c"],
      "Reported ELF      "+s.program_sha256,"Original log      "+s.log_sha256,"Display CSV       "+s.display_sha256].join("\n"));
    select(index);
  }
  async function open(result,position,attempt=1,attachment=null,files=[]){
    const id=++ticket;
    error();
    const trigger=$("fx-trace");
    const priorLabel=trigger.textContent;
    let linked=false;
    trigger.disabled=true;
    set("fx-trace","Checking trace…");
    try{
      let selected,code;
      if(result.example){
        const bundle=await library();
        if(ticket!==id)return;
        selected=await exampleTraces(bundle,result,proof);
        code={probe:bundle.probe,candidate:result.example.candidate,license:result.example.license,guard:proof.source,validation:result.example.data};
      }else{
        attachment??=await readIPCFiles(files,result,proof,true);
        selected=attachment.traces;
      }
      if(ticket!==id)return;
      runs=selected;example=code??null;total=result.full.packets;
      if(attachment){attach(attachment);linked=true;}
      visible("choices",runs.length===2);visible("kit",shared());visible("sample",shared());
      show("fx-work",false);show("ip",true);
      const first=runs[0].run;
      activate(attempt===2&&runs.length===2?1:0,position<first.rows.length?position:first.mismatches[0]??first.rows.length-1);
      $("validation").closest("dialog").scrollTop=0;
      el(runs.length===2?"a":"back").focus({preventScroll:true});
    }catch(e){
      if(ticket!==id)return;
      error(result.example?"Could not verify the QNX traces. Reload the viewer or use the display results.":
        e.name==="Error"?e.message:"Choose an unedited trace.json from trace_receiver.py.");
      $("validation").closest("dialog").scrollTop=0;
    }finally{
      if(ticket===id){
        trigger.disabled=false;
        if(!linked)trigger.textContent=priorLabel;
      }
    }
  }
  el("prev").onclick=()=>select(pos-1);el("next").onclick=()=>select(pos+1);
  el("range").oninput=()=>select(Number(el("range").value)-1);
  el("a").onclick=()=>activate(0,pos);el("b").onclick=()=>activate(1,pos);
  el("jump").onclick=()=>{
    const m=current().run.mismatches;
    select(m.find(k=>k>pos)??m[0]??255);
  };
  el("back").onclick=()=>{
    const index=pos,which=run+1;
    reset();back(index,which);
  };
  el("export").onclick=()=>{
    if(!example)return;
    saveReplayFiles(download,example.validation,runs);
  };
  el("kit").onclick=()=>download("qnx-receiver-source.zip",archive(ipcFiles(current(),{...example,focus:pos})),"application/zip");
  el("perfetto").onclick=()=>download("trace.perfetto.json",ipcPerfetto(current()),"application/json");
  el("report").onclick=()=>download("trace.html",ipcHTML(current(),pos),"text/html;charset=utf-8");
  function lock(blocked){
    for(const k of ["report","perfetto","kit"])el(k).disabled=blocked;
  }
  return {open,reset,lock,selection:()=>runs.length?{position:pos,scope:"full",side:1,trace:run+1}:{}};
}
