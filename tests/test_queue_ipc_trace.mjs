import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {queueIpcTrace} from "../web/queue-ipc-trace.js";
import {verifyQueueProbe} from "../web/queue-probe-proof.js";
import {createReceiverClock} from "../web/receiver-clock-data.js";
import {createFrameBudget,verifyFrameBudgetTarget} from "../web/frame-budget-data.js";
import {inspectQueueMicroscope} from "../web/queue-microscope-data.js";

const read = name => JSON.parse(readFileSync(new URL("../evidence/"+name+".json",import.meta.url)));
const clock = await createReceiverClock(read("qnx-loadstep"),read("refresh-target"),read("display-clock"));
const sweep = createFrameBudget(clock), audit = await verifyFrameBudgetTarget(sweep,read("frame-budget-target"));
const selection = {runId:"reference",policy:"latest",beat:4,lowerUs:18750,upperUs:19000};
const report = inspectQueueMicroscope(sweep,selection,audit), proof = read("queue-probe-target");
const verified = await verifyQueueProbe(clock,proof,selection);

test("native trace reconstructs every QNX timestamp and both message intervals exactly", () => {
  const trace=queueIpcTrace(report,proof,verified), origin=BigInt(trace.otherData.origin_ns);
  for (const call of verified.calls) {
    const rows=trace.traceEvents.filter(event=>event.args.paint_cost_us===call.costUs);
    const spans=rows.filter(event=>event.ph==="X"), stamps=rows.filter(event=>event.ph==="i");
    assert.equal(stamps.length,4);assert.equal(spans.length,2);
    assert.deepEqual(stamps.map(s=>String(origin+BigInt(Math.round(s.ts*1000)))),
      [call.sentNs,call.receivedNs,call.repliedNs,call.returnedNs]);
    const roundTrip=spans.find(s=>s.pid===verified.callerPid), work=spans.find(s=>s.pid===verified.workerPid);
    assert.equal(Math.round(roundTrip.dur*1000),Number(BigInt(call.returnedNs)-BigInt(call.sentNs)));
    assert.equal(Math.round(work.dur*1000),Number(BigInt(call.repliedNs)-BigInt(call.receivedNs)));
  }
  assert.equal(trace.otherData.queue_probe_stdout_sha256,proof.stdout_sha256);
});

test("a proof for a different clock or selection cannot label an IPC trace", () => {
  for (const change of [{runId:"stall"},{policy:"fifo"},{lowerUs:19000},{clockSha256:"other"}])
    assert.throws(()=>queueIpcTrace({...report,...change},proof,verified));
  assert.throws(()=>queueIpcTrace(report,proof,{...verified,stdoutSha256:"other"}));
});

test("uint64 guest timestamps are rebased before conversion to trace microseconds", () => {
  const delta=18_000_000_000_000_000_000n;
  const shifted = verified.calls.map(call=>Object.fromEntries(Object.entries(call).map(([k,v])=>
    [k,k==="costUs"?v:String(BigInt(v)+delta)])));
  const initial=queueIpcTrace(report,proof,verified), high=queueIpcTrace(report,proof,{...verified,calls:shifted});
  assert.deepEqual(high.traceEvents.map(({ts,dur})=>[ts,dur]),initial.traceEvents.map(({ts,dur})=>[ts,dur]));
  assert.equal(BigInt(high.otherData.origin_ns)-BigInt(initial.otherData.origin_ns),delta);
});
