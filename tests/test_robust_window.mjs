import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {prepareTransit} from "../web/transit-data.js";
import {prepareOrigins} from "../web/origin-model.js";
import {analyzeTimingMargin, createWindowSearch, timingSampleCsv} from "../web/origin-window.js";

const read = name => JSON.parse(readFileSync(new URL("../evidence/qnx-" + name + ".json", import.meta.url)));
const transit = await prepareTransit(read("transit"), read("ventilation"));
const model = createWindowSearch(prepareOrigins(transit));

// Independent forward simulation of the two complete inventories. Mute a
// contiguous portion of the left lung input directly in the QNX breath.
function forwardLeft(preset, start, end, first, last) {
  const {sample_ms, settings, pulse_ms} = transit.cases.get(preset);
  const breath = transit.lungs.get(preset).samples;
  const fraction = seconds => 1 - Math.exp(-sample_ms / 1000 / seconds);
  const lungRate = fraction(settings.pulmonary_tau_s);
  const arteryRate = fraction(settings.arterial_tau_s);
  const brainRate = fraction(settings.brain_tau_s);
  const result = [];
  const gas = [0, 0];
  const volumes = ["left_ml", "right_ml"];
  let artery = 0, brain = 0;
  for (let i = 0; i <= last; i++) {
    if (i >= first) result.push(Number(brain.toFixed(8).replace(".", "")));
    const j = i % (breath.length - 1);
    let transfer = 0;
    for (const [lung, volumeKey] of volumes.entries()) {
      const volume = breath[j][volumeKey], delta = breath[j + 1][volumeKey] - volume;
      const omit = lung === 0 && i >= start && i < end;
      if (delta > 0 && !omit && i * sample_ms < pulse_ms) gas[lung] += delta * settings.input_u_per_ml;
      if (delta < 0) gas[lung] += delta * gas[lung] / (settings.mixing_ml_per_side + volume);
      const moved = gas[lung] * lungRate;
      transfer += moved;
      gas[lung] -= moved;
    }
    const out = artery * arteryRate;
    brain += out * settings.brain_fraction - brain * brainRate;
    artery += transfer - out;
  }
  return result;
}

test("All 4,095 robust candidates agree with explicit masked forward replays of both QNX breaths", () => {
  const first = 124, target = 129, last = 134, budget = 10_000_000;
  const scores = [];
  for (let start = 0; start < 90; start++) {
    for (let end = start === 0 ? 0 : start + 1; end <= 90; end++) {
      const active = forwardLeft("obstructed", start, end, first, last);
      const other = forwardLeft("symmetric", start, end, first, last);
      const gaps = active.map((value, i) => value - other[i]);
      const distance = Math.max(...gaps.map(Math.abs));
      const worst = gaps.findIndex(gap => Math.abs(gap) === distance);
      scores.push({start, end, gap: gaps[target - first] / 1e8,
        activeU: active[target - first] / 1e8, otherU: other[target - first] / 1e8,
        worstGap: gaps[worst] / 1e8, worstIndex: first + worst});
    }
  }
  const width = w => w.end - w.start;
  const byDistance = (a, b) => Math.abs(a.worstGap) - Math.abs(b.worstGap) || width(a) - width(b) || a.start - b.start;
  const passing = scores.filter(w => Math.round(Math.abs(w.worstGap) * 1e8) <= budget)
    .sort((a, b) => width(a) - width(b) || byDistance(a, b));
  const shorter = scores.filter(w => width(w) < width(passing[0])).sort(byDistance);
  const r = model.find("obstructed", "left", target, budget / 1e8, 5);
  assert.equal(r.candidateCount, scores.length - 1);
  assert.equal(r.passingCount, 268);
  assert.equal(passing.length, r.passingCount);
  assert.deepEqual(r.winner, passing[0]);
  assert.deepEqual(r.bestShorter, shorter[0]);
  assert.deepEqual(r.closest, scores.slice().sort(byDistance)[0]);
  assert.equal(shorter.length, r.shorterCount);
  assert.equal(r.shorterCount, 526);
  assert.equal(r.winner.end, 7);
  assert.equal(r.winner.worstIndex, 124);
  assert.equal(r.winner.worstGap, -0.06912541);
  assert.equal(r.bestShorter.worstGap, -0.10023913);
});

test("80 ms preserves the point optimum; 100 ms requires another interval and respects a one-tick gate change", () => {
  const at = (budget, margin, preset = "obstructed") => model.find(preset, "left", 129, budget, margin);
  assert.equal(at(0.1, 4).winner.end, 6);
  const boundary = at(0.10023913, 5);
  assert.equal(boundary.winner.end, 6);
  assert.equal(at(0.10023912, 5).winner.end, 7);
  const reverse = at(0.10023913, 5, "symmetric");
  assert.equal(reverse.passingCount, boundary.passingCount);
  assert.equal(reverse.winner.worstGap, -boundary.winner.worstGap);
  assert.equal(reverse.winner.worstIndex, boundary.winner.worstIndex);
  const wide = at(0.1, 25);
  assert.equal(wide.winner.end, 7);
  assert.equal(wide.winner.worstIndex, 104);
});

function fixture(active, peer) {
  const pair = {obstructed: active, symmetric: peer};
  return createWindowSearch({
    sourceCount: active.length, observationCount: active[0].length,
    total: (name, side, i) => pair[name].reduce((sum, row) => sum + row[i], 0),
    cell: (name, side, source, i) => side === "right" ? 0 : pair[name][source][i]
  });
}

test("Minimax ranking detects an interior breach even when both endpoints pass and selects the earliest tying source", () => {
  const active = [[0, 0, 6, 0, 0], [5, 5, 3, 5, 5], [5, 5, 3, 5, 5]];
  const mock = fixture(active, active.map(row => row.map(() => 0)));
  assert.equal(mock.find("obstructed", "left", 2, 9).winner.start, 0);
  const robust = mock.find("obstructed", "left", 2, 9, 2);
  assert.equal(robust.winner.start, 1);
  assert.equal(robust.winner.end, 2);
  assert.equal(robust.winner.worstIndex, 2);
  assert.equal(robust.winner.worstGap, 9);

  const interior = fixture([[0, 0, 4, 0, 0]], [[0, 0, 0, 0, 0]]);
  const blocked = interior.find("obstructed", "right", 2, 1, 2);
  assert.equal(blocked.status, "no-solution");
  assert.equal(blocked.passingCount, 0);
  assert.equal(blocked.closest.worstIndex, 2);
});

test("An unchanged band accepts equality and reports the earliest signed extremum", () => {
  const search = fixture([[3, 1, 3]], [[1, 3, 1]]);
  const r = search.find("obstructed", "right", 1, 2, 1);
  assert.equal(r.status, "already-passes");
  assert.equal(r.winner.start, 0);
  assert.equal(r.winner.end, 0);
  assert.equal(r.winner.gap, -2);
  assert.equal(r.winner.worstGap, 2);
  assert.equal(r.winner.worstIndex, 0);
  assert.equal(r.shorterCount, 0);
  assert.equal(r.bestShorter, null);
});

test("Incomplete bands evaluate zero candidates and margins must be integers from 0 through 25", () => {
  for (const [target, margin] of [[0, 1], [24, 25], [976, 25], [1000, 1]]) {
    const r = model.find("obstructed", "both", target, 100, margin);
    assert.equal(r.status, "outside-recording");
    assert.equal(r.bandStart, target - margin);
    assert.equal(r.bandEnd, target + margin);
    assert.equal(r.marginSamples, margin);
    assert.equal(r.winner, null);
    assert.equal(r.closest.end, 0);
    assert.equal(r.closest.worstGap, null);
    assert.equal(r.closest.worstIndex, null);
    assert.equal(r.candidateCount, 0);
    assert.equal(r.passingCount, 0);
  }
  for (const target of [25, 975]) assert.equal(model.find("obstructed", "both", target, 100, 25).status, "already-passes");
  for (const margin of [-1, 1.5, 26, NaN, Infinity, "5"]) {
    assert.throws(() => model.find("obstructed", "both", 120, 1, margin), RangeError);
  }
});

test("Robust CSV marks its inclusive required band and the earliest worst on the exported timeline", () => {
  const timing = analyzeTimingMargin([9, 1, 2, 5, 4, 9, 8], [0, 3, 0, 3, 4, 9, 0], 2, 3, 20);
  timing.source = "host";
  const meta = {startMs: 0, endMs: 140, side: "left", preset: "obstructed"};
  const plain = timingSampleCsv(timing, meta);
  assert.equal(timingSampleCsv(timing, {...meta, marginMs: 0}), plain);
  const robust = timingSampleCsv(timing, {...meta, marginMs: 40});
  assert.ok(robust.endsWith("\n"));
  const [header, ...rows] = robust.trimEnd().split("\n");
  assert.ok(header.endsWith(",margin_ms,in_required_band,worst_in_band"));
  assert.deepEqual(rows.map(row => row.split(",").slice(-3).join(",")), [
    "40,0,0","40,1,1","40,1,0","40,1,0","40,1,0","40,1,0","40,0,0"
  ]);
  const originalRows = plain.trimEnd().split("\n").slice(1);
  assert.deepEqual(rows.map(row => row.split(",").slice(0, -3).join(",")), originalRows);
  for (const marginMs of [80, 18, -20, 520, Infinity, null, "40"]) {
    assert.throws(() => timingSampleCsv(timing, {...meta, marginMs}), RangeError);
  }
});
