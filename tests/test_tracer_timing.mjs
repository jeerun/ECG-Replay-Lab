import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {analyzeTimingMargin, timingSampleCsv} from "../web/origin-window.js";

const archive = JSON.parse(readFileSync(new URL("../evidence/qnx-origin-window.json", import.meta.url)));

function mutedCerebralTicks(preset) {
  const item = archive.cases.find(run => run.preset === preset);
  return item.stdout.trimEnd().split("\n").slice(6).map((line, i) => {
    const fields = line.split(" ");
    assert.equal(Number(fields[0]), i * archive.sample_ms);
    assert.match(fields[4], /^\d+\.\d{8}$/);
    return Number(fields[4].replace(".", ""));
  });
}

const obstructed = mutedCerebralTicks("obstructed"), symmetric = mutedCerebralTicks("symmetric");

test("QNX replay passes only 80 ms earlier than the default point before reaching a failing sample", () => {
  const result = analyzeTimingMargin(obstructed, symmetric, 10_000_000, 129);
  assert.equal(result.pass, true);
  assert.equal(result.gapTicks[129], -9_377_353);
  assert.deepEqual(result.ranges, [
    {start: 0, end: 72, pass: true}, {start: 73, end: 124, pass: false}, {start: 125, end: 1000, pass: true}
  ]);
  assert.equal(result.run, result.ranges[2]);
  assert.equal(result.sampleCount, 1001);
  assert.equal(result.passingCount, 949);
  assert.equal((result.target - result.run.start) * result.sampleMs, 80);
  assert.equal((result.run.end - result.target) * result.sampleMs, 17_420);
  assert.equal(result.before, 124);
  assert.equal(result.gapTicks[result.before], -10_023_913);
  assert.equal(result.gapTicks[result.run.start], -9_899_763);
  assert.equal(result.after, null);
});

test("Both airway orderings pass equality on the exact native tick; one tick tighter fails", () => {
  const boundary = 9_377_353;
  const result = analyzeTimingMargin(obstructed, symmetric, boundary, 129);
  const reverse = analyzeTimingMargin(symmetric, obstructed, boundary, 129);
  assert.equal(result.pass, true);
  assert.equal(result.run.start, 129);
  assert.equal(result.before, 128);
  assert.equal(result.gapTicks[result.before], -9_511_587);
  assert.equal(reverse.gapTicks[129], boundary);
  assert.deepEqual(reverse.ranges, result.ranges);
  const below = analyzeTimingMargin(obstructed, symmetric, boundary - 1, 129);
  assert.equal(below.pass, false);
  assert.equal(below.run.end, 129);
  assert.equal(below.before, 128);
  assert.equal(below.after, null);
});

test("Nearest failing readouts are strictly earlier or later even if the target itself fails", () => {
  const a = [0, 2, 0, 1, 1, 2, 0, 0, 2], b = new Float64Array(a.length);
  const result = analyzeTimingMargin(a, b, 1, 5, 10);
  assert.deepEqual(result.run, {start: 5, end: 5, pass: false});
  assert.equal(result.before, 1);
  assert.equal(result.after, 8);
  assert.equal(result.sampleMs, 10);
  assert.equal(result.passingCount, 6);
  const middle = analyzeTimingMargin(a, b, 1, 3, 10);
  assert.equal(middle.before, 1);
  assert.equal(middle.after, 5);
  assert.deepEqual(middle.run, {start: 2, end: 4, pass: true});
  const end = analyzeTimingMargin(a, b, 1, 8, 10);
  assert.equal(end.before, 5);
  assert.equal(end.after, null);
});

test("A single sample supports zero elapsed duration and recorded edges have no inferred neighbors", () => {
  for (const [a, b, pass] of [[6, 6, true], [7, 6, false]]) {
    const result = analyzeTimingMargin([a], [b], 0, 0);
    assert.equal(result.passingCount, Number(pass));
    assert.deepEqual(result.run, {start: 0, end: 0, pass});
    assert.equal(result.before, null);
    assert.equal(result.after, null);
  }
  const result = analyzeTimingMargin([2, 3, 4], [1, 1, 1], 0, 1);
  assert.deepEqual(result.run, {start: 0, end: 2, pass: false});
  assert.equal(result.before, 0);
  assert.equal(result.after, 2);
  const exact = analyzeTimingMargin([Number.MAX_SAFE_INTEGER], [1], Number.MAX_SAFE_INTEGER - 1, 0);
  assert.equal(exact.pass, true);
  assert.equal(exact.gapTicks[0], Number.MAX_SAFE_INTEGER - 1);
});

test("Mismatched timelines, ambiguous amounts and out-of-grid selections are rejected", () => {
  for (const [left, right] of [[[], []], [[1], [1, 2]], [[-1], [0]], [[NaN], [2]], [[1.5], [2]],
    [[1], [Number.MAX_SAFE_INTEGER + 1]], [[1], [undefined]]]) {
    assert.throws(() => analyzeTimingMargin(left, right, 2, 0), RangeError);
  }
  for (const [budget, target, step] of [[-1, 0, 20], [1.5, 0, 20], [2, -1, 20], [2, 1.5, 20], [2, 3, 20],
    [2, 0, 0], [2, 0, 1.5], [2, 0, Number.MAX_SAFE_INTEGER]]) {
    assert.throws(() => analyzeTimingMargin([1, 2, 3], [1, 2, 3], budget, target, step), RangeError);
  }
});

test("Timing CSV carries the signed native precision, equality gate and pinned selection on every row", () => {
  const active = [0, 23, 1_000_000_000, 3], reference = [0, 25, 999_999_999, 0];
  const timing = analyzeTimingMargin(active, reference, 2, 1);
  // The classifier snapshots its inputs. A producer can now reuse its buffers.
  active[1] = 22;
  reference[3] = 1;
  timing.source = "qnx";
  const meta = {startMs: 0, endMs: 120, side: "left", preset: "obstructed"};
  const csv = timingSampleCsv(timing, meta);
  const expected = [
    "readout_ms,target_ms,input_start_ms,input_end_ms,side,selected_preset,source,budget_u,selected_u,reference_u,signed_gap_u,within_budget",
    "0,20,0,120,left,obstructed,qnx,0.00000002,0.00000000,0.00000000,0.00000000,1",
    "20,20,0,120,left,obstructed,qnx,0.00000002,0.00000023,0.00000025,-0.00000002,1",
    "40,20,0,120,left,obstructed,qnx,0.00000002,10.00000000,9.99999999,0.00000001,1",
    "60,20,0,120,left,obstructed,qnx,0.00000002,0.00000003,0.00000000,0.00000003,0",
    ""
  ].join("\n");
  assert.deepEqual(new TextEncoder().encode(csv), new TextEncoder().encode(expected));
});

test("The default CSV emits every QNX readout and exactly reproduces the first failing neighbor", () => {
  const timing = analyzeTimingMargin(obstructed, symmetric, 10_000_000, 129);
  timing.source = "qnx";
  const csv = timingSampleCsv(timing, {startMs: 0, endMs: 120, side: "left", preset: "obstructed"});
  const lines = csv.trimEnd().split("\n");
  assert.equal(lines.length, 1002);
  assert.equal(lines[130], "2580,2580,0,120,left,obstructed,qnx,0.10000000,1.55394497,1.64771850,-0.09377353,1");
  assert.deepEqual(lines[125].split(",").slice(-2), ["-0.10023913", "0"]);
  assert.deepEqual(lines[126].split(",").slice(-2), ["-0.09899763", "1"]);
  assert.equal(lines.at(-1).split(",")[0], "20000");
});

test("Host and empty-window provenance remain explicit and invalid metadata cannot enter spreadsheet cells", () => {
  const timing = analyzeTimingMargin([Number.MAX_SAFE_INTEGER], [0], 0, 0);
  const meta = {startMs: 0, endMs: 0, side: "both", preset: "symmetric"};
  assert.throws(() => timingSampleCsv(timing, meta), RangeError);
  timing.source = "host";
  assert.ok(timingSampleCsv(timing, meta).endsWith("0,0,0,0,both,symmetric,host,0.00000000,90071992.54740991,0.00000000,90071992.54740991,0\n"));
  for (const patch of [{side: "left,right"}, {preset: "=1"}, {startMs: -20}, {endMs: 1}, {startMs: 20}]) {
    assert.throws(() => timingSampleCsv(timing, {...meta, ...patch}), RangeError);
  }
});
