import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {checkCirculationStudy, recordedStudy} from "../web/circulation-data.js";
import {deriveTiming, perfettoTrace} from "../web/qnx-timing-data.js";

const read = name => JSON.parse(readFileSync(new URL("../evidence/" + name + ".json", import.meta.url)));
const archives = {heart:read("qnx-loadstep"), brain:read("qnx-cerebral")};
const live = checkCirculationStudy(read("qnx-circulation-live"), archives);
const arms = ["heart", "low", "high"];
const stamps = ["send_ns", "receive_ns", "done_ns", "reply_ns"];

// Each variation copies only transaction headers. The waveform body stays native.
function copyCalls(study) {
  return Object.fromEntries(arms.map(arm => [arm, {...study[arm], receipt:{...study[arm].receipt}}]));
}
function startAt(run, value) {
  const r = run.receipt, delta = value - BigInt(r.send_ns);
  for (const stamp of stamps) r[stamp] = (BigInt(r[stamp]) + delta).toString();
}
const slices = trace => trace.traceEvents.filter(event => event.ph === "X");

test("the filmed live acquisition keeps all three native stages and inter-call gaps", () => {
  const result = deriveTiming(live), {rows} = result;
  assert.equal(result.originNs, live.heart.receipt.send_ns);
  assert.equal(result.sharedClock, true);
  assert.deepEqual(rows.map(r => r.key), arms);
  for (const [i, row] of rows.entries()) {
    const r = live[row.key].receipt;
    assert.equal(row.offsetNs, Number(BigInt(r.send_ns) - BigInt(result.originNs)));
    assert.equal(row.dispatchNs + row.computeNs + row.returnNs, r.roundtrip_ns);
    assert.equal(row.computeNs, r.compute_ns);
    assert.equal(row.elfSha256, r.guest_elf_sha256);
    assert.equal(row.callerPid, r.caller_pid);
    assert.equal(row.workerPid, r.worker_pid);
    if (i) assert.ok(row.offsetNs > rows[i-1].offsetNs + rows[i-1].totalNs);
  }
  assert.equal(result.spanNs, rows[2].offsetNs + rows[2].totalNs);
});

test("archive clocks stay independent even for sorted, overlapping or reversed captures", () => {
  for (const step of [75, 145]) {
    const study = copyCalls(checkCirculationStudy(recordedStudy(archives, step), archives));
    for (const offsets of [null, [500n, 500n, 500n], [100000000n, 60000000n, 10000000n]]) {
      if (offsets) arms.forEach((arm, i) => startAt(study[arm], offsets[i]));
      const t = deriveTiming(study);
      assert.equal(t.sharedClock, false);
      assert.equal(t.originNs, null);
      assert.equal(t.spanNs, Math.max(...arms.map(arm => study[arm].receipt.roundtrip_ns)));
      assert.deepEqual(t.rows.map(r => r.offsetNs), [0, 0, 0]);
      const trace = perfettoTrace(study);
      assert.equal(trace.otherData.scope, "per-call-relative");
      assert.deepEqual(slices(trace).filter(e => e.name === "send → receive").map(e => e.ts), [0, 0, 0]);
      assert.equal(trace.otherData.shared_origin_ns, null);
    }
  }
});

test("a Chrome Trace round trip retains every real edge, guest identity and stage duration", () => {
  const archive = recordedStudy(archives, 145);
  for (const study of [live, archive]) {
    const trace = JSON.parse(JSON.stringify(perfettoTrace(study)));
    const calls = slices(trace);
    assert.equal(calls.length, 9);
    assert.equal(trace.traceEvents.filter(e => e.name === "thread_name").length, 3);
    const profile = new Set(calls.map(e => [e.pid, e.tid].join("/")));
    assert.equal(profile.size, 3);
    const shared = study.heart.mode === "live";
    assert.equal(trace.otherData.scope, shared ? "shared-monotonic" : "per-call-relative");
    for (const [i, arm] of arms.entries()) {
      const r = study[arm].receipt, source = shared ? live.heart.receipt.send_ns : r.send_ns;
      const events = calls.filter(e => e.args.arm === arm);
      assert.deepEqual(events.map(e => e.name), ["send → receive", "receive → done", "done → reply"]);
      for (const [j, e] of events.entries()) {
        assert.deepEqual([e.cat, e.pid, e.tid], ["qnx.ipc", 1, i+1]);
        assert.equal(e.args.guest_elf_sha256, r.guest_elf_sha256);
        assert.equal(e.args.caller_pid, r.caller_pid);
        assert.equal(e.args.worker_pid, r.worker_pid);
        assert.equal(e.args.origin_ns, source);
        assert.equal(e.args.start_ns, r[stamps[j]]);
        assert.equal(e.args.end_ns, r[stamps[j+1]]);
        const start = BigInt(e.args.start_ns), end = BigInt(e.args.end_ns);
        assert.equal(e.ts, Number(start - BigInt(source))/1000);
        assert.equal(e.dur, Number(end - start)/1000);
      }
    }
  }
});

test("very large monotonic clocks preserve single-nanosecond boundaries above 2^53", () => {
  const study = copyCalls(live), base = 18446744073709551001n;
  for (const [i, arm] of arms.entries()) {
    const r = study[arm].receipt, start = base + BigInt(100*i);
    for (const [j, stamp] of stamps.entries()) r[stamp] = (start + BigInt(j)).toString();
    r.roundtrip_ns = 3; r.compute_ns = 1;
  }
  const t = deriveTiming(study);
  assert.deepEqual(t.rows.map(row => row.offsetNs), [0, 100, 200]);
  assert.equal(t.spanNs, 203);
  for (const [i, ev] of slices(perfettoTrace(study)).entries()) {
    assert.equal(ev.ts, (Math.floor(i/3)*100 + i%3)/1000);
    assert.equal(ev.dur, .001);
  }
});

test("identities, call order, elapsed intervals and bounded native clock strings are validated", () => {
  for (const alter of [
    s => { s.low.mode = "recorded"; },
    s => { s.high.backend = "host"; },
    s => { s.low.step_pct = 75; },
    s => { s.low.compliance_milli = 320; },
    s => { s.low.receipt.caller_pid = true; },
    s => { s.low.receipt.worker_pid = 2 ** 31; },
    s => { s.high.receipt.worker_pid = s.high.receipt.caller_pid; },
    s => { s.high.receipt.guest_elf_sha256 = s.heart.receipt.guest_elf_sha256; },
    s => { s.low.receipt.waveform_sha256 = "invalid"; },
    s => { s.high.source_waveform_sha256 = "1".repeat(64); },
    s => { s.low.receipt.compute_ns++; },
    s => { s.heart.receipt.roundtrip_ns++; },
    s => { s.low.receipt.ipc_messages = 0; },
    s => { s.low.receipt.receive_ns = (BigInt(s.low.receipt.send_ns) - 1n).toString(); },
    s => { s.low.receipt.send_ns = Number(s.low.receipt.send_ns); },
    s => { s.low.receipt.send_ns = "00123"; },
    s => { s.low.receipt.send_ns = "18446744073709551616"; },
    s => { startAt(s.low, BigInt(s.heart.receipt.reply_ns) - 1n); },
    s => { startAt(s.high, BigInt(s.low.receipt.reply_ns) - 1n); },
    s => { startAt(s.high, BigInt(s.heart.receipt.send_ns) + 9007199254740992n); }
  ]) {
    const study = copyCalls(live);
    alter(study);
    assert.throws(() => deriveTiming(study));
    assert.throws(() => perfettoTrace(study));
  }
});

test("an extreme gap cannot silently round away a nanosecond in a Chrome timestamp", () => {
  const study = copyCalls(live);
  const offsetNs = 8999999900000001n;
  startAt(study.high, BigInt(study.heart.receipt.send_ns) + offsetNs);
  assert.equal(deriveTiming(study).rows[2].offsetNs, Number(offsetNs));
  assert.throws(() => perfettoTrace(study), /precision/);
});
