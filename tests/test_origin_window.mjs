import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {prepareTransit} from "../web/transit-data.js";
import {prepareOrigins} from "../web/origin-model.js";
import {createWindowSearch} from "../web/origin-window.js";

const read = name => JSON.parse(readFileSync(new URL("../evidence/qnx-" + name + ".json", import.meta.url)));
const transit = await prepareTransit(read("transit"), read("ventilation"));
const search = createWindowSearch(prepareOrigins(transit));

test("The shortest winning left entry interval has a measured gap margin over every shorter interval", () => {
  const result = search.find("obstructed", "left", 129, 0.1);
  assert.equal(result.status, "found");
  assert.equal(result.candidateCount, 4095);
  assert.equal(result.passingCount, 294);
  assert.equal(result.baselineGap, -0.37157327);
  assert.deepEqual(result.winner, {start: 0, end: 6, activeU: 1.55394497, otherU: 1.64771850, gap: -0.09377353});
  assert.equal(result.shorterCount, 441);
  assert.deepEqual(result.bestShorter, {start: 0, end: 5, activeU: 1.57093586, otherU: 1.70025777, gap: -0.12932191});
  const reverse = search.find("symmetric", "left", 129, 0.1);
  assert.equal(reverse.passingCount, result.passingCount);
  assert.equal(reverse.winner.start, result.winner.start);
  assert.equal(reverse.winner.end, result.winner.end);
  assert.equal(reverse.winner.gap, -result.winner.gap);
  assert.equal(reverse.winner.activeU, result.winner.otherU);
  const atBoundary = search.find("obstructed", "left", 129, 0.09377353);
  const belowBoundary = search.find("obstructed", "left", 129, 0.09377352);
  assert.deepEqual(atBoundary.winner, result.winner);
  assert.equal(belowBoundary.winner.end - belowBoundary.winner.start, 7);
});

test("A right-side search still scores the full cerebral inventory, and an empty pulse needs no omission", () => {
  const control = search.find("obstructed", "right", 129, 0.1);
  assert.equal(control.baselineGap, -0.37157327);
  assert.equal(control.status, "no-solution");
  assert.equal(control.winner, null);
  assert.equal(control.passingCount, 0);
  assert.ok(Math.abs(control.closest.gap) > control.budgetU);
  const empty = search.find("symmetric", "both", 0, 0);
  assert.equal(empty.status, "already-passes");
  assert.equal(empty.passingCount, 4095);
  assert.deepEqual(empty.winner, {start: 0, end: 0, activeU: 0, otherU: 0, gap: 0});
  assert.equal(empty.shorterCount, 0);
  assert.equal(empty.bestShorter, null);
  assert.equal(search.find("obstructed", "left", 129, 0.37157327).status, "already-passes");
});

// Independent counterfactual: integrate the full pools once with the chosen inputs
// disabled, instead of subtracting an interval from a matrix of tagged sources.
function integrate(preset, side, start, end, lastObservation) {
  const run = transit.cases.get(preset);
  const breath = transit.lungs.get(preset).samples;
  const model = run.settings;
  const dt = run.sample_ms / 1000;
  const p = 1 - Math.exp(-dt / model.pulmonary_tau_s);
  const a = 1 - Math.exp(-dt / model.arterial_tau_s);
  const b = 1 - Math.exp(-dt / model.brain_tau_s);
  const gas = {left: 0, right: 0};
  const trace = new Float64Array(lastObservation === undefined ? run.samples.length : lastObservation + 1);
  let artery = 0, brain = 0;
  for (let tick = 0; tick < trace.length - 1; tick++) {
    const j = tick % (breath.length - 1);
    let inflow = 0;
    for (const lung of ["left", "right"]) {
      const volume = breath[j][lung + "_ml"];
      const step = breath[j + 1][lung + "_ml"] - volume;
      const muted = (side === "both" || side === lung) && tick >= start && tick < end;
      const inspired = !muted && tick * run.sample_ms < run.pulse_ms ? Math.max(0, step) * model.input_u_per_ml : 0;
      gas[lung] += inspired - Math.max(0, -step) * gas[lung] / (model.mixing_ml_per_side + volume);
      const transfer = gas[lung] * p;
      gas[lung] -= transfer;
      inflow += transfer;
    }
    const out = artery * a;
    artery += inflow - out;
    brain += model.brain_fraction * out - brain * b;
    trace[tick + 1] = Number(brain.toFixed(8));
  }
  return trace;
}

test("An exhaustive independent masked replay reproduces every qualifying window count and the minimality witness", () => {
  const tick = 129;
  const budget = 0.1;
  const predicted = search.find("obstructed", "left", tick, budget);
  const scores = [];
  for (let start = 0; start < 90; start++) {
    for (let end = start + 1; end <= 90; end++) {
      const activeU = integrate("obstructed", "left", start, end, tick)[tick];
      const otherU = integrate("symmetric", "left", start, end, tick)[tick];
      const gap = (Math.round(activeU * 1e8) - Math.round(otherU * 1e8)) / 1e8;
      scores.push({start, end, activeU, otherU, gap});
    }
  }
  const width = candidate => candidate.end - candidate.start;
  const rankByGap = (a, b) => Math.abs(a.gap) - Math.abs(b.gap) || width(a) - width(b) || a.start - b.start;
  const passing = scores.filter(candidate => Math.abs(candidate.gap) <= budget);
  passing.sort((a, b) => width(a) - width(b) || rankByGap(a, b));
  assert.equal(passing.length, predicted.passingCount);
  assert.deepEqual(passing[0], predicted.winner);
  const shorter = scores.filter(candidate => width(candidate) < width(passing[0]));
  const baseline = transit.cases.get("obstructed").samples[tick].brain_u - transit.cases.get("symmetric").samples[tick].brain_u;
  shorter.push({start: 0, end: 0, gap: baseline});
  shorter.sort(rankByGap);
  assert.deepEqual(shorter[0], predicted.bestShorter);
  assert.equal(shorter.length, predicted.shorterCount);
});

test("The entire predicted residual agrees with direct forward integration and the single-entry QNX archive", () => {
  for (const [side, start, end] of [["both", 0, 0], ["left", 0, 6], ["right", 89, 90], ["both", 11, 75], ["both", 0, 90]]) {
    const curves = search.curves(side, start, end);
    assert.equal(search.curves(side, start, end), curves);
    for (const [preset, run] of transit.cases) {
      const actual = curves[preset];
      assert.deepEqual(actual.post, integrate(preset, side, start, end));
      for (let i = 0; i < run.samples.length; i++) {
        assert.equal(actual.full[i], run.samples[i].brain_u);
        assert.equal(Math.round(1e8 * actual.post[i]) + Math.round(1e8 * actual.removed[i]), Math.round(1e8 * actual.full[i]));
      }
    }
  }
  const archive = read("origin");
  const curves = search.curves(archive.side, archive.source_index, archive.source_index + 1);
  for (const run of archive.cases) {
    assert.deepEqual(curves[run.preset].removed, Float64Array.from(run.samples, row => row.brain_u));
  }
});

function tinySearch(active, peer) {
  const pair = {obstructed: active, symmetric: peer};
  return createWindowSearch({
    sourceCount: active.length, observationCount: 1,
    total: preset => pair[preset].reduce((sum, value) => sum + value, 0),
    cell: (preset, side, source) => pair[preset][source]
  });
}

test("Ranking prefers minimum duration, then minimum published gap, then earliest entry among ties", () => {
  const ranking = tinySearch([1, 3, 3], [0, 0, 0]).find("obstructed", "left", 0, 6);
  assert.deepEqual(ranking.winner, {start: 1, end: 2, gap: 4, activeU: 4, otherU: 0});
  assert.deepEqual(ranking.closest, {start: 0, end: 3, gap: 0, activeU: 0, otherU: 0});
  assert.equal(ranking.shorterCount, 1);
  assert.equal(ranking.bestShorter.gap, 7);
  // The first single-entry omission leaves 0.49 and 0.51 ticks. Their
  // independently published amounts differ, although their raw gap rounds to 0.
  const boundary = tinySearch([2e-8, 0.49e-8], [0, 0.51e-8]);
  const result = boundary.find("obstructed", "both", 0, 0);
  assert.equal(boundary.curves("both", 0, 1).symmetric.post[0], 1e-8);
  assert.equal(result.winner.end - result.winner.start, 2);
  assert.equal(result.bestShorter.gap, 1e-8);
  assert.equal(boundary.find("obstructed", "both", 0, 0.5e-8).budgetU, 1e-8);
});

test("Unsupported budgets, source intervals, presets and observations fail before scoring", () => {
  for (const budget of [-1, NaN, Infinity, "0.1", 1e15]) {
    assert.throws(() => search.find("obstructed", "left", 129, budget), RangeError);
  }
  for (const tick of [-1, 1001, 0.5]) assert.throws(() => search.find("obstructed", "left", tick, 0), RangeError);
  for (const [start, end] of [[-1, 0], [6, 5], [0, 91], [0.1, 1], [NaN, 1]]) {
    assert.throws(() => search.curves("left", start, end), RangeError);
  }
  assert.throws(() => search.find("third", "left", 129, 0), RangeError);
  assert.throws(() => search.find("obstructed", "middle", 129, 0), RangeError);
  assert.throws(() => search.curves("middle", 0, 6), RangeError);
});
