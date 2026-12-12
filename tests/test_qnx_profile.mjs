import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {analyzeProfile, applyProfileLimit, compactProfileRun, restoreProfileRun} from "../web/qnx-profile-data.js";
import {recordedStudy} from "../web/circulation-data.js";

const read = key => JSON.parse(readFileSync(new URL("../evidence/"+key+".json", import.meta.url)));
const archive = {heart:read("qnx-loadstep"), brain:read("qnx-cerebral")};
const profile = read("qnx-timing-profile"), arms = ["heart","low","high"];

// Retain genuine static native receipts, but assign deliberately close measured
// intervals on a synthetic clock to exercise ties and half-nanosecond statistics.
function synthetic(durations) {
  let time = 9007199254740993n;
  return {...profile, runs:durations.map(ns => {
    const run = structuredClone(profile.runs[0]);
    for (const arm of arms) {
      const r = run[arm];
      r.send_ns = String(time);
      r.receive_ns = String(time+1n);
      r.done_ns = String(time+BigInt(ns)-1n);
      r.reply_ns = String(time+BigInt(ns));
      r.compute_ns = ns-2; r.roundtrip_ns = ns;
      time += BigInt(ns)+7n;
    }
    return run;
  })};
}
const median = values => {
  const a = [...values].sort((x,y)=>x-y), n = a.length;
  return (a[Math.floor((n-1)/2)] + a[Math.floor(n/2)])/2;
};

test("12 real complete acquisitions reproduce every original receipt and per-arm observation", () => {
  const report = analyzeProfile(profile, archive);
  assert.deepEqual(report.profile, profile);
  assert.notEqual(report.profile.runs, profile.runs);
  assert.deepEqual([report.run_count,report.call_count,report.verdict,report.max_roundtrip_us], [12,36,"VERIFIED",null]);
  for (const arm of arms) {
    const stats = report.arms[arm];
    const values = profile.runs.map(run => Number(BigInt(run[arm].reply_ns)-BigInt(run[arm].send_ns)));
    assert.equal(stats.median_ns, median(values));
    assert.equal(stats.mad_ns, median(values.map(ns => Math.abs(ns-stats.median_ns))));
    assert.equal(stats.range_ns, Math.max(...values)-Math.min(...values));
    assert.equal(stats.max_run, values.indexOf(Math.max(...values))+1);
    for (const [i, observation] of stats.values.entries()) {
      const r = profile.runs[i][arm];
      assert.deepEqual([observation.run, observation.roundtrip_ns, observation.caller_pid, observation.worker_pid],
        [i+1, values[i], r.caller_pid, r.worker_pid]);
      assert.equal(observation.dispatch_ns+observation.compute_ns+observation.return_ns, values[i]);
    }
  }
  const chosen = restoreProfileRun(profile, report.max.run, archive, {beat:8,time_ms:636,compliance_milli:320});
  assert.deepEqual(compactProfileRun(chosen), profile.runs[report.max.run-1]);
  assert.equal(chosen.position.time_ms, 636);
});

test("partial profiles and half-nanosecond medians and MADs use first-observed ties", () => {
  const p = synthetic([1000,1000,1001,1001]);
  const noLimit = analyzeProfile(p, archive);
  assert.deepEqual(noLimit.max, {arm:"heart",run:3,roundtrip_ns:1001});
  assert.equal(noLimit.arms.heart.median_ns, 1000.5);
  assert.equal(noLimit.arms.high.mad_ns, .5);
  const tighter = applyProfileLimit(noLimit, 1);
  assert.deepEqual([tighter.over_count,tighter.verdict],[6,"OVER"]);
  assert.equal(applyProfileLimit(tighter,2).verdict,"WITHIN");
  assert.equal(applyProfileLimit(tighter,null).verdict,"VERIFIED");
  assert.equal(applyProfileLimit(noLimit,0).over_count,12);
  assert.equal(noLimit.verdict,"VERIFIED");
  const single = analyzeProfile({...p,runs:p.runs.slice(0,1)},archive,1);
  assert.deepEqual([single.arms.low.mad_ns,single.arms.low.range_ns,single.verdict],[0,0,"WITHIN"]);
  const odd = analyzeProfile(synthetic([1002,1000,1001]),archive);
  assert.equal(odd.arms.heart.median_ns,1001);
  assert.equal(odd.arms.heart.mad_ns,1);
});

test("incomplete, replayed, reordered and wrong-workload receipts fail closed", () => {
  for (const edit of [p=>p.runs=[],p=>p.runs.push(p.runs[0]),p=>p.target_runs=3,p=>p.stats={},
    p=>delete p.runs[0].high,p=>p.runs[1]=p.runs[0],p=>p.runs.reverse(),
    p=>p.runs[3].low.waveform_sha256="a".repeat(64),p=>p.runs[5].heart.guest_elf_sha256="b".repeat(64),
    p=>p.runs[0].heart=recordedStudy(archive,p.step_pct).heart.receipt,p=>p.step_pct=75,
    p=>p.runs[2].high.roundtrip_ns++]) {
    const p=structuredClone(profile);edit(p);assert.throws(()=>analyzeProfile(p,archive));
  }
  assert.throws(()=>restoreProfileRun(profile,0,archive));
  assert.throws(()=>compactProfileRun(recordedStudy(archive,145)));
  const analysis=analyzeProfile(profile,archive);
  for (const val of [-1, 1.5, true, NaN, Infinity, Number.MAX_SAFE_INTEGER+1]) {
    assert.throws(()=>applyProfileLimit(analysis,val));
  }
});
