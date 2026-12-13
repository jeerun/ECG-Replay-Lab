import {archive} from "./organ-order-kit.js";
import {raceReport,raceJUnit} from "./pulse-race.js";
import {debugProgram,debugURL,replayConfig,nextStop} from "./pulse-debug.js";

const adapterHash="88820eee191388815f612c91498fafaa19ae1ea9611c7b536a3879e95bf708b1";
const json=value=>JSON.stringify(value,null,2)+"\n";
async function digest(data){
  const bytes=typeof data==="string"?new TextEncoder().encode(data):data;
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
}

export async function pulseWorkspace(study,base64,id,guard,step,cpu,breakpoints){
  if(typeof base64!=="string"||base64.length>220000)throw Error("Invalid extension payload.");
  const extension=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
  if(await digest(extension)!==adapterHash)throw Error("Missing or altered debugger.");
  if(!Number.isInteger(step)||step<0||step>7)throw Error("Unknown step.");
  const current=debugProgram(study,id,guard,cpu);
  if(breakpoints.length>4||breakpoints.some(n=>!current.locations.includes(n)))throw Error("Unknown breakpoint.");
  const files={"ECG-Pulse.vsix":extension};
  const configurations=[];
  for(const policy of [guard,guard==="both"?"pending":"both"]){
    const program=debugProgram(study,id,policy,cpu);
    const report=raceReport(study,policy,id);
    const name=program.file.slice(0,-2);
    files[program.file]=program.source;
    files[name+".qnx.txt"]=program.record;
    files[name+".json"]=json(report);
    files[name+".xml"]=raceJUnit(report);
    configurations.push(replayConfig(id,policy,step,cpu,breakpoints));
  }
  files[".vscode/launch.json"]=json({version:"0.2.0",configurations});
  files["README.md"]="## ECG Replay Lab · Order "+id+" · Step "+step+"/7\n\n"+
    "[Open this step in 3D]("+debugURL(current,step,breakpoints)+") · QNX 8.0 · "+cpu+" vCPU\n\n"+
    "Open this folder in VS Code. Review the local extension and install ECG-Pulse.vsix with Extensions → … → Install from VSIX. "+
    "This unsigned package is optional. Its SHA-256 is "+adapterHash+". "+
    "The debugger reads recorded events only. It uses its own verified copy of the selected C source.\n\n"+
    "Press F5. Open Watchdog and compare pulse with active. Step Back rewinds one event. "+
    "Use the source gutter to stop at a mapped send, receive, reply or predicate. Continue and Reverse Continue "+
    "stop at those lines or incorrect checks. The second launch configuration changes the guard and keeps the order, step and guest.\n\n"+
    "To run changed code, compile a C file separately. A failed guard returns 1. "+
    "Run without --all for the selected order. Use Pulse race → Load run for a local --all result.\n\n"+
    "    cc -std=c11 -O2 "+current.file+" -o race\n    ./race --all > run.txt\n\n"+
    "The focused QNX output includes system and executable headers added during capture. "+
    "Each JSON and JUnit file covers all 22 orders for its guard. These controlled injections are separate from timer measurements.\n";
  files.SHA256SUMS=(await Promise.all(Object.keys(files).sort().map(async k=>await digest(files[k])+"  "+k+"\n"))).join("");
  return archive(Object.fromEntries(Object.entries(files).map(([k,v])=>["ECG-Pulse-"+id+"/"+k,v])));
}

export const debuggerBody=`<div id="pd-view" aria-label="C event debugger" hidden>
  <div id="pd-rail" role="group" aria-label="Recorded event positions"></div>
  <div class="pd-card">
    <div class="pd-head">
      <strong id="pd-file"></strong>
      <select id="pd-cpu" aria-label="QNX recording"><option value="1">1 vCPU</option><option value="2">2 vCPUs</option></select>
      <button id="pd-break" type="button" aria-label="Toggle breakpoint on current line">Breakpoint</button>
    </div>
    <div id="pd-source" role="region" aria-label="C source excerpt"></div>
    <div class="pd-nav" aria-label="Move through recorded events">
      <button id="pd-rewind" aria-label="Reverse continue" title="Previous breakpoint or incorrect check"><i></i>Run back</button>
      <button id="pd-back" aria-label="Step back" title="Previous event · Left arrow">Step back</button>
      <output id="pd-count"></output>
      <button id="pd-next" aria-label="Step forward" title="Next event · Right arrow">Step</button>
      <button id="pd-run" aria-label="Continue" title="Next breakpoint or incorrect check">Run<i></i></button>
    </div>
  </div>
  <div id="pd-watch" aria-label="Watchdog variables"></div>
</div>`;

function highlight(element,text){
  const token=/("[^"]*"|\b(?:static|void|int|return|struct|MsgReceive|MsgSendPulse|MsgReply|should_warn|require)\b|&&|==|\b\d+\b)/g;
  text.split(token).forEach((part,i)=>{
    if(!(i%2)){element.append(part);return;}
    const span=document.createElement("span");
    span.className=/^(Msg|should|require)/.test(part)?"pd-call":part.startsWith('"')?"pd-string":"pd-keyword";
    span.textContent=part;
    element.append(span);
  });
}

export function debugControls({data,extension,query,pick,note,download,stamp,active,pause}){
  const $=id=>document.getElementById("pd-"+id);
  const button=document.getElementById("race-debug");
  const kit=document.getElementById("race-ide");
  const root=document.getElementById("race-view");
  const points=[];
  let current,step=0,cpu=query.get("cpu")==="2"?2:1,enabled=query.get("debug")==="1"&&query.get("demo")!=="1";
  const raw=query.get("breaks")||"";
  const breaks=new Set(/^\d{1,3}(,\d{1,3}){0,3}$/.test(raw)?raw.split(",").map(Number):[]);
  const list=()=>[...breaks].sort((a,b)=>a-b);
  const make=(name,style,text="")=>{
    const el=document.createElement(name);
    el.className=style;el.textContent=text;
    return el;
  };
  function toggleBreak(){
    pause();
    const line=current.points[step].line;
    if(breaks.has(line))breaks.delete(line);else breaks.add(line);
    paint();stamp();
    note((breaks.has(line)?"Breakpoint added at ":"Breakpoint cleared at ")+"line "+line+". Run stops at a breakpoint or incorrect check.");
  }
  function move(direction){
    const pos=nextStop(current,step,direction,breaks);
    pick(pos.step);
    note(pos.reason==="step"?(direction===1?"End of recording":"Start of recording"):
      (pos.reason==="exception"?"Incorrect check":"Breakpoint")+" · line "+current.points[step].line);
  }
  for(let k=0;k<=7;k++){
    const b=make("button","pd-event");
    b.type="button";b.onclick=()=>pick(k);
    $("rail").append(b);points.push(b);
  }
  $("break").onclick=toggleBreak;
  $("back").onclick=()=>pick(step-1);
  $("next").onclick=()=>pick(step+1);
  $("run").onclick=()=>move(1);
  $("rewind").onclick=()=>move(-1);
  $("cpu").value=String(cpu);
  if(enabled)document.getElementById("race-cpu").value=String(cpu);
  $("cpu").onchange=()=>{
    cpu=Number($("cpu").value);
    document.getElementById("race-cpu").value=String(cpu);
    pick(step);
  };
  button.onclick=()=>{
    pause();
    enabled=!enabled;
    pick(step);
    note(enabled?"QNX replay · Click a line number to break on that action.":"");
  };
  kit.onclick=async()=>{
    if(!enabled||kit.disabled)return;
    pause();
    kit.disabled=true;
    const {id,guard}=current;
    try{
      const bytes=await pulseWorkspace(data,extension,id,guard,step,cpu,list());
      if(!active()||!enabled)return;
      download(bytes,"ECG-Pulse-"+id+"-"+guard+".zip","application/zip");
      note("Extract the folder, install the included VSIX in VS Code, then press F5.");
    }catch{
      if(active())note("Could not verify the VS Code kit. Open the original recording.");
    }finally{if(active())kit.disabled=false;}
  };
  function paint(){
    const s=current.points[step],bad=!s.ok;
    for(const [k,b] of points.entries()){
      const pt=current.points[k],stop=breaks.has(pt.line);
      const [verb,ticket]=pt.name.split(" ");
      b.replaceChildren(make("span","",verb),make("b","",ticket));
      b.dataset.lane=pt.lane;b.dataset.break=String(stop);
      b.dataset.error=String(!pt.ok);b.setAttribute("aria-current",String(k===step));
      b.title="Step "+k+" · "+pt.lane+" · "+pt.name+" · line "+pt.line+(stop?" · breakpoint":"");
      b.setAttribute("aria-label",b.title);
    }
    $("count").textContent=step+" / 7";
    $("back").disabled=$("rewind").disabled=!step;
    $("next").disabled=$("run").disabled=step===7;
    $("file").textContent=current.file;
    $("break").setAttribute("aria-pressed",String(breaks.has(s.line)));
    $("break").title="Toggle breakpoint · line "+s.line;
    const line=s.line;
    const source=$("source");
    source.replaceChildren();
    const before=s.check?5:2;
    const rows=current.lines.slice(line-before-1,line+(s.check?1:3));
    const indent=Math.min(...rows.filter(l=>l.trim()).map(l=>l.search(/\S/)));
    for(const [i,body] of rows.entries()){
      const row=make("div","pd-line");
      const n=line-before+i;
      const number=make(n===line?"button":"span","pd-num",String(n));
      if(n===line){
        row.classList.add("pd-active");
        number.type="button";number.onclick=toggleBreak;
        number.setAttribute("aria-label","Toggle breakpoint, line "+n);
        number.setAttribute("aria-pressed",String(breaks.has(n)));
      }
      const code=make("code","");
      highlight(code,body.slice(indent));
      row.append(number,code);source.append(row);
    }
    const watch=$("watch");
    watch.replaceChildren();
    for(const [name,expression] of [["active"],["pending"],["pulse"],["match","pulse == active"],["warn"],["expected"]]){
      const val=s.values[expression||name];
      const item=make("div","pd-cell");
      item.append(make("span","",name),make("b","",val));
      item.dataset.field=name;
      if(bad&&["pulse","active","warn"].includes(name))item.dataset.tone="bad";
      else if(s.check&&["warn","expected"].includes(name))item.dataset.tone="ok";
      if(expression)item.title=expression;
      watch.append(item);
    }
  }
  return {
    show(id,guard,position,local){
      if(local)enabled=false;
      step=position;
      root.dataset.debug=String(enabled);
      button.hidden=Boolean(local);
      button.setAttribute("aria-pressed",String(enabled));
      button.textContent=enabled?"Timeline":"Debug C";
      kit.hidden=$("view").hidden=!enabled;
      if(!enabled)return;
      if(!current||current.id!==id||current.guard!==guard||current.cpu!==cpu){
        current=debugProgram(data,id,guard,cpu);
        for(const n of breaks)if(!current.locations.includes(n))breaks.delete(n);
      }
      paint();
    },
    recording(value){
      if(value!==1&&value!==2)return;
      cpu=value;$("cpu").value=String(cpu);
      if(enabled){current=debugProgram(data,current.id,current.guard,cpu);paint();stamp();}
    },
    close(){enabled=false;},
    checkpoint(){return {enabled,breakpoints:list()};},
    restore({enabled:open,breakpoints}){
      enabled=open;breaks.clear();
      for(const line of breakpoints)breaks.add(line);
    },
    params(q){
      if(!enabled)return;
      q.set("debug","1");
      if(cpu===2)q.set("cpu","2");
      if(breaks.size)q.set("breaks",list().join(","));
    }
  };
}
