// Compare decisions returned by two QNX processes. A local reply file can
// match a trace exactly but never acquires the bundled run's identity.
import {requireEvidence as check} from "./native-pair.js";
import {clockOK,pidOK} from "./organ-guest.js";
import {probes,omitSequence,sweeps,sweepRows} from "./organ-sensor-data.js";
import {verifyMonitor,sensorSample} from "./organ-sensor-tools.js";
import {frameCount} from "./organ-body-data.js";
import {sha256} from "./organ-data.js";
import {archive} from "./organ-order-kit.js";

export const alternateFile="qnx-sensors-no-sequence.json";
export const maxReplies=1048576;
const pin="6e5ff818ba19556d7639307e73ecd50dc321cacb902d411a3ff568a573590643";
const slotCount=probes.length;
const sequence=8;
const bad="Choose a complete monitor --record or --dump file for the selected stream.";

function reportFor(proof,mode){
  const run=proof.runs.find(item=>item.mode===mode);
  check(run,"Select the fault replay or the clean control.");
  return run.report;
}

export async function alternateMonitor(proof,raw,digest=sha256){
  const code=omitSequence(proof.code);
  return verifyMonitor(raw,code,pin,digest,mode=>{
    if(sweeps.includes(mode))return {rows:sweepRows(mode,~sequence),total:157500,wrong:mode==="sequence"?0:157500};
    const original=reportFor(proof,mode);
    const mask=original.mask.map(m=>m&~sequence);
    const rows=[];
    let wrong=0;
    for(let t=0;t<frameCount;t++){
      let row=String(t*4);
      for(let k=0;k<slotCount;k++){
        const m=mask[t*slotCount+k];
        row+=" "+m;if(m)wrong++;
      }
      rows.push(row+"\n");
    }
    return {rows:rows.join(""),total:mask.length,wrong,mask};
  });
}

export function monitorRecord(proof,mode){
  const index=proof.runs.findIndex(run=>run.mode===mode);
  check(index>=0,bad);
  return proof.doc.runs[index].header+"\n"+proof.runs[index].report.rows;
}

function compare(report,observed){
  let changed=0,cleared=0,added=0,wrong=0,first=null,firstCleared=null;
  const channels=probes.map(p=>({name:p.id,changed:0,first:null}));
  check(observed.length===report.mask.length,bad);
  for(let i=0;i<observed.length;i++){
    const prior=report.mask[i],now=observed[i];
    if(now)wrong++;
    if(prior===now)continue;
    const slot=i%slotCount,channel=channels[slot];
    const delta={ms:Math.floor(i/slotCount)*4,slot,prior,now};
    changed++;channel.changed++;
    first??=delta;channel.first??=delta;
    if(!now){cleared++;firstCleared??=delta;}
    if(!prior)added++;
  }
  return {first,firstCleared,changed,cleared,added,wrong,channels,observed,prior:report.wrong};
}

export function compareMonitors(proof,alternate,mode){
  return compare(reportFor(proof,mode),reportFor(alternate,mode).mask);
}

export function compareReplies(proof,mode,raw){
  const ref=reportFor(proof,mode);
  check(typeof raw==="string"&&raw.length>0&&raw.length<=maxReplies,bad);
  const rows=raw.replaceAll("\r\n","\n").split("\n");
  if(rows.at(-1)==="")rows.pop();
  const header=rows[0]?.startsWith("GUARD1 ");
  if(header){
    const fields=rows.shift().split(" ");
    const [,profile,server,client,ch,n,t0,t1]=fields;
    check(fields.length===8&&profile===mode&&pidOK(server)&&pidOK(client)&&server!==client&&
      (ch==="0"||pidOK(ch))&&n===String(frameCount)&&clockOK(t0)&&clockOK(t1)&&BigInt(t1)>BigInt(t0),bad);
  }
  check(rows.length===frameCount,bad);
  const observed=new Uint8Array(ref.total);
  for(let i=0;i<rows.length;i++){
    const fields=rows[i].split(" ");
    check(fields.length===slotCount+1&&fields[0]===String(i*4),bad);
    for(let k=0;k<slotCount;k++){
      const s=fields[k+1],m=Number(s);
      // The monitor uses bit 0 for an absent packet. All other checks
      // require a present packet, so a missing packet can only have mask 1.
      check(Number.isInteger(m)&&String(m)===s&&m>=0&&m<=62&&(m===1||m%2===0),bad);
      observed[i*slotCount+k]=m;
    }
  }
  return {...compare(ref,observed),format:header?"record":"dump",local:true};
}

export function monitorJUnit(result){
  const failures=result.channels.filter(c=>c.changed).length;
  const tests=result.channels.map(({name,changed,first})=>{
    const message=first?`<failure message="${changed} changed replies, first at ${first.ms} ms">Expected ${first.prior}, got ${first.now}</failure>`:"";
    return `  <testcase classname="monitor" name="${name}">${message}</testcase>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="QNX monitor reply comparison" tests="${tests.length}" failures="${failures}" errors="0">
${tests.join("\n")}
</testsuite>
`;
}

export async function monitorKit(tables,proof,alternate,sample,digest=sha256){
  const {ms,mode}=sample;
  const control=mode==="clean"?" --clean":"";
  const files={
    "monitor.c":proof.code,"without-sequence.c":alternate.code,
    "reference.json":proof.text,"without-sequence.json":alternate.text,
    "sample.json":sensorSample(tables,sample,proof),
    "reference.txt":monitorRecord(proof,mode),"without-sequence.txt":monitorRecord(alternate,mode),
    "difference.xml":monitorJUnit(compareMonitors(proof,alternate,mode))
  };
  files["README.txt"]=`ECG Replay Lab   /   QNX monitor comparison
${mode==="clean"?"Clean control":"Fault injection"} at ${ms} ms. These are synthetic software fixtures.
The producer sends 26,250 six-channel bundles in each recorded run.
Both monitors verify the sender and model timestamp. The second build
omits one comparison in inspect(). All producer code is identical.

On a host with QNX SDP 8, cross-compile both programs
  qcc -Vgcc_ntox86_64 -std=c11 -O2 monitor.c -o monitor
  qcc -Vgcc_ntox86_64 -std=c11 -O2 without-sequence.c -o candidate

Copy the two executables to your QNX 8 x86-64 target and run there
  ./monitor${control} --record > current.txt
  ./candidate${control} --record > candidate.txt

For a portable host-only check without IPC
  cc -std=c11 -O2 monitor.c -o host
  ./host${control} --dump > current.txt

Use Compare rerun in the IPC view with current.txt or candidate.txt.
Or run this command from the project checkout with Node.js 22+
  node tools/check_wrist.mjs --mode ${mode} --replies current.txt --junit check.xml

The comparison grades agreement with all recorded monitor decisions.
Exit 0 means all masks match, 1 means at least one differs and 2 means
invalid input. A match can include correctly detected injected faults.
The QNX header contains run-specific PIDs and timestamps. New values
are allowed. An imported file does not prove its origin.

The TXT files in this kit reproduce the two recorded --record outputs
from the pinned headers and verified rows. The header occupies line 1.
Line ${ms/4+2} corresponds to ${ms} ms. Each row gives model time followed by
six masks, ordered brain, aorta, left lung, right lung, wrist, ankle.
The failure bits are 1 missing, 2 channel, 4 source PID, 8 sequence,
16 source row and 32 payload. The JSON receipts include all eight runs
per build. difference.xml compares both monitors on the selected stream.
`;
  files.SHA256SUMS=(await Promise.all(Object.keys(files).sort().map(async k=>
    (await digest(files[k]))+"  "+k+"\n"))).join("");
  return archive(files);
}
