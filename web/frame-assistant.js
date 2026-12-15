// Frame evidence stays on this device. Local and hosted classifiers select a
// question, never a number, destination, PID or decision.
import {trainTopics,safeQuestion} from "./evidence-topics.js";
import {step,endMs,joins,linkOf,events,allowed,blocked,describe,MATCH,PREROLL} from "./signal-link-data.js";
import {summary,incident,traceRows,lungRoutes,channelNames} from "./simulation-data.js";
import {pairStudy} from "./simulation-pairs.js";

const questions={
  explain:["why this value","why did it fail","what am I looking at","explain the current warning","why is this reading held","what failed in this frame","explain this signal","why is the oxygen wrong","what happened here","what does the selected number mean","why are two signals out of sync"],
  compare:["compare the clean run","which field changed","show expected versus received","what is different at the same time","what should this sample look like","compare packet identities"],
  scan:["find hidden errors","when do the digits lie","show silent failures","which faults look normal","scan every signal for trouble","misses across the whole recording","find the first hidden mismatch"],
  rules:["would the total pass","how do I fix this","test a safer rule","what if I only check the numbers","does the sum catch swapped lungs","which checks miss bad data","how do we prevent this"],
  recovery:["when does it recover","how long is it wrong","when is the first good sample","where does this failure end","count affected ticks","what is the duration of this fault"],
  ipc:["which QNX process replied","where are the kernel events","how long did IPC take","show the recorded trace","which line proves this","how does QNX work","what does MsgSend do"],
  limits:["is this an actual device","what cannot be inferred","is it a real time guarantee","is this synthetic","is the model live","limits of the simulation"]
};
const classifier=trainTopics(questions);
export const frameTopics=Object.keys(questions);
export const validFramePlan=p=>Array.isArray(p)&&p.length===1&&(frameTopics.includes(p[0])||p[0]==="unknown");

// Keep the visible follow-ups testable across the clean and injected runs.
export function framePrompts(active,topic){
  const special=active.index===3?"Would the total pass?":active.index===4?"How can I fix this?":"Find hidden faults";
  const first=topic==="rules"?"Compare with clean":topic==="scan"?"Why this value?":special;
  return [first,"What did QNX do?",active.issue?"When does it recover?":"Find the swapped lungs"];
}

export function frameGuard(q){
  if(!safeQuestion(q))return "private";
  if(/\b(?:patient\w*|medic\w*|symptoms?|doses?|diagnos\w*|treat\w*|disease\w*|prescri\w*|clinical|surgery|therap\w*|emergency|heart attack|healthy|stroke|am I sick)\b/i.test(q))return "limits";
  return null;
}
export function frameLocalPlan(q){
  const guard=frameGuard(q);
  if(guard)return [guard==="limits"?"limits":"unknown"];
  if(/\b(?:guarantee\w*|prove a bound|wcet|synthetic|live data|limitations?|hardware|root cause|scheduler|what is ecg replay lab)\b/i.test(q))return ["limits"];
  if(/\b(?:all signals|all channels|scan|whole (?:run|recording))\b/i.test(q))return ["scan"];
  if(/\b(?:recover\w*|how many ticks|how long (?:is|was|did) (?:it|this|the fault|the error|the failure|the mismatch|the signal)|first (?:valid|good)|duration|when (?:does|did) .*end)\b/i.test(q))return ["recovery"];
  if(/\b(?:sum|total|add(?:s|ed)? up|fix\w*|guard|safer|rules?|prevent\w*|catch\w*|only check\w*|would .*pass)\b/i.test(q))return ["rules"];
  if(/\b(?:ipc|kernel|process\w*|trace|line|pid|msgsend|msgreply|msgreceive|server|publisher|channel id|timing|latency|qnx|evidence)\b/i.test(q))return ["ipc"];
  if(/\b(?:compar\w*|expected|reference|differ\w*|changed|versus|vs)\b/i.test(q))return ["compare"];
  if(frameTarget(q,"explain"))return ["explain"];
  if(/\b(?:hidden|silent|invisible|look(?:s)? (?:fine|normal|valid))\b/i.test(q))return ["scan"];
  if(frameMoment(q))return ["explain"];
  if(/\bclean\b/i.test(q))return ["compare"];
  if(/\b(?:wrong|held|withheld|swap\w*|happened|fail(?:s|ed|ure)?|warning|this (?:value|reading|frame|number)|sp[o0]2|oxygen|wrist|fault|mistake)\b/i.test(q))return ["explain"];
  return classifier.localPlan(q).slice(0,1);
}
export function frameTarget(q,topic){
  if(frameGuard(q)||["scan","limits","unknown"].includes(topic))return null;
  const matches=[
    ["source",/\b(?:brain|cerebral)\b.*\b(?:pid|wrong|worker|source|fault)|\bwrong (?:brain|worker)\b/i],
    ["hold",/\b(?:frozen|stuck|stale) (?:aort\w+|heart)|\baorta\w* .*?(?:stuck|frozen|freez\w*|stopp\w*)\b/i],
    ["swap",/\b(?:swap\w*|crossed|reversed|wrong side|traded places|(?:total|sum) (?:matches|looks)|lung (?:total|sum))\b/i],
    ["cycle",/\b(?:old|late|stale|delayed|repeated) wrist (?:pressure|cycle)|wrist pressure .*?(?:late|repeat\w*)/i],
    ["drop",/\bankle\b.*(?:fail|loss|miss|drop|lost)|\b(?:lost|missing|dropped) ankle/i],
    ["clock",/\b(?:clock drift|breath\w* (?:clock|drift)|drift\w* lung)/i],
    ["bit",/\b(?:one.bit|single bit|precision|least significant|flipp?ed bit|rounding)/i],
    ["contact",/\b(?:contact|quality flag)\b/i],
    ["binding",/\b(?:wrong beat|wrong heartbeat|wrong wrist id|98\s*%|stale oxygen|old oxygen|oxygen (?:tag|id|sample|fault|wrong)|mismatched oxygen)/i]
  ].filter(([,pattern])=>pattern.test(q));
  return matches.length===1?matches[0][0]:null;
}
// Only a time explicitly typed by the user can override the paused cursor.
// Accept exact 4 ms ticks. Never silently round or clamp a request.
export function frameMoment(q){
  if(typeof q!=="string")return null;
  const times=[...q.matchAll(/\b(?:at|time|to|near|around)\s+([-+]?(?:\d+(?:[.,]\d+)*|\.\d+))\s*(ms|milliseconds?|s|secs?|seconds?)\b/gi)];
  if(!times.length)return null;
  const [,value,unit]=times[0],seconds=!/^m/i.test(unit);
  const valid=seconds?/^(?:\d+|\d*\.\d{1,3})$/:/^\d+$/;
  const ms=Math.round(Number(value)*(seconds?1000:1));
  const clean=/\bclean run\b/i.test(q),faults=/\bfault(?:s|y)? run\b/i.test(q);
  if(times.length!==1||clean&&faults||!valid.test(value)||ms>endMs||ms%step)
    return {error:"Enter one exact tick from 0 to "+endMs+" ms in "+step+" ms steps. Try “What happened at 2.380 s in the fault run?”"};
  return {ms,mode:clean?"clean":faults?"faults":null};
}
export function locateFrame(context,target,topic,moment=null){
  if(moment&&!["scan","limits","unknown"].includes(topic)){
    if(moment.error)throw Error(moment.error);
    return frameContext(context.proof,{ms:moment.ms,mode:moment.mode||context.mode,slot:context.slot});
  }
  if(target===null)return context;
  const issue=events.find(v=>v.id===target);
  if(!issue||["scan","limits","unknown"].includes(topic))throw Error("Unsupported replay event.");
  if(context.mode==="faults"&&context.ms>=issue.start&&context.ms<issue.end&&
    context.index===linkOf[issue.slot])return context;
  return frameContext(context.proof,{mode:"faults",ms:issue.start,slot:issue.slot});
}
const num=n=>n.toLocaleString("en-US");
export const frameTime=t=>(t/1000).toFixed(3)+" s";
const at=(ms,slot,mode="faults",topic="explain")=>({ms,slot,mode,topic});
const action=(label,id,position)=>({label,id,position});
const jump=(text,position)=>action(text,"frame",position);
const base=(label,title,body,metrics=[],actions=[])=>({label,title,body,metrics,actions});
const trace=()=>action("Replay IPC","replay");
const inspect=()=>action("Open QNX trace","trace");
const frameIndex=new WeakMap();
const pairIndex=new WeakMap();

// A miss is a tick at which a failing join would be released by the
// weaker rule. A stalled packet can affect several screen refreshes.
export function scanFrames(run){
  if(frameIndex.has(run))return frameIndex.get(run);
  const results=joins.map((join,i)=>({name:join.name,i,failed:0,hidden:0,fields:0,first:null}));
  let affected=0,hidden=0;
  for(const row of run.rows){
    let any=false,missed=false;
    for(const v of results){
      if(!blocked(row.results[v.i]))continue;
      any=true;v.failed++;
      if(allowed(row,v.i,"fields"))v.fields++;
      if(!allowed(row,v.i,"numbers"))continue;
      v.hidden++;missed=true;
      const slot=joins[v.i].slots.find(k=>row.masks[k])??joins[v.i].slots[0];
      v.first??=at(row.ms,slot);
    }
    if(any)affected++;
    if(missed)hidden++;
  }
  const scan={results,affected,hidden,count:run.rows.length};
  frameIndex.set(run,scan);
  return scan;
}
export function lungStudy(proof){
  if(!pairIndex.has(proof))pairIndex.set(proof,pairStudy(proof));
  return pairIndex.get(proof);
}

export function frameContext(proof,state){
  const {mode,ms}=state,run=proof.runs[mode],row=run.rows[ms/step],issue=incident(row);
  const slot=issue&&!blocked(row.results[linkOf[state.slot]])?issue.slot:state.slot;
  const index=linkOf[slot],result=row.results[index];
  const info=describe(run.rows,row,slot);
  return {proof,mode,ms,run,row,issue,slot,index,result,info,name:joins[index].name};
}

export function frameAnswer(c,topic){
  const {proof,mode,ms,run,row,issue,slot,index,result,info,name}=c;
  const lung=index===3,wrist=index===4;
  const rules=()=>action(lung?"Test all four rules":wrist?"Test wrist rules":"Compare rules",lung?"lung":wrist?"wrist":"rules");
  const metrics=[[info.one,info.x],[info.two,info.y]];
  const fail=blocked(result),scan=scanFrames(proof.runs.faults);
  const weak=scan.results[index];
  const other=mode==="faults"?"clean":"faults";
  const otherLabel=other==="clean"?"Clean run":"Fault run";
  const sameTime=jump(otherLabel,at(ms,slot,other,"compare"));
  if(topic==="scan"){
    const hits=scan.results.filter(s=>s.hidden).sort((a,b)=>a.first.ms-b.first.ms);
    return {...base("Fault run · "+num(scan.count)+" display ticks",
      num(scan.hidden)+" ticks could look normal",
      "A rejected link still showed matching digits. Select a row for its first miss. Ticks shared by several links count once."),
      bars:hits.map(r=>({label:r.name,value:r.hidden,of:r.failed,position:r.first})),caption:"Missed by digits alone / rejected ticks"};
  }
  if(topic==="ipc"){
    const exchanges=traceRows(run,row);
    const e=exchanges[wrist?1:0];
    return base("QNX 8.0 · "+e.name+" · "+frameTime(e.ms),"Publisher "+e.pid+" → server "+run.server,
      "The kernel recorded send L"+e.send+", receive L"+e.receive+" and reply L"+e.reply+". The application checks the signal. The event span uses a separate clock from the simulation.",
      [["Send to reply",e.us+" µs"],["Channel",String(e.ch)]],[trace(),inspect()]);
  }
  if(topic==="recovery"){
    if(result===PREROLL)return base("Buffering","Waiting for source history",info.text,metrics,[inspect()]);
    const rows=run.rows;
    let lo=ms/step,hi=lo;
    if(!fail){
      const next=rows.find(r=>r.ms>ms&&blocked(r.results[index]));
      return base(name,"This link is passing",next?"The next rejected tick is at "+frameTime(next.ms)+".":"The rest of this run has no rejection on this link.",metrics,
        [next?jump("Next failure",at(next.ms,slot,mode)):action("Find hidden faults","scan"),inspect()]);
    }
    while(lo>0&&blocked(rows[lo-1].results[index]))lo--;
    while(hi<rows.length&&blocked(rows[hi].results[index]))hi++;
    const recovered=rows[hi]?.results[index]===MATCH;
    return base("Consecutive rejected ticks · "+name,(hi-lo)*step+" ms withheld",
      "The link failed on "+num(hi-lo)+" consecutive "+step+" ms display ticks. "+
      (recovered?"It first passed again at "+frameTime(hi*step)+".":"No recovery is recorded in this window."),
      [["First rejected",frameTime(lo*step)],["Last rejected",frameTime((hi-1)*step)]],
      [jump("First rejection",at(lo*step,slot,mode)),...(recovered?[jump("See recovery",at(hi*step,slot,mode))]:[])]);
  }
  if(topic==="rules"&&lung){
    const {scores}=lungStudy(proof);
    const total=scores[0],strict=scores.at(-1);
    return {...base("Two runs · "+total.count+" pairs · 20 ms per pair",
      "A total alone misses "+total.missed+" of "+total.errors,
      "Swapping sides preserves the sum. Checking every field catches "+(strict.errors-strict.missed)+" bad pairs and blocks "+strict.hidden+" good ones.",
      [],[rules(),jump("First miss",at(total.first,2))]),
      bars:scores.map(s=>({label:s.label,value:s.missed,of:s.errors,position:s.first===null?null:at(s.first,2)})),
      caption:"Missed / bad pairs",native:true};
  }
  if(topic==="rules"){
    const actionList=[wrist?rules():inspect(),...(weak.first?[jump("First hidden miss",weak.first)]:[])];
    return base("Fault run · "+name,"Digits miss "+num(weak.hidden)+" of "+num(weak.failed)+" rejected ticks",
      (wrist?"Bind each optical reading to the valid wrist sample at capture time. The wrist may update again before the next repaint.":
        "Compare the packet fields and the link to the source at publication. This test counts 4 ms display ticks, not individual messages."),
      [["Packet fields alone",num(weak.fields)+" missed"],["Reference",num(weak.failed)+" held"]],actionList);
  }
  if(topic==="compare"){
    const a=proof.runs.clean.rows[ms/step],b=proof.runs.faults.rows[ms/step];
    const clean=describe(proof.runs.clean.rows,a,slot),fault=describe(proof.runs.faults.rows,b,slot);
    const flag=blocked(b.results[index]);
    return base("Same model time · "+frameTime(ms),flag?fault.title:"Both runs agree on this link",
      flag?fault.text:clean.text,
      [["Clean run",a.results[index]===PREROLL?"Warming up":blocked(a.results[index])?"Held":"Pass"],
       ["Fault run",b.results[index]===PREROLL?"Warming up":flag?"Held":"Pass"]],
      [sameTime,inspect(),...(flag?[]:[action("Find hidden faults","scan")])]);
  }
  if(topic==="limits")return base("Software testing only","What this replay can establish",
    "Synthetic signals and recorded QNX messages let you test a display rule. They do not establish a clinical condition, a hardware timing guarantee or the cause of a scheduling delay.",[],[inspect()]);
  if(topic==="unknown")return base("No matching evidence","Ask about this simulation",
    "Select a signal or pause a fault. I can compare recorded inputs, find misleading values and open QNX messages.",[],[action("Find hidden faults","scan")]);
  if(topic!=="explain")throw Error("Unsupported frame topic.");
  if(fail){
    const pair=lung&&lungRoutes(row);
    const body=pair?.crossed?
      "The sum is still "+pair.sum+" mL. The left input carries the right channel ID and the right input carries the left. The monitor held both values.":info.text;
    return base("Held · "+name,info.title,body,metrics,[inspect(),...(lung||wrist?[rules()]:[action("Find recovery","recovery")])]);
  }
  const s=summary(row);
  if(issue||result===PREROLL)return base(name,info.title,info.text,metrics,[inspect()]);
  const title=s.missing?"The monitor is filling its history":s.valid+" of "+joins.length+" links match";
  return base(num(s.packets)+" valid packets · "+channelNames[slot],title,info.text,metrics,[action("Find hidden faults","scan"),inspect()]);
}
