// The classifier chooses questions to answer. Only verified, local records
// provide numbers, code, destinations or check results.
import {trainTopics,safeQuestion} from "./evidence-topics.js";
import {checkReplies,replyPoint,prettyUS,replyLimitUS,phaseLabel} from "./reply-limit.js";

const examples={
  delay:["why was the reply late", "where was the time spent", "why is this slow",
    "which interval crossed the deadline", "is the receiver slow or the return",
    "where was the delay introduced", "why did this fail", "explain this packet",
    "what happened", "what caused the spike", "break down the latency", "show the bottleneck"],
  compare:["compare both runs", "how different were the two replies", "what changed in run two",
    "run 1 versus run 2", "compare round trip times", "how much faster was the other run",
    "what is the difference between both runs"],
  display:["does the screen show the correct value", "why is the wrong packet displayed",
    "did the display pass", "how can a correct display be late", "what was expected and shown",
    "did the receiver show the right number", "did the fix work", "correctness vs speed",
    "how many wrong displays", "does the time limit change the output"],
  overlap:["are late replies also wrong", "how many replies were correct but late",
    "can a missed display be on time", "does the delay explain the wrong displays",
    "show the overlap of late and wrong", "compare time against correctness",
    "which missed updates were also late", "do failures and delays coincide"],
  repeat:["does the delay repeat", "do both runs miss the same deadline",
    "is the same packet late twice", "is this reproducible in both runs",
    "how many packets failed in either run", "how many late replies", "are the misses consistent",
    "how often is it late", "which arrivals missed both times"],
  slowest:["which packet was the slowest", "show both peaks", "show the highest latency",
    "what was the maximum round trip", "worst case observed", "find the longest wait",
    "what limit would pass", "minimum passing threshold"],
  qnx:["what did QNX do", "how was this recorded", "which QNX process replied", "channel and PID",
    "how is the timing measured", "who sent and received the message", "what does MsgSend mean",
    "what is IPC", "how was the clock measured", "where do timestamps come from"],
  ci:["how do I reproduce this", "how to automate a regression check", "give me the command",
    "how do I run this in CI", "what does the exit code mean", "generate a csv file or junit report",
    "where is the developer kit", "what do I run next"],
  limits:["is this a guarantee", "is this live patient data", "limits and assumptions",
    "how reliable are these numbers", "does this prove a hard real time bound",
    "kernel scheduling root cause", "can I trust this on different hardware", "is this WCET",
    "what is the difference between packet age and reply limit"]
};
const model=trainTopics(examples);
export const replyTrainingSize=model.trainingSize;
export const replyTopics=Object.keys(examples);
export const validReplyPlan=plan=>Array.isArray(plan)&&plan.length>=1&&plan.length<=2&&
  new Set(plan).size===plan.length&&plan.every(k=>replyTopics.includes(k)||k==="unknown"&&plan.length===1);
const medical=/\b(?:diagnos\w*|symptoms?|medicines?|treatments?|patients?|doses?|prescribe|medical|therap\w*|disease\w*|stroke|surgery|clinical|cardiac|heart\s+attack)\b/i;
const amount=t=>t.toLocaleString("en-US");
const value=n=>n===null?"a blank display":"#"+n;
const elapsed=n=>n<1000?amount(n)+" ns":prettyUS(n);
export const limitLabel=n=>n%1000000===0?amount(n/1000000)+" ms":replyLimitUS(n)+" µs";
const card=(title,body,links=[],code)=>({title,body,links,code});
const jump=(pos,title)=>({kind:"jump",pos,title});
const link=(pos,j)=>({kind:"trace",pos,run:j,title:"View run "+(j+1)+" trace"});
const lateCount=s=>amount(s.over_limit)+" of "+amount(s.replies)+" replies exceeded "+limitLabel(s.limit_ns)+".";
const outcome=(result,summary)=>"Display "+(result.pass?"PASS":"FAIL")+" · Timing "+(summary.pass?"PASS":"FAIL");
const verdict=pass=>pass?"passed":"failed";

// Return integer nanoseconds only. No rounding, ambiguous units or guessing
// whether a number refers to a packet, a run, the age budget or a time.
export function proposedLimit(question){
  if(!/\b(?:what if|preview|suppose)\b/i.test(question)&&
      (!/\d/.test(question)||!/\b(?:limit|threshold|deadline|budget)\b|\d\s*[a-zµμ]/i.test(question)))return null;
  if(!/\b(?:what if|would .{0,30}(?:pass|fail|limit)|preview|try|test|suppose|raise|lower|set|change|instead|how about)\b/i.test(question))
    return null;
  if(/\b(?:age|faster|slower|increase by|reduce by|by|instead of|subtract|add|speed up|delay by)\b/i.test(question))return false;
  const found=[...question.matchAll(/(?<![\w.,+-])(\d+(?:,\d{3})*)(?:\.(\d+))?\s*(ns|[uµμ]s|ms|nanoseconds?|microseconds?|milliseconds?)\b/gi)];
  if(found.length!==1||/\d/.test(question.replace(found[0]?.[0]||"","").replace(/(?:packet\s*|arrival\s*|line\s*|#)\d+/ig,"")))return false;
  const [,raw,fraction="",unit]=found[0];
  if(raw.includes(",")&&!/^[1-9]\d{0,2}(?:,\d{3})+$/.test(raw))return false;
  const digits=/^m(?:s|illi)/i.test(unit)?6:/^n/i.test(unit)?0:3;
  if(fraction.length>digits)return false;
  const ns=Number(raw.replaceAll(",","")+fraction.padEnd(digits,"0"));
  return Number.isSafeInteger(ns)&&ns>=1&&ns<=60000000000?ns:false;
}
function resolvePos(pair,pos,q){
  const matches=[...q.matchAll(/(?:\b(?:packet|seq(?:uence)?|arrival|(?:csv )?line)\s*#?|#)\s*(-?\d(?:[\d,]*\d)?(?:\.\d+)?)/gi)];
  if(matches.length===0)return {pos};
  if(matches.length>1||!/^(?:\d+|[1-9]\d{0,2}(?:,\d{3})+)$/.test(matches[0][1]))
    return {error:"Use one exact packet number, arrival or CSV line per question."};
  const n=Number(matches[0][1].replaceAll(",",""));
  if(/^(?:arrival|(?:csv )?line)/i.test(matches[0][0])){
    const i=n-(/line/i.test(matches[0][0])?2:1);
    return i>=0&&i<pair.ipc.packets?{pos:i}:{error:"That row is outside the two logs."};
  }
  const rows=pair.traces[0].run.rows;
  const ids=[];
  for(let i=0;i<rows.length;i++)if(rows[i].seq===n)ids.push(i);
  if(!ids.length)return {error:"That packet number was not recorded. Use an arrival or CSV line from this capture."};
  if(ids.length>1)return {error:"Packet #"+n+" appears "+amount(ids.length)+" times. Ask about a specific arrival, for example arrival "+(ids[0]+1)+"."};
  return {pos:ids[0]};
}

export function replyQuestion(state,q){
  if(!safeQuestion(q))return {direct:card("Check the question","Enter an engineering question without contact details or API credentials.")};
  if(medical.test(q))return {direct:card("Engineering use only","These records test a packet receiver. They cannot assess health or guide treatment.")};
  const runs=[...q.matchAll(/\b(?:run|attempt|recording)\s*#?\s*(\d+)\b/ig)].map(m=>Number(m[1]));
  if(/\bfirst (?:run|attempt|recording)\b/i.test(q))runs.push(1);
  if(/\bsecond (?:run|attempt|recording)\b/i.test(q))runs.push(2);
  if(runs.some(n=>n!==1&&n!==2))return {direct:card("Check the run","There are two verified recordings. Choose run 1 or run 2.")};
  const run=new Set(runs).size===1&&!/\bboth\b|\bruns?\s*1\s*(?:and|vs\.?|versus|&|or)\s*2\b/i.test(q)?runs[0]-1:null;
  const {pos,error}=resolvePos(state.pair,state.pos,q);
  if(error)return {direct:card("Check the packet",error)};
  const ns=proposedLimit(q);
  if(ns===false)return {direct:card("Specify one reply limit","Try “What if the limit were 2 ms?” Use a single absolute time in ns, µs or ms between 1 ns and 60,000,000 µs.")};
  if(ns!==null){
    const {pair,check,result}=state,old=check.summary;
    const preview=ns===old.limit_ns?check:checkReplies(pair,ns);
    const s=preview.summary;
    const links=ns===old.limit_ns?[]:[{kind:"limit",ns,title:"Apply "+limitLabel(ns)}];
    if(s.first_late)links.push(jump(s.first_late.arrival-1,"View arrival "+s.first_late.arrival));
    return {direct:card("Preview at "+limitLabel(ns)+" · "+outcome(result,s),
      lateCount(s)+" "+(ns===old.limit_ns?"That is the active limit.":
        "The active "+limitLabel(old.limit_ns)+" check has "+amount(old.over_limit)+" late. The preview leaves the current limit unchanged.")+
      " Equality passes. The same display decisions were checked.",links)};
  }
  return {pos,run,plan:()=>replyLocalPlan(q)};
}

export function replyLocalPlan(q){
  if(!safeQuestion(q))return ["unknown"];
  if(medical.test(q))return ["limits"];
  const late=/\b(?:late|delays?|slow|timely|on time|tardy|miss(?:es|ed|ing)? (?:the |their |a )?(?:deadline|limit|budget)s?|(?:over|exceed\w*) (?:the |a )?(?:limit|threshold|budget|deadline))\b/i.test(q);
  if(/\b(?:guarantee\w*|prove\w*|deterministic|worst.case bound|wcet|scheduler|root cause)\b/i.test(q))return ["limits",...(/\b(?:delay|late|slow|spike)\b/i.test(q)?["delay"]:[])];
  if(late&&/\b(?:how many|count|tally|which replies|what fraction|breakdown)\b/i.test(q)&&
    /\b(?:correct|right|incorrect|wrong|errors?|accurate|valid|correctly)\b/i.test(q))return ["overlap"];
  if(/\b(?:phase|interval|part|stage|segment|portion)\b/i.test(q)&&
    /\b(?:limit|deadline|budget|over|exceed\w*|cross\w*|late|slow|took|time)\b/i.test(q))return ["delay"];
  if(/\b(?:overlap|coincide)\b/i.test(q)||
    /\b(?:wrong|incorrect|errors?|missed displays?|missed updates?)\b/i.test(q)&&/\b(?:late|timely|on time|delays?|deadlines?|slow)\b/i.test(q)||
    /\bhow many\b/i.test(q)&&/\bcorrect\b/i.test(q)&&/\blate\b/i.test(q))return ["overlap"];
  if(/\b(?:pid|channel|connection id|msgsend|msgreceive|msgreply|ipc)\b/i.test(q)||
    /\b(?:process|receiver|worker)\b/i.test(q)&&/\b(?:which|who)\b/i.test(q))return ["qnx"];
  if(/\b(?:where|why|was|is|how long)\b/i.test(q)&&/\b(?:run|attempt|recording)\b/i.test(q)&&
    /\b(?:late|slow|delay|spike)\b/i.test(q)&&!/\bboth\b/i.test(q))return ["delay"];
  if(/^(?:why did this pass or fail|what failed|why did this fail|why did it fail)\??$/i.test(q))return ["display","delay"];
  if(/\b(?:maximum|max|peak|slowest|longest|worst|minimum passing)\b/i.test(q))return ["slowest"];
  if(/\b(?:repeat\w*|twice|how (?:many|often).*late)\b/i.test(q))return ["repeat"];
  if(/\b(?:ci|junit|cli|exit code|command|reproduce)\b/i.test(q))return ["ci"];
  if(/\b(?:compare|versus|difference|changed)\b/i.test(q)&&/\b(?:times?|runs?|both|timings?)\b/i.test(q))return ["compare"];
  if(/\b(?:delay|late|spike|latency|cross\w*|slow|fail\w*|time|timing|deadline|limit)\b/i.test(q)&&/\b(?:correct|value|display|screen|right)\b/i.test(q))return ["display","delay"];
  if(/\b(?:why|where|cause\w*)\b/i.test(q)&&/\b(?:late|delay|slow|fail\w*|spike|time spent)\b/i.test(q))return ["delay"];
  if(/^(?:(?:show|explain|inspect|check)\s+)?(?:packet|arrival|(?:csv )?line|#)\s*#?[\d,]+\s*[.?!]?$/i.test(q))return ["delay"];
  return model.localPlan(q);
}

// Index the first supporting message in each cell. Counting individual
// replies makes the four cells add up to the number of timed exchanges.
function outcomes(pair,limit,run,focus){
  const buckets=["On time, correct","Late, correct","On time, wrong","Late, wrong"]
    .map(title=>({title,count:0,first:null}));
  for(const [j,t] of pair.traces.entries()){
    if(run!==null&&run!==j)continue;
    for(let i=0;i<t.times.length;i++){
      const b=buckets[(t.run.rows[i].wrong?2:0)+(t.times[i].elapsed>limit?1:0)];
      b.count++;b.first??=link(i,j);
    }
  }
  const count=run===null?pair.ipc.packets*2:pair.ipc.packets;
  const overlap=buckets[3].count;
  const selected=pair.traces[0].run.rows[focus];
  const late=pair.traces.filter((t,j)=>(run===null||j===run)&&t.times[focus].elapsed>limit).length;
  const timing=run===null?["on time twice","late once","late twice"][late]:late?"late":"on time";
  return {...card((run===null?"Both runs":"Run "+(run+1))+" · "+amount(count)+" replies",
    "Packet #"+selected.seq+" at arrival "+(focus+1)+" was "+timing+" with "+(selected.wrong?"a wrong":"the correct")+" display. "+
    (overlap?amount(overlap)+(overlap===1?" reply was":" replies were")+" both late and wrong.":"No reply was both late and wrong.")+
    " Select a count to inspect the first matching message."),buckets};
}

export function replyAnswer(state,pos,plan,command,run=null){
  const {pair,check,result}=state,s=check.summary,limit=s.limit_ns;
  if(!validReplyPlan(plan)||!Number.isInteger(pos)||pos<0||pos>=pair.ipc.packets)throw Error("Invalid evidence selection.");
  if(![null,0,1].includes(run))throw Error("Invalid recording number.");
  const [a,b]=pair.traces.map(t=>replyPoint(t,pos,limit)),j=run??(a.elapsed_ns>=b.elapsed_ns?0:1);
  const p=j?b:a,delta=Math.abs(a.elapsed_ns-b.elapsed_ns);
  const title="Packet #"+a.sequence+" · CSV line "+a.csv_line;
  const location=pos===state.pos?[]:[jump(pos,"Select #"+a.sequence)];
  const next=(i,label)=>i===undefined?[]:[jump(i,label+" · #"+pair.traces[0].run.rows[i].seq)];
  const wrong=pair.traces[0].run.mismatches;
  const details=()=>card(title+" · Run "+(j+1),
    (p.over_ns?"The reply took "+prettyUS(p.elapsed_ns)+", "+prettyUS(p.over_ns)+" over "+limitLabel(limit)+". It crossed the limit "+phaseLabel(p.crossed)+".":
      (a.over_ns||b.over_ns?"Only run "+(j+1)+" met ":"Both runs met ")+limitLabel(limit)+" for this arrival. Run "+(j+1)+" took "+prettyUS(p.elapsed_ns)+".")+
    " Send to receive took "+elapsed(p.to_receive_ns)+", the receiver interval "+elapsed(p.in_receiver_ns)+
    " and the return "+elapsed(p.to_return_ns)+". These intervals include scheduling. They cannot identify the cause.",
    [...location,link(pos,j),...(!p.over_ns?next(check.either[0],"First late"):[])]);
  const facts={
    delay:details,
    compare:()=>card(title,"Run 1 took "+prettyUS(a.elapsed_ns)+". Run 2 took "+prettyUS(b.elapsed_ns)+". "+
      (delta?"Run "+(a.elapsed_ns>b.elapsed_ns?1:2)+" took "+prettyUS(delta)+" longer.":"The two recorded durations are equal.")+
      " Both runs showed "+value(a.displayed)+". "+(a.over_ns&&b.over_ns?"Both exceeded the limit.":a.over_ns||b.over_ns?"Only run "+(a.over_ns?1:2)+" was late.":"Both met the limit."),
      [...location,link(pos,0),link(pos,1)]),
    display:()=>card(outcome(result,s),title+" expected "+value(a.expected)+". Both runs showed "+value(a.displayed)+
      ". "+amount(wrong.length)+" of "+amount(s.packets_per_run)+" displays in each full run were wrong. "+
      (!result.pass&&!wrong.length?"A separate display check failed. See the report. ":"")+
      lateCount(s)+" The two checks are independent. Changing the time limit cannot correct a displayed value.",
      [...location,...next(wrong[0],"First wrong display"),...next(check.either[0],"First late")]),
    overlap:()=>outcomes(pair,limit,run,pos),
    repeat:()=>card("Late in both runs · "+amount(s.over_both_runs),lateCount(s)+" Run 1 had "+amount(s.runs[0].over_limit)+
      " late and run 2 had "+amount(s.runs[1].over_limit)+". "+
      amount(s.unique_arrivals_over-s.over_both_runs)+" arrivals were late only once. This matches rows by arrival, even for repeated packet numbers.",
      [...next(check.both[0],"First late twice"),...next(check.either[0],"First late")]),
    slowest:()=>{
      const peaks=s.runs.map(r=>r.slowest),peak=Math.max(...peaks.map(v=>v.elapsed_ns));
      return card("Longest recorded reply",peaks.map((v,index)=>"Run "+(index+1)+" peaked at "+prettyUS(v.elapsed_ns)+" on packet #"+v.sequence+".").join(" ")+
        " The smallest allowed limit that passes timing on these recordings is "+limitLabel(Math.max(peak,1))+
        ". Use a limit set by your application. The maximum here gives no worst-case guarantee.",
        peaks.map((v,index)=>jump(v.arrival-1,"Run "+(index+1)+" · #"+v.sequence)));
    },
    qnx:()=>{
      const t=pair.traces[j];
      return card("QNX 8.0 · Run "+(j+1),"Client PID "+t.client+" used MsgSend to contact receiver PID "+t.receiver+
        " on channel "+t.channel+". The receiver timestamped "+title+" after MsgReceive and before MsgReply. "+
        "The client measured "+prettyUS(p.elapsed_ns)+" around MsgSend on the same monotonic clock. The CSV uses a separate clock.",
        [...location,link(pos,j)]);
    },
    ci:()=>card("Repeat the check in CI","The display check "+verdict(result.pass)+" and timing "+verdict(s.pass)+
      ". Expect exit "+(result.pass&&s.pass?"0":"1")+" with the same files. Exit 2 means invalid inputs or setup. Use the developer kit in a clean output folder.",
      [{kind:"instructions",title:"Open CI instructions"}],command),
    limits:()=>card("What the recording establishes","The QNX guest measured "+amount(s.replies)+
      " round trips around MsgSend. The "+limitLabel(limit)+" limit is an inclusive review setting. It does not change packet age or enforce a timeout on QNX. "+
      "These measurements cannot prove worst-case latency, isolate kernel time or establish safety for clinical use."),
    unknown:()=>card("Try a question about the two runs","Ask where a delay occurred, which display was wrong or whether both runs missed the same limit. You can also try “What if the limit were 2 ms?”")
  };
  return plan.map(k=>facts[k]());
}
