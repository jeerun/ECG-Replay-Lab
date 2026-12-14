// Each optical publication covers 21 display ticks. The record, the independent
// host lookup, the C browser build and the second QNX run must agree on every tick.
import {requireEvidence as check,sameKeys} from "./native-pair.js";
import {sha256} from "./organ-data.js";
import {clockOK,pidOK} from "./organ-guest.js";
import {MATCH,PREROLL,step,opticalStep,opticalAt,linkHash} from "./signal-link-data.js";

export const trialFile="qnx-wrist-trial.json",patchFile="qnx-wrist-patch.json";
export const patchHash="09f33aa32a036a51313bb823180f4493faa1f006dac85e1b8c3f1805a2b776e2";
export const beforeGuard="if (tag == captured_id) result |= LINKED;";
export const afterGuard="if (captured_ok == 1 && tag == captured_id) result |= LINKED;";
export const trialHash="2c376671e11c2934806e62af12e977590802f5dc94ed766d4c018261e554843a";
export const sourceHash="5cfefc3a32e2e3c19dc9c5beca3c8542f8045143e46b0393dff9288f6daf81ad";
export const trialModes=["faults","clean"];
export const rules=["packet","latest","sample","linked"];
export const warm=16;
export const period=opticalStep/step;
const bad="Could not verify the wrist test against the QNX recordings.";

// Only these bundled, import-free bytes may execute. Rebuild from the standalone
// wrist_tick function in native/wrist_trial.c with tools/build_wrist_wasm.py.
export const wasm="AGFzbQEAAAABCgFgBX9/f39/AX8DAgEABAUBcAEBAQUDAQARBgkBfwFBgIDAAAsHFwIGbWVtb3J5AgAKd3Jpc3RfdGljawAACpABAY0BAQF/AkACQCAARQ0AQQAgBDYChIDAgABBACADNgKAgMCAACAEIQAMAQtBACgChIDAgAAhAAtBACEFAkAgAEEATg0AQRAPCwJAIAFFDQBBA0EBIARBAUYbQQEgAiADRhsiBEEEciIDIARBACgCgIDAgAAgAkYiBRtBCHIgAyAAQQFGGyAEIAUbIQULIAUL";

export function wristSource(proof,source){
  const start=proof.code.indexOf("#if defined(__QNXNTO__)");
  const end=proof.code.indexOf("static void dump(");
  check(start>0&&end>start&&source.split('#include "signal_monitor.h"').length===2&&
    source.split('#include "wrist_expect.h"').length===2,bad);
  const expected=trialModes.map(mode=>{
    const rows=proof.runs[mode].rows;
    check(rows.length===2100,bad);
    const codes=rows.filter((_,i)=>i%period===0).map(r=>r.results[4]).join("");
    check(/^[01248]{100}$/.test(codes)&&rows.every((r,i)=>r.results[4]===Number(codes[Math.floor(i/period)])),bad);
    return '    "'+codes+'"';
  });
  const header="/* Optical verdicts from the two original QNX runs, faults then clean.\n"+
    " * Reference SHA-256 "+linkHash+" */\n"+
    "static const char oracle[2][101] = {\n"+expected.join(",\n")+"\n};";
  return source.replace('#include "signal_monitor.h"',()=>proof.code.slice(start,end).trimEnd())
    .replace('#include "wrist_expect.h"',()=>header);
}

const codeFor=row=>row.results[1]===PREROLL?-1:Number(row.results[1]===MATCH);

// A stateless index lookup is independent of the C implementation's latch.
// These inputs never include the monitor's expected optical decision.
export function referenceVote(rows,index){
  const now=rows[index],captured=rows[index-index%period];
  if(captured.results[1]===PREROLL)return warm;
  if(now.masks[6])return 0;
  const latest=now.o.wristId===now.seen[4]?.seq&&now.results[1]===MATCH;
  const bound=now.o.wristId===captured.seen[4]?.seq;
  return 1+(latest?2:0)+(bound?4:0)+(bound&&captured.results[1]===MATCH?8:0);
}

function runtime(){
  if(typeof WebAssembly==="undefined")return null;
  const bytes=Uint8Array.from(atob(wasm),c=>c.charCodeAt(0));
  let module;
  // A locked-down browser may forbid compilation. The saved verdicts and the
  // independent lookup are still checked. Never present this path as a C run.
  try{module=new WebAssembly.Module(bytes);}
  catch(err){
    if(err.name==="CompileError"||err.name==="SecurityError")return null;
    throw err;
  }
  check(WebAssembly.Module.imports(module).length===0,bad);
  const {wrist_tick}=new WebAssembly.Instance(module).exports;
  check(typeof wrist_tick==="function",bad);
  return wrist_tick;
}

function counter(rule){
  return {rule,shown:0,hidden:0,first:null};
}
function add(c,actual,expected,mode,row){
  if(actual===expected)return;
  const type=actual?"shown":"hidden";
  ++c[type];
  c.first??={mode,ms:row.ms,type,line:row.line};
}

export function runWristTrial(proof){
  const tick=runtime(),summaries=rules.map(counter),runs={};
  let scored=0,waiting=0;
  for(const mode of trialModes){
    const {rows}=proof.runs[mode];
    const counts=rules.map(counter),votes=new Uint8Array(rows.length);
    let warming=0;
    for(const [i,r] of rows.entries()){
      const direct=referenceVote(rows,i);
      const value=tick?tick(+(i%period===0),+!r.masks[6],r.o.wristId,r.seen[4]?.seq??-1,codeFor(r)):direct;
      check(value===direct&&r.ms===step*i&&
        (value===warm)===(r.results[4]===PREROLL)&&
        Boolean(value&8)===(r.results[4]===MATCH),bad);
      votes[i]=value;
      if(value===warm){++warming;continue;}
      ++scored;
      for(let k=0;k<rules.length;k++){
        const release=Boolean(value&(1<<k));
        add(counts[k],release,r.results[4]===MATCH,mode,r);
        add(summaries[k],release,r.results[4]===MATCH,mode,r);
      }
    }
    waiting+=warming;
    runs[mode]={counts,votes,warming};
  }
  return {engine:tick?"wasm":"lookup",runs,summaries,waiting,scored};
}

function logLines(mode,run){
  const {votes,warming,counts}=run;
  return [
    "TRIAL 1 "+mode+" "+votes.length+" "+warming,
    "VOTES "+Array.from(votes,n=>String.fromCharCode(65+n)).join(""),
    ...counts.map(r=>"RULE "+r.rule+" "+r.shown+" "+r.hidden)
  ];
}

export function checkTrialLog(stdout,trial,elf,comparison=null){
  check(typeof stdout==="string"&&stdout.length<=7000&&/^[a-f0-9]{64}$/.test(elf),bad);
  const lines=stdout.split("\n");
  check(lines.shift()==="SYSTEM QNX 8.0.0 x86pc"&&lines.shift()==="ELF "+elf,bad);
  return checkRuns(lines,trial,comparison,false);
}

function checkRuns(lines,trial,comparison,host){
  const headers={};
  let last=0n,server=null;
  const actors=new Set();
  for(const mode of trialModes){
    if(host){
      check(lines.shift()==="HOST 1 "+mode,bad);
      for(const expected of logLines(mode,trial.runs[mode]))check(lines.shift()===expected,bad);
      continue;
    }
    const parts=(lines.shift()??"").split(" ");
    const [name,v,profile,pid,bus,ch,band,och,frames,samples,start]=parts;
    check(parts.length===11&&name==="LINKS"&&v==="1"&&profile===mode&&
      [pid,bus,band].every(pidOK)&&[ch,och].every(s=>s==="0"||pidOK(s))&&ch!==och&&
      frames==="2100"&&samples==="100"&&clockOK(start)&&BigInt(start)>last,bad);
    check(server===null||pid===server,bad);
    server=pid;last=BigInt(start);
    actors.add(pid);actors.add(bus);actors.add(band);
    headers[mode]={server:pid,bus,band,start};
    const run=trial.runs[mode],log=logLines(mode,run);
    if(comparison===null){
      for(const expected of log)check(lines.shift()===expected,bad);
    }else{
      // The intentionally incomplete guard has the same acceptance function
      // as the sample-only policy. Both binaries run with the "linked" argument.
      const c=run.counts[comparison];
      check(lines.shift()===log[0]&&lines.shift()==="RULE linked "+c.shown+" "+c.hidden,bad);
    }
  }
  check((host||actors.size===5)&&lines.length===2&&lines[0]==="END"&&lines[1]==="",bad);
  return headers;
}

export async function verifyTrial(text,proof,{digest=sha256,bundled=true}={}){
  check(typeof text==="string"&&text.length<=32000,bad);
  const raw=text.replaceAll("\r\n","\n"),hash=await digest(raw);
  check(!bundled||hash===trialHash,bad);
  const d=JSON.parse(raw);
  check(sameKeys(d,{schema:0,reference_sha256:0,source:0,source_sha256:0,program_sha256:0,
    elf_sha256:0,stdout:0,stdout_sha256:0})&&d.schema==="ecg-wrist-trial/v1"&&
    d.reference_sha256===linkHash&&d.source_sha256===sourceHash&&typeof d.source==="string"&&
    await digest(d.source)===sourceHash&&typeof d.stdout==="string"&&typeof d.elf_sha256==="string"&&
    await digest(d.stdout)===d.stdout_sha256,bad);
  const code=wristSource(proof,d.source);
  check(await digest(code)===d.program_sha256,bad);
  const trial=runWristTrial(proof);
  const headers=checkTrialLog(d.stdout,trial,d.elf_sha256);
  return {...trial,raw,hash,code,headers,stdout:d.stdout,elf:d.elf_sha256,program:d.program_sha256};
}

export function verdictAt(proof,trial,mode,ms,rule){
  const k=rules.indexOf(rule);
  check(k>=0&&trialModes.includes(mode)&&Number.isInteger(ms)&&ms>=0&&ms<8400&&ms%step===0,bad);
  const {rows}=proof.runs[mode],i=ms/step;
  const current=rows[i],sample=rows[opticalAt(ms)/step];
  const vote=trial.runs[mode].votes[i];
  const waiting=vote===warm,actual=Boolean(vote&(1<<k)),expected=current.results[4]===MATCH;
  return {current,sample,waiting,actual,expected,mismatch:actual!==expected};
}

export function trialReport(trial,rule){
  const k=rules.indexOf(rule);
  check(k>=0,bad);
  const tests=trialModes.map(mode=>{
    const r=trial.runs[mode];
    return {mode,ticks:r.votes.length,warming:r.warming,...r.counts[k]};
  });
  const total=trial.summaries[k];
  return {schema:"ecg-wrist-result/v1",trial_sha256:trial.hash,program_sha256:trial.program,
    reference_sha256:linkHash,scored:trial.scored,waiting:trial.waiting,...total,pass:!total.first,tests};
}

export function trialJUnit(r){
  const name="wrist."+r.rule;
  const cases=r.tests.map(test=>{
    const {first}=test;
    const msg=first?'<failure message="'+test.shown+' invalid ticks shown, '+test.hidden+
      ' valid ticks hidden">First mismatch at '+first.ms+' ms, QNX stdout L'+first.line+'.</failure>':"";
    return '  <testcase classname="'+name+'" name="'+test.mode+'">'+msg+'</testcase>';
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="'+name+'" tests="2" failures="'+
    r.tests.filter(test=>test.first).length+'" errors="0">\n'+cases.join("\n")+'\n</testsuite>\n';
}

export function trialLink(rule,mode,ms){
  check((rules.includes(rule)||rule==="candidate")&&trialModes.includes(mode)&&Number.isInteger(ms)&&ms>=0&&ms<8400&&ms%step===0,bad);
  return new URLSearchParams({view:"simulation",camera:"wrist",channel:"oxygen",mode,ms,panel:"trial",rule});
}

// A CI report opens on the first mismatch. A passing result replays the
// original bad tag, so the rejection remains visible after a fix.
export function pinTrial(page,report,candidate=null){
  const slot='data-offline-start=""';
  check(report.trial_sha256===trialHash&&page.split(slot).length===2&&
    page.includes('<meta name="signal-links-record" content="'+linkHash+'">')&&
    page.includes('<meta name="wrist-trial-record" content="'+trialHash+'">')&&
    page.includes('<meta name="wrist-patch-record" content="'+patchHash+'">')&&
    page.includes('<script id="links-import" type="application/octet-stream" data-digest=""></script>'),
    "Build the offline viewer with the bundled wrist recordings.");
  const {mode,ms}=report.first??{mode:"faults",ms:6720};
  const params=trialLink(report.rule,mode,ms);
  check((report.rule==="candidate")===Boolean(candidate),bad);
  if(candidate){
    check(report.candidate_sha256===candidate.hash,bad);
    page=embedCandidate(page,candidate);
  }
  return page.replace(slot,'data-offline-start="'+encodeURIComponent(params.toString())+'"');
}

export function withoutSourceCheck(code){
  check(code.split(afterGuard).length===2&&!code.includes(beforeGuard),bad);
  return code.replace(afterGuard,beforeGuard);
}

// A separate pair of QNX executables tests whether changing the actual C
// predicate produces the same failures as the sample-only policy.
export async function verifyPatch(raw,trial,{digest=sha256,bundled=true}={}){
  check(typeof raw==="string"&&raw.length<=12000,bad);
  const text=raw.replaceAll("\r\n","\n"),hash=await digest(text);
  check(!bundled||hash===patchHash,bad);
  const d=JSON.parse(text);
  check(sameKeys(d,{schema:0,reference_sha256:0,before:0,after:0})&&
    d.schema==="ecg-wrist-patch/v1"&&d.reference_sha256===trialHash,bad);
  const baseline=withoutSourceCheck(trial.code),sources={before:baseline,after:trial.code};
  const runs={};
  for(const side of ["before","after"]){
    const item=d[side],k=rules.indexOf(side==="before"?"sample":"linked");
    check(sameKeys(item,{program_sha256:0,elf_sha256:0,stdout:0,stdout_sha256:0,exit:0})&&
      typeof item.elf_sha256==="string"&&typeof item.stdout==="string"&&
      item.exit===Number(Boolean(trial.summaries[k].first))&&
      item.program_sha256===await digest(sources[side])&&
      item.stdout_sha256===await digest(item.stdout),bad);
    const headers=checkTrialLog(item.stdout,trial,item.elf_sha256,k);
    runs[side]={...item,headers};
  }
  check(runs.before.elf_sha256!==runs.after.elf_sha256&&
    runs.before.headers.clean.server!==runs.after.headers.faults.server&&
    BigInt(runs.before.headers.clean.start)<BigInt(runs.after.headers.faults.start),bad);
  return {text,hash,baseline,...runs};
}

// Check plain stdout from ./wrist with no arguments. The comparison consumes only
// the LINKED bit, never uploaded code. All built-in controls must stay unchanged.
export const maxCandidateBytes=7000;
const invalidCandidate="Open the complete output of ./wrist with no arguments. Keep all three controls unchanged.";
export async function checkCandidate(input,trial,proof,{digest=sha256}={}){
  check(typeof input==="string"&&input.length<=maxCandidateBytes,invalidCandidate);
  const raw=input.replace(/^\uFEFF/,"").replaceAll("\r\n","\n");
  const lines=raw.split("\n");
  const host=lines[0]==="HOST 1 faults",k=rules.indexOf("linked");
  const totals=counter("candidate"),runs={},tests=[];
  check(lines.length===16&&trial.hash===trialHash,invalidCandidate);
  for(const [idx,mode] of trialModes.entries()){
    const line=lines[7*idx+2];
    const ref=trial.runs[mode];
    const rows=proof.runs[mode].rows,votes=new Uint8Array(rows.length);
    const counts=ref.counts.slice(),score=counter("linked");
    counts[k]=score;
    check(line.startsWith("VOTES ")&&line.length===6+votes.length,invalidCandidate);
    for(const [i,row] of rows.entries()){
      const v=line.charCodeAt(6+i)-65,control=ref.votes[i];
      check(v===control||(control!==warm&&v===(control^8)),invalidCandidate);
      votes[i]=v;
      if(control===warm)continue;
      for(const c of [totals,score])add(c,Boolean(v&8),row.results[4]===MATCH,mode,row);
    }
    runs[mode]={votes,counts,warming:ref.warming};
    tests.push({mode,ticks:votes.length,warming:ref.warming,...score,rule:"candidate"});
  }
  try{checkRuns(lines,{runs},null,host);}
  catch{throw Error(invalidCandidate);}
  const hash=await digest(raw);
  const report={schema:"ecg-wrist-candidate/v1",reference_sha256:linkHash,trial_sha256:trial.hash,
    candidate_sha256:hash,format:host?"host":"qnx",scored:trial.scored,waiting:trial.waiting,
    ...totals,pass:!totals.first,tests};
  return {raw,hash,runs,report};
}

export function embedCandidate(template,candidate){
  const slot='<script id="wrist-import" type="application/octet-stream" data-digest=""></script>';
  check(template.split(slot).length===2&&/^[0-9a-f]{64}$/.test(candidate.hash)&&
    candidate.raw.length<=maxCandidateBytes,invalidCandidate);
  return template.replace(slot,'<script id="wrist-import" type="application/octet-stream" data-digest="'+
    candidate.hash+'">'+btoa(candidate.raw)+'</script>');
}
