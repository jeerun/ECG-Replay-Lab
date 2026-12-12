import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

// Load the three standalone browser modules as ES modules on older Node releases.
async function browserModule(name) {
  const source = await readFile(new URL("../web/" + name + ".js", import.meta.url));
  return import("data:text/javascript;base64," + source.toString("base64"));
}
const { comparePumpRuns } = await browserModule("pump-repeat");
const { integratedVolume, strokeWorkJoules } = await browserModule("pump-report");
const { closureSignal } = await browserModule("pump-sounds");
const archive = JSON.parse(await readFile(new URL("../evidence/qnx-pump.json", import.meta.url), "utf8"));

function comparisonFixture() {
  const first = structuredClone(archive.cases.find(run => run.resistance_pct === 100));
  first.mode = "live";
  const second = structuredClone(first);
  second.receipt.caller_pid += 2;
  second.receipt.worker_pid += 2;
  for (const key of ["send_ns", "receive_ns", "done_ns", "reply_ns"]) {
    second.receipt[key] = String(BigInt(second.receipt[key]) + 1000000000n);
  }
  return [first, second];
}

test("two independent IPC receipts can describe an identical native result", () => {
  const [first, second] = comparisonFixture();
  assert.equal(comparePumpRuns(first, second), "match");
  assert.equal(comparePumpRuns(first, structuredClone(first)), "invalid");
});

test("a replay is invalid when its origin, executable, input or receipt is incompatible", () => {
  for (const [description, change] of [
    ["recorded case", run => { run.mode = "recorded"; }],
    ["host executable", run => { run.backend = "host"; }],
    ["other resistance", run => { run.resistance_pct += 1; }],
    ["other executable", run => { run.receipt.guest_elf_sha256 = "a".repeat(64); }],
    ["lacking a receipt", run => { delete run.receipt; }],
    ["lacking a distinct worker", run => { run.receipt.worker_pid = run.receipt.caller_pid; }],
    ["incomplete sample count", run => { run.receipt.sample_count -= 1; }]
  ]) {
    const [first, second] = comparisonFixture();
    change(second);
    assert.equal(comparePumpRuns(first, second), "invalid", description);
  }
});

test("a matching sample digest alone cannot certify the result", () => {
  for (const [description, change] of [
    ["one pressure point", run => { run.samples[43].lv_mmhg += 0.01; }],
    ["one valve state", run => { run.samples[43].mitral_open = !run.samples[43].mitral_open; }],
    ["quarter-ms closure timing", run => { run.events[0].time_ms += 0.25; }],
    ["event identity", run => { [run.events[0].kind, run.events[2].kind] = [run.events[2].kind, run.events[0].kind]; }],
    ["cycle output", run => { run.summary.cardiac_output_l_min += 0.01; }],
    ["waveform digest", run => { run.receipt.waveform_sha256 = "0".repeat(64); }]
  ]) {
    const [first, second] = comparisonFixture();
    change(second);
    assert.equal(comparePumpRuns(first, second), "difference", description);
  }
});

test("report integrates irregularly spaced flow samples and checks intermediate LV balance", () => {
  const row = (time_ms, lv_ml, mitral_ml_s, aortic_ml_s) => ({ time_ms, lv_ml, mitral_ml_s, aortic_ml_s });
  const rows = [row(200, 50, 0, 0), row(300, 60, 200, 0), row(600, 75, 0, 100), row(800, 55, 0, 100)];
  assert.deepEqual(integratedVolume(rows), { filling: 40, ejection: 35, worst: 0 });
  rows[2].lv_ml += 3;
  assert.deepEqual(integratedVolume(rows), { filling: 40, ejection: 35, worst: 3 });
});

test("all recorded QNX cases reconcile sampled flow with native cycle integrals and LV motion", () => {
  for (const run of archive.cases) {
    const { filling, ejection, worst } = integratedVolume(run.samples);
    // Native solver integrates every 0.25 ms; the report reconstructs from 4 ms exports.
    assert.ok(Math.abs(filling - run.summary.cycle_inflow_ml) < 0.05);
    assert.ok(Math.abs(ejection - run.summary.cycle_outflow_ml) < 0.05);
    assert.ok(worst < 0.05, "LV volume residual at resistance " + run.resistance_pct);
  }
});

test("S1 and S2 are finite, distinct, quiet outside their envelopes and decay within each burst", () => {
  const rate = 48000;
  const signals = [0.125, 0.095].map((length, index) => {
    for (const at of [-1, -1 / rate, 0, length, length + 1 / rate, 0.5]) {
      assert.equal(closureSignal(index, at), 0);
    }
    const samples = Array.from({ length: Math.ceil(length * rate) }, (_, i) => closureSignal(index, i / rate));
    assert.ok(samples.every(Number.isFinite));
    assert.ok(samples.some(x => x > 0.2) && samples.some(x => x < -0.2));
    const energy = window => window.reduce((sum, sample) => sum + sample * sample, 0);
    const window = Math.round(0.015 * rate);
    assert.ok(energy(samples.slice(-window)) < 0.1 * energy(samples.slice(window, 2 * window)));
    return samples;
  });
  assert.notDeepEqual(signals[0].slice(0, 1000), signals[1].slice(0, 1000));
});

test("PV loop gives external work in joules independent of pressure offset and starting phase", () => {
  const loop = [[100,10],[120,10],[120,110],[100,110]].map(([lv_ml,lv_mmhg]) => ({lv_ml,lv_mmhg}));
  const expected=0.26664477483; // Rectangle enclosing 20 mL × 100 mmHg.
  for (const samples of [loop, [...loop.slice(1),loop[0]], loop.map(row=>({...row,lv_mmhg:row.lv_mmhg+30}))]) {
    assert.ok(Math.abs(strokeWorkJoules(samples)-expected)<1e-9);
  }
  assert.ok(Math.abs(strokeWorkJoules([...loop].reverse())+expected)<1e-9);
  assert.deepEqual(archive.cases.map(run=>strokeWorkJoules(run.samples).toFixed(3)),["1.204","1.091","0.929"]);
});
