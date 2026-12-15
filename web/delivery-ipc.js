// The target returns the request it actually received plus the callback's
// display. Keep message-clock observations separate from replay timestamps.
import {sha256} from "./organ-data.js";
import {packetCSV,runDelivery,maxBudget,maxRows} from "./delivery-data.js";
import {receiverFiles} from "./delivery-kit.js";

export const ipcFile="qnx-receiver-ipc.json";
export const ipcHash="9b049ba7007ba9cdcdb69c4bd0dd0ddfe561df040e698e081ec7324bb82d7b53";
export const probeHash="9d1f318021c7f8d375e63933c7e277686d75a5bae3d68cd218e184c86f11957f";
export const maxIPCBytes=4*1024*1024;
const need=(ok,msg="The receiver IPC trace is incomplete or inconsistent.")=>{if(!ok)throw Error(msg);};
const fields=(o,list)=>o&&typeof o==="object"&&!Array.isArray(o)&&
  list.length===Object.keys(o).length&&list.every(k=>Object.hasOwn(o,k));
const hash=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const keys=["receiver_ipc.c","receiver.h","arrivals.h","delivery.c"];
const u32=4294967295;
function integer(s,low=0,high=Number.MAX_SAFE_INTEGER){
  const n=Number(s);
  need(/^(0|[1-9]\d{0,15})$/.test(s)&&Number.isSafeInteger(n)&&n>=low&&n<=high);
  return n;
}
export function ipcHeader(rows,budget){
  return ["static const uint64_t age_limit = UINT64_C("+budget+");",
    "static const struct replay_request requests[] = {",
    ...rows.map(({seq,sent,received},i)=>`    {${i+1}, UINT32_C(${seq}), UINT64_C(${sent}), UINT64_C(${received})},`),
    "};",""].join("\n");
}

async function checkIPC(record,proof,digest){
  need(fields(record,["schema","program_sha256","input_sha256","sources","log_sha256","log"])&&
    record.schema==="ecg-receiver-ipc/v1"&&hash(record.program_sha256)&&hash(record.input_sha256)&&
    fields(record.sources,keys)&&keys.every(k=>hash(record.sources[k]))&&
    record.sources["receiver_ipc.c"]===probeHash&&record.sources["delivery.c"]===proof.sourceHash&&
    hash(record.log_sha256)&&typeof record.log==="string"&&record.log.length<=maxIPCBytes&&
    await digest(record.log)===record.log_sha256);
  const lines=record.log.split("\n");
  need(lines.length>=5&&lines.length<=maxRows+4&&lines.pop()===""&&lines[0]==="SYSTEM QNX 8.0.0 x86pc"&&
    lines[1]==="ELF "+record.program_sha256);
  const start=lines[2].split(" ");
  need(start.length===8&&start[0]==="IPC"&&start[1]==="1");
  const [client,receiver,channel,connection]=start.slice(2,6).map(s=>integer(s,1,2147483647));
  const count=integer(start[6],1,maxRows),budget=integer(start[7],1,maxBudget);
  need(count===lines.length-3&&client!==receiver&&connection>=1073741824);
  let previous=0;
  const rows=[],times=[];
  for(let i=0;i<count;i++){
    const line=lines[i+3].split(" ");
    need(line.length===9&&integer(line[0])===i+1);
    const row={seq:integer(line[1],0,u32),sent:integer(line[2]),received:integer(line[3]),
      shown:line[4]==="-"?null:integer(line[4],0,u32)};
    const [send,receive,reply,returned]=line.slice(5).map(s=>integer(s));
    need(previous<=send&&send<=receive&&receive<=reply&&reply<=returned&&returned<=26000000000,
      "The QNX message timestamps are out of order.");
    previous=returned;
    rows.push(row);
    times.push({send,receive,reply,returned,elapsed:returned-send});
  }
  const input=packetCSV({rows,observed:false}),csv=packetCSV({rows,observed:true});
  need(await digest(input)===record.input_sha256&&
    await digest(ipcHeader(rows,budget))===record.sources["arrivals.h"]);
  const run=runDelivery({rows,observed:true},budget,"display");
  return {record,client,receiver,channel,connection,run,times,input,csv,displayHash:await digest(csv)};
}

export async function readReceiverIPC(raw,proof,digest=sha256){
  need(typeof raw==="string"&&raw.length<=maxIPCBytes,"Choose a trace.json file up to 4 MiB.");
  const text=raw.replace(/\r?\n$/,"");
  let data;
  try{data=JSON.parse(text);need(JSON.stringify(data)===text);}
  catch{throw Error("Choose an unedited trace.json from trace_receiver.py.");}
  return checkIPC(data,proof,digest);
}

// Attach only a complete rerun or an exact prefix of the current candidate.
// Both the header and every displayed sequence must match the direct QNX run.
export function matchIPC(trace,validation){
  const side=validation.full.sides[1];
  need(validation.platform&&side?.system==="QNX"&&validation.budget===trace.run.budget&&
    trace.record.sources["receiver.h"]===validation.full.after.records[0].sources["receiver.h"],
    "Choose a trace of this QNX candidate with the same age limit.");
  const rows=side.candidate.rows.slice(0,trace.run.rows.length);
  need(trace.input===packetCSV({rows,observed:false}),"The trace uses a different input or arrival order.");
  need(trace.csv===packetCSV({rows,observed:true}),
    "The two-process replay and direct QNX display differ. Review the separate trace report.");
}

// A prefix can explain a particular reply. A build check must cover the
// entire candidate. Do not count a copy of one log as a second observation.
// A reported ELF hash links runs, but does not establish who produced them.
export function ipcEvidence(traces,validation,{allowPrefix=false}={}){
  need(traces.length===1||traces.length===2,"Choose one QNX trace or two runs of the same program.");
  for(const t of traces)matchIPC(t,validation);
  const [a,b]=traces,packets=a.run.rows.length;
  if(b){
    need(a.input===b.input&&a.csv===b.csv,"The two traces must cover the same arrivals and displays.");
    need(a.record.program_sha256===b.record.program_sha256,"The two QNX traces report different programs.");
    need(a.record.log_sha256!==b.record.log_sha256,"The two logs are identical. Choose a different run or one trace.");
  }
  const complete=packets===validation.full.packets;
  need(allowPrefix||complete,"The QNX trace is only a prefix. Record the entire input for the build check.");
  return {packets,complete,program_sha256:a.record.program_sha256,display_sha256:a.displayHash,
    logs:traces.map(t=>({log_sha256:t.record.log_sha256,round_trip_ns:ipcSummary(t).round_trip_ns}))};
}

export async function readExampleIPC(raw,records,proof,digest=sha256){
  need(typeof raw==="string"&&raw.length<1024*1024);
  const text=raw.replaceAll("\r\n","\n");
  need(await digest(text)===ipcHash);
  const data=JSON.parse(text);
  need(data.schema==="ecg-fix-ipc/v1"&&data.runs.length===2&&await digest(data.probe)===probeHash);
  need(data.full.length===2);
  const result={probe:data.probe,trial:[],guard:[],packed:data.full};
  const processes=new Set();
  for(const pair of data.runs)for(const variant of ["trial","guard"]){
    const t=await checkIPC(pair[variant],proof,digest);
    const direct=records.versions[variant].prefixes[2];
    const header=variant==="trial"?records.header:receiverFiles(t.run)["receiver.h"];
    need(t.run.rows.length===257&&t.run.budget===direct.budget_us&&
      t.record.input_sha256===direct.input_sha256&&t.record.sources["receiver.h"]===direct.sources["receiver.h"]&&
      await digest(header)===direct.sources["receiver.h"]&&t.displayHash===direct.qnx.csv_sha256&&
      t.run.mismatches.join()===(variant==="trial"?"255":"")&&t.run.pass===direct.qnx.pass);
    processes.add(t.client);processes.add(t.receiver);
    result[variant].push(t);
  }
  need(processes.size===8);
  for(const variant of ["trial","guard"]){
    const [first,second]=result[variant];
    need(first.record.program_sha256===second.record.program_sha256&&
      first.record.log_sha256!==second.record.log_sha256&&first.csv===second.csv);
  }
  return result;
}

// Four nonnegative nanosecond intervals per arrival, in unsigned LEB128.
// Only expand data that passed the example digest. The original uncompressed
// log digest binds both reconstructed metadata and the exact timestamps.
function expand(packed,rows){
  const {header,intervals,...record}=packed;
  const bytes=atob(intervals);
  let pos=0,timestamp=0;
  function stamp(){
    let delta=0,scale=1;
    for(let i=0;i<5;i++){
      need(pos<bytes.length);
      const b=bytes.charCodeAt(pos++);
      delta+=(b&127)*scale;
      if(b<128){
        need(!i||b>0);
        timestamp+=delta;
        return timestamp;
      }
      scale*=128;
    }
    throw Error("Invalid timestamp delta.");
  }
  const lines=rows.map((r,i)=>[i+1,r.seq,r.sent,r.received,r.shown??"-",stamp(),stamp(),stamp(),stamp()].join(" "));
  need(pos===bytes.length);
  return {...record,log:header+lines.join("\n")+"\n"};
}
export async function exampleTraces(bundle,validation,proof,digest=sha256){
  const {variant}=validation.example;
  const runs=[];
  const processes=new Set();
  for(const pair of bundle.packed){
    const record=expand(pair[variant],validation.full.sides[1].candidate.rows);
    const t=await checkIPC(record,proof,digest);
    matchIPC(t,validation);
    need(t.run.rows.length===20000);
    processes.add(t.client);processes.add(t.receiver);
    runs.push(t);
  }
  need(runs.length===2&&processes.size===4&&runs[0].record.program_sha256===runs[1].record.program_sha256&&
    runs[0].record.log_sha256!==runs[1].record.log_sha256);
  return runs;
}

export function ipcSummary(trace){
  const {record,client,receiver,channel,connection,run,times}=trace;
  const ordered=times.map(t=>t.elapsed).sort((a,b)=>a-b),i=run.mismatches[0],first=run.rows[i];
  return {schema:"ecg-receiver-ipc-report/v1",system:"QNX 8.0.0 x86pc",client,receiver,channel,connection,
    pass:run.pass,packets:run.rows.length,budget_us:run.budget,display_mismatches:run.mismatches.length,
    first:first?{csv_line:i+2,sequence:first.seq,displayed:first.shown,expected:first.expected,
      elapsed_ns:times[i].elapsed}:null,round_trip_ns:{p50:ordered[Math.ceil(ordered.length*.5)-1],
      p95:ordered[Math.ceil(ordered.length*.95)-1],max:ordered.at(-1)},
    input_sha256:record.input_sha256,display_sha256:trace.displayHash,program_sha256:record.program_sha256,
    sources:record.sources,log_sha256:record.log_sha256};
}

// Chrome Trace Event timestamps are microseconds. Separate process lanes
// retain nested client and receiver spans without inventing kernel events.
export function ipcPerfetto(trace){
  const {client,receiver,run,times}=trace;
  const events=[{pid:client,tid:1,ph:"M",name:"process_name",args:{name:"Packet sender"}},
    {pid:receiver,tid:1,ph:"M",name:"process_name",args:{name:"Receiver callback"}}];
  for(const [i,t] of times.entries()){
    const r=run.rows[i];
    const common={tid:1,ph:"X",cat:"receiver",args:{arrival:i+1,sequence:r.seq,expected:r.expected,
      displayed:r.shown,match:!r.wrong,age_us:r.age}};
    events.push({...common,pid:client,ts:t.send/1000,dur:t.elapsed/1000,
      name:(r.wrong?"Mismatch · ":"")+"MsgSend #"+r.seq});
    events.push({...common,pid:receiver,ts:t.receive/1000,dur:(t.reply-t.receive)/1000,
      name:"MsgReceive → MsgReply · "+(r.shown===null?"Blank":"#"+r.shown)});
  }
  return JSON.stringify({traceEvents:events,displayTimeUnit:"ns"})+"\n";
}

const id=x=>x===null?"Blank":"#"+x;
export const micro=ns=>(ns/1000).toFixed(3)+" µs";

export function ipcDetail(trace,i){
  const {send,receive,reply,elapsed}=trace.times[i],r=trace.run.rows[i];
  const scale=1000/Math.max(1,elapsed),left=(receive-send)*scale,right=(reply-send)*scale;
  const stage=(name,value,call,bad=false)=>`<div class="${bad?"ip-bad":""}">${name}
    <b>${id(value)}</b><small>${call}</small></div>`;
  const span=(name,ns)=>`<span>${name}<b>${micro(ns)}</b></span>`;
  const summary=r.wrong?"The receiver got "+id(r.seq)+" and returned "+id(r.shown)+".":"The reply matched the guard.";
  return `<div class="ip-route">${stage("Sender",r.seq,"MsgSend")}${stage("Receiver",r.seq,"MsgReceive")}
    ${stage("App reply",r.shown,"MsgReply",r.wrong)}${stage("Returned",r.shown,"MsgSend ends",r.wrong)}</div>
    <div class="ip-time">
      <div class="ip-label"><span>Client · PID ${trace.client}</span><b>${micro(elapsed)} round trip</b></div>
      <svg viewBox="0 0 1000 60" preserveAspectRatio="none" role="img" aria-label="Client call and receiver interval on the same time scale">
        <rect width="1000" height="14" y="3" fill="#7bc5ec"/>
        <rect width="1000" height="14" y="43" fill="#244252"/>
        <path d="M0 17 L${left} 43 M${right} 43 L1000 17" fill="none" stroke="#8dabbc" stroke-width="1.5" stroke-dasharray="5 3" vector-effect="non-scaling-stroke"/>
        <rect x="${left}" y="43" width="${right-left}" height="14" fill="${r.wrong?"#ffb778":"#69dfc3"}"/>
        <path d="M${left} 39v21 M${right} 39v21" fill="none" stroke="#e2f0f6" vector-effect="non-scaling-stroke"/>
      </svg>
      <div class="ip-label"><span>Receiver · PID ${trace.receiver}</span><b>${micro(reply-receive)} in receiver</b></div>
      <div class="ip-split">${span("To receive",receive-send)}${span("Receive to reply",reply-receive)}
        ${span("To return",elapsed-(reply-send))}</div>
    </div>
    <div class="ip-verdict${r.wrong?" ip-bad":""}"><b>${r.wrong?"Mismatch":"Match"} · Expected ${id(r.expected)}</b>
      <span>${summary} CSV line ${i+2}.</span></div>`;
}
export const ipcStyles=`
.ip-route,.ip-split{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));text-align:center}
.ip-route>div{position:relative;display:grid;gap:4px;justify-items:center;
  background:#122c39;color:#bcd2df;font-size:13px;padding:11px 2px}
.ip-route>div+div{border-left:1px solid #305261}
.ip-route>div+div::before{content:"→";position:absolute;left:0;top:50%;transform:translate(-50%,-50%);
  border-radius:50%;width:24px;height:24px;line-height:22px;font-size:17px;background:#081722;color:#bcd7e7}
.ip-route b{font:650 clamp(17px,2vw,23px)/1.24 ui-monospace,monospace;overflow-wrap:anywhere;max-width:100%;color:#75e2ca}
.ip-route small{font-size:12px}
.ip-time{background:#081922;padding:12px 16px 0}
.ip-time svg{display:block;width:100%;height:54px;margin:6px 0}
.ip-label,.ip-verdict{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 12px;
  font-size:13px;color:#b6cfde}
.ip-label b{font-weight:620;color:#e9f7fc}
.ip-split{grid-template-columns:repeat(3,minmax(0,1fr));font-size:12px;border-top:1px solid #274151;
  color:#adc6d6;padding:10px 0;margin-top:12px;gap:4px}
.ip-split b{font:600 14px/1.4 ui-monospace,monospace;display:block;color:#d0e6ee}
.ip-split span+span{border-left:1px solid #325362}
.ip-verdict{justify-content:flex-start;padding:10px 16px;color:#c7e1e1;background:#102b31}
.ip-verdict b{color:#75e2ca;font-size:14px}
.ip-route .ip-bad,.ip-bad.ip-verdict{background:#322923}
.ip-bad b{color:#ffba82}
@media(max-width:530px){
  .ip-route>div{font-size:12px;padding:8px 1px;gap:3px}
  .ip-route>div+div::before{font-size:13px;width:15px;height:15px;line-height:14px}
  .ip-route small{font-size:10px}
  .ip-route b{font-size:15px}
  .ip-label,.ip-verdict{font-size:12px}
  .ip-time{padding:10px 10px 0}
  .ip-time svg{height:44px}
  .ip-split{font-size:11px;margin-top:8px}
  .ip-split b{font-size:12px}
  .ip-verdict{padding:9px}
}
`;

export function ipcHTML(trace,index=trace.run.mismatches[0]??trace.run.rows.length-1){
  const r=trace.run.rows[index],s=ipcSummary(trace),times=s.round_trip_ns;
  const count=s.packets.toLocaleString("en-US");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>QNX message trace · ${s.pass?"PASS":"FAIL"}</title>
<style>
:root{color-scheme:dark;font:16px/1.45 system-ui,sans-serif;background:#0d1b25;color:#effafa}
body{max-width:870px;margin:4vh auto;padding:0 14px;font-variant-numeric:tabular-nums}
header{display:flex;justify-content:space-between;flex-wrap:wrap;gap:10px;color:#8ce9d5;font-weight:600}
h1{font-size:clamp(22px,4vw,33px);line-height:1.2;margin:24px 0 8px}h2{font-size:18px;margin:22px 0 8px}
p{margin:5px 0 12px;color:#c4d8df}.ip-case{border-radius:9px;overflow:hidden;border:1px solid #3a5464}
dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:7px 14px;font-size:13px}
dd{font-family:monospace;margin:0;overflow-wrap:anywhere;color:#bddae5}small{color:#bad0da}
@media(max-width:660px){dl{display:block}dd{margin-bottom:10px}}
@media print{body{margin:0}*{print-color-adjust:exact}}
${ipcStyles}</style></head>
<body><header>ECG Replay Lab<span>QNX 8.0 · Message trace</span></header><main>
<h1>${s.pass?"PASS":"FAIL"} · ${s.display_mismatches} display errors in ${count} messages</h1>
<p>Packet ${id(r.seq)} · Arrival ${index+1} of ${count} · Channel ${s.channel} · Connection ${s.connection}</p>
<div class="ip-case">${ipcDetail(trace,index)}</div>
<h2>Round trips in this run</h2>
<p>Median ${micro(times.p50)} · 95th percentile ${micro(times.p95)} · Maximum ${micro(times.max)}</p>
<p>The client timed each synchronous send with the monotonic clock. The receiver recorded times after receipt and before reply. These intervals include application and scheduling time. The replayed packet age of ${r.age} µs belongs to the input clock.</p>
<h2>Recording checks · SHA-256</h2>
<dl>${Object.entries({"Packet input":s.input_sha256,"Display output":s.display_sha256,Log:s.log_sha256,
  "Reported program":s.program_sha256,...s.sources}).map(([k,v])=>"<dt>"+k+"</dt><dd>"+v+"</dd>").join("")}</dl>
<small>The independent replay checks display decisions. System identity and binary hashes are supplied by the runner. This report makes no hardware timing guarantee.</small>
</main></body></html>\n`;
}

export function ipcFiles(trace,example){
  const t=trace.record,report=ipcSummary(trace);
  const readme=[
    "ECG Replay Lab  /  QNX receiver trace","",
    "This saved two-process run used QNX 8.0 x86-64. The client sent",
    "packet metadata. The receiver replied with the packet it read and",
    "the display selected by its callback. Each reply is checked before",
    "the client sends the next message.","",
    "Open trace.html for one exchange and trace.perfetto.json in a",
    "compatible trace viewer for both process lanes. The timestamps",
    "bound user-space calls on this guest. They are separate from the",
    "replayed CSV clock. No waveform values are included.","",
    "1. Cross-compile the selected example on a configured QNX SDP host.",
    "    qcc -Vgcc_ntox86_64 -std=c11 -O2 receiver_ipc.c -o probe",
    "   Copy probe to your QNX guest and run it to see the raw log.",
    "   arrivals.h contains a frozen input. Editing packets.csv alone",
    "   does not alter that C array.","",
    "2. For a fresh receipt from ECG Replay Lab, replace KIT with this",
    "   folder and lab with your QNX guest SSH alias.",
    "    python tools/trace_receiver.py --input KIT/packets.csv --receiver KIT/receiver.h --qnx-ssh lab --out run",
    "   The runner returns "+(report.pass?"0":"1")+" for this build. A fresh process changes",
    "   PIDs and timings. Compare the resulting display.csv with this one.","",
    "3. Recheck this saved record on your own host without a guest.",
    "    node tools/check_receiver_ipc.mjs --input KIT/trace.json",
    "   Never compile headers you do not trust.",
    "   https://github.com/jeerun/ECG-Replay-Lab",""
  ].join("\n");
  return {"START HERE.txt":readme,LICENSE:example.license,"receiver_ipc.c":example.probe,
    "delivery.c":example.guard,"receiver.h":example.candidate,"arrivals.h":ipcHeader(trace.run.rows,trace.run.budget),
    "packets.csv":trace.input,"display.csv":trace.csv,"trace.json":JSON.stringify(t)+"\n",
    "trace.perfetto.json":ipcPerfetto(trace),"summary.json":JSON.stringify(report,null,2)+"\n",
    "trace.html":ipcHTML(trace,example.focus)};
}
