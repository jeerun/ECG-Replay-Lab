import {milliseconds as ms} from "./watchdog-data.js";

const messages={
  miss:["ECG211","Missing stall alert","No alert before the handler closed"],
  late:["ECG212","Late stall alert","Alert with less than 12 ms lead"],
  extra:["ECG213","Control triggered an alert","Expected a quiet control"]
};
function problem({trial,pair,lane,status,lead}){
  const [rule,,summary]=messages[status];
  const message=`${summary}. ${lane}, ${pair.budget} ms deadline, ${trial.hold} ms hold, run ${trial.run}. `+
    `Check ${ms(pair[lane].checked,6)} ms, close ${ms(trial.closed,6)} ms, margin ${ms(lead,6)} ms.`;
  return {rule,message,line:pair.line};
}

export function watchdogFindings(grade){
  return grade.results.filter(r=>!r.ok).map(problem);
}

export function watchdogSummary({lane,budget,capture,passed,counts,worst}){
  const lead=worst==null?"no stall alerts":`minimum stall alert lead ${ms(worst,6)} ms`;
  return `${capture.id} | ${lane} @ ${budget} ms | ${passed}/64 pass | ${counts.warn}/16 on time | `+
    `${counts.miss} missed | ${counts.late} late | ${counts.extra}/48 unwanted | ${lead}`;
}

export function watchdogJUnit(grades){
  const failures=grades.reduce((n,g)=>n+64-g.passed,0);
  const xml=['<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="Wrist watchdog" tests="${grades.length*64}" failures="${failures}">`];
  for(const grade of grades){
    const {capture,lane,budget,passed,results}=grade;
    const key=`WATCH1.${capture.id}.${lane}.${budget}ms`;
    xml.push(`  <testsuite name="${key}" tests="64" failures="${64-passed}">`);
    for(const r of results){
      const {trial:t}=r;
      const tag=`    <testcase classname="${key}" name="run ${t.run} hold ${t.hold} ms" time="${((t.returned-t.sent)/1e9).toFixed(9)}"`;
      if(r.ok)xml.push(tag+"/>");
      else{
        const {rule,message,line}=problem(r);
        xml.push(`${tag}><failure type="${rule}" message="${message}">PULSE line ${line}</failure></testcase>`);
      }
    }
    xml.push("  </testsuite>");
  }
  return [...xml,"</testsuites>",""].join("\n");
}

export function watchdogSarif(grades,uris){
  const rules=Object.entries(messages).map(([id,[code,text]],i)=>({
    id:code,name:["MissedStall","LateStall","UnwantedAlert"][i],
    shortDescription:{text},help:{text:messages[id][2]+". Use the paired PULSE row to inspect both receivers."}
  }));
  const results=grades.flatMap((grade,i)=>watchdogFindings(grade).map(({rule,line,message})=>({
    ruleId:rule,level:"error",message:{text:message},locations:[{physicalLocation:{
      artifactLocation:{uri:uris[i]},region:{startLine:line,startColumn:1}}}]
  })));
  return {$schema:"https://json.schemastore.org/sarif-2.1.0.json",version:"2.1.0",runs:[{
    tool:{driver:{name:"ECG Replay Lab watchdog",rules}},results
  }]};
}

// Chrome trace-event timestamps and durations use microseconds. Retain exact
// origins and offsets in the arguments. This is not a QNX kernel event trace.
export function watchdogTrace(grade,selectedId=null){
  const {capture:c,lane,budget}=grade;
  const traceEvents=[],pid=c.server;
  const meta=(pid,tid,name,tag="thread_name")=>traceEvents.push({ph:"M",name:tag,pid,tid,args:{name}});
  meta(pid,0,"QNX handler · "+c.id,"process_name");
  meta(pid,c.thread,"Request + shared pulse");
  meta(pid,c.observer,"Separate pulse receiver");
  meta(c.display,0,"Virtual display · "+c.id,"process_name");
  meta(c.display,1,"MsgSend caller");
  for(const {trial:t,pair:p,status} of grade.results){
    if(selectedId!=null&&t.id!==selectedId)continue;
    const origin=selectedId==null?t.offset:-t.sent;
    const info={case:t.id,run:t.run,hold_ms:t.hold,received_ns:t.origin,deadline_ms:budget,
      selected:lane,result:status,packet:280};
    const entry=(pid,tid,name,at,extra={},duration=null)=>{
      const span=duration!=null;
      traceEvents.push({name,pid,tid,cat:"QNX.WATCH1",ts:(origin+at)/1000,
        ...(span?{ph:"X",dur:duration/1000}:{ph:"i",s:"t"}),
        args:{...info,relative_ns:at,...extra}});
    };
    entry(c.display,1,"Waiting for 00280",t.sent,{visible:279},t.returned-t.sent);
    entry(c.display,1,"MsgSend returned",t.returned,{visible:280});
    entry(pid,c.thread,"Handler pending",0,{close_ns:t.closed},t.closed);
    entry(pid,c.thread,"All timers armed",t.armed);
    entry(pid,c.thread,"Absolute deadline (target)",p.due);
    entry(pid,c.thread,"Close pending",t.closed);
    entry(pid,c.thread,"MsgReply",t.replying,{},t.replied-t.replying);
    for(const key of ["shared","separate"]){
      const {wake,checked,alarm}=p[key];
      const tid=key==="shared"?c.thread:c.observer;
      entry(pid,tid,"MsgReceive pulse",wake,{receiver:key});
      entry(pid,tid,alarm?"Alert":"No alert",checked,{receiver:key,alarm,margin_ns:t.closed-checked});
    }
  }
  return {displayTimeUnit:"ms",traceEvents};
}
