import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {recordedStudy} from "../web/circulation-data.js";
import {compareStudioPair} from "../web/studio-pair-data.js";
import {DEFAULT_BREAKPOINT_RULE, scanBreakpoints} from "../web/studio-breakpoint-data.js";
import {makeTriggerScope, triggerScopeCsv} from "../web/studio-trigger-scope-data.js";

const evidence = name => JSON.parse(readFileSync(new URL("../evidence/" + name, import.meta.url)));
const archives = {heart: evidence("qnx-loadstep.json"), brain: evidence("qnx-cerebral.json")};
const pressureUnits = row => BigInt(row.bed_mmhg.toFixed(8).replace(".", ""));

for (const load of [75, 145]) test("all trigger-aligned traces preserve the signed QNX pressure samples at " + load + "%", () => {
  const study = recordedStudy(archives, load);
  const pair = compareStudioPair(study);
  const scan = scanBreakpoints(pair, DEFAULT_BREAKPOINT_RULE);
  const scope = makeTriggerScope(pair, scan);
  assert.equal(scope.events.length, load === 145 ? 20 : 25);
  assert.equal(scope.stepMs, 4);
  assert.equal(scope.radiusMs, 80);
  let largest = 0;
  for (const [index, event] of scope.events.entries()) {
    const hit = scan.hits[index];
    for (const key of Object.keys(hit)) assert.equal(event[key], hit[key]);
    assert.equal(event.samples[0].relativeMs, Math.max(-80, -hit.triggerMs));
    assert.equal(event.samples.at(-1).relativeMs, Math.min(80, 840 - hit.triggerMs));
    const low = study.low.beats[hit.beat - 1].samples;
    const high = study.high.beats[hit.beat - 1].samples;
    for (const [j, sample] of event.samples.entries()) {
      assert.equal(sample.timeMs, hit.triggerMs + sample.relativeMs);
      assert.equal(sample.relativeMs, event.samples[0].relativeMs + 4 * j);
      const i = sample.timeMs / 4;
      assert.equal(sample.deltaMmhg, Number(pressureUnits(high[i]) - pressureUnits(low[i])) / 1e8);
      largest = Math.max(largest, Math.abs(sample.deltaMmhg));
    }
    assert.equal(event.samples.find(row => row.relativeMs === 0).deltaMmhg, hit.triggerDeltaMmhg);
    if (event.beforeStart) assert.equal(event.beforeStart.timeMs + 4, hit.startMs);
    if (event.afterEnd) assert.equal(event.afterEnd.timeMs - 4, hit.endMs);
  }
  assert.equal(scope.maxAbsMmhg, Math.max(largest, scan.rule.thresholdMmhg));
  if (load === 145) {
    const event = scope.events.find(hit => hit.beat === 8);
    assert.deepEqual([event.startMs, event.triggerMs, event.endMs, event.peakMs], [460, 480, 492, 476]);
    assert.equal(event.samples.find(row => row.relativeMs === -4).deltaMmhg, -6.16142015);
    assert.equal(event.samples.find(row => row.relativeMs === 0).deltaMmhg, -6.14715104);
    assert.ok(Math.abs(event.beforeStart.deltaMmhg) < 6 && Math.abs(event.afterEnd.deltaMmhg) < 6);
  }
});

test("trigger windows clip at each beat boundary and retain off-screen landmark times", () => {
  const pair = compareStudioPair(recordedStudy(archives, 145));
  for (const beat of pair.beats) {
    for (const row of beat.samples) row.deltaMmhg = beat.beat === 1 ? 6 : 0;
  }
  const scope = holdMs => makeTriggerScope(pair, scanBreakpoints(pair, {...DEFAULT_BREAKPOINT_RULE, holdMs}));
  const beginning = scope(0).events[0];
  assert.deepEqual([beginning.samples[0].relativeMs, beginning.samples.at(-1).relativeMs], [0, 80]);
  assert.deepEqual([beginning.triggerMs, beginning.endMs], [0, 840]);
  const end = scope(840).events[0];
  assert.deepEqual([end.samples[0].timeMs, end.samples.at(-1).timeMs, end.samples.length], [760, 840, 21]);
  assert.deepEqual([end.startMs, end.peakMs, end.triggerMs, end.endMs], [0, 0, 840, 840]);
  assert.equal(end.startDeltaMmhg, 6);
  assert.equal(end.endDeltaMmhg, 6);
  assert.equal(end.beforeStart, null);
  assert.equal(end.afterEnd, null);
  const rounded = scope(21).events[0];
  assert.equal(rounded.triggerMs - rounded.startMs, 24);
  assert.equal(rounded.samples[0].relativeMs, -24);
});

test("a scan with no qualifying event has no trace, with finite axis extent", () => {
  const pair = compareStudioPair(recordedStudy(archives, 145));
  const rule = {direction: "below", thresholdMmhg: 300, holdMs: 20};
  const scope = makeTriggerScope(pair, scanBreakpoints(pair, rule));
  assert.deepEqual(scope.events, []);
  assert.deepEqual(scope.rule, rule);
  assert.equal(scope.maxAbsMmhg, 300);
});

test("CSV retains coincident landmark flags and an empty scan keeps the same columns", () => {
  const pair = compareStudioPair(recordedStudy(archives, 145));
  for (const beat of pair.beats) {
    for (const row of beat.samples) row.deltaMmhg = 0;
  }
  pair.beats[0].samples[0].deltaMmhg = -6.00000001;
  const rule = {...DEFAULT_BREAKPOINT_RULE, direction: "below", holdMs: 0};
  const exportWith = thresholdMmhg => triggerScopeCsv(makeTriggerScope(pair, scanBreakpoints(pair, {...rule, thresholdMmhg})));
  const lines = exportWith(6).trimEnd().split("\n");
  assert.equal(lines.length, 22);
  const [header, marked, following] = lines;
  assert.equal(marked, "1,1,0,0,0,-6.00000001,1,1,1,1,below,6,0");
  assert.equal(following, "1,1,0,4,4,0.00000000,0,0,0,0,below,6,0");
  assert.equal(exportWith(7), header + "\n");
});
