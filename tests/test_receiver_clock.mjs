import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync, writeFileSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createReceiverClock, projectReceiverBeat, inspectReceiverClock, receiverClockCsv, receiverClockTrace} from "../web/receiver-clock-data.js";

const evidence = name => JSON.parse(readFileSync(new URL("../evidence/" + name + ".json", import.meta.url)));
const cardiac = evidence("qnx-loadstep"), refresh = evidence("refresh-target"), capture = evidence("display-clock");
const build = raw => createReceiverClock(cardiac, refresh, raw);
const clock = await build(capture);
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

// Generate edge cases on a clock beyond JS's exact-integer limit, independently of the captured result.
function boundaryCase() {
  const raw = structuredClone(capture);
  const text = ["DISPLAYCLOCK1", "SYSTEM " + raw.guest_system, "ELF " + raw.guest_elf_sha256, "SOURCE " + raw.source_sha256];
  for (const [i,run] of raw.runs.entries()) {
    const origin = 9010000000000000n + BigInt(i) * 2000000000n, ms = 1000000n;
    run.origin_ns = String(origin);
    const slots = Array.from({length:64}, (_,slot) => slot);
    if (i) slots.splice(29,3,31,30,29); // a queue can drain with equal receive timestamps
    run.frames = slots.map(slot => {
      const deadline = origin + BigInt(4 + slot*16)*ms;
      let receive = deadline + 101n;
      if (slot === 52) receive = origin + 840n*ms;
      if (i && slot >= 29 && slot <= 31) receive = origin + 501n*ms;
      return {slot, deadline_ns:String(deadline), receive_ns:String(receive)};
    });
    run.stall_start_ns = i ? String(origin + 452n*ms + 200n) : null;
    run.stall_end_ns = i ? String(origin + 500n*ms + 200n) : null;
    text.push(`RUN ${run.mode} ${run.pid} ${run.origin_ns}`,
      ...run.frames.map(f => `FRAME ${f.slot} ${f.deadline_ns} ${f.receive_ns}`),
      `STALL ${run.stall_start_ns ?? "0"} ${run.stall_end_ns ?? "0"}`, "END");
  }
  raw.stdout = text.join("\n") + "\n";
  raw.stdout_sha256 = sha256(raw.stdout);
  return raw;
}

test("the recorded QNX stdout and current pinned native source reconstruct both complete timer runs", () => {
  const cSource = readFileSync(new URL("../native/display_clock.c", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  assert.equal(sha256(cSource), clock.sourceSha256);
  assert.equal(sha256(capture.stdout), clock.stdoutSha256);
  assert.deepEqual(clock.runs.map(run => run.id), ["reference","stall"]);
  for (const [i,run] of clock.runs.entries()) {
    const original = capture.runs[i];
    assert.equal(run.receipts.length,64);
    const delta = (a,b) => Number(BigInt(a)-BigInt(b))/1e6;
    const gaps = original.frames.slice(1).map((f,j) => delta(f.receive_ns, original.frames[j].receive_ns));
    assert.equal(run.maxGapMs, Math.max(...gaps));
    for (const [j,r] of run.receipts.entries()) {
      assert.equal(r.index,j+1);
      assert.equal(r.deadlineMs,r.slot*16+4);
      assert.equal(r.modelMs,delta(original.frames[j].receive_ns,original.origin_ns));
      assert.equal(r.gapMs,j ? gaps[j-1] : null);
    }
    assert.notEqual(run.stdoutSha256,clock.stdoutSha256);
  }
  assert.ok(clock.runs[1].stallMs >= 48);
});

test("projection tracks the latest observed read, including sub-microsecond boundaries, tied queue drains and the closed beat endpoint", async () => {
  const example = await build(boundaryCase());
  const reference = projectReceiverBeat(example,"reference",4), delayed = projectReceiverBeat(example,"stall",4);
  assert.equal(inspectReceiverClock(reference,4.000100).held,null);
  assert.equal(inspectReceiverClock(reference,4.000101).receipt.index,1);
  assert.equal(inspectReceiverClock(reference,484).held.timeMs,468);
  const native = inspectReceiverClock(reference,484.000101);
  assert.equal(native.held.timeMs,484);
  assert.deepEqual([native.held.open75,native.held.open145],[true,false]);
  assert.deepEqual(reference.visibleTimes,[484]);
  const stalled = inspectReceiverClock(delayed,484.000101);
  assert.equal(stalled.held.timeMs,452);
  assert.deepEqual([stalled.held.open75,stalled.held.open145],[true,true]);
  assert.deepEqual(delayed.visibleTimes,[]);
  assert.deepEqual(delayed.missedTimes,[484]);
  assert.equal(inspectReceiverClock(delayed,500.999999).receipt.slot,28);
  assert.equal(inspectReceiverClock(delayed,501).receipt.slot,29);
  assert.equal(inspectReceiverClock(delayed,501).held.timeMs,500);
  assert.deepEqual(delayed.receipts.slice(29,32).map(f => f.gapMs),[48.999899,0,0]);
  const last = inspectReceiverClock(delayed,840);
  assert.equal(last.ageMs,0);
  assert.equal(last.held.timeMs,840);
  assert.equal(last.nextReceipt,null);
  assert.equal(delayed.run.receipts[53].sourceMs,null);
  assert.throws(() => inspectReceiverClock(delayed,840.000001));
  assert.throws(() => inspectReceiverClock(delayed,-1));
  assert.throws(() => inspectReceiverClock(delayed,NaN));
  assert.throws(() => projectReceiverBeat(example,"unknown",4));
  assert.throws(() => projectReceiverBeat(example,"stall",0));
});

test("every captured CSV row chooses the source available on receipt, including held valves and pressure", () => {
  for (const run of clock.runs) for (const row of clock.beats) {
    const study = projectReceiverBeat(clock,run.id,row.beat);
    const captured = capture.runs.find(r => r.mode === run.mode);
    const expected = new Set();
    const lines = receiverClockCsv(study).trimEnd().split("\n").slice(1);
    assert.equal(lines.length,study.receipts.length);
    for (const [i,line] of lines.entries()) {
      const fields = line.split(",");
      const f = captured.frames[i], elapsedNs = BigInt(f.receive_ns)-BigInt(captured.origin_ns);
      const nativeMs = Number(elapsedNs/4000000n)*4;
      const samples = cardiac.cases.map(arm => arm.beats[row.beat-1].samples[nativeMs/4]);
      assert.deepEqual(fields.slice(0,6),[run.id,String(row.beat),String(i+1),String(f.slot),f.deadline_ns,f.receive_ns]);
      assert.equal(Number(fields[7]),Number(elapsedNs)/1e6);
      assert.equal(Number(fields[10]),nativeMs);
      assert.deepEqual(fields.slice(11,15).map(Number),[...samples.map(s => s.ao_mmhg), ...samples.map(s => Number(s.aortic_open))]);
      const inWindow = nativeMs >= Math.min(row.close75,row.close145) && nativeMs <= Math.max(row.close75,row.close145);
      const split = inWindow && samples[0].aortic_open !== samples[1].aortic_open;
      if (split) expected.add(nativeMs);
      assert.equal(Number(fields[15]),Number(split));
    }
    assert.deepEqual(study.visibleTimes,[...expected]);
    assert.deepEqual(study.missedTimes,row.gapTimes.filter(t => !expected.has(t)));
    for (const point of study.points) {
      const eligible = study.receipts.filter(r => r.modelMs <= point.timeMs);
      assert.equal(point.receipt,eligible.at(-1) ?? null);
      assert.equal(point.held?.timeMs ?? null,point.receipt?.sourceMs ?? null);
    }
  }
});

test("changed provenance, duplicate slots, reordered timestamps, altered schedules and insufficient stall evidence fail closed", async () => {
  for (const edit of [
    e => {e.source_sha256 = "0".repeat(64);}, e => {e.guest_elf_sha256 = "0".repeat(64);},
    e => {e.stdout += "\n";}, e => {e.stdout_sha256 = "0".repeat(64);}, e => {e.runs.reverse();},
    e => {e.runs[0].pid = e.runs[1].pid;}, e => {e.runs[0].frames[0].deadline_ns = "1";},
    e => {e.runs[0].frames[3].slot = 2;}, e => {e.runs[0].frames[0].receive_ns = "3";},
    e => {e.runs[0].frames[0].receive_ns = e.runs[0].frames[2].receive_ns;},
    e => {e.runs[0].frames[1].receive_ns = "18446744073709551616";},
    e => {e.runs[1].stall_end_ns = e.runs[1].stall_start_ns;}, e => {e.runs[0].stall_start_ns = "3";},
    e => {e.runs[1].stall_end_ns = e.runs[1].frames.at(-1).receive_ns;}
  ]) {
    const copy = structuredClone(capture);
    edit(copy); await assert.rejects(build(copy));
  }
  const corrupt = structuredClone(cardiac);
  corrupt.cases[0].beats[3].samples[120].ao_mmhg += 1;
  await assert.rejects(createReceiverClock(corrupt,refresh,capture),/solver bytes/);
});

test("CLI and UI give byte-identical CSV and agree on an inclusive receipt-gap budget", () => {
  const path = fileURLToPath(new URL("../tools/receiver_clock.mjs",import.meta.url));
  const run = (...args) => spawnSync(process.execPath,[path,...args],{encoding:"utf8"});
  const gap = clock.runs[1].maxGapMs;
  const at = run("--max-gap-ms",gap.toFixed(6));
  assert.equal(at.status,0,at.stderr);
  assert.equal(JSON.parse(at.stdout).withinBudget,true);
  const over = run("--max-gap-ms",(gap - 0.000001).toFixed(6));
  assert.equal(over.status,1,over.stderr);
  assert.equal(JSON.parse(over.stdout).withinBudget,false);
  const csv = run("--beat","9","--run","reference","--csv");
  assert.equal(csv.status,0,csv.stderr);
  assert.equal(csv.stdout,receiverClockCsv(projectReceiverBeat(clock,"reference",9)));
  for (const args of [["--beat","3.5"],["--run","other"],["--time","841"],["--time","1e2"],["--csv","--time","4"]]) {
    assert.equal(run(...args).status,2);
  }
  const dir = mkdtempSync(join(tmpdir(),"receiver-clock-test-"));
  try {
    const changed = structuredClone(capture); changed.runs[0].frames.pop();
    const filename = join(dir,"invalid.json"); writeFileSync(filename,JSON.stringify(changed));
    const invalid = run("--capture",filename,"--max-gap-ms","99");
    assert.equal(invalid.status,2);
    assert.equal(invalid.stdout,"");
  } finally { rmSync(dir,{recursive:true,force:true}); }
});


test("both trace tracks retain all tagged deadlines, measured reads and the single raw receiver sleep on one shared origin", async () => {
  // The second fixture places both origins above 2^53 ns and reorders tied tags.
  for (const model of [clock,await build(boundaryCase())]) {
    const trace = receiverClockTrace(model);
    assert.equal(trace.otherData.stdout_sha256,model.stdoutSha256);
    assert.equal(trace.otherData.origin_ns,model.runs[0].originNs);
    assert.equal(trace.displayTimeUnit,"ns");
    const meta = trace.traceEvents.filter(e => e.ph === "M"), timed = trace.traceEvents.filter(e => e.ph !== "M");
    assert.equal(meta.length,6);
    assert.ok(timed.every((e,i) => !i || timed[i-1].ts <= e.ts));
    const base = BigInt(trace.otherData.origin_ns);
    const fromOrigin = us => base + BigInt(Math.round(us*1000));
    for (const run of model.runs) {
      const events = timed.filter(e => e.pid === run.pid);
      assert.deepEqual(meta.filter(e => e.pid === run.pid).map(e => e.tid),[0,1,2]);
      const deadlines = events.filter(e => e.cat === "qnx.timer.deadline");
      const receives = events.filter(e => e.cat === "qnx.timer.receive");
      assert.equal(deadlines.length,64);
      assert.equal(receives.length,64);
      for (const frame of run.receipts) {
        const dl = deadlines.find(e => e.args.slot === frame.slot), rx = receives.find(e => e.args.slot === frame.slot);
        assert.equal(dl.tid,1); assert.equal(rx.tid,2);
        assert.equal(dl.ph,"i"); assert.equal(rx.ph,"i");
        assert.equal(rx.args.receive_ordinal,frame.index);
        assert.equal(fromOrigin(dl.ts),BigInt(frame.deadlineNs));
        assert.equal(fromOrigin(rx.ts),BigInt(frame.receiveNs));
      }
    }
    const sleeps = timed.filter(e => e.ph === "X");
    assert.equal(timed.length,257);
    assert.equal(sleeps.length,1);
    const sleep = sleeps[0];
    assert.equal(sleep.pid,model.runs[1].pid); assert.equal(sleep.tid,2);
    assert.equal(fromOrigin(sleep.ts),BigInt(model.runs[1].stall.startNs));
    assert.equal(BigInt(Math.round(sleep.dur*1000)), BigInt(model.runs[1].stall.endNs) - BigInt(model.runs[1].stall.startNs));
  }
  const cli = fileURLToPath(new URL("../tools/receiver_clock.mjs",import.meta.url));
  const viaCli = spawnSync(process.execPath,[cli,"--trace"],{encoding:"utf8"});
  assert.equal(viaCli.status,0,viaCli.stderr);
  assert.equal(viaCli.stdout,JSON.stringify(receiverClockTrace(clock))+"\n");
  for (const conflict of [["--csv"],["--run","stall"],["--beat","4"],["--time","485"],["--max-gap-ms","32"]]) {
    assert.equal(spawnSync(process.execPath,[cli,"--trace",...conflict]).status,2);
  }
});
