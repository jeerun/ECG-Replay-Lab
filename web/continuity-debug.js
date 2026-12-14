// The timeline contains only timestamps emitted by native/continuity.c.
// It does not infer scheduler states or claim to stop a running process.
import {period} from "./continuity-data.js";
import {$,put,number,ms,sec} from "./continuity-display.js";

const roles={M:"Primary",E:"Pulse standby",P:"Poll standby"};
const sourceURL="https://github.com/jeerun/ECG-Replay-Lab/blob/main/native/continuity.c";
const checkpoints=[
  ["pulse","Disconnect pulse"],["confirm","Dead connection"],["active","Activation reply"],
  ["backup","First backup"],["gap","Gap ends"],["late","Late · all paths"],
  ["sent","Before MsgSend"],["receive","Frame received"],["ack","Before MsgReply"],
  ["exit","Publisher exit"]
];

export function observedSteps(run){
  const {M,E,P}=run.workers;
  const steps=[];
  const start=M.frames[0].received;
  // Source is hash-pinned on load. Each line points at a timestamp, rather
  // than claiming to have measured the instruction that follows it.
  function add(at,path,line,src,title,values,...tags){
    if(at>=start)steps.push({at,path,line,src,title,values,tags});
  }
  for(const worker of [M,E,P]){
    const path=worker.id;
    const {exit,arm,checks}=worker;
    const label=roles[path],process=label+" · PID "+worker.pid;
    if(path!=="M"){
      const next=number(arm.first);
      add(arm.sent,path,arm.line,131,"Before activation request","Supervisor "+run.pid+" → "+process);
      add(arm.received,path,arm.line,85,"Standby received request",process+" · next "+next);
      add(arm.reply,path,arm.line,133,"Activation reply received","Supervisor "+run.pid+" · "+label+" starts at "+next,"active");
      for(const check of checks){
        const pulse=path==="E";
        add(check.received,path,check.line,178,pulse?"Disconnect pulse received":"Poll timer received",
          "Supervisor "+run.pid+" · code "+check.code+" · value "+check.value,pulse?"pulse":"tick");
        add(check.checked,path,check.line,192,check.gone?"Dead connection confirmed":"Connection checked",
          "coid "+check.found+" · flags "+check.flags+(check.gone?" · _NTO_COF_DEAD":" · attached"),
          check.gone?"confirm":"alive");
      }
    }
    for(const f of worker.frames){
      if(f.id!==path)continue;
      const label=number(f.seq);
      const tags=["receive"];
      if(f===worker.first){
        tags.push("backup");
        if(worker.missed)tags.push("gap");
      }
      if(f.delay>period)tags.push("late");
      add(f.sent,path,f.line,99,"Before sending "+label,process+" · "+ms(f.dispatch,6)+" after due","sent");
      add(f.received,path,f.line,178,"Frame "+label+" received",
        "From PID "+worker.pid+" · "+ms(f.delay,6)+" after due",...tags);
      add(f.reply,path,f.line,209,"Before acknowledging "+label,
        "Supervisor "+run.pid+" → "+roles[path]+" · seq "+f.seq,"ack");
    }
    add(exit.mark,path,exit.line,106,label+" exit marker","PID "+worker.pid+" · exit status "+exit.status,"exit");
  }
  steps.sort((a,b)=>a.at-b.at||a.line-b.line||a.src-b.src);
  return steps;
}

export function atStep(steps,ns){
  let begin=0,end=steps.length;
  while(begin<end){
    const mid=(begin+end)>>>1;
    if(steps[mid].at<=ns)begin=mid+1;else end=mid;
  }
  return begin-1;
}

export function sourceDebug(study,run,move){
  const steps=observedSteps(run);
  const source=study.doc.source.split("\n");
  const pane=$("debug");
  const before=$("back-step"),after=$("next-step"),point=$("break-on"),go=$("next-hit");
  const last=point.value;
  const hits=new Map();
  let current=-2,raw=false;
  point.replaceChildren();
  for(const [id,name] of checkpoints){
    const list=steps.map((s,i)=>s.tags.includes(id)?i:-1).filter(i=>i>=0);
    hits.set(id,list);
    const option=document.createElement("option");
    option.value=id;option.textContent=name+" · "+list.length;option.disabled=!list.length;
    point.append(option);
  }
  point.value=hits.get(last)?.length?last:"pulse";
  before.onclick=()=>move(steps[current-1]);
  after.onclick=()=>move(steps[current+1]);
  go.onclick=()=>{
    const list=hits.get(point.value);
    move(steps[list.find(i=>i>current)??list[0]]);
  };
  function render(){
    const step=steps[current];
    const line=step.src;
    put("stop-name",step.title);put("variables",step.values);
    put("debug-time",sec(step.at,9));put("obs-index",(current+1)+" / "+steps.length);
    put("debug-file","continuity.c · "+line+" ↗");
    $("debug-file").href=sourceURL+"#L"+line;
    const toggle=$("raw");
    put("raw",raw?"View C":"Raw · "+step.line);
    toggle.setAttribute("aria-pressed",String(raw));
    toggle.title=raw?"Return to the timestamp in C":"Show the complete transcript row";
    const code=$("statement");code.replaceChildren();
    code.dataset.raw=String(raw);
    if(raw)code.textContent=run.name+".txt   /   line "+step.line+"\n"+run.lines[step.line-1];
    else{
      for(let n=line-1;n<=line+2;n++){
        const row=document.createElement("span");
        const no=document.createElement("i");no.textContent=String(n);
        row.append(no,source[n-1].trim()||" ");
        if(n===line)row.className="ct-current-line";
        code.append(row);
      }
    }
    code.scrollTop=code.scrollLeft=0;
    before.disabled=!current;after.disabled=current===steps.length-1;
    pane.dataset.event=step.tags[0]??"arm";
    pane.dataset.line=step.line;
    pane.dataset.source=line;
  }
  $("raw").onclick=()=>{raw=!raw;render();};
  return (ns,preferred)=>{
    // Multiple stamps may share one clock tick. Prefer an explicitly
    // selected observation, otherwise use the last entry at that time.
    const i=preferred?.at===ns?steps.indexOf(preferred):atStep(steps,ns);
    if(i<0||i===current)return;
    current=i;render();
  };
}
