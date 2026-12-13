// Two serialized requests and a FIFO observer. No clock or random scheduler.
// The browser and Node consume the same pinned C sources and guest records.
export const raceGuards={
  pending:"pending", ticket:"pulse == active", both:"pending && pulse == active", always:"1"
};
export const raceEvents={
  C:["Close","41","Handler","MsgReply","The first request closes. The display receives packet 280."],
  O:["Open","42","Handler","MsgReceive + MsgSendPulse","The display asks for packet 280 again. The handler injects pulse 42."],
  F:["Close","42","Handler","MsgReply","The second request closes. The display receives packet 280 again."],
  D:["Take","41","Observer","MsgReceive","The observer takes pulse 41 from its channel. The check runs later."],
  K:["Check","41","Observer","Check under lock","The observer tests pulse 41 against the current request."],
  N:["Take","42","Observer","MsgReceive","The observer takes pulse 42 from its channel. The check runs later."],
  T:["Check","42","Observer","Check under lock","The observer tests pulse 42 against the current request."]
};
export const raceFiles={
  raceSource:"native/pulse_race.c",raceBuilds:"evidence/pulse-race-builds.json",
  raceOne:"evidence/pulse-race-1.txt",raceTwo:"evidence/pulse-race-2.txt",raceHost:"evidence/pulse-race-host.txt"
};
const buildsDigest="a3689c5f9d09e46cb84fb41608bb1e365c9dfcd840419e4f9c02da806e92d704";
const policies=Object.keys(raceGuards);
function require(ok,what){if(!ok)throw Error(what);}
function enumerate(prefix="",h="COF",w="DKNT"){
  if(!h&&!w)return [prefix];
  const after=h?enumerate(prefix+h[0],h.slice(1),w):[];
  if(w&&(w[0]!=="N"||prefix.includes("O")))after.push(...enumerate(prefix+w[0],h,w.slice(1)));
  return after;
}
export const raceOrders=Object.freeze(enumerate());
function valid(id,guard){
  require(Number.isInteger(id)&&id>=1&&id<=raceOrders.length&&policies.includes(guard),"Invalid race order or guard.");
}
const isCheck=event=>event==="K"||event==="T";

// Independent oracle: look only at the two positions of interest, never
// at the handler's current ticket or pending flag.
function expectedAt(word,event){
  return isCheck(event)&&word.indexOf(event)<word.indexOf(event==="K"?"C":"F");
}
function states(id){
  const word=raceOrders[id-1];
  let active=41,pending=true,held=0;
  const queue=[41];
  return Array.from("S"+word,(event,step)=>{
    if(event==="C"||event==="F")pending=false;
    if(event==="O"){active=42;pending=true;queue.push(42);}
    if(event==="D"||event==="N")held=queue.shift();
    const pulse="DKNT".includes(event)?held:0,check=isCheck(event);
    const answer={pending:check&&pending,ticket:check&&pulse===active,
      both:check&&pending&&pulse===active,always:check};
    if(check)held=0;
    return {step,event,active,pending,held,queue:[...queue],pulse,check,answer,
      expected:expectedAt(word,event),line:4+(id-1)*8+step};
  });
}
const frameSets=raceOrders.map((_,i)=>states(i+1));
export function raceSteps(id,guard){
  valid(id,guard);
  return frameSets[id-1].map(s=>({...s,queue:[...s.queue],answer:{...s.answer},
    warn:s.answer[guard],ok:s.answer[guard]===s.expected}));
}
export function raceSource(template,id,guard){
  valid(id,guard);
  const focus="focus_order = 0;",condition="return "+raceGuards.both+";";
  require(template.split(focus).length===2&&template.split(condition).length===2,"Unexpected pulse race source.");
  return template.replace(focus,"focus_order = "+id+";").replace(condition,"return "+raceGuards[guard]+";");
}
function lineFor(s,guard){
  return ["STEP",s.event,s.active,+s.pending,s.pulse,+s.answer.pending,+s.answer.ticket,
          +s.answer.both,+s.expected,+s.answer[guard]].join(" ");
}
function stdout(order,guard){
  let n=0,failed=0;
  const lines=[];
  for(const [i,word] of raceOrders.entries()){
    if(order&&order!==i+1)continue;
    n++;
    lines.push("ORDER "+(i+1)+" "+word);
    const steps=frameSets[i].slice(1);
    for(const s of steps)lines.push(lineFor(s,guard));
    if(steps.some(s=>s.answer[guard]!==s.expected))failed++;
  }
  return {text:lines.join("\n")+"\nRESULT "+n+" "+failed+"\n",exit:Number(failed>0)};
}
const header=(program,n,channels)=>n?"SYSTEM QNX 8.0.0 x86pc\nELF "+program.elf+"\nRACE1 QNX "+n+" "+channels+"\n":"RACE1 HOST 0 0 0 0\n";

export async function verifyRace(parts,sha){
  require(Object.keys(raceFiles).every(k=>typeof parts[k]==="string"&&parts[k].length<131072),"Missing race evidence.");
  require(await sha(parts.raceBuilds)===buildsDigest,"Pulse race build list changed.");
  const {schema,programs}=JSON.parse(parts.raceBuilds);
  require(schema==="ecg-pulse-race-builds/v1"&&programs.length===1+policies.length*raceOrders.length,"Incomplete race build list.");
  const raw=[parts.raceHost,parts.raceOne,parts.raceTwo];
  const channels=raw.map((s,i)=>{
    if(!i)return "";
    const ids=s.split("\n")[2]?.split(" ").slice(3);
    require(ids?.length===3&&new Set(ids).size===3&&ids.every(v=>/^[1-9]\d{0,9}$/.test(v)&&+v<2**31),"Invalid race channels.");
    return ids.join(" ");
  });
  // Verify the complete suite and each one-order export, including each
  // executable's recorded output and exit status, before enabling replay.
  await Promise.all(programs.map(async(program,k)=>{
    const {order,guard}=program;
    require(order===(k?1+Math.floor((k-1)/policies.length):0)&&guard===(k?policies[(k-1)%policies.length]:"both")&&
      /^[a-f0-9]{64}$/.test(program.elf),"Unexpected pulse race program.");
    const src=order?raceSource(parts.raceSource,order,guard):parts.raceSource;
    const {text,exit}=stdout(order,guard);
    require(exit===program.exit&&await sha(src)===program.source,"Pulse race C source or exit mismatch.");
    await Promise.all(["host","single","dual"].map(async(key,i)=>{
      const output=header(program,i,channels[i])+text;
      require((order||output===raw[i])&&await sha(output)===program[key],"Unexpected pulse race output on "+key+".");
    }));
  }));
  return {programs,channels,raw,source:parts.raceSource};
}
export function raceProgram(study,id,guard){
  valid(id,guard);
  return study.programs[1+(id-1)*policies.length+policies.indexOf(guard)];
}
export function raceOutput(study,id,guard,cpu){
  require([0,1,2].includes(cpu),"Choose a recorded machine.");
  const program=raceProgram(study,id,guard);
  return header(program,cpu,study.channels[cpu])+stdout(id,guard).text;
}

// The target order can be reached using adjacent exchanges only. Every
// intermediate word must preserve both thread orders and the send-before-take edge.
export function swapsFrom(id){
  valid(id,"both");
  const word=raceOrders[id-1],out=[];
  for(let k=0;k<word.length-1;k++){
    const next=word.slice(0,k)+word[k+1]+word[k]+word.slice(k+2);
    const index=raceOrders.indexOf(next);
    if(index!==-1)out.push({order:index+1,left:k+1});
  }
  return out;
}
function nearest(id,passes){
  const paths=[[id]],seen=new Set([id]);
  for(let i=0;i<paths.length;i++){
    const list=paths[i],tail=list[list.length-1];
    if(passes[tail-1]!==passes[id-1])return list;
    for(const {order} of swapsFrom(tail)){
      if(!seen.has(order)){seen.add(order);paths.push([...list,order]);}
    }
  }
  return [];
}

export function raceReport(study,guard,id=16,local=null){
  valid(id,guard);
  const steps=n=>local?localRaceSteps(local,n):raceSteps(n,guard);
  let kept=0,total=0,extra=0;
  const orders=raceOrders.map((word,i)=>{
    const checks=steps(i+1).filter(s=>s.check).map(s=>{
      total+=+s.expected;
      kept+=Number(s.expected&&s.warn);
      extra+=Number(!s.expected&&s.warn);
      return {step:s.step,pulse:s.pulse,active:s.active,pending:s.pending,expected:s.expected,
        alarm:s.warn,ok:s.ok,line:s.line};
    });
    return {id:i+1,word,checks,pass:checks.every(c=>c.ok)};
  });
  const source=local?{guard:"local",expression:null,platform:local.platform,verified:false,order:id}:
    {guard,expression:raceGuards[guard],suite:study.programs[0],selected:raceProgram(study,id,guard)};
  return {schema:"ecg-pulse-race/v1",...source,
    passed:orders.filter(o=>o.pass).length,total:orders.length,extra,kept,required:total,
    shortest_flip:nearest(id,orders.map(o=>o.pass)),orders};
}

export function raceJUnit(report){
  const {total,passed,guard,orders}=report;
  const lines=['<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuite name="QNX pulse race · '+guard+'" tests="'+total+'" failures="'+(total-passed)+'" errors="0">'];
  for(const {id,word,checks} of orders){
    const failed=checks.filter(c=>!c.ok);
    lines.push('  <testcase classname="pulse.'+guard+'" name="Order '+id+' '+word+'">');
    if(failed.length){
      const desc=failed.map(c=>"Step "+c.step+" pulse "+c.pulse+" at line "+c.line).join(", ");
      lines.push('    <failure type="ECG221" message="Incorrect watchdog decision">'+desc+'</failure>');
    }
    lines.push('  </testcase>');
  }
  return lines.join("\n")+"\n</testsuite>\n";
}

// Only accept an intact --all run. The editable predicate may change the
// final bit of a check row. Every other field has to match the experiment.
export function parseRaceRun(input){
  require(typeof input==="string"&&input.length<=16384,"Use a text run of at most 16 KiB.");
  const text=input.replace(/\r\n/g,"\n"),lines=text.replace(/\n$/,"").split("\n");
  let i=0;
  if(lines[0]==="SYSTEM QNX 8.0.0 x86pc"){
    require(/^ELF [a-f0-9]{64}$/.test(lines[1]),"Invalid executable header.");
    i=2;
  }
  const header=lines[i++];
  const ids=/^RACE1 QNX ([1-9]\d{0,3}) ([1-9]\d{0,9}) ([1-9]\d{0,9}) ([1-9]\d{0,9})$/.exec(header);
  require((i===1&&header==="RACE1 HOST 0 0 0 0")||
    (ids&&new Set(ids.slice(2)).size===3&&ids.slice(2).every(n=>Number(n)<2**31)),"Invalid C test header.");
  require(lines.length===i+8*raceOrders.length+1,"Run the C test with --all to include all 22 orders.");
  const start=i,answers=[];
  let failed=0;
  for(let j=0;j<raceOrders.length;j++){
    require(lines[i++]==="ORDER "+(j+1)+" "+raceOrders[j],"Invalid order at line "+i+".");
    const bits=[false];
    let bad=false;
    for(const s of frameSets[j].slice(1)){
      const row=lines[i++],base=lineFor(s,"both").slice(0,-1);
      require(row===base+"0"||(s.check&&row===base+"1"),"Altered experiment at line "+i+".");
      const warn=row.endsWith("1");
      if(warn!==s.expected)bad=true;
      bits.push(warn);
    }
    if(bad)failed++;
    answers.push(bits);
  }
  require(lines[i]==="RESULT 22 "+failed,"Result count disagrees with the check rows.");
  return {text,start,answers,platform:ids?"QNX":"Host"};
}

export function localRaceSteps(run,id){
  return raceSteps(id,"both").map(s=>{
    const warn=run.answers[id-1][s.step];
    return {...s,warn,ok:warn===s.expected,line:s.line+run.start-3};
  });
}
