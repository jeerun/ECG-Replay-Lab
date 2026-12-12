import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createReceiverClock} from "../web/receiver-clock-data.js";
import {verifyPaintTarget} from "../web/paint-queue-data.js";
import {paintQueueTrace} from "../web/paint-queue-trace.js";

const evidence = async name => JSON.parse(await readFile(new URL("../evidence/"+name+".json",import.meta.url),"utf8"));
const clock = await createReceiverClock(...await Promise.all(["qnx-loadstep","refresh-target","display-clock"].map(evidence)));
const audit = await verifyPaintTarget(clock,await evidence("paint-queue-target"));
const opts = {runId:"stall",beat:4,costMs:8,audit};
const trace = paintQueueTrace(clock,opts);
const select = (cat,where = () => true) => trace.traceEvents.filter(e => e.cat === cat && where(e));

test("measured lanes reproduce the 64 deadline/read pairs on the selected native clock",() => {
  const measured = clock.runs.find(r => r.id === "stall");
  const reads = select("qnx.timer.receive");
  assert.equal(reads.length,64);
  assert.equal(select("qnx.timer.deadline").length,64);
  assert.equal(trace.otherData.renderer_audit_sha256,audit.stdoutSha256);
  for (const r of reads) {
    assert.equal(r.pid,measured.pid);
    assert.equal(BigInt(Math.round(r.ts*1000)),BigInt(r.args.receive_ns)-BigInt(measured.originNs));
  }
  assert.equal(select("qnx.receiver.sleep")[0].dur,48500.474);
});

test("independent guest ledger places FIFO slot 30 and its latest replacement at exact times",() => {
  const fifo = select("model.paint.service",e => e.args.slot===30 && e.args.policy==="fifo")[0];
  const replaced = select("model.paint.replace",e => e.args.slot===30 && e.args.policy==="latest")[0];
  assert.notEqual(fifo.pid,trace.otherData.receiver_pid);
  assert.equal(fifo.ts,509227.947);
  assert.equal(fifo.dur,8000);
  assert.equal(replaced.ts,501228.703);
  assert.equal(replaced.args.replaced_by_slot,31);
  assert.equal(select("model.paint.present",e => e.args.slot===30 && e.args.policy==="latest").length,0);
  assert.equal(select("model.paint.present").length + select("model.paint.replace").length,128);
  const recovery = select("model.valve.mismatch",e => e.args.load_pct===75 && e.args.policy==="fifo" && e.ts<=520000 && e.ts+e.dur>520000);
  assert.equal(recovery.length,1);
  assert.equal(Math.round((recovery[0].ts+recovery[0].dur)*1000),525227947);
  assert.equal(select("model.valve.sample")[0].ts,484000);
});

test("an unbound audit cannot label the trace and a host-only trace explicitly carries no guest ledger digest",() => {
  assert.throws(() => paintQueueTrace(clock,{...opts,audit:{...audit,clockSha256:"0".repeat(64)}}));
  const host = paintQueueTrace(clock,{...opts,audit:null,runId:"reference",beat:1});
  assert.equal(host.otherData.renderer_audit_sha256,null);
  assert.equal(host.traceEvents.filter(e => e.cat==="qnx.receiver.sleep" || e.cat==="model.valve.sample").length,0);
});
