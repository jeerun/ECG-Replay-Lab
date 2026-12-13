// Replayed on the host. The browser, editor and CI use the same policy and
// the same individual integer timestamps. No interpolation in the verdict.
export const budgets=[12,24,36,48,60,72,84,96];
export const holds=[4,24,25,84];
export const lanes=["shared","separate"];
export const leadNs=12_000_000;
export const recordLimit=128*1024;
export const watchdogSource="49452780b846a94eca56d2ba60d98e3a6ef0cad32ea771e0368c4b43ca1ccc76";
export const recordings=[
  {id:"A",cpus:2,hash:"3f858983aff6cd37819079204293d84551de56a2eb7ce3051a61169b4dd7991f"},
  {id:"B",cpus:1,hash:"7d9aa8f0a15b103c268101c5dbc0a0c6b418c6e05ebabb9357dd501c0c043a10"}
];
export const challenge={id:"C",cpus:1,hash:"3fc6f97a0d8bbe6f79aaae5454002343ee7ad6ac04f985fab6141558bd9fd07b"};
const elf="018604ff1a43ff6f4353526c96e561c6e128d77f6aadcf88021d267fe3e0360b";
const ms=1_000_000;
const uint=/^(0|[1-9][0-9]{0,19})$/;
function require(ok,message){if(!ok)throw Error(message);}
export function parseWatchdog(raw){
  require(typeof raw==="string"&&raw.length<=recordLimit,"Expected a WATCH1 text file up to 128 KiB.");
  const text=raw.replace(/\r\n/g,"\n"),lines=text.replace(/\n$/,"").split("\n");
  let i=0,binary=null;
  const check=(ok,message)=>require(ok,`Line ${i}. ${message}`);
  if(lines[0]==="SYSTEM QNX 8.0.0 x86pc"){
    i=2;
    check(/^ELF [a-f0-9]{64}$/.test(lines[1]),"Expected the QNX binary digest.");
    binary=lines[1].slice(4);
  }
  require(lines.length===i+1+64*9,"Expected 64 cases with eight pulse pairs each.");
  function row(type,count){
    const [tag,...values]=lines[i++].split(" ");
    check(tag===type&&values.length===count&&values.every(s=>uint.test(s)),
      "Expected "+type+" with "+count+" unsigned integers.");
    return values;
  }
  const header=row("WATCH1",7).map(Number);
  const [server,display,thread,observer,inbox,channel,resolution]=header;
  check(header.every(n=>n>0&&n<=0x7fffffff)&&server!==display&&thread!==observer&&inbox!==channel,
    "Expected distinct processes, threads and channels with clock resolution.");
  // Keep absolute monotonic timestamps as BigInt. Convert only differences.
  const time=s=>{
    const t=BigInt(s);
    check(t>0n&&t<2n**64n,"Invalid clock stamp.");
    return t;
  };
  const cases=[];
  let first,last=0n;
  for(let k=0;k<64;k++){
    const line=i+1,fields=row("CASE",16),[id,run,hold]=fields.slice(0,3).map(Number);
    check(id===k+1&&run===1+Math.floor(k/4)&&hold===holds[(k+run-1)%4],"Out-of-order workload.");
    check(fields.slice(3,9).join(" ")==="279 195 10915131300 280 198 10859856500","Wrong wrist packet pair.");
    const stamps=fields.slice(9).map(time);
    const [start,base]=stamps;
    first??=start;
    check(start>=last&&base>=start&&base-first<60_000_000_000n,"Overlapping or implausible trial clock.");
    function offset(t){
      const n=t-base;
      check(n>=-25_000_000_000n&&n<=25_000_000_000n,"Time outside the probe watchdog.");
      if(t>last)last=t;
      return Number(n);
    }
    const [sent,,armed,closed,replying,replied,returned]=stamps.map(offset);
    check(armed>=0&&closed>=Math.max(armed,hold*ms)&&replying>=closed&&replied>=replying&&returned>=replying,
      "Invalid request, close or reply order.");
    // The client can resume before the server samples its post-reply clock.
    const pulses=budgets.map(budget=>{
      const [n,due,...data]=row("PULSE",8);
      check(Number(n)===budget&&offset(time(due))===budget*ms,"Incorrect absolute timer deadline.");
      const pair={line:i,budget,due:budget*ms};
      for(const [index,lane] of lanes.entries()){
        const [a,b,bit]=data.slice(index*3,index*3+3);
        const wake=offset(time(a)),checked=offset(time(b)),alarm=bit==="1";
        check(wake>=(index?0:replied)&&checked>=wake,"Impossible pulse receive or check time.");
        // The pending flag and both clock reads are protected by the same mutex.
        // If two reads tie at close, the actual logged bit breaks the tie.
        check((bit==="0"||alarm)&&(alarm?checked>=pair.due&&checked<=closed:
          checked<pair.due||checked>=closed),"Alarm disagrees with the recorded pending interval.");
        pair[lane]={wake,checked,alarm};
      }
      return pair;
    });
    cases.push({id,line,run,hold,origin:String(base),offset:Number(base-first),
      sent,armed,closed,replying,replied,returned,pulses});
  }
  return {text,lines,binary,server,display,thread,observer,inbox,channel,resolution,cases};
}

export async function bundledWatchdog(texts,digest){
  require(Array.isArray(texts)&&texts.length===2,"Expected both guest recordings.");
  return Promise.all(recordings.map(async(meta,index)=>{
    const parsed=parseWatchdog(texts[index]);
    require(parsed.binary===elf&&await digest(parsed.text)===meta.hash,"Capture "+meta.id+" failed verification.");
    return {...parsed,...meta};
  }));
}

export async function verifyRepeat(text,digest){
  const parsed=parseWatchdog(text);
  require(parsed.binary===elf&&await digest(parsed.text)===challenge.hash,"Repeat C failed verification.");
  return {...parsed,...challenge};
}

export function inspectTrial(trial,lane,budget,rule="workload"){
  const pair=trial.pulses[budgets.indexOf(budget)];
  require(lanes.includes(lane)&&pair,"Choose a receiver and a recorded deadline.");
  const {checked,alarm}=pair[lane],lead=trial.closed-checked;
  require(rule==="workload"||rule==="elapsed","Unknown watchdog rule.");
  const need=rule==="elapsed"?trial.closed>=84*ms:trial.hold===84;
  const status=need?(!alarm?"miss":lead<leadNs?"late":"warn"):(alarm?"extra":"quiet");
  return {trial,pair,lane,lead,status,ok:status==="quiet"||status==="warn"};
}

export function gradeWatchdog(capture,lane,budget){
  const results=capture.cases.map(trial=>inspectTrial(trial,lane,budget));
  const counts={quiet:0,warn:0,miss:0,late:0,extra:0};
  let worst=null;
  for(const result of results){
    counts[result.status]++;
    if(result.trial.hold===84&&result.pair[lane].alarm){
      worst=worst==null?result.lead:Math.min(worst,result.lead);
    }
  }
  const passed=counts.quiet+counts.warn;
  return {capture,lane,budget,results,counts,passed,worst,ok:passed===results.length};
}

// The second guest never influences the choice of deadline.
export const sweep=(capture,lane)=>budgets.map(ms=>gradeWatchdog(capture,lane,ms));
export const chooseDeadline=(capture,lane)=>sweep(capture,lane).find(g=>g.ok)?.budget??null;
export const milliseconds=(ns,digits=3)=>(ns/ms).toFixed(digits);

// Each bit represents a deadline rejected by a request. Keeping a shortest
// witness for each union of bits gives the smallest set of requests needed
// to reject the whole menu. At most 256 states per request, in capture order.
export function deadlineProof(capture,lane,rule="workload"){
  const full=(1<<budgets.length)-1;
  const best=new Map([[0,[]]]);
  let excluded=0;
  for(const trial of capture.cases){
    const checks=budgets.map(b=>inspectTrial(trial,lane,b,rule));
    const mask=checks.reduce((bits,r,i)=>r.ok?bits:bits|(1<<i),0);
    if(!mask)continue;
    excluded|=mask;
    const row={id:trial.id,run:trial.run,hold_ms:trial.hold,closed_ns:trial.closed,
      line:trial.line,rejected:mask,checks:checks.map(({ok,status,pair,lead})=>({
        deadline_ms:pair.budget,ok,status,line:pair.line,checked_ns:pair[lane].checked,margin_ns:lead
      }))};
    for(const [bits,old] of [...best]){
      const combined=bits|mask,candidate=best.get(combined);
      if(!candidate||candidate.length>old.length+1)best.set(combined,[...old,row]);
    }
  }
  return {rule,lane,id:capture.id,possible:budgets.filter((b,i)=>!(excluded&(1<<i))),
    witness:best.get(full)??[]};
}
export function explainWatchdog(capture,lane){
  return {schema:"ecg-watchdog-witness/v1",workload:deadlineProof(capture,lane),
    elapsed:deadlineProof(capture,lane,"elapsed")};
}

// Pair the same workload rather than subtracting CLOCK_MONOTONIC stamps
// from different processes or boots. A row's zero is its own MsgReceive.
export function compareWatchdog(baseline,candidate,lane,budget){
  require(baseline.cases.length===64&&candidate.cases.length===64,"Expected two complete workloads.");
  const source=({id,hash,binary})=>({id,recording_sha256:hash??null,elf_sha256:binary});
  const key=t=>t.run+"/"+t.hold;
  const right=new Map(candidate.cases.map(t=>[key(t),t]));
  require(right.size===64,"A workload contains duplicate requests.");
  function reading(trial){
    const {pair,status,ok}=inspectTrial(trial,lane,budget);
    const {alarm,wake,checked}=pair[lane];
    return {case_line:trial.line,pulse_line:pair.line,closed_ns:trial.closed,pulse_received_ns:wake,
      checked_ns:checked,returned_ns:trial.returned,alarm,status,ok};
  }
  const pairs=baseline.cases.map(left=>{
    const other=right.get(key(left));
    require(other&&other.id===left.id,"Recordings do not contain matching requests.");
    right.delete(key(left));
    const before=reading(left),after=reading(other);
    return {id:left.id,run:left.run,hold_ms:left.hold,before,after,
      closed_delta_ns:after.closed_ns-before.closed_ns,check_delta_ns:after.checked_ns-before.checked_ns,
      change:before.ok===after.ok?"unchanged":before.ok?"regressed":"recovered"};
  });
  const count=kind=>pairs.filter(p=>p.change===kind).length;
  return {schema:"ecg-watchdog-comparison/v1",baseline:source(baseline),candidate:source(candidate),
    rule:"workload",lane,deadline_ms:budget,origin:"MsgReceive per request",
    regressed:count("regressed"),recovered:count("recovered"),unchanged:count("unchanged"),pairs};
}
