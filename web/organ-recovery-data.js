// The model's 400 and 404 ms samples have a separate clock from QNX IPC.
// All durations below use differences of integer CLOCK_MONOTONIC timestamps.
import {sha256} from "./organ-data.js";
import {requireEvidence as check} from "./native-pair.js";
import {modelSources,maxProbeBytes,openProbe,probeLines,pidOK,clockOK} from "./organ-guest.js";

export const recoveryFile="qnx-recovery.json", maxRecoveryBytes=maxProbeBytes;
export const scenarios=["clean","exit","timeout"];
export const sourceHashes={
  "recovery_target.c":"bc06377033fed56a908a76bbf407ce13230c5bbb76001e868529f793a4f9005c",
  ...modelSources
};
const archiveHash="e653d3e246945fa615761a91a57433b2139f3b87dd4a78316333dc82fa636639";
const timeoutNs=40000000n;
export const elapsed=(later,earlier)=>Number(later-earlier)/1e6;

export async function verifyRecovery(raw,heart,bundled=true,digest=sha256){
  const {text,samples,records,elf}=await openProbe(raw,heart,bundled,digest,
    {kind:"recovery",archiveHash,sources:sourceHashes});
  const ids=new Set(),runs=[];
  let last=0n;
  function unique(value){
    check(pidOK(value) && !ids.has(value),"Missing or repeated QNX process ID.");
    ids.add(value);return Number(value);
  }
  for(const record of records){
    const lines=await probeLines(record,elf,15,digest);
    const header=/^RECOVERY1 qnx ([1-9]\d*) 145 8 40000000$/.exec(lines[2]);
    check(header,"Unexpected request protocol or timeout.");
    const caller=unique(header[1]),run={caller,record,cases:{}};
    let cursor=3;
    for(const scenario of scenarios){
      const calls=[];
      let worker;
      for(let seq=1;seq<=(scenario==="clean"?2:3);seq++){
        const line=lines[cursor++],parts=line.split(" ");
        const [tag,kind,step,ms,pid,...remaining]=parts;
        const failed=seq===2 && scenario!=="clean";
        const late=failed && scenario==="timeout",lost=failed && scenario==="exit";
        const time=seq===1?400:404;
        check(parts.length===12 && tag==="IPC" && kind===scenario && step===String(seq) && ms===String(time),
          "A recovery request is missing, out of order or for the wrong sample.");
        if(seq===1 || (scenario==="exit" && seq===3))worker=unique(pid);
        check(pid===String(worker),"Unexpected worker change during recovery.");
        const clocks=remaining.slice(0,4);
        check(clocks.every(clockOK),"Invalid guest clock.");
        const [sent,received,action,returned]=clocks.map(BigInt);
        check(last<sent && sent<=received && received<=returned && received<=action &&
          (late?returned<=action && (returned-sent)>=timeoutNs:action<=returned),
          "QNX event order or timeout differs from the protocol.");
        last=late?action:returned;
        check(last-sent<=15000000000n,"Unexpected request duration.");
        const [reply,result,value]=remaining.slice(4);
        check(reply===(lost?"EXIT":late?"LATE_ESRCH":"REPLY") &&
          result===(lost?"ESRCH":late?"ETIMEDOUT":"OK"),"Unexpected MsgSend or MsgReply result.");
        const expected=samples[time/4].ao_mmhg;
        check(value===(failed?"-":expected.toFixed(6)),"Missing, substituted or unexpected sample value.");
        const call={scenario,seq,time,caller,worker,sent,received,action,returned,reply,result,
          value:failed?null:Number(value),expected,line};
        if(seq===3)check(returned-calls[1].returned<=15000000000n,"Unexpected recovery interval.");
        calls.push(call);
        if(lost || seq===(scenario==="clean"?2:3)){
          check(lines[cursor++]===`REAP ${scenario} ${worker} ${lost?42:0}`,"Worker exit status differs.");
        }
      }
      run.cases[scenario]=calls;
    }
    runs.push(run);
  }
  return {runs,elf,text,bundled};
}

// Replay two host policies on the same actual MsgSend results. A missing reply
// may never be treated as a measurement, even if its rounded text would match.
export function hostRows(calls,policy){
  check(policy==="hold" || policy==="guard","Select hold or guard.");
  let cached=null;
  return calls.map(call=>{
    if(call.result==="OK")cached=call;
    const shown=call.result==="OK" || policy==="hold"?cached:null;
    const stale=shown!==null && shown!==call;
    const sameText=!!shown && shown.value.toFixed(1)===call.expected.toFixed(1);
    return {call,shown,stale,sameText};
  });
}

export function recoverySummary(study){
  const timings={};
  let requests=0,errors=0,held=0,unavailable=0,retries=0;
  for(const name of scenarios){
    const times=[];
    for(const run of study.runs){
      const calls=run.cases[name],second=calls[1];
      requests+=calls.length;
      errors+=calls.filter(c=>c.result!=="OK").length;
      const stale=hostRows(calls,"hold").filter(r=>r.stale && r.sameText);
      held+=stale.length;
      unavailable+=hostRows(calls,"guard").filter(r=>r.shown===null).length;
      retries+=Number(calls[2]?.result==="OK");
      times.push(elapsed(second.returned,second.sent));
    }
    const sorted=times.slice().sort((a,b)=>a-b),length=sorted.length;
    const median=(sorted[Math.floor((length-1)/2)]+sorted[Math.floor(length/2)])/2;
    timings[name]={times,median,p95:sorted[Math.ceil(length*.95)-1],max:sorted.at(-1)};
  }
  return {requests,errors,held,unavailable,retries,timings};
}

export function recoveryJUnit(study,policy){
  const rows=[];
  let tests=0,failures=0;
  study.runs.forEach((run,i)=>{
    for(const name of scenarios){
      for(const {call:c,shown,stale} of hostRows(run.cases[name],policy)){
        tests++;
        const body=`PID ${c.worker}, ${c.result}, model ${c.time} ms. Display ${shown?shown.time+" ms":"unavailable"}.`;
        rows.push(`  <testcase classname="qnx.recovery.run_${i+1}.${name}" name="request_${c.seq}">`);
        if(stale){
          failures++;
          rows.push(`    <failure type="StaleFrame" message="${c.time-shown.time} ms stale">${body}</failure>`);
        }
        rows.push(`    <system-out>${body} Guest interval ${c.returned-c.sent} ns.</system-out>`,"  </testcase>");
      }
    }
  });
  const xml=['<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuite name="qnx.recovery.${policy}" tests="${tests}" failures="${failures}" errors="0">`,
    ...rows,"</testsuite>",""].join("\n");
  return {xml,tests,failures};
}

// Chrome Trace Event JSON. Durations describe observed intervals, not CPU
// consumption. Subtract the run origin before converting ns to microseconds.
export function recoveryTrace(study,number){
  check(Number.isInteger(number) && number>=1 && number<=study.runs.length,"Unknown run number.");
  const run=study.runs[number-1],zero=run.cases.clean[0].sent;
  const events=[],seen=new Set();
  const us=t=>Number(t-zero)/1000;
  function process(pid,name){
    if(seen.has(pid))return;
    seen.add(pid);
    events.push({ph:"M",name:"process_name",pid,tid:1,ts:0,args:{name:name+" · "+pid}});
  }
  function interval(pid,start,end,name,args){
    events.push({ph:"X",cat:"qnx.ipc",pid,tid:1,name,ts:us(start),dur:Number(end-start)/1000,args});
  }
  function instant(pid,at,name,args){
    events.push({ph:"i",s:"t",cat:"qnx.ipc",pid,tid:1,name,ts:us(at),args});
  }
  process(run.caller,"QNX caller");
  for(const name of scenarios){
    for(const c of run.cases[name]){
      const args={scenario:name,sequence:c.seq,model_ms:c.time,worker_pid:c.worker,
        result:c.result,source_elf:study.elf,pressure_mmhg:c.value??"no reply"};
      process(c.worker,"Heart worker · "+name);
      interval(run.caller,c.sent,c.returned,`${name} / MsgSend · ${c.result}`,args);
      interval(c.worker,c.received,c.action,"Received to "+c.reply,args);
      instant(c.worker,c.action,c.reply==="EXIT"?"Exit marker":c.reply==="LATE_ESRCH"?"Late MsgReply · ESRCH":"MsgReply",args);
      if(c.result!=="OK")instant(run.caller,c.returned,c.result,args);
    }
  }
  return JSON.stringify({traceEvents:events,displayTimeUnit:"ns",otherData:{
    run:number,origin_monotonic_ns:String(zero),stdout_sha256:run.record.stdout_sha256,
    note:"User-space clock readings around QNX IPC. Slices include waiting. Model times are independent."
  }},null,2)+"\n";
}
