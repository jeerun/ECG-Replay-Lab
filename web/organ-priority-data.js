// The two policies run separately on QNX. Align their sends only for the
// comparison view. The trace keeps the actual invocation order and gaps.
import {sha256} from "./organ-data.js";
import {requireEvidence as check} from "./native-pair.js";
import {modelSources,openProbe,probeLines,pidOK,clockOK} from "./organ-guest.js";

export const priorityFile="qnx-priority.json",priorityRepeat="qnx-priority-repeat.json";
export const prioritySources={
  "priority_target.c":"5efc4d07bf857b8bdbcde93fcfe6e0c18f2c758f170a7dde8b428a0a355928d0",
  ...modelSources
};
export const policies=["fixed","inherit"],loads=["idle","busy"];
const archives={
  original:"381a4ede4b5851b851862d977775641d4a47023cd6b361fe85d11662cb08be18",
  repeat:"ceff057f7e36b869d3d5bb791e2e31ea81cde35727e4377956614caec58528c4"
};
const orders=["0132","1203","2310","3021"];
export const validBudget=n=>Number.isInteger(n) && n>=1 && n<=20000;
const difference=(end,start)=>Number(end-start);

export async function verifyPriority(raw,heart,bundled=true,digest=sha256,record=bundled?"original":"local"){
  check(bundled?Object.hasOwn(archives,record):record==="local","Unknown priority capture.");
  const {text,samples,records,elf}=await openProbe(raw,heart,bundled,digest,
    {kind:"priority",archiveHash:archives[record],sources:prioritySources});
  check(records.length%4===0,"Use complete groups of four orders.");
  const ids=new Set(),runs=[];
  let last=0n;
  for(const [i,record] of records.entries()){
    const lines=await probeLines(record,elf,7,digest);
    const header=/^PRIORITY1 ([1-9]\d*) ([0-3]) FIFO 12 16 20 8000000 145 8$/.exec(lines[2]);
    check(header && pidOK(header[1]) && !ids.has(header[1]) && Number(header[2])===i%4,
      "Bad process, order or scheduling setup.");
    ids.add(header[1]);
    const pid=Number(header[1]),cases={idle:{},busy:{}},calls=[];
    for(const [j,code] of [...orders[i%4]].entries()){
      const line=lines[j+3],p=line.split(" "),index=Number(code);
      const load=loads[index>>1],policy=policies[index%2],busy=load==="busy",fixed=policy==="fixed";
      check(p.length===21 && p[0]==="CALL" && p[1]===code && p[2]===(fixed?"4097":"4096") &&
        p[3]==="0" && pidOK(p[4]) && pidOK(p[5]) && p[4]!==p[5] &&
        (!j || Number(p[4])===calls[0].caller) &&
        (busy?pidOK(p[6]) && p[6]!==p[5] && p[6]!==p[4]:p[6]==="0") &&
        p[7]==="12" && p[8]==="20" && p[9]===(fixed?"12":"20"),
        "Unexpected channel flag, thread, CPU or priority.");
      check(p[19]==="404" && p[20]===samples[101].ao_mmhg.toFixed(6),"Expected the same 404 ms sample.");
      const clocks=p.slice(10,19);
      check(clocks.slice(0,6).every(clockOK) &&
        clocks.slice(6).every(v=>busy?clockOK(v):v==="0"),"Invalid priority clock.");
      const [ready,release,sent,received,replying,returned,start,finish,cost]=clocks.map(BigInt);
      const end=finish>returned?finish:returned;
      check(last<ready && ready<=release && release<=sent && sent<=received && received<=replying &&
        replying<=returned && sent<returned && end-ready<6000000000n &&
        (!busy || (start>=release && start<finish && cost>=8000000n && cost<500000000n &&
          cost<=finish-start+1000000n)),"Inconsistent guest clocks or CPU workload.");
      last=end;
      const overlap=busy?Math.max(0,difference(finish<received?finish:received,start>sent?start:sent)):0;
      const call={index,policy,load,line,pid,caller:Number(p[4]),server:Number(p[5]),peer:Number(p[6]),
        before:Number(p[7]),sender:Number(p[8]),effective:Number(p[9]),pressure:Number(p[20]),
        ready,release,sent,received,replying,returned,start,finish,cost,
        wait:difference(received,sent),service:difference(replying,received),
        total:difference(returned,sent),overlap};
      calls.push(call);cases[load][policy]=call;
    }
    runs.push({pid,record,cases,calls});
  }
  return {text,elf,runs,bundled,record};
}

function median(values){
  const s=values.slice().sort((a,b)=>a-b);
  return (s[(s.length-1)>>1]+s[s.length>>1])/2;
}
export function comparePriority(study,load,budget){
  check(loads.includes(load) && validBudget(budget),"Choose a load and a 1–20000 µs budget.");
  const pairs=study.runs.map(r=>r.cases[load]),limit=budget*1000;
  const result={count:pairs.length,limit,load,
    pairedMedian:median(pairs.map(p=>p.fixed.total-p.inherit.total))};
  for(const policy of policies){
    const calls=pairs.map(p=>p[policy]),values=calls.map(c=>c.total);
    const sorted=values.slice().sort((a,b)=>a-b),max=sorted.at(-1);
    result[policy]={calls,max,worst:values.indexOf(max)+1,median:median(values),
      p95:sorted[Math.ceil(sorted.length*.95)-1],misses:values.filter(t=>t>limit).length,
      overlaps:calls.filter(c=>c.overlap>0).length};
  }
  return result;
}

// Include the software budget unless that would hide both measured calls.
// The focused span leaves enough room to inspect the first completed send.
export function priorityAxis(pair,limit,zoom){
  const ends=policies.map(k=>Math.max(pair[k].total,
    pair[k].peer?Number(pair[k].finish-pair[k].sent):0));
  const longest=Math.max(...ends);
  const span=zoom==="first"?Math.min(pair.fixed.total,pair.inherit.total)*1.28:
    (limit>1.6*longest?longest:Math.max(longest,limit))*1.06;
  return Math.min(6000000000,Math.ceil(span));
}

export function priorityJUnit(study,load,policy,budget){
  check(policies.includes(policy),"Choose fixed or inherited priority.");
  const summary=comparePriority(study,load,budget),group=summary[policy];
  const lines=['<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuite name="qnx.priority.${load}.${policy}" tests="${summary.count}" failures="${group.misses}" errors="0">`];
  for(const [i,c] of group.calls.entries()){
    const msg=`PID ${c.pid}, server ${c.server}, effective priority ${c.effective}. MsgSend ${c.total} ns, budget ${summary.limit} ns, competing work overlaps wait for ${c.overlap} ns.`;
    lines.push(`  <testcase classname="qnx.priority.${load}.${policy}" name="run_${i+1}" time="${(c.total/1e9).toFixed(9)}">`);
    if(c.total>summary.limit)lines.push(`    <failure type="DeadlineMiss" message="${c.total-summary.limit} ns late">${msg}</failure>`);
    lines.push(`    <system-out>${msg}</system-out>`,"  </testcase>");
  }
  lines.push("</testsuite>");
  return {tests:summary.count,failures:group.misses,xml:lines.join("\n")+"\n"};
}

export function priorityCSV(study,budget){
  check(validBudget(budget),"Invalid budget.");
  const rows=["run,pid,position,load,policy,caller_tid,server_tid,peer_tid,base_priority,sender_priority,effective_priority,send_ns,receive_ns,reply_ns,return_ns,peer_start_ns,peer_end_ns,peer_cpu_ns,wait_ns,overlap_ns,elapsed_ns,budget_ns,verdict,model_ms,pressure_mmhg"];
  for(const [i,run] of study.runs.entries()){
    for(const [j,c] of run.calls.entries()){
      rows.push([i+1,c.pid,j+1,c.load,c.policy,c.caller,c.server,c.peer,c.before,c.sender,c.effective,
        c.sent,c.received,c.replying,c.returned,c.start,c.finish,c.cost,c.wait,c.overlap,c.total,
        budget*1000,c.total<=budget*1000?"PASS":"MISS",404,c.pressure.toFixed(6)].join(","));
    }
  }
  return rows.join("\n")+"\n";
}

export function priorityTrace(study,number,budget){
  check(Number.isInteger(number) && number>=1 && number<=study.runs.length && validBudget(budget),
    "Invalid run or budget.");
  const run=study.runs[number-1],zero=run.calls[0].ready,pid=run.pid,events=[],named=new Set();
  events.push({ph:"M",name:"process_name",pid,tid:run.calls[0].caller,args:{name:"QNX priority experiment"}});
  function thread(tid,name){
    if(named.has(tid))return;
    named.add(tid);
    events.push({ph:"M",name:"thread_name",pid,tid,args:{name}});
  }
  function interval(tid,name,start,end,args){
    events.push({ph:"X",cat:"qnx.priority",pid,tid,name,ts:difference(start,zero)/1000,
      dur:difference(end,start)/1000,args});
  }
  for(const c of run.calls){
    thread(c.caller,"Display · P20");thread(c.server,"Heart · P12");
    if(c.peer)thread(c.peer,"Background · P16");
    const args={cell:c.index,load:c.load,policy:c.policy,model_ms:404,pressure_mmhg:c.pressure,
      server_priority:c.effective,sender_priority:c.sender,base_priority:c.before,
      budget_ns:budget*1000,peer_cpu_ns:Number(c.cost),cpu:0,guest_elf:study.elf};
    interval(c.caller,`MsgSend / ${c.load} / ${c.policy}`,c.sent,c.returned,args);
    interval(c.server,"Prepare reply",c.received,c.replying,args);
    if(c.peer)interval(c.peer,"Competing work",c.start,c.finish,args);
  }
  return JSON.stringify({traceEvents:events,displayTimeUnit:"ns",otherData:{
    run:number,origin_monotonic_ns:String(zero),stdout_sha256:run.record.stdout_sha256,
    note:"QNX user-space intervals on CPU 0. The four calls are sequential. Intervals include scheduling delays."
  }},null,2)+"\n";
}

// Is a proposed budget a useful discriminator? The predicted pattern is a
// miss on fixed + busy only. Never tune the threshold using the repeat.
function population(study,key){
  const items=[];
  for(const [i,run] of study.runs.entries()){
    for(const call of run.calls)items.push({key,run:i+1,call,expectLate:call.index===2});
  }
  const controls=items.filter(x=>!x.expectLate),loaded=items.filter(x=>x.expectLate);
  const lower=controls.reduce((a,b)=>a.call.total>=b.call.total?a:b);
  const upper=loaded.reduce((a,b)=>a.call.total<=b.call.total?a:b);
  // Exactly on budget counts as on time. Work only in whole microseconds.
  const first=Math.ceil(lower.call.total/1000),last=Math.ceil(upper.call.total/1000)-1;
  return {study,key,items,lower,upper,first,last};
}

export function pairPriority(original,repeat){
  check(original.bundled && original.record==="original" && repeat.record!=="original" &&
    original.elf===repeat.elf,"Compare with the same guest program.");
  const pids=new Set(original.runs.map(r=>r.pid));
  const last=original.runs.at(-1).calls.at(-1);
  check(repeat.runs.every(r=>!pids.has(r.pid)) &&
    repeat.runs[0].calls[0].ready>last.returned && repeat.runs[0].calls[0].ready>last.finish,
    "Use a later recording with distinct processes from the same guest boot.");
  const a=population(original,"original"),b=population(repeat,"repeat");
  const low=Math.max(1,a.first,b.first),high=Math.min(20000,a.last,b.last);
  const pair={record:"pair",bundled:repeat.bundled,text:JSON.stringify([original.text,repeat.text]),
    original:a,repeat:b,low,high,items:[...a.items,...b.items]};
  return pair;
}

export async function verifyPriorityPair(raw,heart,bundled,digest=sha256){
  const texts=JSON.parse(raw);
  check(Array.isArray(texts) && texts.length===2 && JSON.stringify(texts)===raw,"Unknown comparison.");
  const original=await verifyPriority(texts[0],heart,true,digest);
  const repeat=await verifyPriority(texts[1],heart,bundled,digest,bundled?"repeat":"local");
  return pairPriority(original,repeat);
}

export function patternAt(pair,budget){
  check(validBudget(budget),"Invalid budget.");
  const exceptions=pair.items.filter(x=>(x.call.total>budget*1000)!==x.expectLate);
  const original=exceptions.filter(x=>x.key==="original").length;
  return {exceptions,original,repeat:exceptions.length-original};
}

export function patternJUnit(pair,budget){
  const {exceptions}=patternAt(pair,budget);
  const failed=new Set(exceptions),tests=pair.items.length,failures=failed.size;
  const lines=['<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuite name="qnx.priority.pattern" tests="${tests}" failures="${failures}" errors="0">`];
  for(const item of pair.items){
    const {call:c,run,key,expectLate}=item;
    const msg=`PID ${c.pid}, priority ${c.effective}, MsgSend ${c.total} ns, budget ${budget*1000} ns. Expected ${expectLate?"late":"on time"}.`;
    lines.push(`  <testcase classname="qnx.priority.pattern.${key}.${c.load}.${c.policy}" name="run_${run}" time="${(c.total/1e9).toFixed(9)}">`);
    if(failed.has(item))lines.push(`    <failure type="PatternMismatch" message="Unexpected deadline outcome">${msg}</failure>`);
    lines.push(`    <system-out>${msg}</system-out>`,"  </testcase>");
  }
  lines.push("</testsuite>");
  return {failures,tests,xml:lines.join("\n")+"\n"};
}

// The verdict can only change at a measured return. Partition the entire
// integer domain at those points instead of sampling a few slider positions.
export function priorityBands(pair){
  const edges=new Set([1,20001]);
  for(const item of pair.items){
    const point=Math.ceil(item.call.total/1000);
    if(validBudget(point))edges.add(point);
  }
  const ordered=[...edges].sort((a,b)=>a-b);
  return ordered.slice(0,-1).map((first,i)=>{
    const {original,repeat}=patternAt(pair,first);
    return {first,last:ordered[i+1]-1,original,repeat};
  });
}

export function bandsCSV(pair){
  const rows=["from_us,through_us,original_exceptions,repeat_exceptions,original_calls,repeat_calls,pattern"];
  for(const b of priorityBands(pair)){
    rows.push([b.first,b.last,b.original,b.repeat,pair.original.items.length,pair.repeat.items.length,
      b.original+b.repeat?"MISMATCH":"MATCH"].join(","));
  }
  return rows.join("\n")+"\n";
}
