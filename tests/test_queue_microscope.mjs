import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {readFileSync, writeFileSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createReceiverClock} from "../web/receiver-clock-data.js";
import {createFrameBudget,verifyFrameBudgetTarget} from "../web/frame-budget-data.js";
import {inspectQueueMicroscope} from "../web/queue-microscope-data.js";

const evidence = name => JSON.parse(readFileSync(new URL("../evidence/"+name+".json",import.meta.url)));
const capture = evidence("display-clock"), archivedAudit = evidence("frame-budget-target");
const clock = await createReceiverClock(evidence("qnx-loadstep"),evidence("refresh-target"),capture);
const sweep = createFrameBudget(clock), audit = await verifyFrameBudgetTarget(sweep,archivedAudit);
const defaults = {runId:"reference",beat:4,policy:"latest",lowerUs:18750,upperUs:19000};
const inspect = (opts={}) => inspectQueueMicroscope(sweep,{...defaults,...opts},audit);
const cli = (...args) => spawnSync(process.execPath,
  [fileURLToPath(new URL("../tools/queue_microscope.mjs",import.meta.url)),...args],{encoding:"utf8"});
const snapshot = (activeSlot,pendingSlots,heldSlot) => ({activeSlot,pendingSlots,heldSlot});

test("the same QNX reads queue tag 30, then either preserve it or displace it 329394 ns before service",()=>{
  const r = inspect();
  assert.deepEqual(r.tag,{slot:30,sourceMs:484,readNs:484836877,order:31});
  assert.deepEqual(r.next,{slot:31,sourceMs:500,readNs:500629695,order:32});
  assert.equal(r.clockSha256, capture.stdout_sha256); assert.equal(r.auditSha256, archivedAudit.stdout_sha256);
  assert.deepEqual(r.lower.atTag,r.upper.atTag);
  assert.deepEqual(r.lower.atTag,{before:snapshot(29,[],28),after:snapshot(29,[30],28)});
  assert.deepEqual(r.lower.atNext,{before:snapshot(30,[],29),after:snapshot(30,[31],29)});
  assert.deepEqual(r.upper.atNext,{before:snapshot(29,[30],28),after:snapshot(29,[31],28)});
  assert.deepEqual([r.lower.startNs,r.lower.finishNs,r.lower.marginNs],[494459089,513209089,6170606]);
  assert.deepEqual([r.upper.startNs,r.upper.finishNs,r.upper.promotionNs,r.upper.marginNs,r.upper.bySlot],
    [null,null,500959089,-329394,31]);
  assert.deepEqual(r.events.map(e=>e.ns),[484836877,494459089,500629695,500959089,513209089]);
  assert.deepEqual(r.events[2].upper,r.upper.atNext.after);
  assert.deepEqual(r.events[3].upper,snapshot(31,[],29));
  assert.deepEqual(r.receipts,[r.tag,r.next]);
  assert.deepEqual(r.lower.intervals.find(j=>j.slot===30),{slot:30,startNs:494459089,finishNs:513209089});
  const recovered = inspect({lowerUs:19000,upperUs:19250});
  assert.equal(recovered.upper.marginNs,12420606); assert.equal(recovered.upper.finishNs,507459089);
});

test("FIFO retains its backlog across the next read, including a tag presented after the beat",()=>{
  const r=inspect({runId:"stall",policy:"fifo",lowerUs:26750,upperUs:27000});
  assert.equal(r.upper.finishNs,841454936);
  assert.equal(r.upper.status,"late");
  assert.equal(r.lower.status,"visible");
  for(const lane of [r.lower,r.upper]){
    assert.ok(lane.marginNs<0); assert.equal(lane.promotionNs,lane.startNs);
    assert.equal(lane.atTag.after.pendingSlots.at(-1),30);
    assert.deepEqual(lane.atNext.after.pendingSlots,[...lane.atNext.before.pendingSlots,r.next.slot]);
    assert.equal(lane.replaced,0); assert.equal(lane.bySlot,null);
  }
  assert.ok(r.windowEndNs>r.beatEndNs);
  assert.ok(r.receipts.length>2);
  const latest=inspect({runId:"stall",lowerUs:8000,upperUs:8000});
  assert.equal(latest.lower.bySlot,31); assert.equal(latest.lower.replacedNs,501228703);
  const noGap=inspect({beat:1}); assert.deepEqual(noGap.gapTimes,[]); assert.equal(noGap.upper.status,"no-gap");
  assert.equal(noGap.upper.replacedNs,500629695);
});

// Edge clocks exercise the pure projection using relative nanoseconds, including ties.
function edge(rows){
  const origin=18_446_744_000_000_000_000n;
  const run={id:"fixture",pid:37,originNs:String(origin),receipts:rows.map(([slot,ns],i)=>
    ({slot,index:i+1,deadlineMs:4+16*slot,receiveNs:String(origin+BigInt(ns))}))};
  const edgeSweep=createFrameBudget({...clock,runs:[run]});
  return inspectQueueMicroscope(edgeSweep,{...defaults,runId:"fixture",lowerUs:250,upperUs:250},audit);
}
test("at exact equality an older waiter enters service before the competing read",()=>{
  const r=edge([[29,0],[30,100],[47,250000]]);
  assert.equal(r.next.slot,47); assert.equal(r.lower.marginNs,0);
  assert.deepEqual(r.lower.atNext.before,snapshot(30,[],29));
  assert.equal(r.lower.startNs,250000); assert.equal(r.lower.finishNs,500000);
  assert.deepEqual(r.events[1].marks,[{side:"both",kind:"start",slot:30},{side:"both",kind:"read",slot:47}]);
});
test("same-timestamp reads preserve arrival order; a terminal tag has no challenger or margin",()=>{
  const r=edge([[29,0],[30,100],[52,100],[11,100]]);
  assert.equal(r.next.slot,52);
  assert.deepEqual(r.lower.atTag.after,snapshot(29,[30],null));
  assert.deepEqual(r.lower.atNext.before,r.lower.atTag.after);
  assert.deepEqual(r.lower.atNext.after,snapshot(29,[52],null));
  assert.deepEqual(r.events[0].lower,snapshot(29,[11],null));
  assert.equal(r.lower.bySlot,52);
  assert.deepEqual(r.receipts.map(x=>x.slot),[30,52,11]);
  const terminal=edge([[29,0],[30,250000]]);
  assert.equal(terminal.next,null); assert.equal(terminal.lower.marginNs,null); assert.equal(terminal.lower.atNext,null);
  assert.equal(terminal.lower.startNs,250000); assert.deepEqual(terminal.lower,terminal.upper);
  assert.ok(terminal.events.every(e=>e.marks.every(m=>m.side==="both")));
  assert.throws(()=>edge([[31,0]]),/slot 30/);
});
test("CLI and browser emit identical causal JSON and reject altered evidence or unsupported selections",()=>{
  const normal=cli(); assert.equal(normal.status,0,normal.stderr); assert.equal(normal.stdout,JSON.stringify(inspect())+"\n");
  const temp=mkdtempSync(join(tmpdir(),"queue-microscope-"));
  try {
    const path=join(temp,"study.json"), study={schema:"ecg-frame-budget-study/v1",clock:capture,audit:structuredClone(archivedAudit)};
    writeFileSync(path,JSON.stringify(study)); const restored=cli("--study",path,"--lower-us","40000");
    assert.equal(restored.status,0,restored.stderr);
    assert.equal(restored.stdout,JSON.stringify(inspect({lowerUs:40000,upperUs:40000}))+"\n");
    study.audit.stdout=study.audit.stdout.replace("C 19000 latest - 500629695 31","C 19000 latest - 500629695 32");
    writeFileSync(path,JSON.stringify(study));
    for(const args of [["--study",path],["--upper-us","19500"],["--lower-us","249"],["--beat","1.0"],["--probe",path]]){
      const rejected=cli(...args); assert.equal(rejected.status,2,rejected.stderr); assert.equal(rejected.stdout,"");
    }
  } finally { rmSync(temp,{recursive:true,force:true}); }
});

test("CLI binds the saved native probe to both costs and exports its measured IPC intervals",()=>{
  const proof=evidence("queue-probe-target");
  const path=fileURLToPath(new URL("../evidence/queue-probe-target.json",import.meta.url));
  const verified=cli("--probe",path), plain=cli();
  assert.equal(verified.status,0,verified.stderr);
  assert.equal(verified.stdout,plain.stdout); assert.ok(verified.stderr.includes(proof.stdout_sha256));
  const result=cli("--probe",path,"--trace"); assert.equal(result.status,0,result.stderr);
  const trace=JSON.parse(result.stdout);
  const calls=proof.stdout.split("\n").filter(row=>row.startsWith("CALL ")).map(row=>row.split(" "));
  const spans=trace.traceEvents.filter(event=>event.name==="MsgSend round trip");
  assert.equal(spans.length,calls.length);
  assert.equal(trace.otherData.origin_ns,calls[0][2]); assert.equal(trace.otherData.queue_probe_stdout_sha256,proof.stdout_sha256);
  for(const [i,span] of spans.entries()){
    assert.equal(span.pid,proof.caller_pid);
    assert.equal(span.args.worker_pid,proof.worker_pid);
    assert.equal(Math.round(span.dur*1000),Number(BigInt(calls[i][5])-BigInt(calls[i][2])));
  }
  for(const args of [["--trace"],["--probe",path,"--policy","fifo"],["--probe",path,"--upper-us","18750"]]){
    const failure=cli(...args);assert.equal(failure.status,2);assert.equal(failure.stdout,"");
  }
});
