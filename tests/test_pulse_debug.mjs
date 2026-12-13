import test from "node:test";
import assert from "node:assert/strict";
import {readStudy,replayAdapter} from "../tools/pulse-debug/adapter.mjs";
import {debugProgram,nextStop,debugURL,replayConfig} from "../web/pulse-debug.js";
import {raceGuards,raceOrders,raceSteps} from "../web/pulse-race.js";
import {pulseWorkspace} from "../web/organ-race-dev.js";
import {digest} from "../tools/watchdog_io.mjs";

const study=await readStudy();
const failing=debugProgram(study,16,"pending",2);
const fixed=debugProgram(study,16,"both");

test("each event in 176 focused guest runs maps to a statement in the verified C and a recorded row",()=>{
  for(const cpu of [1,2])for(const g of Object.keys(raceGuards))for(let id=1;id<=22;id++){
    const p=debugProgram(study,id,g,cpu);
    assert.equal(digest(p.source),p.entry.source);
    assert.equal(digest(p.record),p.entry[cpu===1?"single":"dual"]);
    assert.equal(p.word,raceOrders[id-1]);
    assert.equal(p.locations.length,4);
    for(const s of p.points){
      const line=p.lines[s.line-1],row=p.record.split("\n")[s.recordLine-1];
      assert.ok(p.locations.includes(s.line));
      assert.ok(s.step?row.startsWith("STEP "+s.event+" "+s.active+" "+Number(s.pending)+" "):row==="ORDER "+id+" "+p.word);
      if(s.check){
        assert.equal(line.trim(),"return "+raceGuards[g]+";");
        assert.equal(row.slice(-3),+s.expected+" "+(+s.warn));
      }else assert.ok(line.includes(s.event==="O"?"MsgSendPulse":s.api),line);
    }
  }
  assert.throws(()=>debugProgram(study,16,"pending",0));
  assert.throws(()=>debugProgram({...study,source:study.source.replace("MsgSendPulse(","Other(")},16,"pending"));
});

test("run, reverse continue and step links preserve the case and exact boundaries",()=>{
  const line=failing.points[4].line;
  const points=new Set([line]);
  assert.deepEqual(nextStop(failing,0,1,new Set()),{step:4,reason:"exception"});
  assert.deepEqual(nextStop(failing,0,1,new Set(),false),{step:7,reason:"step"});
  assert.deepEqual(nextStop(fixed,0,1,new Set()),{step:7,reason:"step"});
  assert.deepEqual(nextStop(failing,4,1,points),{step:6,reason:"breakpoint"});
  assert.deepEqual(nextStop(fixed,6,-1,points),{step:4,reason:"breakpoint"});
  assert.deepEqual(nextStop(failing,4,-1,new Set()),{step:0,reason:"step"});
  assert.throws(()=>nextStop(failing,4,0,points));
  const url=new URL(debugURL(failing,4,[133,line]));
  assert.deepEqual(Object.fromEntries(url.searchParams),{view:"sensors",replay:"watchdog",panel:"race",
    guard:"pending",order:"16",step:"4",debug:"1",cpu:"2",breaks:"33,133"});
  assert.equal(replayConfig(16,"pending",4).type,"ecg-pulse");
});

function client(){
  const packets=[];
  const adapter=replayAdapter(study,x=>packets.push(x));
  let seq=0;
  function send(command,args={},ok=true){
    const offset=packets.length;
    adapter.command({type:"request",seq:++seq,command,arguments:args});
    const messages=packets.slice(offset);
    const replies=messages.filter(m=>m.type==="response");
    assert.equal(replies.length,1);
    const reply=replies[0];
    assert.equal(reply.request_seq,seq);
    assert.equal(reply.success,ok,reply.message||command);
    assert.ok(messages.every((m,i)=>m.seq===offset+i+1));
    return reply.body;
  }
  return {send,last:()=>packets.at(-1),read:name=>send("evaluate",{expression:name}).result};
}

test("VS Code uses verified virtual sources, read-only scopes and event-level stepping",()=>{
  const {send,last,read}=client();
  assert.ok(send("initialize").supportsStepBack);
  send("launch",replayConfig(16,"pending",4,2));
  send("configurationDone");
  assert.equal(last().body.reason,"entry");
  assert.equal(send("threads").threads.length,1);
  const frame=send("stackTrace").stackFrames[0];
  assert.equal(frame.line,33);
  assert.equal(send("source",{sourceReference:1}).content,failing.source);
  assert.equal(send("source",{sourceReference:2}).content,failing.record);
  assert.equal(send("scopes").scopes.length,3);
  assert.equal(send("loadedSources").sources.length,2);
  assert.equal(read("outputSHA256"),failing.entry.dual);
  assert.equal(read("row"),failing.record.split("\n")[7]);
  assert.equal(read("active"),"42");
  assert.equal(read("pulse"),"41");
  assert.equal(read("warn"),"true");
  assert.equal(read("expected"),"false");
  assert.equal(send("exceptionInfo").exceptionId,"ECG221");
  for(const ref of [1,2,3]){
    const rows=send("variables",{variablesReference:ref}).variables;
    for(const v of rows)assert.equal(read(v.evaluateName),v.value);
  }
  send("stepBack");assert.equal(read("step"),"3");
  send("stepBack");assert.equal(read("step"),"2");
  assert.equal(read("pending"),"0");
  send("continue");assert.equal(last().body.reason,"exception");
  send("next");send("stepIn");
  assert.equal(read("pulse"),"42");assert.equal(read("warn"),"true");
  send("reverseContinue");assert.equal(read("step"),"4");
  send("restart");assert.equal(read("step"),"4");
  send("terminate");assert.equal(last().event,"terminated");
  send("threads",{},false);
  send("disconnect");
});

test("source breakpoints stop on later and earlier matching events, including zero-based clients",()=>{
  for(const offset of [0,1]){
    const {send,read,last}=client();
    send("initialize",{linesStartAt1:!offset,columnsStartAt1:!offset});
    send("launch",{guard:"both",step:0});
    const source=send("loadedSources").sources[0];
    const line=33-offset;
    const points=send("breakpointLocations",{source,line:1,endLine:200}).breakpoints;
    assert.deepEqual(points.map(b=>b.line),fixed.locations.map(n=>n-offset));
    const bp=send("setBreakpoints",{source,breakpoints:[{line},{line:25},{line,condition:"run()"}]});
    assert.deepEqual(bp.breakpoints.map(b=>b.verified),[true,false,false]);
    send("configurationDone");
    send("continue");assert.equal(last().body.reason,"breakpoint");assert.equal(read("step"),"4");
    assert.equal(send("stackTrace").stackFrames[0].line,line);
    send("continue");assert.equal(read("step"),"6");
    send("reverseContinue");assert.equal(read("step"),"4");
    assert.equal(send("ecgReplayLink").url,debugURL(fixed,4,[33]));
    send("setBreakpoints",{source,breakpoints:[]});
    send("continue");assert.equal(read("step"),"7");
    send("continue");assert.equal(last().event,"terminated");
  }
});

test("debug API rejects unexpected inputs and reads every supported watchdog state without running expressions",async()=>{
  const {send,read}=client();
  send("initialize");
  for(const bad of [{order:0},{step:9},{cpu:3},{guard:"__proto__"},{step:-1},{breakpoints:[45]},{guard:"pending()"}])
    send("launch",bad,false);
  send("launch",{guard:"ticket",step:0,order:3});
  send("configurationDone");
  for(const expr of ["constructor","require('node:fs')","1 + 2","__proto__","pulse = 0"])send("evaluate",{expression:expr},false);
  send("source",{sourceReference:3,path:"README.md"},false);
  send("variables",{variablesReference:99},false);
  send("setVariable",{name:"active",value:"7"},false);
  for(const s of raceSteps(3,"ticket")){
    if(s.step)send("stepOut");
    assert.equal(read("step"),String(s.step));
    assert.equal(read("warn"),s.check?String(s.warn):"—");
    assert.equal(read("correct"),String(s.ok));
  }
  await assert.rejects(pulseWorkspace(study,"YWJj",16,"both",4,1,[]),/altered debugger/);
});
