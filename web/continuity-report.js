// Fixed, offline host artifacts. The times describe application observations,
// not a kernel trace. Missing fields stay empty, even in the CSV export.
import {slots,period,compareFrame,displayImpact,channels} from "./continuity-data.js";
import {kernelSummary,kernelCSV,kernelTrace} from "./continuity-kernel.js";
import {archive} from "./organ-order-kit.js";
import {sha256} from "./organ-data.js";

const choice={pulse:"E",poll:"P"};
const paths=Object.keys(choice);
const json=value=>JSON.stringify(value,null,2)+"\n";
const duration=ns=>(ns/1e6).toFixed(6);

function outcome(run,policy,budget){
  const w=run.workers[choice[policy]];
  const frameTimes=w.frames.map(f=>f.received);
  const gaps=frameTimes.slice(1).map((time,i)=>time-frameTimes[i]);
  return {policy,standby_pid:w.pid,first_seq:w.first.seq,received:w.delivered,missed:w.missed,
    worst_seq:w.peak.seq,worst_delay_ns:w.peak.delay,dispatch_ns:w.peak.dispatch,transit_ns:w.peak.transit,
    late:budget===null?null:w.frames.filter(f=>f.delay>budget*1e6).length,
    missing_seq:w.missed?[run.last+1,w.first.seq-1]:null,
    marker_to_notification_ns:w.notice,marker_to_confirmation_ns:w.confirm,
    marker_to_activation_reply_ns:w.arm.reply-run.mark,marker_to_first_frame_ns:w.resume,
    handoff_interarrival_ns:w.interval,max_interarrival_ns:Math.max(...gaps),
    stdout_lines:{last_shared:run.shared.line,exit:run.workers.M.exit.line,notification:w.check.line,
      activation:w.arm.line,first:w.first.line}};
}

function impactReport(run){
  const {begin,end,split,maxSkew,peak}=displayImpact(run);
  const peaks=Object.fromEntries(channels.map((key,k)=>{
    const p=peak[k];
    return [key,p?{at_ns:p.ns,pulse_seq:p.a.seq,poll_seq:p.b.seq,
      pulse_reading:p.a.samples[k]/100,poll_reading:p.b.samples[k]/100,
      pulse_minus_poll:p.delta[k]/100,pulse_line:p.a.line,poll_line:p.b.line}:null];
  }));
  return {begin_ns:begin,end_exclusive_ns:end,different_frame_ns:split,max_model_skew_ns:maxSkew,peaks};
}

export function impactCSV(run){
  const rows=[["start_ns","until_exclusive_ns","duration_ns","pulse_seq","poll_seq","pulse_line","poll_line",
    "pulse_minus_poll_model_ns",...channels.map(c=>"pulse_minus_poll_"+c)].join(",")];
  for(const {ns,until,a,b,delta,skew} of displayImpact(run).segments)
    rows.push([ns,until,until-ns,a.seq,b.seq,a.line,b.line,skew,...delta.map(n=>(n/100).toFixed(2))].join(","));
  return rows.join("\n")+"\n";
}

export function continuityReport(study,policy="pulse",limit=0,budget=20,rejectQueued=false){
  if(rejectQueued&&!study.kernel)throw Error("Rejecting SEND blocks requires recording K or a matching kernel excerpt.");
  if(budget!==null&&(!Number.isInteger(budget)||budget<0||budget>1000))
    throw Error("Use an integer delay budget from 0 to 1000 ms or turn it off.");
  if(!paths.includes(policy)||!Number.isInteger(limit)||limit<0||limit>=slots)
    throw Error("Use pulse or poll and a missing-frame limit from 0 to 419.");
  const cases=study.runs.map((r,i)=>{
    const result=Object.fromEntries(paths.map(name=>[name,outcome(r,name,budget)]));
    const kernel=r.kernel?kernelSummary(r.kernel):null;
    return {...(kernel?{kernel}:{}),case:r.name,stdout_sha256:study.doc.runs[i].sha256,epoch_ns:r.epoch,supervisor_pid:r.pid,
      primary_pid:r.workers.M.pid,primary_coid:r.workers.M.coid,primary_last:r.last,exit_marker_ns:r.mark,
      display_impact:impactReport(r),...result,pass:result[policy].missed<=limit&&!result[policy].late&&(!rejectQueued||!kernel.send_blocked)};
  });
  return {schema:"ecg-continuity-result/v1",capture_sha256:study.identity,bundled:study.bundled,
    source_sha256:study.doc.source_sha256,elf_sha256:study.doc.elf_sha256,inputs:study.doc.inputs,
    table_sha256:study.doc.table_sha256,recording:study.recording,max_delay_ms:budget,policy,max_missed_per_run:limit,slots,period_ns:period,
    ...(study.kernel?{kernel_sha256:study.kernel.identity,reject_queued:rejectQueued}:{}),
    cases,pass:cases.every(c=>c.pass)};
}

// One investigation target shared by the CI artifact and the result cards.
// A missing frame takes priority over a delay. Include the two actual
// displays only if a frame from the pulse path arrived in that gap.
export function investigation(run,data,report){
  const id=choice[report.policy],w=run.workers[id];
  const gap=compareFrame(run,data);
  const loss=w.missed>report.max_missed_per_run;
  const late=report.max_delay_ms!==null&&w.peak.delay>report.max_delay_ms*1e6;
  if(!loss&&!late&&report.reject_queued&&run.kernel?.queued.length){
    const tx=run.kernel.queued[0];
    return {label:"Inspect SEND block at #"+tx.frame.seq,id:tx.source==="P"?"P":"E",ns:tx.frame.received,
      case:run.name,timing:false,paired:false,kernel:true,camera:"lungs"};
  }
  const timing=!loss&&late,paired=Boolean(gap&&!timing&&(!loss||id==="P"));
  const ns=timing?w.peak.received:paired?gap.ns:loss?Math.max(run.mark,(run.last+1)*period):w.first.received;
  const camera=paired?gap.camera:timing?"chest":"both";
  const label=timing?"Inspect delay at #"+w.peak.seq:paired?"Compare displays":loss?"Inspect missing #"+(run.last+1):"Show first backup";
  return {label,id,ns,case:run.name,timing,paired,camera};
}

export function continuityJUnit(report){
  const {policy,cases,max_missed_per_run:limit}=report;
  return '<?xml version="1.0" encoding="UTF-8"?>\n'+
    `<testsuite name="QNX.continuity.${policy}" tests="${cases.length}" failures="${cases.filter(c=>!c.pass).length}" errors="0">\n`+
    cases.map(c=>{
      const row=c[policy];
      const first=c.kernel?.queued[0];
      const extra=c.kernel?" "+c.kernel.send_blocked+" SEND blocks across all publishers."+
        (first?" First #"+first.seq+" at traceprinter line "+first.first_line+".":""):"";
      const message=row.missed+" missed frames, limit "+limit+". "+
        (row.late===null?"":row.late+" over "+report.max_delay_ms+" ms. ")+
        "Worst #"+row.worst_seq+" at "+duration(row.worst_delay_ns)+" ms. Backup starts at "+row.first_seq+
        ". See "+c.case+".txt lines "+row.stdout_lines.last_shared+" and "+row.stdout_lines.first+"."+extra;
      return `  <testcase classname="QNX.continuity.${policy}" name="${c.case} exit">\n`+
        (c.pass?"":`    <failure type="${row.missed>limit?"MissingFrames":row.late?"LateFrames":"SendBlocked"}" message="${message}"/>\n`)+
        `    <system-out>${message} SHA-256 ${c.stdout_sha256}</system-out>\n  </testcase>\n`;
    }).join("")+"</testsuite>\n";
}

export function continuityCSV(run){
  const rows=["stream,seq,model_ms,received,source_pid,sent_ns,received_ns,before_reply_ns,ao_mmhg,bed_mmhg,left_ml,right_ml,stdout_line,dispatch_ns,transit_ns,delay_ns"];
  for(const name of paths){
    const w=run.workers[choice[name]],indexed=new Map(w.frames.map(f=>[f.seq,f]));
    for(let i=0;i<slots;i++){
      const f=indexed.get(i);
      const fields=f?[1,run.workers[f.id].pid,f.sent,f.received,f.reply,...f.samples.map(n=>(n/100).toFixed(2)),f.line,f.dispatch,f.transit,f.delay]:
        [0,...Array(12).fill("")];
      rows.push([name,i,i*20,...fields].join(","));
    }
  }
  return rows.join("\n")+"\n";
}

// Chrome trace-event timestamps use microseconds. An extra 100 ms covers
// the primary ARM that precedes the epoch. ns in args is always relative
// to EPOCH. Each DATA message is emitted once, including the shared prefix.
export function continuityTrace(run){
  const traceEvents=[];
  const meta=(pid,tid,name,tag)=>traceEvents.push({ph:"M",name:tag,pid,tid,args:{name}});
  const add=(pid,tid,name,at,until,args)=>{
    const span=Number.isInteger(until);
    traceEvents.push({name,pid,tid,cat:"QNX.continuity",ts:(at+1e8)/1000,
      ...(span?{ph:"X",dur:(until-at)/1000}:{ph:"i",s:"t"}),args:{...args,at_ns:at,...(span?{until_ns:until}:{})}});
  };
  meta(run.pid,0,"Supervisor","process_name");
  for(const [i,id] of ["M","E","P"].entries()){
    const w=run.workers[id],name=["Primary","Pulse standby","Poll standby"][i];
    meta(w.pid,0,name,"process_name");meta(w.pid,1,"Publish","thread_name");
    meta(run.pid,i+1,name,"thread_name");
    const log=(label,a,b,args)=>add(run.pid,i+1,label,a,b,args);
    for(const c of w.checks)
      log(id==="E"?"_PULSE_CODE_COIDDEATH":"Poll timer",c.received,c.checked,
        {code:c.code,coid:c.found,flags:c.flags,line:c.line});
    log("MsgSend · arm",w.arm.sent,w.arm.reply,{first:w.arm.first,line:w.arm.line,received_ns:w.arm.received});
    for(const f of id==="M"?w.frames:w.frames.slice(run.last+1)){
      const args={seq:f.seq,line:f.line,due_ns:f.due,dispatch_ns:f.dispatch,transit_ns:f.transit,sent_ns:f.sent,received_ns:f.received,before_reply_ns:f.reply};
      add(w.pid,1,"Publish "+f.seq,f.sent,f.received,args);
      log("Receive "+f.seq,f.received,f.reply,args);
    }
    add(w.pid,1,"Exit marker",w.exit.mark,null,{status:w.exit.status,line:w.exit.line});
    if(id!=="M"){
      meta(run.pid,i+3,name+" · frame interval","thread_name");
      add(run.pid,i+3,"Last shared → first backup",run.shared.received,w.first.received,
        {missed:w.missed,first:w.first.seq,exit_ns:run.mark});
    }
  }
  return {displayTimeUnit:"ms",traceEvents};
}

export async function continuityKit(files,digest=sha256){
  const lines=await Promise.all(Object.entries(files).map(async([name,text])=>await digest(text)+"  "+name+"\n"));
  return archive({...files,SHA256SUMS:lines.join("")});
}

export function continuityFiles(study,policy="pulse",limit=0,budget=20,rejectQueued=false){
  const report=continuityReport(study,policy,limit,budget,rejectQueued);
  const files={"continuity.c":study.doc.source,"continuity_rows.h":study.table,
    "capture.json":study.text,"result.json":json(report),"continuity.junit.xml":continuityJUnit(report)};
  for(const [i,r] of study.runs.entries()){
    files[r.name+".txt"]=study.doc.runs[i].stdout;
    files[r.name+".csv"]=continuityCSV(r);
    files[r.name+".impact.csv"]=impactCSV(r);
    files[r.name+".trace.json"]=json(continuityTrace(r));
    if(r.kernel){
      files[r.name+".kernel.txt"]=r.kernel.raw.events;
      files[r.name+".kernel.csv"]=kernelCSV(r.kernel);
      files[r.name+".kernel.trace.json"]=json(kernelTrace(r.kernel));
    }
  }
  files["README.txt"]=`ECG Replay Lab | QNX stream failover
Synthetic telemetry for software tests. No clinical use.
${study.bundled?"Bundled recording.":"Imported recording. The source of this file is not attested."}
Capture SHA-256: ${study.identity}

One QNX supervisor, one controlled publisher exit per run, two backup
processes. The pulse and 1 s poll observe the same connection. A pulse
is a notification. It is the application that confirms channel death and
activates a standby. No recovery is automatic.

The gate allows ${limit} missed frames per run on the ${policy} path.
Delay budget from nominal slot to supervisor receipt: ${budget===null?"off":budget+" ms"}.
The pre-send interval includes publisher wake-up and any work before the stamp.
No scheduler state is inferred. Arrival and loss are separate checks.
${report.cases.map(c=>c.case+" exit: "+(c.pass?"PASS":"FAIL")+" | pulse "+c.pulse.missed+" missed, poll "+c.poll.missed+
  " missed | last shared to first backup "+duration(c.pulse.handoff_interarrival_ns)+" vs "+duration(c.poll.handoff_interarrival_ns)+" ms").join("\n")}

Rebuild in a QNX SDP 8.0 environment, then run the binary on QNX x86_64
  qcc -Vgcc_ntox86_64 -std=c11 -O2 -Wall -Wextra -Werror continuity.c -o continuity
  ./continuity > my-early.txt
  ./continuity late > my-late.txt
The collector adds SYSTEM and ELF lines. To capture an importable pair
from the repository root use
  python tools/capture_continuity.py --qnx-ssh ALIAS --out new.json
  node tools/check_continuity.mjs --input new.json --policy ${policy} --max-missed ${limit} --max-delay-ms ${budget??"off"}
The host must already trust the SSH target. Never run untrusted code.

Read the recordings
  early.txt and late.txt are QNX stdout with the collector's two-line header.
  early.csv and late.csv have 420 slots per path. Shared frames appear on both paths.
  Blank payloads mean no frame. Model time is a sequence clock, not a PID
  timestamp. CSV timings are nanoseconds relative to EPOCH.
  The *.impact.csv files compare the two held displays at each change
  from the exit marker up to (but excluding) the second standby's first
  receipt. Values are pulse minus poll, with source lines and half-open
  intervals. Left and right volumes are above model equilibrium at PEEP.
  The peak on each channel is the first maximum absolute difference.
  Trace JSON follows the Chrome trace-event format. Timings represent
  application observations. Logical lanes are not kernel thread IDs.
  Trace origin is 100 ms before EPOCH. Use args.at_ns for exact offsets.
  EXIT M is a pre-exit mark. It is not the instant the kernel closed a channel.
  The two runs are examples on a virtual target, not a latency guarantee.
`;
  if(study.kernel){
    files["kernel.json"]=study.kernel.text;
    files["README.txt"]+=`
Instrumented recording
  *.kernel.txt contains filtered QNX traceprinter lines with original line numbers.
  *.kernel.csv maps the application receipt to observed send and reply events.
  *.kernel.trace.json contains QNX thread states and communication events only.
  Its clock origin is the first CONTROL TIME anchor. Times use the trace cycle
  rate. Never subtract application timestamps from kernel event timestamps.
  A SEND block is a wait for a receiver. REPLY waiting is counted separately.
  The optional --reject-queued rule applies to all publishers. A short wait
  is a diagnostic signal and does not imply a missed frame.
  node tools/check_continuity.mjs --input capture.json --kernel kernel.json --policy ${policy} --max-missed ${limit} --max-delay-ms ${budget??"off"}${rejectQueued?" --reject-queued":""}
`;
  }
  return files;
}
