import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {inspectPolicyWindow} from "../web/policy-window-data.js";
import {policyIntervals,scanValveIntervals} from "../web/policy-intervals.js";
import {policyIntervalTrace} from "../web/policy-perfetto.js";

const json = name => JSON.parse(readFileSync(new URL("../evidence/"+name+".json",import.meta.url),"utf8"));
const file = json("policy-window");
const window = await inspectPolicyWindow(file, {heart:json("qnx-loadstep"),brain:json("qnx-cerebral"),refresh:json("refresh-target")});
const args = [window.points[2],window.points[1],"latest",9,75];

function trial(startNs,endNs,holds) {
  return {report:{startNs,endNs,policies:{fifo:{holds:holds.map(([startNs]) => ({startNs}))}}},
    at(t) {
      assert.ok(t >= startNs && t < endNs, "Cursor outside common coverage");
      const [sourceMs,open,slot] = holds.findLast(([ns]) => ns <= t);
      return {fifo:{slot,sourceMs,open}};
    }};
}

test("all opposite-state episodes are maximal, even across an internal reversal; ties select the earlier one", () => {
  const left = trial(0,30,[[0,false,0],[8,true,1],[10,false,2],[16,true,3],[19,false,4],[24,true,5],[28,true,6]]);
  const right = trial(5,28,[[5,false,0],[10,true,1],[12,false,2],[20,true,3]]);
  const r = scanValveIntervals(left,right,"fifo",9,75);
  assert.deepEqual([r.startNs,r.endNs],[5,28]);
  assert.deepEqual(r.intervals.map(a=>[a.startNs,a.endNs,a.firstSegment,a.segmentCount]),
    [[8,12,1,2],[16,19,4,1],[20,24,6,1]]);
  assert.deepEqual([r.longestIndex,r.totalNs],[0,11]);
  const two = r.segments.slice(1,3);
  assert.deepEqual(two.map(s => [s.left.open,s.right.open]), [[true,false],[false,true]]);
  assert.deepEqual(r.intervals[0].left,two[0].left);
  assert.equal(r.segments.at(-1).endNs,28);
});

test("common coverage includes a one-nanosecond disagreement right before the exclusive endpoint; agreement has no longest", () => {
  const a = trial(2,20,[[2,false,0],[18,true,1],[19,true,2]]);
  const b = trial(10,19,[[10,false,0]]);
  const r = scanValveIntervals(a,b,"fifo",1,145);
  assert.deepEqual(r.intervals.map(({startNs,endNs})=>[startNs,endNs]),[[18,19]]);
  const same = scanValveIntervals(a,a,"fifo",1,145);
  assert.equal(same.longestIndex,null);
  assert.equal(same.totalNs,0);
  assert.deepEqual(same.intervals,[]);
  assert.throws(()=>scanValveIntervals(a,trial(20,30,[[20,true,0]]),"fifo",1,145),/no common/i);
});

test("the archived interval starts bind held native jobs and respect neighboring samples on both edges", () => {
  const r = policyIntervals(...args);
  assert.deepEqual(r.intervals.map(i=>[i.startNs,i.endNs,i.durationNs,i.left.slot,i.right.slot]),[
    [250709089,253959089,3250000,13,14],[513209089,519959089,6750000,29,30]]);
  assert.equal(r.longestIndex,1);
  assert.equal(r.totalNs,10000000);
  assert.equal(r.segments.reduce((sum,s)=>sum+s.endNs-s.startNs,0),r.endNs-r.startNs);
  for (const interval of r.intervals) {
    for (const [cursor,state] of [[interval.startNs-1,false],[interval.startNs,true],[interval.endNs-1,true],[interval.endNs,false]]) {
      const opened=args.slice(0,2).map(p=>p.trial.at(cursor,9,75).latest.open);
      assert.equal(opened[0]!==opened[1],state);
    }
    for (const [side,point] of [["left",args[0]],["right",args[1]]]) {
      const frame=interval[side];
      assert.equal(point.file.proofs.latest.stdout.split("\n")[frame.lineNumber-1],frame.text);
    }
  }
  const reversed=policyIntervals(args[1],args[0],...args.slice(2));
  assert.deepEqual(reversed.intervals.map(i=>[i.startNs,i.endNs,i.right]),r.intervals.map(i=>[i.startNs,i.endNs,i.left]));
  assert.throws(()=>policyIntervals(args[0],window.points[0],...args.slice(2)),/adjacent/);
  assert.throws(()=>policyIntervals(...args.slice(0,2),"unknown",9,75));
  const right=args[1];
  const unrelated={...right,trial:{...right.trial,report:{...right.trial.report,cerebralSha256:["0".repeat(64),right.trial.report.cerebralSha256[1]]}}};
  assert.throws(()=>policyIntervals(args[0],unrelated,...args.slice(2)));
});

test("Perfetto service, drops and held frames use the actual selected native transaction and source times", () => {
  const t = policyIntervalTrace(...args,513209089);
  const report=policyIntervals(...args), events=t.traceEvents;
  const slices=events.filter(e=>e.cat==="valve.disagreement");
  for (const [i,slice] of slices.entries()) {
    const episode=report.intervals[i], a=slice.args;
    assert.equal(Math.round(slice.ts*1000),episode.startNs);
    assert.equal(Math.round(slice.dur*1000),episode.durationNs);
    assert.equal(a.right_job_row,episode.right.text);
    assert.equal(a.left_job_row,episode.left.text);
    assert.equal(a.left_proof_sha256,args[0].file.proofs.latest.stdout_sha256);
    assert.equal(a.interval_index,i+1);
  }
  assert.equal(slices.length,2);
  assert.equal(events.filter(e=>e.cat==="replay.cursor")[0].args.left_slot,29);
  assert.equal(events.filter(e=>e.cat==="model.read").length,1);
  for (const [i,point] of args.slice(0,2).entries()) {
    const transcript=point.file.proofs.latest.stdout.split("\n");
    const begin=transcript.findIndex(s=>s.startsWith("TRIAL "+point.file.atNs+" "));
    const finish=transcript.indexOf("ENDCALL",begin);
    const lane=events.filter(e=>e.pid===i+2 && e.ph!=="M");
    for (const e of lane) {
      const a=e.args;
      assert.ok(a.line-1>begin && a.line-1<finish);
      assert.equal(transcript[a.line-1],a.job_row);
      const [prefix,slot,start,end,replaced,by]=a.job_row.split(" ");
      assert.deepEqual([prefix,Number(slot),a.proof_sha256],["J",a.slot,point.file.proofs.latest.stdout_sha256]);
      if (e.cat==="model.paint") {
        assert.equal(Number(start),Math.round(e.ts*1000));
        assert.equal(Number(end),a.finish_ns);
        assert.equal(Math.round(e.dur*1000),Math.min(Number(end),report.endNs)-Number(start));
      } else if (e.cat==="model.replace") {
        assert.equal(Number(by),a.replaced_by_slot);
        assert.equal(Number(replaced),a.replaced_ns);
      } else {
        const input=point.trial.at(a.start_ns,9,75).latest;
        assert.deepEqual([a.slot,a.open,a.brain_units],[input.slot,Number(input.open),input.brainUnits]);
      }
    }
    for (const cat of ["model.paint","model.replace","display.hold"]) assert.ok(lane.some(e=>e.cat===cat));
    const call=t.otherData.workerCalls[i];
    assert.equal(transcript[begin+1],"IPC "+call.callerPid+" "+call.workerPid);
    assert.equal(transcript[begin+2],["CALL",call.costUs,call.sentNs,call.receivedNs,call.repliedNs,call.returnedNs].join(" "));
  }
  const run=file.study.clock.runs[0];
  for (const {args:a,ts} of events.filter(e=>e.cat==="clock.read")) {
    assert.equal(a.monotonic_ns,run.frames.find(f=>f.slot===a.slot).receive_ns);
    assert.equal(Math.round(ts*1000),Number(BigInt(a.monotonic_ns)-BigInt(run.origin_ns)));
  }
  assert.deepEqual(t,policyIntervalTrace(...args,513209089));
  const noCursor=policyIntervalTrace(...args);
  assert.equal(noCursor.otherData.selection.cursorNs,null);
  assert.ok(noCursor.traceEvents.every(e=>e.cat!=="replay.cursor"));
  assert.throws(()=>policyIntervalTrace(...args,report.endNs),/cursor/);
});
