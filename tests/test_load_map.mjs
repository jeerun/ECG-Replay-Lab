import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {prepareLoadMap, computeLoadMap, loadMapCsv} from "../web/load-map-data.js";
import {verifyNativeBreakpoint} from "../web/studio-native-breakpoint.js";
import {casePanel,bindCaseReturn, loadMapUrl, loadSampleUrl, readLoadLink} from "../web/studio-load-link.js";

const read = name => JSON.parse(readFileSync(new URL("../evidence/" + name + ".json", import.meta.url)));
const archives = {heart:read("qnx-loadstep"), brain:read("qnx-cerebral")};
const sources = prepareLoadMap(archives);
const worker = read("qnx-breakpoint-worker");
const pressureUnits = sample => BigInt(sample.bed_mmhg.toFixed(8).replace(".", ""));

test("ordinary source links retain their exact URLs and invalid case-return requests leave the original navigation intact", () => {
  const rule = {direction:"absolute", thresholdMmhg:6, holdMs:40};
  const fields = "load=75&beat=4&ms=128&direction=absolute&threshold=6&hold=40";
  assert.equal(loadMapUrl(75,4,128,rule), "/load-map?" + fields);
  assert.equal(loadSampleUrl(75,4,128,rule), "/studio?" + fields + "#compare");
  for (const search of ["", "returnTo=case", "caseId=30f6e521", "returnTo=other&caseId=30f6e521",
    "returnTo=case&caseId=30F6E521", "returnTo=case&caseId=30f6e521&caseId=30f6e521",
    "returnTo=case&returnTo=case&caseId=30f6e521", "returnTo=case&caseId=https%3A%2F%2Fexample.com"]) {
    const initial = {href:"/", textContent:"Dashboard"}, link = {...initial};
    assert.equal(bindCaseReturn(link, search), null);
    assert.deepEqual(link, initial);
  }
});

test("a source opened through the load map carries the exact case, rule and native cursor into Studio", () => {
  const id = "30f6e521", base = "http://localhost";
  const cursor = {stepPct:145, beat:4, timeMs:128, rule:{direction:"absolute", thresholdMmhg:6, holdMs:40}};
  const map = new URL(loadMapUrl(cursor.stepPct,cursor.beat,cursor.timeMs,cursor.rule,id), base);
  const mapReturn = {}, mapCase = bindCaseReturn(mapReturn, map.search);
  assert.equal(mapCase, id);
  assert.deepEqual(readLoadLink(map.search), cursor);
  const studio = new URL(loadSampleUrl(cursor.stepPct,cursor.beat,cursor.timeMs,cursor.rule,mapCase), base);
  assert.equal(studio.pathname, "/studio");
  assert.equal(studio.hash, "#compare");
  assert.deepEqual(readLoadLink(studio.search), cursor);
  const studioReturn = {};
  assert.equal(bindCaseReturn(studioReturn, studio.search), id);
  assert.equal(studioReturn.href, "/regression-case?from=review&caseId=" + id);
  assert.deepEqual(studioReturn, mapReturn);
});

test("rule debugger keeps its return tab through map and Studio", () => {
  const rule = {direction:"absolute",thresholdMmhg:6,holdMs:20};
  const url = new URL(loadMapUrl(145,4,484,rule,"f50569c4","delta"),"http://localhost");
  const panel = casePanel(url.search),link = {};
  const caseId = bindCaseReturn(link,url.search);
  assert.equal(link.href,"/regression-case?from=review&caseId=f50569c4#case-delta");
  const source = new URL(loadSampleUrl(145,4,484,rule,caseId,panel),url);
  assert.equal(source.searchParams.get("reviewPanel"),"delta");
  assert.deepEqual(readLoadLink(source.search),{stepPct:145,beat:4,timeMs:484,rule});
  assert.equal(casePanel("?reviewPanel=delta&reviewPanel=other"),null);
  assert.equal(casePanel("?reviewPanel=unrecognized"),null);
});

test("both recorded QNX checks reproduce every closed window in the 13-beat map", async () => {
  const map = computeLoadMap(sources);
  const proofs = [75,145].map(load => worker.cases.find(proof => proof.step_pct === load &&
    proof.rule.direction === "absolute" && proof.rule.thresholdMmhg === 6 && proof.rule.holdMs === 20));
  for (const proof of proofs) {
    const load = map.loads[proof.step_pct];
    const check = await verifyNativeBreakpoint(load.pair, proof.step_pct, load.scan, proof, worker);
    assert.equal(check.matched, true);
    assert.equal(check.sampleCount, map.sampleCount);
    assert.deepEqual(load.scan.hits, proof.hits);
  }
  assert.deepEqual(proofs.map(proof => proof.hits.length), [25,20]);
  assert.deepEqual(map.counts, [1627,474,151,491]);
  assert.deepEqual(map.firstDifference, {beat:4, timeMs:128, mask:1, delta75:6.07524109, delta145:5.24858872});
  assert.equal(map.sampleCount, 2743);
  for (const beat of map.beats) {
    const expectedCounts = [0,0,0,0];
    const expanded = beat.spans.flatMap(span => Array((span.endMs-span.startMs)/4+1).fill(span.mask));
    assert.equal(beat.spans[0].startMs, 0);
    assert.equal(beat.spans.at(-1).endMs, 840);
    for (const [i,span] of beat.spans.entries()) {
      if (i > 0) {
        assert.equal(span.startMs, beat.spans[i-1].endMs + 4);
        assert.notEqual(span.mask, beat.spans[i-1].mask);
      }
    }
    for (const [i, sample] of beat.samples.entries()) {
      const mask = proofs.reduce((bits,proof,side) => {
        const inside = proof.hits.some(hit => hit.beat === beat.beat &&
          sample.timeMs >= hit.startMs && sample.timeMs <= hit.endMs);
        return bits | (Number(inside) << side);
      }, 0);
      assert.equal(sample.mask, mask);
      assert.equal(expanded[i], mask);
      expectedCounts[mask]++;
    }
    assert.deepEqual(beat.counts, expectedCounts);
  }
});

test("CSV includes both native signed pressure differences and applied rule at every grid coordinate", () => {
  const map = computeLoadMap(sources, {direction:"below", thresholdMmhg:6.25, holdMs:21});
  assert.deepEqual(map.counts, [2220,234,64,225]);
  assert.deepEqual(map.firstDifference, {beat:4, timeMs:392, mask:2, delta75:-4.22598625, delta145:-6.28087316});
  const [header,...rows] = loadMapCsv(map).trimEnd().split("\n");
  assert.equal(header, "beat,beat_ms,resistance_75_pct,resistance_145_pct,delta_75_mmhg,delta_145_mmhg,in_window_75,in_window_145,direction,threshold_mmhg,hold_ms");
  assert.equal(rows.length, 13*211);
  for (const [i,line] of rows.entries()) {
    const beat = Math.floor(i/211);
    const index = i%211;
    const sample = map.beats[beat].samples[index];
    const expected = [75,145].map(load => {
      const study = sources[load].study;
      const value = Number(pressureUnits(study.high.beats[beat].samples[index]) -
        pressureUnits(study.low.beats[beat].samples[index]))/1e8;
      return value.toFixed(8);
    });
    const resistance = [75,145].map(load => String(sources[load].study.heart.beats[beat].resistance_pct));
    assert.deepEqual(line.split(","), [String(beat+1),String(index*4),...resistance,...expected,
      String(sample.mask&1),String((sample.mask>>1)&1),"below","6.25","21"]);
  }
});

test("the hold includes the onset only after confirmation, with inclusive equality and separate beat endpoints", () => {
  const synthetic = prepareLoadMap(archives);
  for (const load of [75,145]) {
    for (const beat of synthetic[load].pair.beats) {
      for (const sample of beat.samples) {
        sample.deltaMmhg = 0;
        if (beat.beat === 1 && sample.timeMs >= (load === 75 ? 820 : 824)) sample.deltaMmhg = 6;
        if (beat.beat === 2 && sample.timeMs <= 20) sample.deltaMmhg = -6;
      }
    }
  }
  const map = computeLoadMap(synthetic);
  assert.deepEqual(map.beats[0].spans, [{startMs:0,endMs:816,mask:0},{startMs:820,endMs:840,mask:1}]);
  assert.deepEqual(map.beats[1].spans, [{startMs:0,endMs:20,mask:3},{startMs:24,endMs:840,mask:0}]);
  assert.equal(map.loads[75].scan.hits[0].triggerMs,840);
  assert.equal(map.loads[145].scan.hits[0].beat,2);
  assert.deepEqual(map.counts,[2731,6,0,6]);
  const zeroHold = computeLoadMap(synthetic, {direction:"above",thresholdMmhg:6,holdMs:0});
  assert.deepEqual(zeroHold.counts,[2737,1,0,5]);
  const neither = computeLoadMap(synthetic, {direction:"absolute",thresholdMmhg:6,holdMs:21});
  assert.equal(neither.firstDifference,null);
  assert.deepEqual(neither.counts,[2743,0,0,0]);
  assert.equal(neither.loads[75].scan.hits.length,0);
  assert.equal(neither.loads[145].scan.hits.length,0);
  assert.ok(neither.beats.every(beat => beat.spans.length===1));
});

test("reject swapped source protocols, inconsistent time grids and phase alignment", () => {
  assert.throws(() => computeLoadMap({75:sources[145],145:sources[75]}), /different load/);
  const altered = prepareLoadMap(archives);
  altered[145].pair.beats[3].phase = "washout";
  assert.throws(() => computeLoadMap(altered), /different phases/);
  altered[145].pair.beats[3].samples[7].timeMs++;
  assert.throws(() => computeLoadMap(altered), /Invalid native sample/);
});
