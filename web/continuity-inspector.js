import {$,number,put} from "./continuity-display.js";
import {roles} from "./continuity-kernel.js";

const us=n=>(n/1000).toFixed(3)+" µs";
const toggle=(id,yes)=>$(id).setAttribute("aria-pressed",String(yes));
const description={
  SND_PULSE_DEA:"Kernel sends disconnect",SND_PULSE_EXE:"Kernel sends timer pulse",
  THREADY:"Ready to run",THRUNNING:"Running on CPU 0",REC_PULSE:"Pulse received",
  THSEND:"Waiting for receive",THREPLY:"Waiting for reply",
  SND_MESSAGE:"Message sent",REC_MESSAGE:"Message received",REPLY_MESSAGE:"Reply issued"
};
const groups={SND_PULSE_DEA:"Pulse",SND_PULSE_EXE:"Timer",THREADY:"Ready",THRUNNING:"Running",
  REC_PULSE:"Receive",THSEND:"Send blocked",THREPLY:"Reply blocked",
  SND_MESSAGE:"Send",REC_MESSAGE:"Receive",REPLY_MESSAGE:"Reply"};

export function kernelStart(run,id="E"){
  const tx=run.kernel.queued[0];
  return tx?{id:tx.source==="P"?"P":"E",ns:tx.frame.received}:{id,ns:run.workers[id].check.received};
}

export function kernelInspector({move,test}){
  const div=$("kernel");
  div.innerHTML=`<div class="ct-ktabs">
    <button id="ct-kwake" title="Trace the supervisor wake-up">Wake</button>
    <button id="ct-karm" title="Trace the standby activation">Arm</button>
    <button id="ct-kframe" title="Inspect the displayed frame">Frame</button>
    <button id="ct-kqueued" title="Find the next SEND-blocked data message">Queued</button>
    <button id="ct-klong" title="Longest send to reply across all publishers">Peak</button>
    <button id="ct-kraw" title="Show filtered traceprinter lines with original line numbers">Raw</button>
  </div>
  <div class="ct-kstats"><span id="ct-ktitle"></span><strong id="ct-kduration"></strong></div>
  <div id="ct-krows"></div><div class="ct-knote"><div id="ct-kexplain"></div>
    <div class="ct-kswitch"><button id="ct-kcompare"></button><button id="ct-ktest">Timer test</button></div></div>`;
  let previous,active,raw=false;
  $("kraw").onclick=()=>{raw=!raw;previous=null;draw(...active);};
  $("ktest").onclick=test;
  function draw(run,id,f,ns){
    const k=run.kernel,w=run.workers[id],pulse=ns===w.check.received,arm=ns===w.arm.reply;
    const tx=pulse?k.pulses[id]:arm?k.arms[id]:k.frames.get(f);
    if(previous===tx&&active[1]===id)return;
    previous=tx;active=[run,id,f,ns];
    const frame=tx.kind==="frame";
    div.dataset.kind=tx.kind;
    div.dataset.queued=String(Boolean(tx.queued));div.dataset.line=tx.start.line;
    div.dataset.raw=String(raw);
    toggle("kwake",pulse);toggle("karm",arm);toggle("kframe",frame);toggle("kraw",raw);
    toggle("klong",tx===k.longest);
    put("kqueued","Queued "+k.queued.length);
    $("kqueued").disabled=!k.queued.length;
    $("kqueued").dataset.hit=String(Boolean(tx.queued));
    const locate=t=>move(t.source==="P"?"P":"E",t.frame.received);
    $("kwake").onclick=()=>move(id,w.check.received);
    $("karm").onclick=()=>move(id,w.arm.reply);
    $("kframe").onclick=()=>move(id,f.received);
    $("kqueued").onclick=()=>locate(k.queued[(k.queued.indexOf(tx)+1)%k.queued.length]);
    $("klong").onclick=()=>locate(k.longest);
    const ref=frame?f.seq<=run.last?w.bySeq.get(f.seq-1):run.workers[f.id].bySeq.get(f.seq-1):null;
    const neighbor=ref&&ref.id===f.id?ref:w.bySeq.get(f.seq+1);
    const pair=tx.queued?(neighbor?k.frames.get(neighbor):null):k.queued[0];
    const next=frame?pair:null;
    const action=$("kcompare");
    if(next){
      action.textContent=(tx.queued?"Compare ":"Queued ")+number(next.frame.seq);
      action.onclick=()=>locate(next);
    }else{
      action.textContent=(pulse?"Arm "+roles[id]:"First "+number(w.first.seq));
      action.onclick=()=>move(id,pulse?w.arm.reply:w.first.received);
    }
    put("ktitle",(run.profile?run.profile+" · ":"")+(pulse?(id==="E"?"Disconnect":"Timer")+" → receive":
      arm?"Arm "+roles[id]+" · send → reply":roles[tx.source]+" "+number(tx.frame.seq)+" · send → reply"));
    put("kduration",us(tx.span));
    const labels=pulse?tx.events.filter(x=>x.id==="S"&&[tx.start,tx.ready,tx.running,tx.receive].includes(x)):
      tx.events.filter(x=>[tx.start,tx.wait,tx.block,tx.receive,tx.reply].includes(x)||
        x.name==="THRUNNING"&&x.id===tx.target&&x.index<tx.receive.index);
    const story=pulse?"The supervisor was ready for "+us(tx.readyNs)+" before running on CPU 0.":
      arm?"The supervisor waits for "+roles[id]+" to acknowledge its start slot.":
      tx.queued?"The sender waited "+us(tx.queueNs)+" for the supervisor to receive, then "+us(tx.replyNs)+" for a reply.":
      "The sender went straight to REPLY. "+k.queued.length+" of "+k.transactions.length+" data messages entered SEND.";
    const rows=$("krows");
    rows.replaceChildren();
    if(raw){
      const pre=document.createElement("pre");
      pre.tabIndex=0;pre.textContent="traceprinter · CPU 0 · "+k.hz+" cycles/s\n"+tx.events.map(x=>x.line+"  "+x.raw).join("\n");
      rows.append(pre);
      put("kexplain","Original line numbers. Filtered to the four probe processes.");
      return;
    }
    rows.style.setProperty("--events",labels.length);
    let chosen;
    function select(btn,x){
      if(chosen)chosen.setAttribute("aria-pressed","false");
      if(chosen===btn){
        chosen=null;put("kexplain",story);return;
      }
      chosen=btn;
      btn.setAttribute("aria-pressed","true");
      put("kexplain","Line "+x.line+" · "+x.name+" · PID "+x.pid+" · "+x.tag+" · "+description[x.name]+".");
    }
    for(const x of labels){
      const el=document.createElement("button"),dt=k.span(tx.start,x);
      el.type="button";el.className="ct-krow";el.dataset.record=x.name;
      el.title="Line "+x.line+" · "+x.raw;
      el.setAttribute("aria-pressed","false");
      const actor=x===tx.start?pulse?"Kernel":roles[tx.source]:
        x===tx.reply?roles[tx.target]:roles[x.id];
      el.style.setProperty("--at",100*(x.cycles-tx.start.cycles)/Math.max(1,(tx.events.at(-1).cycles-tx.start.cycles))+"%");
      el.innerHTML=`<span>${actor}</span><b>${groups[x.name]}</b><span class="ct-kbar"><i></i></span><time>${us(dt)}</time>`;
      el.onclick=()=>select(el,x);
      rows.append(el);
    }
    put("kexplain",story);
  }
  return draw;
}

export function phaseRows(traced,shifted){
  return [0,1].flatMap(i=>[traced,shifted].map(study=>{
    const run=study.runs[i],{E,P}=run.workers,frame=E.bySeq.get(300);
    if(!frame)throw Error("The recorded phase comparison requires pulse frame 300.");
    const tx=run.kernel.frames.get(frame);
    return {recording:study.recording,case:run.name,first_tick_offset_ms:study.offsetNs/1e6,
      capture_sha256:study.identity,kernel_sha256:study.kernel.identity,
      pulse_300_sent_ns:frame.sent,poll_arm_sent_ns:P.arm.sent,poll_arm_reply_ns:P.arm.reply,
      overlaps_activation:frame.sent>=P.arm.sent&&frame.sent<P.arm.reply,
      pulse_300_send_block_ns:tx.queueNs,poll_first_seq:P.first.seq,poll_missed:P.missed,
      messages:run.kernel.transactions.length,
      send_blocks:run.kernel.queued.map(t=>({worker:t.source,seq:t.frame.seq,ns:t.queueNs,line:t.wait.line}))};
  }));
}

export function phaseStudy(body,{run,study:opened},{traced,shifted,verifyRecheck,download,investigate},close){
  let control=traced,variant=shifted,rows=phaseRows(control,variant);
  let stage=run.name==="early"?0:1,repeated=false;
  body.innerHTML=`<section id="ct-phase">
    <h3>Can a timer shift prevent a send from blocking?</h3>
    <p>Two instrumented QNX runs use the same 20 ms frames. T starts the one-second poll 10 ms later. Both use one vCPU. Choose a message to inspect the kernel events.</p>
    <div class="ct-ph-code">
      <code>K &nbsp; stamp(epoch + SECOND)</code>
      <code>T &nbsp; stamp(epoch + SECOND <strong>+ PERIOD / 2</strong>)</code>
    </div>
    <div class="ct-ph-test"><div class="ct-files"><button id="ct-ph-early">After poll</button><button id="ct-ph-late">Before poll</button></div>
    <div class="ct-files"><button id="ct-ph-repeat">Check repeat</button><button id="ct-ph-export">Result JSON</button></div></div>
    <div id="ct-ph-io" hidden role="status"></div>
    <div id="ct-ph-grid"></div>
    <div id="ct-ph-result"></div>
    <p class="ct-note">Dots use the application clock relative to the scheduled time of frame 300. SEND waits use kernel trace cycles. Compare the repeat before drawing conclusions.</p>
    <div class="ct-source-row">Reproduce the comparison</div>
    <pre id="ct-ph-cmd"></pre>
  </section>`;
  $("ph-export").onclick=()=>download(JSON.stringify({schema:"ecg-poll-offset/v1",rows},null,2)+"\n","timer-phase.json","application/json");
  function render(index){
    stage=index;
    toggle("ph-early",!index);toggle("ph-late",Boolean(index));toggle("ph-repeat",repeated);
    put("ph-repeat",repeated?"First run":"Check repeat");
    put("ph-cmd",[control,variant].map(s=>"node tools/check_continuity.mjs --recording "+s.recording+" --reject-queued").join("\n"));
    const grid=$("ph-grid");
    grid.replaceChildren();
    const outcomes=[];
    for(const [i,study] of [control,variant].entries()){
      const r=study.runs[index],k=r.kernel,row=rows[2*index+i],f=r.workers.E.bySeq.get(300);
      const open=(id,event)=>{close();investigate({study,case:r.name,id,ns:event.received,
        timing:false,paired:false,kernel:true,camera:"lungs"});};
      const target=k.queued[0],el=document.createElement("section"),after=t=>(t-f.due)/1e6;
      const pin=(text,t,color)=>`<div class="ct-ph-pin" style="--marker:${100*after(t)/13}%;--tint:${color}"><span>${text}</span><i></i><time>${after(t).toFixed(3)} ms</time></div>`;
      const label=study.recording+(i?" · +10 ms":" · Baseline");
      el.innerHTML=`<div class="ct-ph-title"><b>${label}</b><span>${row.send_blocks.length} queued / ${row.messages}</span></div>
        ${pin("Pulse #300",f.sent,"var(--ct-good)")}
        ${pin("Arm poll",r.workers.P.arm.sent,"var(--ct-note)")}
        <div class="ct-ph-links"><button>Pulse #300 · ${row.pulse_300_send_block_ns?us(row.pulse_300_send_block_ns):"Direct"}</button>
        <button>Poll #315 · ${k.frames.get(r.workers.P.bySeq.get(315)).queued?us(k.frames.get(r.workers.P.bySeq.get(315)).queueNs):"Direct"}</button></div>`;
      const [a,b]=el.querySelectorAll("button");
      a.dataset.hit=String(row.pulse_300_send_block_ns>0);
      b.dataset.hit=String(target?.frame.seq===315);
      a.onclick=()=>open("E",f);b.onclick=()=>open("P",r.workers.P.bySeq.get(315));
      grid.append(el);outcomes.push(row);
    }
    const [before,after]=outcomes;
    const title=after.send_blocks.length?"Same count, different message.":"No queued data messages in "+variant.recording+".";
    const detail=after.send_blocks.length?"In T, poll frame 315 waited instead.":"The shifted poll still missed "+after.poll_missed+" frames.";
    $("ph-result").textContent=title+" In "+control.recording+", the pulse publisher sent #300 while the supervisor was arming the polling standby. The sender waited "+us(before.pulse_300_send_block_ns)+". "+detail;
  }
  $("ph-early").onclick=()=>render(0);$("ph-late").onclick=()=>render(1);
  $("ph-repeat").onclick=async()=>{
    const button=$("ph-repeat"),status=$("ph-io");
    button.disabled=true;
    try{
      if(!repeated){
        status.textContent="Checking two independent QNX captures…";status.hidden=false;
        const {K2,T2}=await verifyRecheck();
        if(!body.isConnected)return;
        control=K2;variant=T2;
      }else{control=traced;variant=shifted;}
      repeated=!repeated;rows=phaseRows(control,variant);
      status.hidden=true;render(stage);
    }catch{status.hidden=false;status.textContent="The repeat could not be verified. The current comparison has been kept.";}
    finally{button.disabled=false;}
  };
  render(stage);
  if(["K2","T2"].includes(opened.recording))$("ph-repeat").click();
}
