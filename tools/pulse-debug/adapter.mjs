// A single deterministic replay thread, with verified virtual C and text
// sources. The protocol never reads a path or executes a program from a request.
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {raceFiles,verifyRace} from "../../web/pulse-race.js";
import {debugProgram,debugURL,nextStop} from "../../web/pulse-debug.js";

export async function readStudy(){
  const files=await Promise.all(Object.entries(raceFiles).map(async([name,path])=>{
    const raw=await readFile(new URL("../../"+path,import.meta.url),"utf8");
    return [name,raw.replace(/\r\n/g,"\n")];
  }));
  return verifyRace(Object.fromEntries(files),s=>createHash("sha256").update(s).digest("hex"));
}

const capabilities={
  supportsConfigurationDoneRequest:true,supportsStepBack:true,supportsRestartRequest:true,
  supportsLoadedSourcesRequest:true,supportsBreakpointLocationsRequest:true,
  supportsExceptionInfoRequest:true,supportsEvaluateForHovers:true,supportsTerminateRequest:true,
  exceptionBreakpointFilters:[{filter:"mismatch",label:"Incorrect pulse decision",default:true}]
};

export function replayAdapter(study,send){
  let seq=0,offset=0,column=1,program,step,initial=0,mismatch=true,ended=false;
  const lines=new Set();
  const emit=(message)=>send({seq:++seq,...message});
  const event=(name,body={})=>emit({type:"event",event:name,body});
  const point=()=>program.points[step];
  function source(id){
    const code=id===1;
    const name=code?program.file:program.file.slice(0,-2)+".qnx.txt";
    return {sourceReference:id,name,path:name,
      origin:code?"Recorded program · C11":"Focused QNX output · "+program.cpu+" vCPU"};
  }
  function variables(ref){
    const s=point();
    switch(ref){
      case 1:return s.values;
      case 2:return {step:String(step),event:s.name,order:String(program.id),sequence:program.word,
        role:s.lane,operation:s.api,guard:program.guard,correct:String(s.ok),
        recordLine:String(s.recordLine),row:program.record.split("\n")[s.recordLine-1]};
      case 3:return {vCPUs:String(program.cpu),exit:String(program.entry.exit),
        sourceSHA256:program.entry.source,elfSHA256:program.entry.elf,
        outputSHA256:program.entry[program.cpu===1?"single":"dual"]};
      default:throw Error("Unknown scope.");
    }
  }
  function stopped(reason){
    const p=point();
    const desc="Step "+step+"/7 · "+p.lane+" · "+p.name+
      (p.check?(p.warn?" · alert":" · quiet")+(p.ok?" · correct":" · incorrect"):"");
    event("stopped",{reason,threadId:1,allThreadsStopped:true,description:desc,text:desc});
  }
  function finish(){
    if(!ended){ended=true;event("terminated");}
  }
  function command(req){
    if(req.type!=="request"||!Number.isInteger(req.seq))return;
    const {command:name,arguments:a={}}=req;
    const reply=(body={},message)=>emit({type:"response",request_seq:req.seq,command:name,
      success:!message,...(message?{message}:{body})});
    try{
      if(name==="disconnect"||name==="terminate"){reply();finish();return;}
      if(ended)throw Error("Replay closed.");
      if(name==="initialize"){
        offset=a.linesStartAt1===false?1:0;
        column=a.columnsStartAt1===false?0:1;
        reply(capabilities);
        return;
      }
      if(name==="launch"){
        const {order=16,guard="pending",step:cursor=4,cpu=1,breakpoints=[]}=a;
        if(!Number.isInteger(cursor)||cursor<0||cursor>7)throw Error("Step must be 0 to 7.");
        const selected=debugProgram(study,order,guard,cpu);
        if(!Array.isArray(breakpoints)||breakpoints.length>4||breakpoints.some(n=>!selected.locations.includes(n)))
          throw Error("Choose recorded source lines.");
        program=selected;
        initial=step=cursor;
        lines.clear();
        for(const n of breakpoints)lines.add(n);
        reply();
        event("initialized");
        event("output",{category:"console",output:"Recorded QNX events · order "+program.id+" · "+program.word+
          " · source lines mark completed actions. No target or user code runs.\n"});
        return;
      }
      if(!program)throw Error("Start a replay first.");
      const p=point();
      switch(name){
        case "configurationDone":reply();stopped("entry");break;
        case "threads":reply({threads:[{id:1,name:"Pulse replay · order "+program.id}]});break;
        case "loadedSources":reply({sources:[source(1),source(2)]});break;
        case "source":{
          const ref=a.sourceReference??a.source?.sourceReference;
          if(![1,2].includes(ref))throw Error("Unknown replay source.");
          reply({content:ref===1?program.source:program.record,mimeType:ref===1?"text/x-c":"text/plain"});
          break;
        }
        case "stackTrace":{
          const frame={id:1,name:p.lane+" · "+p.fn+" · "+p.name,source:source(1),line:p.line-offset,column};
          reply({stackFrames:a.startFrame>0?[]:[frame],totalFrames:1});
          break;
        }
        case "scopes":
          reply({scopes:["Watchdog","Replay event","QNX evidence"].map((name,i)=>({
            name,variablesReference:i+1,expensive:false}))});
          break;
        case "variables":
          reply({variables:Object.entries(variables(a.variablesReference)).map(([name,value])=>({
            name,value,variablesReference:0,evaluateName:name,presentationHint:{attributes:["readOnly"]}}))});
          break;
        case "evaluate":{
          const expr=typeof a.expression==="string"?a.expression.trim():"";
          const watch={...variables(1),...variables(2),...variables(3)};
          if(!Object.hasOwn(watch,expr))throw Error("Read a replay variable such as active, pending, pulse, warn or expected.");
          reply({result:watch[expr],variablesReference:0});
          break;
        }
        case "setExceptionBreakpoints":
          mismatch=a.filters?.includes("mismatch")===true;
          reply();break;
        case "exceptionInfo":
          if(p.ok)throw Error("No incorrect decision at this step.");
          reply({exceptionId:"ECG221",description:"Pulse "+p.pulse+" was checked against ticket "+p.active,
            breakMode:"always"});break;
        case "breakpointLocations":{
          const locations=a.source?.sourceReference===1?program.locations:[];
          reply({breakpoints:locations.map(n=>n-offset).filter(n=>n>=a.line&&n<=(a.endLine??a.line)).map(line=>({line}))});
          break;
        }
        case "setBreakpoints":{
          const own=a.source?.sourceReference===1;
          if(own)lines.clear();
          const wanted=a.breakpoints??(a.lines||[]).map(line=>({line}));
          const breakpoints=wanted.map(({line,condition,hitCondition,logMessage})=>{
            const n=line+offset;
            if(!own||!program.locations.includes(n)||condition||logMessage||hitCondition)
              return {verified:false,line,message:"Use a recorded send, receive, reply or predicate line."};
            lines.add(n);
            return {verified:true,line,source:source(1)};
          });
          reply({breakpoints});
          break;
        }
        case "restart":step=initial;reply();stopped("restart");break;
        case "pause":reply();stopped("pause");break;
        case "continue":case "reverseContinue":
        case "next":case "stepIn":case "stepOut":case "stepBack":{
          const dir=name==="reverseContinue"||name==="stepBack"?-1:1;
          const run=name==="continue"||name==="reverseContinue";
          reply(name==="continue"?{allThreadsContinued:true}:{});
          if(dir===1&&step===7){finish();break;}
          const target=run?nextStop(program,step,dir,lines,mismatch):
            {step:Math.max(0,step+dir),reason:"step"};
          step=target.step;
          stopped(target.reason);
          break;
        }
        case "ecgReplayLink":
          reply({url:debugURL(program,step,[...lines])});
          break;
        default:throw Error("Unsupported replay operation.");
      }
    }catch(err){reply({},err.message);}
  }
  return {command,dispose(){ended=true;}};
}
