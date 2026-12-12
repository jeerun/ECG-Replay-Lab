import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {prepareTransit} from "../web/transit-data.js";
import {prepareOrigins} from "../web/origin-model.js";
import {createWindowSearch, frontierCsv} from "../web/origin-window.js";

const read = name => JSON.parse(readFileSync(new URL("../evidence/qnx-" + name + ".json", import.meta.url)));
const model = createWindowSearch(prepareOrigins(await prepareTransit(read("transit"), read("ventilation"))));
const meta = {sampleMs: 20, target: 129, preset: "obstructed", side: "left", budgetTicks: 10_000_000};

function fixture(active) {
  const pair = {obstructed: active, symmetric: active.map(row => row.map(() => 0))};
  return createWindowSearch({
    sourceCount: active.length, observationCount: active[0].length,
    total: (name, side, i) => pair[name].reduce((sum, row) => sum + row[i], 0),
    cell: (name, side, source, i) => side === "right" ? 0 : pair[name][source][i]
  });
}

test("Every frontier row agrees with a full independent-width search at the same radius", () => {
  for (const [preset, side, target, budget] of [
    ["obstructed","left",129,0.1], ["symmetric","left",129,0.1], ["obstructed","right",129,0.1],
    ["obstructed","left",295,0.03], ["symmetric","both",881,0.007], ["obstructed","left",17,0], ["symmetric","both",990,0.02]
  ]) {
    const {rows} = model.frontier(preset, side, target, budget);
    assert.equal(rows.length, 26);
    for (const [margin, row] of rows.entries()) {
      const {status, winner, passingCount} = model.find(preset, side, target, budget, margin);
      const expected = winner && {start: winner.start, end: winner.end,
        worstGap: winner.worstGap ?? winner.gap, worstIndex: winner.worstIndex ?? target};
      assert.deepEqual(row, {marginSamples: margin, status, passingCount, winner: expected});
    }
  }
});

test("The 100 ms input change uses signed evidence from the same QNX readout in both recordings", () => {
  const profile = model.frontier("obstructed", "left", 129, 0.10);
  assert.deepEqual(profile.rows.map(row => row.passingCount), [
    294,292,289,285,276,268,262,257,254,252,248,246,244,241,240,237,235,233,231,228,226,223,222,219,217,216
  ]);
  assert.deepEqual(profile.transitions, [{rowIndex: 5, previous: {start: 0, end: 6}, next: {start: 0, end: 7},
    witnessIndex: 124, previousGap: -0.10023913, nextGap: -0.06912541, kind: "breach"}]);
  const archives = [read("origin-window"), read("robust-window").proof];
  function nativeAt({start, end}, index) {
    const proof = archives.find(doc => doc.start_index === start && doc.end_index === end);
    const ticks = name => {
      const run = proof.cases.find(c => c.preset === name);
      return Number(run.stdout.trimEnd().split("\n")[6 + index].split(" ")[4].replace(".", ""));
    };
    return (ticks("obstructed") - ticks("symmetric")) / 1e8;
  }
  const csv = frontierCsv(profile, meta, nativeAt);
  const rows = csv.trimEnd().split("\n");
  assert.equal(rows.length, 27);
  assert.ok(csv.endsWith("\n"));
  assert.equal(rows[6], "100,2580,left,obstructed,0.10000000,found,0,140,2480,-0.06912541,268,0,120,2480,-0.10023913,-0.06912541,-0.10023913,-0.06912541,breach");
  assert.equal(rows[5], "80,2580,left,obstructed,0.10000000,found,0,120,2500,-0.09899763,276,,,,,,,,");
  assert.equal(rows[26], "500,2580,left,obstructed,0.10000000,found,0,140,2080,-0.09084521,216,,,,,,,,");
});

test("A still-passing input can lose the minimax tie-break; use its same endpoint to compare the new input", () => {
  const s = fixture([[1, 6, 1], [2, 3, 5], [2, 3, 5]]);
  const tie = s.frontier("obstructed", "both", 1, 10);
  const breach = s.frontier("obstructed", "both", 1, 9);
  const expected = {rowIndex: 1, previous: {start: 0, end: 1}, next: {start: 1, end: 2},
    witnessIndex: 2, previousGap: 10, nextGap: 6};
  assert.deepEqual(tie.transitions, [{...expected, kind: "tie-break"}]);
  assert.deepEqual(breach.transitions, [{...expected, kind: "breach"}]);
  assert.equal(tie.rows[1].winner.worstGap, 9);
  assert.equal(tie.rows[1].winner.worstIndex, 1);
  assert.equal(tie.rows[1].passingCount, breach.rows[1].passingCount + 1);
  const reverse = s.frontier("symmetric", "both", 1, 10);
  assert.deepEqual(reverse.transitions[0], {...expected, previousGap: -10, nextGap: -6, kind: "tie-break"});
});

test("An empty optimum can be displaced and CSV distinguishes missing bands from exhausted candidates", () => {
  const s = fixture([[4, 1, 4]]);
  const all = s.frontier("obstructed", "both", 1, 2);
  assert.equal(all.rows[0].status, "already-passes");
  assert.deepEqual(all.transitions, [{rowIndex: 1, previous: {start: 0, end: 0}, next: {start: 0, end: 1},
    witnessIndex: 0, previousGap: 4, nextGap: 0, kind: "breach"}]);
  assert.equal(all.rows[1].winner.worstIndex, 0);
  assert.equal(all.rows[2].status, "outside-recording");
  const unavailable = s.frontier("obstructed", "right", 1, 2);
  assert.equal(unavailable.rows[1].status, "no-solution");
  assert.equal(unavailable.rows[1].passingCount, 0);
  assert.equal(unavailable.rows[1].winner, null);
  assert.deepEqual(unavailable.transitions, []);
  const settings = {...meta, side: "right", target: 1, budgetTicks: 200_000_000};
  const csv = frontierCsv(unavailable, settings).trimEnd().split("\n").map(line => line.split(","));
  assert.equal(csv[1][6], "0"); assert.equal(csv[1][7], "0");
  assert.equal(csv[2][6], ""); assert.equal(csv[2][10], "0");
  assert.equal(csv[3][6], ""); assert.equal(csv[3][10], "");
  const partial = frontierCsv(all, {...settings, side: "both"}, window => window.end === 0 ? 4 : null)
    .trimEnd().split("\n")[2].split(",");
  assert.deepEqual(partial.slice(-3), ["4.00000000", "", "breach"]);
});

test("One native tick changes the admission radius and invalid selections fail before export", () => {
  const inclusive = model.frontier("obstructed", "left", 129, 0.10023913);
  const under = model.frontier("obstructed", "left", 129, 0.10023912);
  assert.equal(inclusive.rows[5].winner.end, 6);
  assert.equal(under.rows[5].winner.end, 7);
  for (const [preset, side, target, budget] of [
    ["left", "both", 2, 1], ["symmetric", "unknown", 2, 1], ["obstructed", "left", 1001, 1], ["obstructed", "both", 1, -1]
  ]) assert.throws(() => model.frontier(preset, side, target, budget), RangeError);
  for (const invalid of [{side: "=1"}, {sampleMs: -20}, {budgetTicks: 1.5}]) {
    assert.throws(() => frontierCsv(under, {...meta, ...invalid}), RangeError);
  }
});
