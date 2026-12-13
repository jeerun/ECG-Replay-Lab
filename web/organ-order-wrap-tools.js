import {requireEvidence as check} from "./native-pair.js";
import {sha256} from "./organ-data.js";
import {archive} from "./organ-order-kit.js";
import {byteOK,rollover,rolloverRules,inspectRollover,pairCheck,readCounterDump,counterDump} from "./organ-order-wrap.js";
import {counterSource,counterSummary,counterCase,counterPair} from "./organ-order-wrap-c.js";

export const defaultProbes={plain:[255,0],changed:[0,255],next:[255,1],inclusive:[0,128],half:[255,0]};
export function counterSelection(r){
  const {rule:guard,expression,firstPair}=r;
  const [from,to]=defaultProbes[guard]??[firstPair?.current??255,firstPair?.incoming??0];
  return {guard,from,to,...(guard==="imported"?{candidate:counterDump(r)}:guard==="custom"?{candidate:expression}:{})};
}

export function selectedCounter(study,v,proof=null){
  const {guard,start,from,to,candidate}=v;
  check(study.capture>=0&&[start,from,to].every(byteOK)&&typeof guard==="string","Invalid counter selection.");
  if(guard==="imported")return readCounterDump([study],candidate);
  if(guard==="custom"){
    const r=rollover(study,candidate);
    check(r.rule==="custom"&&r.expression===candidate,"Invalid local condition.");
    return r;
  }
  check(Object.hasOwn(rolloverRules,guard)&&!Object.hasOwn(v,"candidate"),"Choose a built-in counter rule.");
  return proof?.proofs[study.capture][guard].result??rollover(study,rolloverRules[guard]);
}

export function counterJUnit(r){
  const rows=[];
  function test(kind,id,message){
    const name='classname="counter.run'+(r.study.capture+1)+'.'+kind+'" name="'+kind+" "+id+'"';
    rows.push('    <testcase '+name+(message?'><failure message="'+message+'"/></testcase>':'/>'));
  }
  for(const [i,m] of r.starts.entries()){
    const w=m.first;
    test("start",i,w?m.bad+" of 720 orders differ. First at order "+w.order+", reply "+w.step+".":"");
  }
  for(const [i,p] of r.pairs.entries()){
    const w=p.bad?pairCheck(r,i,p.witness):null;
    test("current",i,w?p.bad+" of 256 decisions differ. Incoming "+w.incoming+", delta "+w.delta+
      " ("+w.kind+"), expected "+(w.expected?"accept":"hold")+".":"");
  }
  const failures=r.starts.filter(m=>m.bad).length+r.pairs.filter(p=>p.bad).length;
  return '<?xml version="1.0" encoding="UTF-8"?>\n<testsuites tests="512" failures="'+failures+'">\n'+
    '  <testsuite name="ECG rollover | run '+(r.study.capture+1)+' | '+r.rule+'" tests="512" failures="'+failures+
    '" errors="0" skipped="0">\n'+rows.join("\n")+'\n  </testsuite>\n</testsuites>\n';
}

export const candidateSource=r=>counterSource(r.study,r.expression??r.table);

export async function counterReport(r,v,digest=sha256){
  const focus=inspectRollover(r,v.start,v.trial),pair=pairCheck(r,v.from,v.to);
  const scope=Object.hasOwn(rolloverRules,r.rule)?"bundled":r.rule;
  return JSON.stringify({schema:"ecg-counter-result/v1",capture_sha256:r.study.hash,
    run:r.study.capture+1,scope,guard:r.rule,expression:r.expression,pass:r.passed,
    source_sha256:await digest(candidateSource(r)),dump_sha256:await digest(counterDump(r)),
    adjacent:{orders:184320,failed:r.failed,screens:1105920,wrong:r.wrong,first:r.first,starts:r.starts.map(
      (m,start)=>({start,failed:m.bad,wrong:m.wrong,first:m.first}))},
    decisions:{pairs:65536,wrong:r.unsafe,by_kind:r.counts,first:r.firstPair,current:r.pairs},
    focus,probe:pair},null,2)+"\n";
}

function instructions(r,v){
  const a=pairCheck(r,v.from,v.to);
  const proof=Object.hasOwn(rolloverRules,r.rule)?
    "The selected guard has a recorded QNX C result. Match its capture,\nsource and dump hashes against qnx-rollover.json.":
    r.rule==="imported"?"counter.c encodes the imported decisions in a static lookup table.\nThe original implementation and its provenance are unknown.":
    "The custom expression was evaluated locally. Compile it independently\nbefore drawing conclusions about your own target.";
  return `ECG Replay Lab   /   8-bit revision guard
QNX 8.0.0 x86pc release orders, run ${r.study.capture+1}. Synthetic data.
${counterSummary(r)}
${proof}
The bundled QNX receipt covers only the five named examples.

Build and reproduce
  cc -std=c11 -Wall -Wextra -Werror -O2 counter.c -o counter
  ./counter --case ${v.start} ${v.trial}
  ./counter --pair ${v.from} ${v.to}
  ./counter
  ./counter --dump actual.txt

Use new filenames for exports. The sweep returns 0 for a full pass, 1 for
any difference and 2 on invalid arguments or I/O. The case and pair commands
only grade their selection. A successful dump returns 0 regardless of grade.
Compare actual.txt with trace.txt or open it in Rollover via Load trace.
The browser verifies every screen against the decision table before grading.
It reads data only. Change newer() to test your own pure guard.
For QNX x86-64, build with qcc -Vgcc_ntox86_64 -std=c11 counter.c -o counter
and run the executable on your target. C++17 is supported as well.

Expected selection
${counterCase(r,v.start,v.trial)}${counterPair(r,v.from,v.to)}
The probed pair is ${a.kind}. It is independent of the adjacent replay.
A starts visible. B is the next frame. The six calls are synthetic heart,
lung and brain panels for both revisions. Only complete frames can publish.
The 720 release orders are recorded. The 256 starting IDs are synthetic.
The pair sweep includes gaps. Delta is the unsigned 8-bit difference.
Advance for 1..127. Hold duplicates, 128 and older revisions. At 128,
direction is undefined. Re-establish the epoch if the bound is uncertain.
This application policy assumes bounded separation within one epoch.
See https://www.rfc-editor.org/rfc/rfc1982.html#section-3.2

fixed.c implements the reference policy. Compile it as above. Expect exit 0.
results.xml groups the 184,320 orders by start ID and all 65,536 decisions
by current ID. Each of the 512 JUnit cases fails on any difference in its row.
report.json gives exact counts and first witnesses. SHA256SUMS covers all
other entries. Verify the original files before editing.
`;
}

export async function counterKit(r,v,proof,digest=sha256){
  const report=await counterReport(r,v,digest),control=proof.proofs[r.study.capture].half;
  const row=Object.hasOwn(rolloverRules,r.rule)?proof.proofs[r.study.capture][r.rule].row:null;
  const fixed=candidateSource(control.result);
  check(await digest(fixed)===control.row.source_sha256,"Counter reference changed.");
  if(row){
    const info=JSON.parse(report);
    check(row.source_sha256===info.source_sha256&&row.dump_sha256===info.dump_sha256,"Counter result changed.");
  }
  const files={"README.txt":instructions(r,v),"counter.c":candidateSource(r),"fixed.c":fixed,
    "trace.txt":counterDump(r),"report.json":report,"results.xml":counterJUnit(r),
    "qnx-rollover.json":proof.text};
  const lines=await Promise.all(Object.entries(files).map(async ([file,s])=>await digest(s)+"  "+file));
  files.SHA256SUMS=lines.join("\n")+"\n";
  return archive(files);
}
