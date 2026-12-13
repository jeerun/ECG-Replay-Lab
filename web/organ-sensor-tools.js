import {requireEvidence as check,sameKeys} from "./native-pair.js";
import {clockOK,pidOK} from "./organ-guest.js";
import {sha256,sources} from "./organ-data.js";
import {archive} from "./organ-order-kit.js";
import {audit,reference,observe,inspectPacket,reasonLabels,human,full,probes,sensorCode,packetLine,sweepRows,sweeps,mutatePacket} from "./organ-sensor-data.js";

const pinned="3b9e95c4eb91180f1547819bcf347dfdd9f25b39ac7980d077419cb22a4070a2";
const invalid="Could not verify the QNX sensor experiment. Reload the original files.";
export async function sensorProof(tables,raw,source,digest=sha256){
  check(typeof raw==="string"&&raw.length<4096&&typeof source==="string"&&source.length<18000,invalid);
  for(const entry of Object.values(tables)){
    // On these pinned waveforms a one-bit payload change never crosses a rounding boundary.
    check(entry.values.every(q=>human(q)===human(mutatePacket({q},5).q)),invalid);
  }
  return verifyMonitor(raw,sensorCode(source,tables),pinned,digest,mode=>
    sweeps.includes(mode)?{rows:sweepRows(mode),total:157500,wrong:157500}:audit(tables,mode));
}

export async function verifyMonitor(raw,code,pin,digest,referenceFor){
  check(typeof raw==="string"&&raw.length<4096,invalid);
  const text=raw.replaceAll("\r\n","\n");
  check(await digest(text)===pin,invalid);
  const doc=JSON.parse(text);
  check(sameKeys(doc,{schema:0,system:0,source_sha256:0,executable_sha256:0,runs:0,stdout_sha256:0})&&
    doc.schema==="ecg-sensor-guard/v2"&&doc.system==="QNX 8.0.0 x86pc"&&
    doc.source_sha256===await digest(code)&&/^[a-f0-9]{64}$/.test(doc.executable_sha256)&&
    Array.isArray(doc.runs)&&doc.runs.length===8,invalid);
  const pids=new Set(),runs=[];
  let output="SYSTEM "+doc.system+"\nELF "+doc.executable_sha256+"\n",last=0n;
  for(const mode of ["faults","clean",...sweeps]){
    const r=doc.runs[runs.length];
    check(sameKeys(r,{header:0,rows_sha256:0})&&typeof r.header==="string",invalid);
    const fields=r.header.split(" "),[tag,name,server,client,ch,count,t0,t1]=fields;
    check(fields.length===8&&tag==="GUARD1"&&name===mode&&pidOK(server)&&pidOK(client)&&
      (ch==="0"||pidOK(ch))&&count==="26250"&&clockOK(t0)&&clockOK(t1)&&BigInt(t0)>last&&BigInt(t1)>BigInt(t0)&&
      BigInt(t1)-BigInt(t0)<20000000000n,invalid);
    pids.add(server);pids.add(client);last=BigInt(t1);
    const report=referenceFor(mode);
    check(r.rows_sha256===await digest(report.rows),invalid);
    output+=r.header+"\n"+report.rows;
    runs.push({server,client,channel:ch,messages:Number(count),elapsed:Number(last-BigInt(t0))/1e6,mode,report});
  }
  check(pids.size===16&&await digest(output)===doc.stdout_sha256&&runs[1].report.wrong===0,invalid);
  return {text,doc,code,runs:runs.slice(0,2),sweeps:runs.slice(2)};
}

export function sampleDetails(tables,mode,ms,k){
  const r=reference(tables,ms,k),s=observe(tables,ms,mode,k,r),mask=inspectPacket(r,s);
  function describe(p){
    if(!p)return null;
    const probe=probes[p.slot],resp=probe.group==="lung";
    const recording=resp?sources.breath:sources.pulse;
    const key=resp?probe.id:probe.group==="high"&&p.pid===tables.low.pid?"low":probe.group;
    const table=tables[key],match=table.pid===p.pid&&table.values[p.row]===p.q;
    const sourcePath=resp?"cases[preset=obstructed].samples["+p.row+"]."+probe.field:
      key+".beats[7].samples["+p.row+"]."+probe.field;
    return {channel:probe.id,source_pid:p.pid,sequence:p.seq,row:p.row,value:full(p.q),display:human(p.q),
      matches_recorded_sample:match,source_file:match?recording.file:null,
      source_sha256:match?recording.sha256:null,source_path:match?sourcePath:null};
  }
  return {slot:probes[k].id,mask,reasons:reasonLabels(mask),expected:describe(r),observed:describe(s)};
}

export function sensorSample(tables,state,proof){
  const {ms,mode,slot}=state,local=typeof mode!=="string";
  const panels=probes.map((_,k)=>sampleDetails(tables,mode,ms,k));
  const line=packetLine(ms,probes.map((_,k)=>observe(tables,ms,mode,k)));
  return JSON.stringify({schema:"ecg-sensor-sample/v1",model_ms:ms,selected:probes[slot].id,
    mode:local?"local":mode,reference:proof.doc.source_sha256,
    qnx_rows_sha256:local?null:proof.doc.runs[mode==="faults"?0:1].rows_sha256,
    packet_line:line,panels},null,2)+"\n";
}

export function sensorJUnit(report){
  const failed=report.counts.filter(Boolean).length;
  const tests=probes.map(({id},k)=>{
    const count=report.counts[k];
    let failure="";
    if(count){
      const ms=report.events.find(e=>e.slots&(1<<k)).start;
      const label=reasonLabels(report.mask[ms/4*6+k]).join(", ");
      failure='<failure message="'+count+' mismatches, first at '+ms+' ms">'+label+"</failure>";
    }
    return '  <testcase classname="sensor" name="'+id+'">'+failure+"</testcase>";
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="Sensor integrity" tests="6" failures="'+
    failed+'" errors="0">\n'+tests.join("\n")+"\n</testsuite>\n";
}

export async function sensorKit(tables,state,proof,digest=sha256){
  const [faults,clean]=proof.runs.map(run=>run.report);
  const files={"README.txt":`ECG Replay Lab   /   Sensor integrity

The fixture is synthetic. The wrist and ankle are software loopbacks.
No hardware or patient data is involved. No network service is needed.

Build the single-file monitor in this folder
  cc -std=c11 -O2 sensor_guard.c -o guard
  ./guard                 # returns 1 for the seven deliberate faults
  ./guard --clean         # returns 0 for the control
  ./guard --dump > check.txt
  ./guard --packets > packets.txt

Compare check.txt to faults.txt as text. For the control, use --clean
with --dump or --packets. To run the target version, build with
  qcc -Vgcc_ntox86_64 -std=c11 -O2 sensor_guard.c -o guard
and run the resulting program on QNX 8 x86-64. The target uses a
separate producer, MsgSend, MsgReceive and MsgReply for every display
tick. The portable version calls the same monitor in one process.

Try a change in make_frame(), rebuild and import your packets.txt
in Sensor lab. From the source checkout the same test is available as
  node tools/check_sensors.mjs --observed packets.txt --junit check.xml
Exit 0 means clean, 1 means a mismatch, 2 means invalid input.
Imported packets are local observations. The receipt covers only the
two bundled streams and six mutation sweeps. Sample positions use zero-based row numbers.

Each line contains a time in ms and six packets separated by spaces.
Order is cerebral, aortic, left lung, right lung, left wrist, right ankle.
Packets use route:sourcePID:sequence:sourceRow:value or - if missing.
The route is 0..5. Source PID identifies the original recording.
Value is a non-negative integer scaled by 10^8. The two loopbacks
use the recorded aortic waveform delayed by 48 and 112 ms.
Publication steps are 4, 4, 20, 20, 12 and 28 ms respectively.
The first line is 0 ms, the final line 104996 ms. All lines end in LF.
Output masks replace packets with the sum of these flags
  1 absent   2 route   4 source PID   8 sequence   16 row   32 payload

Expected fault run  ${faults.wrong} of ${faults.total} channel checks fail.
${faults.hidden} of the failed checks still show the correct rounded number.
Expected control    ${clean.wrong} failures.
The JUnit files grade channel integrity. The fault fixture deliberately
fails all six test cases. The receipt hashes cover the complete output
of the eight recorded runs, including headers and LF-terminated rows.

Run one additional single-field sweep with
  ./guard --mutate pid --dump > check.txt
The fields are loss, channel, pid, sequence, row and payload.
Each sweep changes exactly one field per packet or drops it entirely.
`,
    "sensor_guard.c":proof.code,"qnx-sensors.json":proof.text,"sample.json":sensorSample(tables,state,proof),
    "faults.txt":faults.rows,"clean.txt":clean.rows,"faults.xml":sensorJUnit(faults),"clean.xml":sensorJUnit(clean)};
  const sums=await Promise.all(Object.entries(files).map(async ([name,body])=>await digest(body)+"  "+name));
  files.SHA256SUMS=sums.join("\n")+"\n";
  return archive(files);
}
