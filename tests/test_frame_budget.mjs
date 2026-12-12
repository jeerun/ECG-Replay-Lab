import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createReceiverClock} from "../web/receiver-clock-data.js";
import {schedulePaintUs} from "../web/paint-queue-data.js";
import {createFrameBudget, selectFrameBudget, inspectBudgetPair, verifyFrameBudgetTarget, frameBudgetCsv} from "../web/frame-budget-data.js";

const file = path => new URL("../" + path, import.meta.url);
const evidence = name => JSON.parse(readFileSync(file("evidence/" + name + ".json")));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const raw = evidence("display-clock"), audit = evidence("frame-budget-target");
const cardiac = evidence("qnx-loadstep"), refresh = evidence("refresh-target");
const clock = await createReceiverClock(cardiac, refresh, raw), sweep = createFrameBudget(clock);
const defaults = {runId:"reference", beat:4, policy:"latest"};
const select = opts => selectFrameBudget(sweep, {...defaults, ...opts});
const cli = (...args) => spawnSync(process.execPath, [fileURLToPath(file("tools/frame_budget.mjs")), ...args], {encoding:"utf8"});

test("the QNX auditor reproduces every grid point for both runs and both policies", async () => {
  const proof = await verifyFrameBudgetTarget(sweep, audit);
  assert.equal(proof.cells, 640);
  assert.equal(audit.stdout.split("\n").filter(line => line.startsWith("C ")).length, 640);
  assert.equal(proof.auditorSha256, hash(readFileSync(file("native/frame_budget.awk"), "utf8").replaceAll("\r\n", "\n")));
  assert.equal(proof.clockSha256, raw.stdout_sha256);
  assert.equal(proof.stdoutSha256, hash(audit.stdout));
  for (const edit of [
    p => {p.clock_sha256 = "0".repeat(64);}, p => {p.stdout_sha256 = "1".repeat(64);},
    p => {p.auditor_sha256 = "a".repeat(64);}, p => {p.extra = 1;}, p => {p.pid--;},
    p => {p.stdout = p.stdout.replace("C 19000 latest - 500629695 31 43 8", "C 19000 latest - 500629695 31 44 8"); p.stdout_sha256 = hash(p.stdout);}
  ]) {
    const tampered = structuredClone(audit);
    edit(tampered);
    await assert.rejects(verifyFrameBudgetTarget(sweep, tampered));
  }
});

test("all 160 discrete costs are represented, including reentry bands and the single reentry at the upper endpoint", () => {
  const view = select({});
  assert.equal(view.cells.length, 160);
  assert.deepEqual(view.cells.map(cell => cell.costUs), Array.from({length:160}, (_, i) => (i + 1) * 250));
  assert.deepEqual([view.visible, view.bands.length, view.flips.length], [119, 29, 28]);
  assert.deepEqual(view.bands.flatMap(band => Array(band.count).fill(band.status)), view.cells.map(cell => cell.status));
  for (const flip of view.flips) assert.equal(flip.upperUs - flip.lowerUs, 250);
  assert.deepEqual(view.bands.at(-1), {status:"visible", minUs:40000, maxUs:40000, count:1});
  const small = select({minUs:18750,maxUs:19250});
  assert.deepEqual(small.cells.map(cell => [cell.status, cell.finishNs, cell.replacedNs, cell.bySlot, cell.presented, cell.replaced]), [
    ["visible",513209089,null,null,44,7], ["replaced",null,500629695,31,43,8], ["visible",507459089,null,null,43,8]
  ]);
  const fifo = select({runId:"stall", policy:"fifo", minUs:26750, maxUs:27000});
  assert.deepEqual(fifo.cells.map(cell => [cell.status, cell.finishNs, cell.presented]), [
    ["visible",833704936,31], ["late",841454936,30]
  ]);
  assert.equal(select({runId:"stall"}).visible, 0);
  assert.deepEqual(select({beat:1}).bands, [{status:"no-gap", minUs:250, maxUs:40000, count:160}]);
  const noGap = select({beat:1, minUs:19000, maxUs:19000}).cells[0];
  assert.deepEqual([noGap.replacedNs,noGap.bySlot], [500629695,31]);
  for (const opts of [{minUs:249}, {maxUs:40250}, {minUs:1000,maxUs:750}, {runId:"missing"}, {beat:0}, {policy:"missing"}])
    assert.throws(() => select(opts));
});

test("the shared witness resolves both valves on exactly the same modeled nanosecond", () => {
  const pair = inspectBudgetPair(sweep, {...defaults, lowerUs:19000, upperUs:19250});
  assert.equal(pair.distinct, true);
  assert.equal(pair.cursorNs, 507459089);
  const {native, lower, upper} = pair.at(pair.cursorNs);
  assert.deepEqual([native.timeMs, native.open75, native.open145], [504,false,false]);
  assert.deepEqual([lower.slot, lower.sample.open75, lower.sample.open145], [29,true,true]);
  assert.deepEqual([upper.slot, upper.sample.open75, upper.sample.open145], [30,true,false]);
  assert.equal(pair.at(pair.cursorNs - 1).upper.slot, 29);
  assert.deepEqual(pair.at(0), {native:clock.beats[3].samples[0], lower:null, upper:null});
  assert.equal(pair.at(840000000).native.timeMs, 840);
  for (const t of [-1, 1.5, Infinity, 840000001]) assert.throws(() => pair.at(t));
  const single = inspectBudgetPair(sweep, {...defaults, lowerUs:250,upperUs:250});
  assert.equal(single.distinct, false);
  assert.deepEqual(single.at(single.cursorNs).lower, single.at(single.cursorNs).upper);
  for (const [lo,hi] of [[250,750],[500,250],[2.5,2.5],[40000,40250]])
    assert.throws(() => inspectBudgetPair(sweep, {...defaults, lowerUs:lo, upperUs:hi}));
});

test("840 ms is inclusive; later displacement and a gap with no matching tagged payload stay distinct", () => {
  const origin = 10n ** 18n;
  function receiver(rows) {
    return {id:"edge", originNs:String(origin), receipts:rows.map(([slot,ns], i) =>
      ({slot, index:i+1, deadlineMs:4 + 16 * slot, receiveNs:String(origin + BigInt(ns))}))};
  }
  function cellFor(run, gapTimes = [484]) {
    const local = createFrameBudget({...clock, runs:[run], beats:[{...clock.beats[3], gapTimes}]});
    return selectFrameBudget(local, {runId:"edge", beat:1, policy:"latest", minUs:250, maxUs:250}).cells[0];
  }
  const atEnd = receiver([[30,839750000]]);
  const exact = cellFor(atEnd);
  assert.deepEqual([exact.status, exact.finishNs, exact.presented], ["visible",840000000,1]);
  const after = cellFor(receiver([[30,839750001]]));
  assert.deepEqual([after.status, after.finishNs, after.presented], ["late",840000001,0]);
  const displaced = cellFor(receiver([[29,839999999],[30,840000000],[31,840000001]]));
  assert.deepEqual([displaced.status, displaced.replacedNs, displaced.replaced], ["late",840000001,0]);
  const untagged = cellFor(receiver([[31,500000000]]));
  assert.deepEqual([untagged.status,untagged.slot,untagged.finishNs], ["missing",null,null]);
  assert.equal(cellFor(atEnd, [480]).status, "missing");
  assert.equal(cellFor(atEnd, []).status, "no-gap");
  for (const cost of [NaN, 0, -1, 0.25, 2**53]) assert.throws(() => schedulePaintUs(atEnd, cost, "latest"));
});

test("CLI emits the same CSV and uses the inclusive cost range for its three gate outcomes", () => {
  const cases = [
    [{minUs:18750,maxUs:19250}, 1], [{minUs:19250,maxUs:19250}, 0],
    [{minUs:250,maxUs:250,beat:1}, 2], [{minUs:40000,maxUs:40000}, 0]
  ];
  for (const [opts,status] of cases) {
    const result = cli("--beat",String(opts.beat ?? 4),"--min-us",String(opts.minUs),"--max-us",String(opts.maxUs),"--csv","--require-all-visible");
    assert.equal(result.status, status, result.stderr);
    assert.equal(result.stdout, frameBudgetCsv(select(opts)));
  }
  const span = cli("--min-us","18750","--max-us","19250");
  assert.equal(span.status, 0, span.stderr);
  const report = JSON.parse(span.stdout);
  assert.equal(report.witness.cursorNs, 507459089);
  assert.deepEqual(report.cells, select({minUs:18750,maxUs:19250}).cells);
  assert.equal(report.guestAudit.cells, 640);
  for (const args of [["--min-us","250.0"],["--max-us","251"],["--min-us","750","--max-us","500"],["--beat","-1"],["--run","bad"],["--policy","last"]]) {
    const invalid = cli(...args);
    assert.equal(invalid.status, 2);
    assert.equal(invalid.stdout, "");
  }
});

test("custom study binds its audit to the exact receiver transcript, even when the changed transcript validates alone", async () => {
  const dir = mkdtempSync(join(tmpdir(), "frame-budget-"));
  try {
    const path = join(dir, "study.json");
    const custom = {schema:"ecg-frame-budget-study/v1", clock:structuredClone(raw), audit:structuredClone(audit)};
    writeFileSync(path, JSON.stringify(custom));
    const restored = cli("--study", path, "--csv");
    assert.equal(restored.status, 0, restored.stderr);
    assert.equal(restored.stdout, frameBudgetCsv(select({})));

    // A different receiver PID has exactly the same grid coverage but is distinct evidence.
    const run = custom.clock.runs[0], oldPid = run.pid;
    run.pid = oldPid + 1;
    custom.clock.stdout = custom.clock.stdout.replace("RUN normal " + oldPid + " ", "RUN normal " + run.pid + " ");
    custom.clock.stdout_sha256 = hash(custom.clock.stdout);
    const other = await createReceiverClock(cardiac, refresh, custom.clock);
    assert.notEqual(other.stdoutSha256, clock.stdoutSha256);
    writeFileSync(path, JSON.stringify(custom));
    let result = cli("--study", path);
    assert.equal(result.status, 2); assert.equal(result.stdout, "");
    assert.match(result.stderr, /not bound/);

    // Swapping the fingerprint without updating the audit body must fail too.
    custom.audit.clock_sha256 = other.stdoutSha256;
    writeFileSync(path, JSON.stringify(custom));
    result = cli("--study", path);
    assert.equal(result.status, 2); assert.match(result.stderr, /ledger differs/);
    writeFileSync(path, JSON.stringify({schema:custom.schema, clock:custom.clock}));
    assert.equal(cli("--study", path).status, 2);
  } finally {rmSync(dir, {recursive:true, force:true});}
});
