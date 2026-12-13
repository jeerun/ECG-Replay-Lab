// One publication per wrist sample, including the preceding clean wrist cycle.
// Other channels can still fail in that earlier interval (the lung swap).
import {sha256} from "./organ-data.js";
import {archive} from "./organ-order-kit.js";
import {sensorSample} from "./organ-sensor-tools.js";
import {requireEvidence as check} from "./native-pair.js";
import {probes,faultBook,reference,observe,inspectPacket} from "./organ-sensor-data.js";
import {unitFixture,leastChecks,strict,policyCases,unitJUnit} from "./organ-sensor-policy.js";

export const wristFault=faultBook.find(item=>item.id==="cycle");
export const {start:breakAt,slot:wristSlot,end:until}=wristFault;
export const period=until-breakAt,from=breakAt-period,step=probes[wristSlot].step;
export const count=(until-from)/step;
export const wristTime=ms=>Number.isInteger(ms)&&ms>=from&&ms<until&&ms%step===0;
export const wristFile="qnx-wrist.json";

export const repairs=[
  {bit:2,id:"channel",label:"Channel"},
  {bit:4,id:"pid",label:"Source PID"},
  {bit:16,id:"row",label:"Row"}
];

export function parseGuard(name){
  if(name==="strict")return strict;
  const [root,...extra]=name.split("+");
  check(root==="fitted"&&new Set(extra).size===extra.length,"Use fitted, fitted+channel+pid+row or strict.");
  return extra.reduce((bits,id)=>{
    const fix=repairs.find(r=>r.id===id);
    check(fix,"Only channel, pid and row can be added.");
    return bits|fix.bit;
  },40);
}

export function guardName(bits){
  check(wristVariants(40).includes(bits),"Invalid wrist guard.");
  return bits===strict?"strict":["fitted",...repairs.filter(r=>bits&r.bit).map(r=>r.id)].join("+");
}

export function wristVariants(fitted){
  check(fitted===40,"Unexpected fit for the wrist recording.");
  return Array.from({length:8},(_,n)=>repairs.reduce((bits,r,i)=>n&(1<<i)?bits|r.bit:bits,fitted));
}

export function wristFixtures(tables,report){
  const variants=wristVariants(leastChecks(report));
  const items=[];
  for(const mode of ["faults","clean"]){
    for(let ms=from;ms<until;ms+=step){
      // Both streams generate the very same C program in the first cycle.
      // Reuse its receipt only after checking the exact source again.
      if(mode==="clean"&&ms<breakAt)continue;
      for(const bits of variants)items.push({mode,...unitFixture(tables,{mode,ms,slot:wristSlot},bits)});
    }
  }
  return items;
}

const pin="8777f729827ee72a082563979dfd3db348d80721d8ed5ff22436999e602e7086";
const problem="The paired C runs do not match the wrist example.";
const isHash=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
export const system="QNX 8.0.0 x86pc";

export function wristSample(tables,proof,ms,mode){
  check(wristTime(ms)&&(mode==="clean"||mode==="faults"),"Choose a wrist publication in the two recorded beats.");
  const run=proof.runs[mode==="clean"?1:0];
  const packets=probes.map((p,i)=>{
    const expected=reference(tables,ms,i);
    const seen=observe(tables,ms,mode,i,expected);
    const mask=run.report.mask[ms/4*6+i];
    check(inspectPacket(expected,seen)===mask,problem);
    return {expected,seen,mask,bad:mask!==0};
  });
  const {expected,seen,mask}=packets[wristSlot];
  const lag=(expected.seq-seen.seq)*step;
  const prior=reference(tables,ms-lag,wristSlot);
  const delayed=mode==="faults"&&ms>=breakAt;
  check(mask===(delayed?8:0)&&lag===(delayed?period:0)&&inspectPacket(prior,seen)===0,problem);
  return {ms,mode,slot:wristSlot,packets,expected,seen,mask,lag,server:run.server,client:run.client};
}

// Regenerate the compiler input and both text transcripts. The hashes come
// from the recorded processes. Each executable has its own SHA-256, including
// on Windows where rebuilding the same source can produce a different PE.
export function transcripts(item,elf){
  const output=[item.one,item.normal,item.strict];
  const exit=output.map(s=>Number(s.includes("FAIL")));
  const host=output.map((s,i)=>s+"EXIT "+exit[i]+"\n").join("");
  const qnx="SYSTEM "+system+"\nELF "+elf+"\n"+host;
  return {exit,host,qnx};
}

export async function verifyWrist(tables,report,raw,digest=sha256){
  check(typeof raw==="string"&&raw.length<900000,problem);
  const text=raw.replaceAll("\r\n","\n");
  check(await digest(text)===pin,problem);
  const doc=JSON.parse(text);
  check(doc.schema==="ecg-wrist-pair/v1"&&doc.qnx===system&&doc.host==="Windows"&&
    Array.isArray(doc.runs)&&doc.runs.length===1680,problem);
  const jobs=wristFixtures(tables,report);
  check(jobs.length===doc.runs.length,problem);
  const programs=new Set();
  // Bound concurrent WebCrypto requests on phones.
  for(let first=0;first<jobs.length;first+=24){
    await Promise.all(jobs.slice(first,first+24).map(async(item,j)=>{
      const run=doc.runs[first+j];
      check(run.mode===item.mode&&run.ms===item.ms&&run.bits===item.bits&&run.slot===wristSlot&&
        isHash(run.exe_sha256)&&isHash(run.elf_sha256)&&!programs.has(run.source_sha256),problem);
      programs.add(run.source_sha256);
      const {exit,host,qnx}=transcripts(item,run.elf_sha256);
      const [source,h,q]=await Promise.all([digest(item.source),digest(host),digest(qnx)]);
      check(source===run.source_sha256&&h===run.host_stdout_sha256&&q===run.qnx_stdout_sha256&&
        Array.isArray(run.exit)&&run.exit.length===3&&exit.every((code,i)=>code===run.exit[i]),problem);
    }));
  }
  // Share a build between streams only for byte-identical source.
  for(let i=0;i<count/2*8;i++){
    const item=jobs[i];
    check(item.ms<breakAt&&item.source===unitFixture(tables,{...item,mode:"clean"},item.bits).source,problem);
  }
  return {text,runs:doc.runs,fitted:leastChecks(report)};
}

export function wristBuild(tables,sample,verified,bits){
  const {ms,mode}=sample;
  const shared=ms<breakAt;
  check(wristTime(ms)&&(mode==="clean"||mode==="faults")&&sample.slot===wristSlot,problem);
  const receipt=verified.runs.find(r=>r.ms===ms&&r.mode===(shared?"faults":mode)&&r.bits===bits);
  check(receipt&&receipt.slot===wristSlot,problem);
  const item=unitFixture(tables,sample,bits);
  const log=transcripts(item,receipt.elf_sha256);
  const tests=policyCases(tables,sample,bits);
  const missed=tests.filter(c=>!c.pass).map(c=>c.name);
  return {bits,receipt,log,source:item.source,tests,missed,shared};
}

export async function wristKit(tables,proof,sample,verified,choice=verified.fitted,digest=sha256){
  const selected=guardName(choice);
  const builds=[...new Set([verified.fitted,strict,choice])].map(bits=>wristBuild(tables,sample,verified,bits));
  const files={"sample.json":sensorSample(tables,sample,proof)};
  for(const [i,c] of builds.entries()){
    const name=["fitted","strict","candidate"][i];
    const {source,tests,log,receipt}=c;
    check(await digest(source)===receipt.source_sha256&&await digest(log.host)===receipt.host_stdout_sha256&&
      await digest(log.qnx)===receipt.qnx_stdout_sha256,problem);
    files[name+".c"]=source;
    files[name+".xml"]=unitJUnit(tests);
    files[name+"-windows.txt"]=log.host;
    files[name+"-qnx.txt"]=log.qnx;
  }
  files["builds.json"]=JSON.stringify({schema:"ecg-wrist-export/v1",host:"Windows",qnx:system,ms:sample.ms,
    mode:sample.mode,selected,shared_wrist_source:builds[0].shared,runs:builds.map(c=>c.receipt)},null,2)+"\n";
  files["README.txt"]=`ECG Replay Lab   /   Wrist replay at ${sample.ms} ms
Synthetic ${sample.mode==="clean"?"control":"fault-injection"} stream. Expected sequence ${sample.expected.seq}. Received ${sample.seen.seq}.
The wrist is a software loopback of the recorded aortic sample.
${builds[0].shared?"The two streams have identical wrist source at this time. They share a build.":"The two streams have different wrist packets at this time."}

Selected guard   ${selected}
Selected source  ${builds.length===3?"candidate":selected}.c
Replay from the checkout with Node.js 22 or later
  node tools/check_wrist.mjs --ms ${sample.ms} --mode ${sample.mode} --guard ${selected}

Build on a C11 host
  cc -std=c11 -O2 fitted.c -o fitted
  cc -std=c11 -O2 strict.c -o strict

Cross-compile for QNX 8 x86-64
  qcc -Vgcc_ntox86_64 -std=c11 -O2 fitted.c -o fitted-qnx
  qcc -Vgcc_ntox86_64 -std=c11 -O2 strict.c -o strict-qnx

Run each binary on its matching system. For example, on a Unix host
  ./fitted --case     # observed packet only, exit 0
  ./fitted            # three deliberate misses, exit 1
  ./fitted --strict   # override the three disabled checks, exit 0
  ./strict            # all eight cases pass, exit 0

Exit 0 means the guard agreed with the reference. Correctly rejecting
a stale packet counts as a pass. The six isolated mutations in the full
suite are separate from the recorded incident. Compare lines 15, 16 and
18 of the C files. The XML files are the corresponding JUnit reports.
If you edited one or two switches, compile candidate.c the same way.

sample.json includes the monitor reply and source location for all six
channels. builds.json binds each C file, Windows executable, QNX ELF and
captured output by SHA-256. The text logs reconstruct all three runs
from verified results with LF line endings and EXIT delimiters. The QNX
log includes the system and ELF digest. Your binary hash may differ.
`;
  files.SHA256SUMS=(await Promise.all(Object.keys(files).sort().map(async k=>
    (await digest(files[k]))+"  "+k+"\n"))).join("");
  return archive(files);
}
