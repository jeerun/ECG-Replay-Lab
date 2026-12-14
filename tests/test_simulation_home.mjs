import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {tmpdir} from "node:os";
import {mkdtemp,rm} from "node:fs/promises";
import {join} from "node:path";
import * as THREE from "../web/three.module.js";
import {digest} from "../tools/watchdog_io.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {sensorTables} from "../web/organ-sensor-data.js";
import {verifyLinks,linkFile,linkOf,channels,blocked,linkPosition,describe,MATCH,step,endMs} from "../web/signal-link-data.js";
import {summary,reading,incident,traceRows,initialState,inspectionParams,simulationParams,advection,
  views,advance,period} from "../web/simulation-data.js";
import {signalScales,stripWindow,stripMs} from "../web/simulation-plots.js";
import {cellLanes,cellGeometry,placeCell,vesselEye} from "../web/simulation-vessel.js";
import {ipcWindow,eventDescription,signalTrace} from "../web/simulation-ipc.js";

const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8").replaceAll("\r\n","\n");
const evidence=name=>read("evidence/"+name);
const data=await decodeRecordings(evidence,digest);
const proof=await verifyLinks(evidence(linkFile),read("native/sensor_guard.c"),sensorTables(data),{digest});
const {faults,clean}=proof.runs;
const parse=(q,reduced=false)=>initialState(new URLSearchParams(q),reduced);

test("the opening is a clean active replay unless motion is reduced or a link pins a sample",()=>{
  const landing=parse("");
  assert.equal(landing.camera,"chest");assert.equal(landing.mode,"clean");assert.equal(landing.playing,true);
  assert.equal(incident(clean.rows[landing.ms/step]),null);
  assert.equal(parse("",true).playing,false);
  assert.equal(parse("ms=48").playing,false);
  assert.equal(parse("mode=faults").ms,6720);
  assert.equal(parse("mode=faults").camera,"wrist");
  assert.equal(parse("mode=faults").slot,6);
  assert.equal(parse("mode=faults&camera=brain").camera,"brain");
  assert.equal(parse("ms=-80").ms,0);assert.equal(parse("ms=9999").ms,endMs);
  assert.equal(parse("ms=NaN&camera=__proto__&mode=error").camera,"chest");
  assert.equal(parse("camera=constructor&channel=oxygen").camera,"wrist");
  assert.equal(parse("camera=brain&cut=<invalid>").cut,3);
});

test("every view, signal, section and checked sample round trips through the home and inspector routes",()=>{
  for(const [camera,view] of Object.entries(views)){
    for(const slot of view.slots)for(const detail of view.detail?[false,true]:[false]){
      const state={...parse("ms=1324&mode=faults"),camera,slot,detail,cut:detail&&camera==="brain"?-22:3};
      assert.deepEqual(initialState(simulationParams(state)),state);
      const next=inspectionParams(state);
      assert.equal(next.get("panel"),"trace");
      assert.deepEqual(linkPosition(next),{ms:1324,mode:"faults",slot,policy:"linked",display:"pairs"});
    }
  }
});

test("withhold every rejected pair including invalid optical quality and late upstream failures",()=>{
  const scale=signalScales(proof.runs);
  let rejected=0;
  for(const run of [clean,faults])for(const row of run.rows){
    const checks=summary(row);
    assert.equal(checks.valid+checks.missing+checks.failed,5);
    assert.equal(Boolean(incident(row)),Boolean(checks.failed));
    const {start,end}=stripWindow(row.ms);
    assert.ok(start>=0&&end<=period&&start<=row.ms&&row.ms<=end);
    assert.equal(end-start,stripMs);assert.equal(start%step,0);
    for(const [k] of channels.entries()){
      const code=row.results[linkOf[k]],value=reading(row,k);
      if(code===MATCH)assert.ok(Number.isFinite(+value)&&+value>=scale[k].lo&&+value<=scale[k].hi);
      else if(blocked(code)){assert.equal(value,"Held");rejected++;}
      else assert.equal(value,"Wait");
      assert.ok(describe(run.rows,row,k).title);
    }
  }
  assert.ok(rejected>0);
  assert.equal(reading(faults.rows[7560/step],6),"Held");
  assert.equal(reading(faults.rows[7812/step],6),"97");
  const bad=faults.rows[6720/step];
  assert.deepEqual(summary(bad),{valid:4,failed:1,missing:0,packets:7});
  assert.equal(incident(bad).id,"binding");
  assert.equal(reading(bad,6),"Held");
  assert.equal(reading(clean.rows[6720/step],6),"98");
});

test("irregular frames cannot skip the 6720 ms breakpoint and free playback wraps at exactly 8400 ms",()=>{
  for(const rate of [.1,.25,.5,1,2]){
    let replay={position:6216};
    for(let i=0;i<1000&&!replay.done;i++){
      replay=advance(replay.position,11+(i*89)%106,rate,6720);
      assert.equal(replay.ms%4,0);assert.ok(replay.ms<=6720);
    }
    assert.deepEqual(replay,{position:6720,done:true,ms:6720});
    assert.equal(advance(8396,4/rate,rate).ms,0);
  }
  assert.equal(advance(6216,20000,2,6720).ms,6720);
});

test("aortic transport integrates the selected reference beat and is independent of playback order",()=>{
  const samples=data.pulse.heart.beats[7].samples,travel=advection(samples);
  const values=Array.from({length:2101},(_,i)=>travel(i*4));
  assert.equal(values[0],0);assert.equal(values.at(-1),10);
  for(const [i,value] of values.entries()){
    if(i)assert.ok(values[i-1]<value);
    if(i>=210)assert.ok(Math.abs(value-values[i-210]-1)<1e-12);
    assert.equal(travel(8400-i*4),values[2100-i]);
  }
  const jumps=values.slice(1).map((v,i)=>v-values[i]);
  assert.ok(Math.max(...jumps)>3*Math.min(...jumps));
  assert.throws(()=>advection(samples.slice(0,20)));
  assert.throws(()=>advection([{aortic_ml_s:NaN},...samples.slice(1)]));
});

test("the microscopic model uses closed biconcave profiles and distinct spatial lanes through a full repeat",()=>{
  const geometry=cellGeometry();
  const p=geometry.attributes.position,n=geometry.attributes.normal;
  const z=Math.max(...Array.from(p.array).filter((_,i)=>i%3===2));
  assert.ok(z>.22&&Math.abs(p.getZ(0))<z*.6);
  for(let i=0;i<n.count;i++){
    assert.ok(Math.abs(Math.hypot(n.getX(i),n.getY(i),n.getZ(i))-1)<.00001);
  }
  const cells=cellLanes(),objects=cells.map(()=>new THREE.Object3D());
  const frame=t=>cells.forEach((c,i)=>placeCell(c,t,objects[i]));
  for(let j=0;j<=250;j++){
    frame(j/25);
    for(let i=0;i<cells.length;i++)for(let k=0;k<i;k++){
      const a=objects[i],b=objects[k];
      if(Math.abs(a.position.z-b.position.z)>1.5)continue;
      assert.ok(a.position.distanceTo(b.position)>cells[i].scale+cells[k].scale);
    }
  }
  function fingerprint(t){
    frame(t);
    return objects.map(o=>o.matrix.elements.map(n=>n.toFixed(6)).join("/")).sort();
  }
  assert.deepEqual(fingerprint(0),fingerprint(10));
  assert.deepEqual(fingerprint(.575),fingerprint(10.575));
  assert.notDeepEqual(fingerprint(.1),fingerprint(.32));
});

test("the cutaway camera clears the moving cell envelopes at the near plane",()=>{
  const model=new THREE.Object3D(),cells=cellLanes();
  const eye=Array.from({length:121},(_,i)=>vesselEye(i/400,new THREE.Vector3()));
  assert.deepEqual(eye[0].toArray(),[0,0,0]);
  // Two turns exceed the repeat of both staggered annuli. Past 30% of
  // the arc the camera is already outside every possible cell radius.
  for(let i=0;i<=400;i++){
    for(const cell of cells){
      placeCell(cell,i/200,model);
      if(Math.abs(model.position.z)>2)continue;
      for(const camera of eye)assert.ok(camera.distanceTo(model.position)-model.scale.x>.1);
    }
  }
});

test("selected message pairs retain the original optical clock, source PID and traceprinter order",()=>{
  for(const run of [faults,clean])for(const r of run.rows){
    const w=ipcWindow(run,r.ms),rows=traceRows(run,r);
    assert.equal(w.timeline.length,8);
    assert.equal(w.timeline[0].ns,0);assert.equal(w.timeline.at(-1).pct,100);
    assert.equal(w.lanes[0].ms,r.ms);assert.equal(w.lanes[1].ms,r.ms-r.ms%84);
    assert.equal(w.lanes[1].line,rows[1].row);
    assert.ok(w.intervening>=0);
    for(const [i,item] of w.timeline.entries()){
      const {entry,lane,phase,ns}=item,t=w.lanes[lane];
      assert.ok(eventDescription(w,i)[1].includes("PID"));
      assert.equal(ns,Math.round((entry.cycles-w.base)*1e9/run.kernel.hz));
      assert.equal(entry.pid,["wait","reply"].includes(phase)?t.pid:t.server);
      if(i)assert.ok(w.timeline[i-1].entry.line<entry.line);
    }
  }
  const failure=ipcWindow(faults,6720);
  assert.deepEqual(failure.timeline.map(x=>x.entry.line),[16345,16346,16508,16509,16511,16513,16514,16516]);
  assert.equal(failure.span,49186);assert.equal(failure.intervening,80);
  assert.deepEqual(failure.lanes.map(x=>x.packet.span),[1909,48800]);
});

test("zoom uses the selected exchange's clock, even if the other packet is older",()=>{
  for(const run of [clean,faults])for(const row of run.rows){
    const both=ipcWindow(run,row.ms);
    for(const focus of [0,1]){
      const w=ipcWindow(run,row.ms,focus),l=w.lanes[focus],p=l.packet;
      assert.equal(w.timeline.length,4);assert.equal(l.visible,true);
      assert.equal(w.lanes[1-focus].visible,false);
      assert.equal(l.start,0);assert.equal(l.end,100);
      assert.equal(w.span,p.span);assert.equal(w.base,p.send.cycles);
      assert.equal(w.timeline[2].ns,l.toReceive);
      assert.ok(l.toReceive>=0&&l.toReply>=0);
      assert.ok(Math.abs(l.toReceive+l.toReply-w.span)<=1);
      assert.deepEqual(w.timeline.map(t=>t.entry.line),both.timeline.filter(t=>t.lane===focus).map(t=>t.entry.line));
    }
  }
  assert.throws(()=>ipcWindow(clean,0,2),RangeError);
});

test("Perfetto JSON includes the original 8800 kernel events and 2200 unique exchanges per run",()=>{
  for(const run of [faults,clean]){
    const trace=signalTrace(run).traceEvents,instants=trace.filter(e=>e.ph==="i"),spans=trace.filter(e=>e.ph==="X");
    assert.equal(instants.length,8800);assert.equal(new Set(instants.map(e=>e.args.line)).size,8800);
    assert.equal(spans.length,2200);
    const optical=spans.filter(e=>e.pid===Number(run.band));
    assert.equal(optical.length,100);assert.equal(optical[80].args.model_ms,6720);
    assert.equal(optical[80].args.wrist_id,run===faults?490:560);
    assert.equal(optical[80].args.expected_wrist_id,560);
    assert.equal(optical[80].args.checks.oxygen,run===faults?"Wrong ID":"Match");
    assert.ok(spans.every(e=>e.dur>0&&e.args.send_line<e.args.reply_line));
    for(let i=1;i<instants.length;i++)assert.ok(instants[i-1].ts<=instants[i].ts);
  }
});

test("command line and browser export identical traces and the CLI never overwrites an existing output",async()=>{
  const out=await mkdtemp(join(tmpdir(),"lab-trace-"));
  try{
    const file=join(out,"qnx.trace.json");
    const cli=fileURLToPath(new URL("../tools/check_signal_links.mjs",import.meta.url));
    const run=()=>execFileSync(process.execPath,[cli,"--trace",file],{cwd:out,stdio:"pipe"});
    run();
    const result=readFileSync(file,"utf8");
    assert.equal(result,JSON.stringify(signalTrace(faults)));
    assert.throws(run,e=>e.status===2);
    assert.equal(readFileSync(file,"utf8"),result);
  }finally{await rm(out,{recursive:true,force:true});}
});
