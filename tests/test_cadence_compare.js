"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.join(__dirname, "..");
const production = fs.readFileSync(path.join(root, "web", "recorder.js"), "utf8");
const start = "// BEGIN ECG CADENCE COMPARISON";
const end = "// END ECG CADENCE COMPARISON";
const i = production.indexOf(start), j = production.indexOf(end);
assert.ok(i >= 0 && j > i && production.indexOf(start, i + start.length) === -1,
  "Recorder must contain exactly one production comparison block");
const sandbox = vm.createContext({});
vm.runInContext(production.slice(i, j + end.length), sandbox);

// Round trip the exact UI/export payload so cross-realm prototypes do not
// affect assertions. A leaked BigInt in the exported structure fails here.
const compare = (a, b = null) => JSON.parse(JSON.stringify(sandbox.compareCadenceRuns(a, b)));

function fixture(name) {
  const r = JSON.parse(fs.readFileSync(path.join(root, "evidence", name + ".json"), "utf8"));
  return {
    run_id: r.run_id, checks: r.checks, cadence: r.cadence,
    timing_allowance_ms: r.timing_allowance_ms,
    ledger_complete: r.ledger_complete ?? r.diagnostics?.packet_count === r.ledger.length,
    packets: r.ledger.map(([stage, mode, seq, ns]) => {
      // These two fixed captures predate JS's integer precision threshold.
      // Higher-clock inputs are supplied as strings in the dedicated test.
      assert.ok(Number.isSafeInteger(ns) && Number.isSafeInteger(seq));
      return {stage, mode, seq: String(seq), arrival_ns: String(ns)};
    })
  };
}

function capture(id, rows, options = {}) {
  return {run_id: id, ledger_complete: true, timing_allowance_ms: 200, checks: [], cadence: [],
    packets: rows.map(([stage, mode, ns], k) => ({stage, mode, seq: (BigInt(k) + 1n).toString(),
      arrival_ns: ns === null ? null : ns.toString()})), ...options};
}

const ticks = values => values.map(v => [0, "LIVE", BigInt(v) * 1_000_000n]);
const cadenceCheck = passed => ({check: "Stage 1 received data at the planned cadence", passed});

test("recorded QNX pass and fail identify the failed mean and the actual packet pair", () => {
  const good = fixture("qnx-flight-recorder");
  const bad = fixture("qnx-instrumented-cadence-fail");
  const result = compare(good, bad);
  assert.deepEqual(result.stages.map(s => s.stage), [0,1,2,3]);
  const stage = result.stages[0];
  assert.equal(stage.comparable, true);
  assert.equal(stage.a.count, 124);
  assert.equal(stage.b.count, 124);
  assert.ok(Math.abs(stage.a.meanMs - 39.873966395161) < 1e-10);
  assert.ok(Math.abs(stage.b.meanMs - 49.706815967742) < 1e-10);
  assert.equal(stage.a.p95Ms, 41.512964);
  assert.equal(stage.b.p95Ms, 101.521191);
  assert.equal(stage.a.maxMs, 42.033904);
  assert.equal(stage.b.maxMs, 137.207636);
  assert.equal(stage.a.check, "PASS");
  assert.equal(stage.b.check, "FAIL");
  assert.equal(stage.b.meanPolicy, "FAIL");
  assert.equal(stage.b.maxPolicy, "PASS");
  assert.equal(stage.b.longest.beforeIndex, 108);
  assert.equal(stage.b.longest.afterIndex, 109);
  assert.equal(stage.b.longest.beforeNs, bad.packets[108].arrival_ns);
  assert.equal(stage.b.longest.afterNs, bad.packets[109].arrival_ns);
  assert.equal(stage.b.longest.beforeSeq, "109");
  assert.equal(stage.b.longest.afterSeq, "110");
  assert.equal(stage.b.longest.gapNs, "137207636");
  assert.ok(Math.abs(stage.delta.meanMs - (stage.b.meanMs - stage.a.meanMs)) < 1e-12);
  assert.ok(stage.delta.p95Ms > 0 && stage.delta.maxMs > 0);
  const unobserved = result.stages[2];
  assert.equal(unobserved.mode, null);
  assert.equal(unobserved.comparable, false);
  assert.equal(unobserved.a.count, 0);
  assert.equal(unobserved.a.meanMs, null);
  assert.equal(unobserved.delta, null);
  assert.deepEqual(result.stages[3].a.gaps.map(g => g.beforeIndex).slice(0, 2), [275,276]);
});

test("decimal nanoseconds above 2^53 remain exact and a second clock origin changes no gaps", () => {
  const base = 18_000_000_000_000_000_000n;
  const offsets = [0n, 1n, 3n, 13n];
  const a = capture("A", offsets.map(n => [0,"LIVE",base+n]));
  const b = capture("B", offsets.map(n => [0,"LIVE",70n+n]));
  const {a:left, b:right, delta} = compare(a,b).stages[0];
  assert.equal(left.gaps[0].ms, 0.000001);
  assert.equal(left.longest.gapNs, "10");
  assert.equal(left.longest.beforeNs, (base+3n).toString());
  assert.equal(left.longest.afterNs, (base+13n).toString());
  assert.equal(right.longest.beforeNs, "73");
  assert.deepEqual(delta, {count: 0, meanMs: 0, p95Ms: 0, maxMs: 0});
});

test("P95 uses nearest rank and the first equally long gap wins", () => {
  const rows = Array.from({length: 21}, (_, i) => [0, "LIVE", BigInt(i === 20 ? 860 : 40*i)*1_000_000n]);
  const stats = compare(capture("A", rows)).stages[0].a;
  assert.equal(stats.count, 20);
  assert.equal(stats.p95Ms, 40);
  assert.equal(stats.maxMs, 100);
  assert.equal(stats.longest.ordinal, 20);
  const ties = compare(capture("T", ticks([0,10,30,50]))).stages[0].a;
  assert.equal(ties.maxMs, 20);
  assert.equal(ties.longest.beforeIndex, 1);
  assert.equal(ties.longest.afterIndex, 2);
  assert.equal(ties.longest.ordinal, 2);
});

test("one packet, manual, and partial ledgers cannot invent an interval", () => {
  const one = compare(capture("A", ticks([0])), capture("B", ticks([1]))).stages[0];
  for (const lane of [one.a, one.b]) {
    assert.equal(lane.packetCount, 1);
    assert.equal(lane.count, 0);
    for (const field of ["meanMs","p95Ms","maxMs","longest","check"]) assert.equal(lane[field], null);
  }
  assert.equal(one.delta, null);
  const manual = compare(capture("M", [[null,"LIVE",12n],[null,"LIVE",40n]]));
  assert.deepEqual(manual.stages, []);
  assert.match(manual.reason, /No numbered/);
  const full = capture("A", ticks([0,40]));
  const row = compare(full, {...full, run_id: "partial", ledger_complete: false}).stages[0];
  assert.equal(row.b.complete, false);
  assert.equal(row.b.count, 0);
  assert.equal(row.b.longest, null);
  assert.equal(row.delta, null);
  assert.match(row.reason, /Partial/);
});

test("adjacency never bridges a stage boundary or an unobserved disconnect", () => {
  const runs = capture("A", [[0,"LIVE",0n], [0,"LIVE",40_000_000n],
    [2,"LIVE",9_000_000_000n], [2,"LIVE",9_040_000_000n]],
    {checks: [{check:"Stage 2 delivered 0 packets",passed:true}]});
  const result = compare(runs);
  assert.deepEqual(result.stages.map(s => s.a.maxMs), [40, null, 40]);
  assert.deepEqual(result.stages.map(s => s.a.count), [1, 0, 1]);
  assert.equal(result.stages[1].mode, null);
  assert.equal(result.stages[2].a.longest.ordinal, 1);
  assert.equal(result.stages[2].a.longest.beforeIndex, 2);
  assert.equal(result.stages[2].b, null);
});

test("mismatched, mixed, reentered and out-of-order stages are unavailable for pairing", () => {
  const live = capture("live", ticks([0,40]));
  const diff = capture("replay", [[0,"REPLAY",1n],[0,"REPLAY",2n]]);
  assert.equal(compare(live, diff).stages[0].delta, null);
  for (const rows of [
    [[0,"LIVE",1n],[0,"REPLAY",2n]],
    [[0,"LIVE",1n],[1,"LIVE",2n],[0,"LIVE",3n]],
    [[1,"LIVE",1n],[0,"LIVE",2n],[0,"LIVE",3n]],
    [[0,"LIVE",1n],[null,"LIVE",2n],[0,"LIVE",3n]],
    [[0,"LIVE",2n],[0,"LIVE",1n]]
  ]) {
    const result = compare(live, capture("different", rows)).stages[0];
    assert.equal(result.comparable, false);
    assert.equal(result.delta, null);
    assert.equal(result.b.longest, null);
  }
});

test("stored stage verdict is distinct from independent mean and max predicates", () => {
  // A single 201 ms gap spikes over the max; mean stays inside 34–46 ms.
  const rows = ticks([0,...Array.from({length: 40}, (_, n) => 201+n*40)]);
  const a = capture("a", rows, {checks: [cadenceCheck(false)]});
  let lane = compare(a).stages[0].a;
  assert.equal(lane.check, "FAIL");
  assert.equal(lane.meanPolicy, "PASS");
  assert.equal(lane.maxPolicy, "FAIL");
  lane = compare({...a, timing_allowance_ms: null}).stages[0].a;
  assert.equal(lane.meanPolicy, "PASS");
  assert.equal(lane.maxPolicy, null);
  for (const checks of [[], [cadenceCheck(true), cadenceCheck(false)]]) {
    const missing = compare({...a, checks}).stages[0].a;
    assert.equal(missing.check, null);
    assert.equal(missing.meanPolicy, null);
    assert.equal(missing.maxPolicy, null);
  }
  for (const gap of [34,46]) {
    const exact = capture("bound", ticks([0,gap]), {checks:[cadenceCheck(true)], timing_allowance_ms:gap});
    const atBoundary = compare(exact).stages[0].a;
    assert.equal(atBoundary.meanPolicy,"PASS");
    assert.equal(atBoundary.maxPolicy,"PASS");
  }
});

test("two exports from the same run retain standalone statistics and have no comparative delta", () => {
  const a = capture("same", ticks([0,40,80]));
  const later = capture("same", ticks([0,40,80,121]));
  const row = compare(a, later).stages[0];
  assert.equal(row.a.count, 2);
  assert.equal(row.b.count, 3);
  assert.equal(row.comparable, false);
  assert.equal(row.delta, null);
  assert.match(row.reason, /same run/i);
});
