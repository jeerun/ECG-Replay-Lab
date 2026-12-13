// Event-level source mapping shared by the web lab and the VS Code adapter.
// Each point names a statement in the exact focused program. These are
// logical stops at completed events, not sampled instruction addresses.
import {raceEvents,raceGuards,raceOrders,raceOutput,raceProgram,raceSource,raceSteps} from "./pulse-race.js";

const events={S:["Queue","41","Handler","MsgSendPulse"],...raceEvents};
const yes=b=>b?"true":"false";
function find(lines,s){
  const row=lines.findIndex(line=>line.trim()===s);
  if(row===-1||lines.findIndex((line,k)=>k!==row&&line.trim()===s)!==-1)throw Error("Ambiguous C replay location.");
  return row+1;
}
export function debugProgram(study,id,guard,cpu=1){
  if(![1,2].includes(cpu))throw Error("Choose a QNX recording.");
  const source=raceSource(study.source,id,guard);
  const record=raceOutput(study,id,guard,cpu);
  const entry=raceProgram(study,id,guard);
  const lines=source.split("\n");
  const send=find(lines,'require(MsgSendPulse(coid[WATCH], 10, EXPIRED, msg.ticket) == 0, "inject pulse");');
  const close=find(lines,'require(MsgReply(incoming, 0, &reply, sizeof reply) == 0, "display acknowledgement");');
  const take=find(lines,"require(!held && MsgReceive(channel[WATCH], &p, sizeof p, NULL) == 0 &&");
  const check=find(lines,"return "+raceGuards[guard]+";");
  const anchors={S:send,O:send,C:close,F:close,D:take,N:take,K:check,T:check};
  const points=raceSteps(id,guard).map(s=>{
    const [verb,n,lane,api]=events[s.event],line=anchors[s.event];
    const fn=line===send?"open_request":line===close?"close_request":line===check?"should_warn":"watchdog";
    const ticket=s.pulse||s.held;
    const values={
      active:String(s.active),pending:String(Number(s.pending)),pulse:ticket?String(ticket):"—",
      "pulse == active":s.check?yes(s.pulse===s.active):"—",
      warn:s.check?yes(s.warn):"—",expected:s.check?yes(s.expected):"—",
      held:s.held?String(s.held):"—",queue:"["+s.queue.join(", ")+"]"
    };
    return {...s,lane,fn,api,name:verb+" "+n,line,values,recordLine:4+s.step};
  });
  return {source,record,entry,cpu,points,lines,word:raceOrders[id-1],guard,id,
    file:"race-"+id+"-"+guard+".c",locations:[check,take,send,close].sort((a,b)=>a-b)};
}

export function nextStop(program,step,direction,lines,stopOnFailure=true){
  if(![1,-1].includes(direction)||!Number.isInteger(step)||step<0||step>7)throw Error("Invalid replay step.");
  for(let i=step+direction;i>=0&&i<=7;i+=direction){
    const p=program.points[i];
    if(lines.has(p.line))return {step:i,reason:"breakpoint"};
    if(stopOnFailure&&!p.ok)return {step:i,reason:"exception"};
  }
  return {step:direction===1?7:0,reason:"step"};
}

export function replayConfig(order,guard,step,cpu=1,breakpoints=[]){
  const name=guard==="both"?"Check both conditions":"Test "+raceGuards[guard];
  return {type:"ecg-pulse",name:name+" · order "+order+" · step "+step,request:"launch",
    order,guard,step,cpu,breakpoints};
}

export function debugURL(program,step,breakpoints=[]){
  const q=new URLSearchParams({view:"sensors",replay:"watchdog",panel:"race",guard:program.guard,
    order:String(program.id),step:String(step),debug:"1"});
  if(program.cpu===2)q.set("cpu","2");
  if(breakpoints.length)q.set("breaks",[...breakpoints].sort((a,b)=>a-b).join(","));
  return "https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?"+q;
}
