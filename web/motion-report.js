// One row per real MsgSend, with both decisions on the same reply.
// The "sequence" policy would accept the first response and skip the retry.
import {organNames,organOrder,routeFrame,motionHash} from "./motion-data.js";

export function motionSummary(run,policy="route"){
  if(!["sequence","route"].includes(policy))throw Error("Expected sequence or route.");
  const wrong=run.rejected,retry=run.retry;
  const result=policy==="route"?retry:wrong;
  const sample=t=>({role:t.via,pid:t.w.pid,coid:t.w.coid,chid:t.w.channel,value_centi_ml:t.value,
    rate_centi_ml_s:t.rate,roundtrip_ns:t.roundtrip,trace_ns:t.trace.span,stdout_line:t.line,
    send_line:t.trace.start.line,receive_line:t.trace.receipt.line,reply_line:t.trace.reply.line});
  return {schema:"ecg-motion-check/v1",sha256:run.identity,policy,pass:result.accepted,
    frames:run.poses.length,transactions:run.transactions.length,workers:organOrder.map(k=>run.workers[k].pid),
    sequence_matches:run.transactions.length,rejections:1,retries:1,incorrect_outputs:+!result.accepted,
    capture:"QNX 8.0.0 x86pc, 1 CPU, isolated motion batch",frame:routeFrame,requested:"R",
    rejected:sample(wrong),retry:sample(retry),displayed:sample(result),delta_centi_ml:result.value-retry.value,
    recovered_centi_ml:retry.value-wrong.value,kernel_hz:run.kernel.hz};
}

export function motionJUnit(summary){
  const {pass,policy,frame,rejected:r,retry:t}=summary;
  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="qnx.motion.${policy}" tests="4" failures="${+!pass}" errors="0">
${organOrder.map(id=>`  <testcase classname="QNX.Motion" name="${organNames[id]} identity">${id==="R"&&!pass?
    `<failure message="Frame ${frame} accepted the left worker reply">Expected PID ${t.pid}, got ${r.pid}. TX line ${r.stdout_line}, kernel send line ${r.send_line}. Check the endpoint before committing the pose.</failure>`:""}</testcase>`).join("\n")}
  <system-out>SHA-256 ${summary.sha256}. Both policies evaluated on the same instrumented capture.</system-out>
</testsuite>
`;
}

export function motionCSV(run){
  const fields="frame,requested,actual,router_pid,pid,chid,coid,rcvid,value_centi,rate_centi_ml_s,a_bp,b_bp,c_bp,seq_ok,route_ok,roundtrip_ns,trace_ns,stdout_line,send_line,receive_line,reply_line";
  return fields+"\n"+run.transactions.map(t=>[t.i,t.want,t.via,run.pid,t.w.pid,t.w.channel,t.w.coid,t.rcvid,
    t.value,t.rate,t.a,t.b,t.c,1,+t.accepted,t.roundtrip,t.trace.span,t.line,t.trace.start.line,
    t.trace.receipt.line,t.trace.reply.line].join(",")).join("\n")+"\n";
}

export function motionTrace(run){
  const traceEvents=[];
  const start=run.transactions[0].trace.start.cycles;
  const us=c=>(c-start)*1e6/run.kernel.hz;
  const label=(pid,name)=>traceEvents.push({ph:"M",name:"process_name",pid,tid:1,args:{name}});
  label(run.pid,"Motion router");
  for(const k of organOrder)label(run.workers[k].pid,organNames[k]);
  for(const t of run.transactions){
    const {start:send,receipt,reply}=t.trace;
    const name=!t.accepted?"REJECT wrong worker":t===run.retry?"Retry right lung":organNames[t.want];
    const args={frame:t.i,requested:t.want,reply:t.via,route_ok:t.accepted,coid:t.w.coid,
      channel:t.w.channel,stdout_line:t.line,send_line:send.line,receive_line:receipt.line,reply_line:reply.line,
      value_centi:t.value,rate_centi_ml_s:t.rate};
    traceEvents.push({ph:"X",name,cat:"QNX IPC",pid:run.pid,tid:1,ts:us(send.cycles),
      dur:us(reply.cycles)-us(send.cycles),args},
    {ph:"X",name:organNames[t.via]+" receive to reply",cat:"QNX IPC",pid:t.w.pid,tid:1,ts:us(receipt.cycles),
      dur:us(reply.cycles)-us(receipt.cycles),args});
  }
  return {displayTimeUnit:"ns",traceEvents,metadata:{sha256:run.identity,clock:"traceprinter cycles",hz:run.kernel.hz}};
}

// Only the fixed policy link and verified ASCII recording are added. The
// offline loader and its Content Security Policy stay byte-for-byte intact.
export function pinMotion(page,batch,policy="route"){
  const marker='data-offline-start=""',slot='<script id="motion-import" type="application/octet-stream" data-digest="">';
  if(!["route","sequence"].includes(policy)||!page.includes('<meta name="motion-record" content="'+motionHash+'">')||
    page.split(marker).length!==2||page.split(slot+"</script>").length!==2)
    throw Error("Build a fresh ECG-Organ-Replay.html from this checkout.");
  const query="view=continuity&inspect=R&camera=lungs&fault=1&guard="+Number(policy==="route");
  const report=page.replace(marker,'data-offline-start="'+encodeURIComponent(query)+'"');
  if(batch.identity===motionHash)return report;
  return report.replace(slot,slot.slice(0,-2)+batch.identity+'">'+btoa(batch.text));
}

// A source map for the pinned program. An event identifies a related C
// call site, never a program counter. Application decisions have no assigned
// trace cycles. One request can enter both SEND and REPLY wait states.
export function motionSteps(run,t){
  const {start,wait,running,block,receipt,reply}=t.trace;
  const requested=organNames[t.want].toLowerCase(),actual=organNames[t.via].toLowerCase();
  const worker=run.workers[t.want],dest=t.w;
  if(run.transactions[t.index]!==t)throw Error("Transaction belongs to a different motion capture.");
  const steps=[];
  const add=(label,origin,from,to,title,detail,event=null)=>{
    steps.push({label,origin,from,to,title,detail,event,
      ns:event?Math.round((event.cycles-start.cycles)*1e9/run.kernel.hz):null});
  };
  const retry=t===run.retry;
  add("Route","Router",retry?170:168,retry?170:168,
    retry?"Retry on the requested channel":t.accepted?"Choose the worker":"Inject a wrong channel",
    retry?"The first reply failed the route check. The app calls dispatch again for the same frame, this time with the right worker.":
      t.accepted?"The app chooses the "+requested+" worker for frame "+t.i+".":
      "The test requests the right lung but deliberately selects the left connection. The request carries only the frame number.");
  add("Endpoint","Router",140,141,"Resolve COID "+dest.coid,
    "ConnectServerInfo identifies PID "+dest.pid+", channel "+dest.channel+". "+
    (t.accepted?"This matches the registered "+requested+" worker.":
    "The right worker is PID "+worker.pid+" on channel "+worker.channel+". A channel number alone cannot distinguish these two workers."));
  const events=[...new Set([start,wait,block,running,receipt,reply])].sort((a,b)=>a.index-b.index);
  for(const e of events){
    if(e===start)add("Send","Router",148,148,"MsgSend to PID "+dest.pid,
      "QNX records a send to the "+actual+" worker. Its receive ID is "+t.rcvid+". The router issued a synchronous call.",e);
    else if(e===block)add("Wait","Router",148,148,"Router waits for a reply",
      "QNX marks PID "+run.pid+" REPLY-blocked inside MsgSend. The router needs a reply before it can check the pose.",e);
    else if(e===wait)add("Queue","Router",148,148,"Router waits for a receiver",
      "QNX marks PID "+run.pid+" SEND-blocked. The message has not yet been received.",e);
    else if(e===running)add("Run","Worker",103,103,"QNX schedules PID "+dest.pid,
      "The worker enters RUNNING on CPU 0. The trace records a state change. MsgReceive is the related call in the worker loop.",e);
    else if(e===receipt)add("Receive","Worker",103,103,"MsgReceive in the "+actual+" worker",
      "The destination PID and receive ID "+t.rcvid+" match the send. The worker computes its own organ’s pose for frame "+t.i+".",e);
    else if(e===reply)add("Reply","Worker",111,111,"MsgReply to PID "+run.pid,
      "The worker returns its identity and a value of "+(t.value/100).toFixed(2)+(t.want==="B"?" mmHg":" mL")+
      ". QNX records the reply to the waiting router.",e);
  }
  add("Check","Router",151,153,t.accepted?"Commit the "+actual+" pose":"Reject the left reply",
    t.accepted?"The frame, worker, connection and endpoint all match. The app accepts PID "+dest.pid+".":
    "Frame "+t.i+" matches, but PID "+dest.pid+" differs from "+worker.pid+
    ". The app discards this reply. A frame-only policy would display "+((run.retry.value-t.value)/100).toFixed(2)+" mL too little.");
  return steps;
}

export function motionSarif(run,policy){
  const s=motionSummary(run,policy);
  const rule={id:"QNX-MOTION-001",name:"WrongOrganReply",
    shortDescription:{text:"A matching frame can come from the wrong worker."},
    help:{text:"Check the worker identity, connection and server endpoint before accepting the pose. Inspect native/motion.c at the route guard."}};
  const location=(startLine,endLine)=>({physicalLocation:{
    artifactLocation:{uri:"native/motion.c"},region:{startLine,endLine}}});
  const results=[];
  if(!s.pass){
    const path=motionSteps(run,run.rejected);
    results.push({ruleId:rule.id,ruleIndex:0,level:"error",kind:"fail",
      message:{text:"Injected fault at frame "+s.frame+". The sequence-only policy would accept PID "+
        s.rejected.pid+" instead of "+s.retry.pid+" and understate right lung volume by "+
        (s.recovered_centi_ml/100).toFixed(2)+" mL. The captured C guard rejected this reply."},
      locations:[location(150,150)],
      codeFlows:[{message:{text:"Related C calls and kernel events from the recorded rejection."},
        threadFlows:[{locations:path.map((step,i)=>({
          executionOrder:i+1,location:{...location(step.from,step.to),message:{text:step.title+". "+step.detail}},
          properties:step.event?{event:step.event.name,traceprinterLine:step.event.line,elapsedNs:step.ns}
            :{applicationLine:s.rejected.stdout_line}}))}]}]});
  }
  return {$schema:"https://json.schemastore.org/sarif-2.1.0.json",version:"2.1.0",runs:[{
    tool:{driver:{name:"ECG Replay Lab",rules:[rule]}},results,
    properties:{motionSha256:s.sha256,policy:s.policy,sourceSha256:run.doc.source_sha256}}]};
}
