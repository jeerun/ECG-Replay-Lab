// An optional limit for the measured MsgSend round trip. Only verified
// recordings enter here. The input age has a separate clock and unit.
import {ipcEvidence} from "./delivery-ipc.js";

const maxLimit=60000000000;
const stages=["to_receive","in_receiver","to_return"];
const captions=["before the receiver timestamp","between the receiver timestamps","after the reply timestamp"];
export const phaseLabel=key=>captions[stages.indexOf(key)];
export function replyLimitNS(text){
  if(typeof text==="string"&&/^(?:0|[1-9]\d{0,7})(?:\.\d{1,3})?$/.test(text)){
    const [whole,decimal=""]=text.split(".");
    const ns=Number(whole)*1000+Number(decimal.padEnd(3,"0"));
    if(ns>=1&&ns<=maxLimit)return ns;
  }
  throw Error("Enter 0.001 to 60000000 microseconds, with up to three decimal places.");
}
export const replyLimitUS=ns=>String(ns/1000);
export const prettyUS=ns=>(ns/1000).toFixed(3)+" µs";
export function replyPoint(trace,i,limit){
  const t=trace.times[i],row=trace.run.rows[i];
  const a=t.receive-t.send,b=t.reply-t.receive,c=t.returned-t.reply;
  const ns=a+b+c;
  return {arrival:i+1,csv_line:i+2,sequence:row.seq,expected:row.expected,displayed:row.shown,
    display_pass:!row.wrong,elapsed_ns:ns,over_ns:Math.max(0,ns-limit),
    crossed:ns<=limit?null:stages[a>limit?0:a+b>limit?1:2],
    to_receive_ns:a,in_receiver_ns:b,to_return_ns:c};
}

// Check identities once when attaching a pair, then rescore over the
// original integer nanoseconds when moving the limit.
export function verifiedReplies(validation,traces){
  if(traces.length!==2)throw Error("A reply limit needs two complete QNX logs. Record with --repeat.");
  const ipc=ipcEvidence(traces,validation);
  return {traces,ipc};
}

export function checkReplies(pair,limit){
  if(!Number.isSafeInteger(limit)||limit<1||limit>maxLimit)throw Error("Invalid reply limit.");
  const {traces,ipc}=pair,n=ipc.packets;
  const either=[],both=[],late=[[],[]];
  const lanes=traces.map((t,j)=>({
    run:j+1,log_sha256:t.record.log_sha256,pass:true,over_limit:0,late_and_wrong:0,
    first_late:null,slowest:null,crossings:{to_receive:0,in_receiver:0,to_return:0}
  }));
  for(let i=0;i<n;i++){
    let hits=0;
    for(let j=0;j<2;j++){
      const t=traces[j],lane=lanes[j],elapsed=t.times[i].elapsed;
      if(!lane.slowest||elapsed>lane.slowest.elapsed_ns)lane.slowest=replyPoint(t,i,limit);
      if(elapsed<=limit)continue;
      hits++;late[j].push(i);
      const point=replyPoint(t,i,limit);
      lane.pass=false;lane.over_limit++;
      if(!point.display_pass)lane.late_and_wrong++;
      lane.first_late??=point;
      lane.crossings[point.crossed]++;
    }
    if(hits)either.push(i);
    if(hits===2)both.push(i);
  }
  const earliest=lanes.find(l=>l.first_late?.arrival===either[0]+1);
  const summary={schema:"ecg-qnx-reply-limit/v1",limit_ns:limit,pass:!either.length,
    packets_per_run:n,replies:n*2,over_limit:late[0].length+late[1].length,
    unique_arrivals_over:either.length,over_both_runs:both.length,
    first_late:earliest?{run:earliest.run,...earliest.first_late}:null,runs:lanes};
  return {summary,late,either,both};
}

export function applyReplyLimit(validation,pair,check){
  // Keep the display verdict immutable. A new result is deliberately
  // scoped to this check so a timing exploration cannot change a saved test.
  return {...validation,ipc:pair.ipc,reply:check.summary};
}
export const combinedPass=result=>result.pass&&(!result.reply||result.reply.pass);

export function limitNotes(check){
  const limit=replyLimitUS(check.limit_ns);
  return [
    "QNX reply limit "+limit+" µs · "+(check.pass?"PASS":"FAIL")+" · "+
      check.over_limit+" of "+check.replies+" replies exceeded the limit. Equality passes.",
    ...check.runs.map(run=>{
      const f=run.first_late;
      return "Run "+run.run+" · "+run.over_limit+" over limit. Maximum "+prettyUS(run.slowest.elapsed_ns)+
        " at arrival "+run.slowest.arrival+"."+(f?" First late reply at CSV line "+f.csv_line+
        ", packet #"+f.sequence+". It took "+prettyUS(f.elapsed_ns)+" and crossed the limit "+phaseLabel(f.crossed)+".":"");
    }),
    "Arrivals over the limit in both runs · "+check.over_both_runs+". "+
    "This checks recorded user-space round trips including scheduling. It cannot establish a worst-case bound or identify the cause of a delay."
  ];
}

// One row per arrival, even for repeated packet numbers or a valid zero.
// The identical screen decisions are a prerequisite of verifiedReplies.
export function replyCSV(pair,check){
  const {traces,ipc}=pair,limit=check.summary.limit_ns;
  const header=["arrival","csv_line","sequence","expected","displayed","display_pass","limit_ns"];
  for(const key of ["run_1","run_2"])
    for(const part of ["to_receive_ns","in_receiver_ns","to_return_ns","elapsed_ns","over_ns","crossed"])
      header.push(key+"_"+part);
  const lines=[header.join(",")];
  for(let i=0;i<ipc.packets;i++){
    const [a,b]=traces.map(t=>replyPoint(t,i,limit));
    const values=[a.arrival,a.csv_line,a.sequence,a.expected,a.displayed,a.display_pass,limit];
    for(const p of [a,b])values.push(p.to_receive_ns,p.in_receiver_ns,p.to_return_ns,p.elapsed_ns,p.over_ns,p.crossed);
    lines.push(values.join(","));
  }
  return lines.join("\n")+"\n";
}
