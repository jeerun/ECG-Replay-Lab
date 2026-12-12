import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {gunzipSync} from "node:zlib";
import {recordedStudy} from "../web/circulation-data.js";
import {prepareStudio, selectStudio, selectLiveStudio} from "../web/studio-data.js";
import {compareStudioPair} from "../web/studio-pair-data.js";

const evidence = name => readFileSync(new URL("../evidence/" + name, import.meta.url));
const json = name => JSON.parse(evidence(name + ".json"));
const archives = {heart:json("qnx-loadstep"), brain:json("qnx-cerebral")};
const transcripts = JSON.parse(gunzipSync(evidence("qnx-cerebral-transcripts.json.gz")));
const profile = json("qnx-timing-profile");

// Read the guest's original decimal strings. Integer subtraction here is independent
// of the browser's JSON-number arithmetic and its presentation precision.
function rawBeats(load, compliance) {
  const run = transcripts.runs.find(r => r.step_pct === load && r.compliance_milli === compliance);
  const beats = [];
  for (const line of run.qnx.trimEnd().split("\n")) {
    const [first, inlet, bed] = line.split(" ");
    if (first === "B") beats.push([]);
    if (/^\d+$/.test(first)) beats.at(-1).push({time:Number(first), inlet, bed});
  }
  return beats;
}

for (const load of [75, 145]) test("all 13 beats at " + load + "% reproduce both original QNX pressure traces and extrema", () => {
  const low = rawBeats(load, 80), high = rawBeats(load, 320);
  const study = recordedStudy(archives, load), result = compareStudioPair(study);
  assert.equal(result.beats.length, 13);
  let protocolMax = -1n, expectedProtocolPeak;
  for (const [i, beat] of result.beats.entries()) {
    assert.equal(beat.beat, i+1);
    assert.equal(beat.resistancePct, i>=3 && i<8 ? load : 100);
    assert.equal(beat.phase, study.heart.beats[i].phase);
    assert.equal(beat.samples.length, 211);
    let beatMax = -1n, expectedPeak;
    for (const [j, row] of beat.samples.entries()) {
      const a = low[i][j], b = high[i][j];
      assert.equal(a.time, b.time);assert.equal(a.inlet, b.inlet);
      const units = BigInt(b.bed.replace(".", "")) - BigInt(a.bed.replace(".", ""));
      const magnitude = units < 0n ? -units : units;
      assert.deepEqual(row, {beat:i+1, index:j, timeMs:a.time, inletMmhg:Number(a.inlet),
        lowMmhg:Number(a.bed), highMmhg:Number(b.bed), deltaMmhg:Number(units)/100000000});
      if (magnitude > beatMax) {beatMax=magnitude;expectedPeak=row;}
      if (magnitude > protocolMax) {protocolMax=magnitude;expectedProtocolPeak=row;}
    }
    assert.strictEqual(beat.peak, expectedPeak);
  }
  assert.strictEqual(result.peak, expectedProtocolPeak);
  const focused = result.beats[7].peak;
  const expected = load===145 ? [476,-6.16142015,4,476,-8.97307058] : [464,-8.72557372,9,468,-9.99136041];
  assert.deepEqual([focused.timeMs,focused.deltaMmhg,result.peak.beat,result.peak.timeMs,result.peak.deltaMmhg], expected);
});

test("native equality, negative signs and ties preserve the earliest sample at both scopes", () => {
  const study = structuredClone(recordedStudy(archives, 145));
  for (const arm of [study.low, study.high]) for (const beat of arm.beats) {
    for (const row of beat.samples) row.bed_mmhg = 100;
  }
  const flat = compareStudioPair(study);
  assert.equal(flat.peak.deltaMmhg, 0);
  assert.equal(Object.is(flat.peak.deltaMmhg, -0), false);
  assert.strictEqual(flat.peak, flat.beats[0].samples[0]);
  // Opposite equal magnitudes at different beats and at adjacent sample positions.
  study.high.beats[2].samples[1].bed_mmhg = 99.99999999;
  study.high.beats[2].samples[2].bed_mmhg = 100.00000001;
  study.high.beats[3].samples[0].bed_mmhg = 100.00000001;
  const tied = compareStudioPair(study);
  assert.strictEqual(tied.peak, tied.beats[2].samples[1]);
  assert.strictEqual(tied.beats[2].peak,tied.peak);
  assert.equal(tied.peak.deltaMmhg, -0.00000001);
  assert.equal(tied.beats[3].peak.deltaMmhg, 0.00000001);
});

test("reject a mismatched inlet, clock, waveform identity, arm order or invalid bed pressure", () => {
  const change = (edit) => {
    const study = structuredClone(recordedStudy(archives,145));
    edit(study);
    assert.throws(() => compareStudioPair(study));
  };
  change(s=>{s.high.beats[4].samples[117].ao_mmhg += 0.000001;});
  change(s=>{s.low.beats[0].samples[2].time_ms = 12;});
  change(s=>{for (const arm of [s.heart,s.low,s.high]) arm.beats[6].samples[18].time_ms = 76;});
  change(s=>{s.high.source_waveform_sha256 = "0".repeat(64);});
  change(s=>{[s.low,s.high] = [s.high,s.low];});
  change(s=>{s.low.beats[12].samples[210].bed_mmhg = NaN;});
});

test("profile runs and a fresh capture use their individual QNX receipts with identical paired physics", () => {
  const data = prepareStudio(profile, archives);
  const first = compareStudioPair(selectStudio(data,1).study);
  const last = compareStudioPair(selectStudio(data,12).study);
  const live = json("qnx-circulation-live");
  const fresh = compareStudioPair(selectLiveStudio(data,live).study);
  assert.deepEqual(last.beats,first.beats);
  assert.deepEqual(last.beats,fresh.beats);
  for (const arm of ["heart","low","high"]) {
    assert.deepEqual(first.receipts[arm],profile.runs[0][arm]);
    assert.deepEqual(last.receipts[arm],profile.runs[11][arm]);
    assert.deepEqual(fresh.receipts[arm],live[arm].receipt);
    assert.notEqual(first.receipts[arm].send_ns,last.receipts[arm].send_ns);
    assert.notEqual(fresh.receipts[arm].send_ns,last.receipts[arm].send_ns);
  }
});

