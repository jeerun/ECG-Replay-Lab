// This is a separate instrumented run. Neither the guest application
// clock nor the browser's rendering clock is used to scale trace cycles.
import {requireEvidence as need, sameKeys} from "./native-pair.js";
import {sha256} from "./organ-data.js";

export const offsetKernelFile="qnx-kernel-offset.json";
export const offsetKernelHash="023427eb9c3ca070d945130184decae3a2fb7033ceaef43a2ed2df3dd5dc2d3a";
export const kernelFile="qnx-kernel.json";
export const kernelHash="3edcd06d1c83af0aed4ee0ce1a458b10ce78f27451609f5ec79942cea218cbf3";
export const kernelCatalog={
  K:[kernelFile,kernelHash],T:[offsetKernelFile,offsetKernelHash],
  K2:["qnx-kernel-traced-repeat.json","a1a6435f987b09b383a41603f74d7341545b4d93f5de0308bc689ca4fc6b5ab6"],
  T2:["qnx-kernel-offset-repeat.json","5ed3d0ce36084b7c048d4120774f0fa9cbce43fc524e6bf8cc969e179831d0ab"]
};
export const maxKernel=2300000;
export const roles={S:"Supervisor",M:"Primary",E:"Pulse",P:"Poll"};
const clock=/^t:0x([a-f0-9]{8}) CPU:00 CONTROL +:TIME +msb:0x([a-f0-9]{8}) lsb\(offset\):0x([a-f0-9]{8})$/;
const buffer=/^t:0x([a-f0-9]{8}) CPU:00 CONTROL +:BUFFER +sequence = (\d{1,6}), num_events = (\d{1,6})$/;
const thread=/^t:0x([a-f0-9]{8}) CPU:00 THREAD +:(TH(?:READY|RUNNING|REPLY|SEND|RECEIVE|NANOSLEEP|CREATE|DESTROY|DEAD)) +pid:(\d{1,10}) tid:1(?: priority:(\d{1,3}) policy:(\d{1,3}))?$/;
const comm=/^t:0x([a-f0-9]{8}) CPU:00 COMM +:(SND_MESSAGE|REC_MESSAGE|REPLY_MESSAGE|SND_PULSE_DEA|SND_PULSE_EXE|REC_PULSE) +(tid:1|(?:scoid|rcvid):0x[0-9a-f]{8}) pid:(\d{1,10})$/;
const integrity=/^[0-9a-f]{64}$/;
const reason="QNX kernel excerpt failed verification. ";
export function parseKernelRows(raw,run,limit=1100000){
  const actors=new Map([[run.pid,"S"],...Object.values(run.workers).map(w=>[w.pid,w.id])]);
  let hz,cpu,upper=null,initial,previous,number=0,packets=0;
  const events=[];
  need(raw.endsWith("\n")&&raw.length<=limit,reason+"Incomplete listing.");
  for(const entry of raw.slice(0,-1).split("\n")){
    const i=entry.indexOf(" "),n=entry.slice(0,i),row=entry.slice(i+1);
    const valid=(ok,msg)=>need(ok,reason+"Line "+number+". "+msg);
    valid(/^[1-9]\d{0,7}$/.test(n)&&+n>number&&row.length<=180,"Unexpected traceprinter row.");
    number=+n;
    const rate=/^ *TRACE_CYCLES_PER_SEC:: (\d{1,11})$/.exec(row);
    if(rate){
      valid(!hz&&!events.length&&+rate[1]>0,"Invalid cycle rate.");
      hz=+rate[1];continue;
    }
    if(/^ *TRACE_CPU_NUM:: 1$/.test(row)){
      valid(!cpu&&!events.length,"Expected one CPU.");cpu=1;continue;
    }
    const time=clock.exec(row),block=buffer.exec(row),state=thread.exec(row),transmit=comm.exec(row);
    const fields=time||block||state||transmit;
    valid(hz&&cpu&&fields,"Unknown record or missing clock header.");
    if(time){
      valid(time[1]===time[3],"Clock anchor mismatch.");
      const next=BigInt("0x"+time[2]);
      valid(upper===null||next===upper||next===upper+1n,"Missing clock rollover.");
      upper=next;
    }
    valid(upper!==null,"No upper clock bits.");
    const counter=(upper<<32n)+BigInt("0x"+fields[1]);
    initial??=counter;
    valid((previous===undefined||counter>=previous)&&counter-initial<=BigInt(hz)*16n,"Unordered cycle counter.");
    previous=counter;
    if(time)continue;
    if(block){
      valid(+block[2]===++packets&&+block[3]>0,"Missing trace buffer.");continue;
    }
    const pid=+(state?fields[3]:fields[4]),id=actors.get(pid),name=fields[2];
    valid(id&&packets,"Unrecognized process.");
    const tag=state?"tid:1":fields[3];
    if(transmit){
      valid(name==="REPLY_MESSAGE"?tag==="tid:1":tag.startsWith(name.includes("PULSE")?"scoid:":"rcvid:"),
        "Unexpected event argument.");
    }
    events.push({index:events.length,line:number,raw:row,id,pid,name,tag,cycles:Number(counter-initial),
      priority:state?.[4]?+state[4]:null});
  }
  need(packets>0&&events.length>0&&events.length<=14000,reason+"Empty or oversized trace.");
  return {events,hz,packets};
}

function correlate(raw,run){
  const {events,hz,packets}=parseKernelRows(raw.events,run);
  const fail=msg=>reason+run.name+" exit. "+msg;
  const rows=Object.values(run.workers).flatMap(w=>w.frames.filter(f=>f.id===w.id)).sort((a,b)=>a.line-b.line);
  const transactions=[],arms={},frames=new Map(),sockets=new Map(),queued=[];
  const byName=(a,name,id)=>a?.name===name&&a.id===id;
  const span=(a,b)=>Math.round((b.cycles-a.cycles)*1e9/hz);
  // Use observed rcvid values, never an assumption that coid equals rcvid.
  // Match send, sender's blocking state, receive and reply in order. Require
  // every data transfer to match the sender in the application receipt log.
  const pending=new Map(),consumed=new Set();
  for(const x of events){
    if(x.name==="SND_MESSAGE"){
      const wait=events[x.index+1];
      need(wait&&["THREPLY","THSEND"].includes(wait.name)&&wait.id!==x.id&&
        (x.id==="S")!==(wait.id==="S"),fail("Missing sender state at line "+x.line+"."));
      const key=x.pid+"/"+x.tag;
      need(!pending.has(key)&&(!sockets.has(key)||sockets.get(key)===wait.id),fail("Connection ordering changed."));
      sockets.set(key,wait.id);
      pending.set(key,{start:x,wait,source:wait.id,target:x.id});
    }
    if(x.name!=="REC_MESSAGE")continue;
    const key=x.pid+"/"+x.tag,tx=pending.get(key);
    need(tx,fail("Receive without a send."));
    pending.delete(key);
    const {start,wait,source,target}=tx;
    const before=events.slice(wait.index,x.index);
    const block=before.find(a=>byName(a,"THREPLY",source));
    need(block&&before.some(a=>byName(a,"THRUNNING",target)),fail("Missing receive context."));
    const after=events.slice(x.index+1,x.index+65);
    const reply=after.find(a=>byName(a,"REPLY_MESSAGE",source));
    need(reply&&!consumed.has(reply.index)&&!after.some(a=>a.index<reply.index&&byName(a,"REC_MESSAGE",target)),
      fail("Missing or ambiguous reply."));
    consumed.add(reply.index);
    const isQueued=wait.name==="THSEND";
    Object.assign(tx,{block,receive:x,reply,queued:isQueued,span:span(start,reply),
      queueNs:span(wait,block),replyNs:span(block,reply),events:events.slice(start.index,reply.index+1)});
    if(target==="S"){
      const f=rows[transactions.length];
      need(f?.id===source&&arms[source]&&arms[source].reply.index<start.index,
        fail("Sender or frame order differs at line "+x.line+"."));
      tx.frame=f;tx.kind="frame";transactions.push(tx);frames.set(f,tx);
      if(isQueued)queued.push(tx);
    }else{
      need(!arms[target],fail("Duplicate worker activation."));
      arms[target]=tx;tx.kind="arm";
    }
  }
  need(!pending.size&&transactions.length===rows.length&&frames.size===rows.length&&
    Object.keys(arms).length===3,fail("Unmatched messages."));
  const pulses={};
  const forApp=name=>events.filter(x=>byName(x,name,"S"));
  const deaths=forApp("SND_PULSE_DEA"),ticks=forApp("SND_PULSE_EXE"),received=forApp("REC_PULSE");
  const death=id=>deaths.find(x=>parseInt(x.tag.slice(6),16)===run.workers[id].coid);
  need(deaths.length===3&&["M","E","P"].every(death),fail("Missing channel disconnect."));
  for(const id of ["E","P"]){
    const start=id==="E"?death("M"):ticks[run.workers.P.checks.length-1];
    const stop=arms[id].start;
    const receive=received.find(x=>x.index>start?.index&&x.index<stop.index&&
      (id==="P"?x.tag===start.tag:x.tag==="scoid:0xffffffff"));
    need(receive&&start.index>frames.get(run.shared).reply.index&&
      frames.get(run.workers[id].first).start.index>stop.index,fail("Missing pulse or activation."));
    const part=events.slice(start.index,receive.index+1);
    const ready=part.find(a=>byName(a,"THREADY","S")),running=part.find(a=>byName(a,"THRUNNING","S"));
    need(ready&&running&&ready.index<running.index,fail("Supervisor wake-up was not captured."));
    pulses[id]={kind:"pulse",source:id==="E"?"M":"S",target:"S",start,receive,ready,running,
      span:span(start,receive),readyNs:span(ready,running),events:part};
  }
  const longest=transactions.reduce((a,b)=>a.span>=b.span?a:b);
  return {events,hz,packets,transactions,pulses,arms,queued,longest,frames,raw,span};
}

export async function verifyKernel(raw,study,{bundled=true,digest=sha256}={}){
  need(typeof raw==="string"&&raw.length<=maxKernel&&/^[\x20-\x7e\r\n\t]+$/.test(raw),reason+"Invalid input.");
  const text=raw.replaceAll("\r\n","\n"),identity=await digest(text);
  const expected=kernelCatalog[study.recording]?.[1];
  need(!bundled||identity===expected,reason+"Unexpected recording.");
  let doc;
  try{doc=JSON.parse(text);}catch{throw Error(reason+"Invalid JSON.");}
  need(sameKeys(doc,{schema:0,capture_sha256:0,runs:0})&&doc.schema==="ecg-kernel/v1"&&
    doc.capture_sha256===study.identity&&Array.isArray(doc.runs)&&doc.runs.length===2,reason+"Wrong capture.");
  const parts=await Promise.all(doc.runs.map(async(r,i)=>{
    need(sameKeys(r,{kev_sha256:0,decoded_sha256:0,stdout_sha256:0,events_sha256:0,events:0})&&
      r.stdout_sha256===study.doc.runs[i].sha256&&typeof r.kev_sha256==="string"&&integrity.test(r.kev_sha256)&&
      typeof r.decoded_sha256==="string"&&integrity.test(r.decoded_sha256)&&typeof r.events==="string"&&
      r.events_sha256===await digest(r.events),reason+"Digest mismatch.");
    return correlate(r,study.runs[i]);
  }));
  return {identity,text,parts,bundled:identity===expected};
}

export function kernelSummary(k){
  const compact=tx=>({worker:tx.source,seq:tx.frame.seq,first_line:tx.start.line,last_line:tx.reply.line,
    send_to_reply_ns:tx.span,send_block_ns:tx.queueNs});
  return {hz:k.hz,buffers:k.packets,events:k.events.length,frames:k.transactions.length,
    send_blocked:k.queued.length,queued:k.queued.map(compact),longest:compact(k.longest),
    death_to_receive_ns:k.pulses.E.span,ready_to_running_ns:k.pulses.E.readyNs,
    kev_sha256:k.raw.kev_sha256,events_sha256:k.raw.events_sha256};
}

export async function attachKernel(study,text,options){
  const data=await verifyKernel(text,study,options);
  // A local extract must not replace the trace that ships with a bundled recording.
  need(data.bundled||!study.bundled,reason+"Expected the published excerpt for this recording.");
  study.kernel=data;
  study.runs.forEach((r,i)=>{r.kernel=data.parts[i];r.profile=study.bundled?study.recording:"Local";});
  return study;
}

export function kernelCSV(k){
  const header="worker,seq,app_line,send_line,receive_line,reply_line,send_cycles,reply_cycles,hz,send_blocked,send_block_ns,send_to_reply_ns";
  return [header,...k.transactions.map(t=>[t.source,t.frame.seq,t.frame.line,t.start.line,t.receive.line,t.reply.line,
    t.start.cycles,t.reply.cycles,k.hz,+t.queued,t.queueNs,t.span].join(","))].join("\n")+"\n";
}

// Relative to the first trace clock anchor. Never splice guest CLOCK_MONOTONIC
// readings into the trace clock. The join key is the observed IPC sequence.
export function kernelTrace(k){
  const ts=event=>Math.round(event.cycles*1e9/k.hz)/1000;
  const traceEvents=[],pids=new Map(k.events.map(x=>[x.id,x.pid]));
  for(const [id,pid] of pids){
    traceEvents.push({ph:"M",pid,tid:1,name:"process_name",args:{name:roles[id]+" "+pid}});
    traceEvents.push({ph:"M",pid,tid:1,name:"thread_name",args:{name:"QNX thread 1"}});
  }
  const index=new Map(k.transactions.flatMap(t=>[t.start,t.receive,t.reply].map(x=>[x,t.frame])));
  const last=new Map();
  for(const x of k.events){
    const f=index.get(x),args={line:x.line,cycles:x.cycles,cycles_per_second:k.hz};
    if(f)Object.assign(args,{worker:f.id,seq:f.seq,stdout_line:f.line});
    const ev={pid:x.pid,tid:1,name:x.name,ts:ts(x),args};
    if(x.name.startsWith("TH")){
      const prev=last.get(x.id);
      if(prev){
        prev.dur=Math.round((ev.ts-prev.ts)*1000)/1000;
        traceEvents.push(prev);
      }
      last.set(x.id,{...ev,cat:"QNX.THREAD",ph:"X",args:{...args,priority:x.priority}});
    }else traceEvents.push({...ev,cat:"QNX.COMM",ph:"i",s:"t",args:{...args,value:x.tag}});
  }
  for(const x of last.values())traceEvents.push({...x,ph:"i",s:"t"});
  return {displayTimeUnit:"ns",traceEvents};
}
