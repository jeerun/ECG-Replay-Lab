import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {gunzipSync} from "node:zlib";
import {createHash} from "node:crypto";
import {inspectEchoRun} from "../web/echo-data.js";

const evidence = name => readFileSync(new URL("../evidence/" + name, import.meta.url));
const archive = JSON.parse(evidence("qnx-loadstep.json"));
const transcripts = JSON.parse(gunzipSync(evidence("qnx-loadstep-transcripts.json.gz")));
const fields = ["time_ms","lv_ml","lv_mmhg","la_mmhg","ao_mmhg","mitral_ml_s","aortic_ml_s","mitral_open","aortic_open"];

for (const run of archive.cases) {
  test(run.step_pct + "%: every echo cursor and valve landmark agrees with the original QNX stdout", async () => {
    const view = await inspectEchoRun(run, archive);
    const transcript = transcripts.runs.find(r => r.step_pct === run.step_pct).qnx;
    const waveform = transcript.slice(transcript.indexOf("\n") + 1);
    assert.equal(createHash("sha256").update(waveform).digest("hex"), view.receipt.waveform_sha256);
    const lines = waveform.trimEnd().split("\n");
    const samplesPerBeat = view.periodMs / view.sampleMs + 1;
    assert.equal(lines.length, view.beats.length * (samplesPerBeat + 3));
    for (let beat = 1; beat <= view.beats.length; beat++) {
      const start = (beat - 1) * (samplesPerBeat + 3);
      const rows = lines.slice(start + 3, start + 3 + samplesPerBeat).map(line => line.split(" ").map(Number));
      for (const [i, row] of rows.entries()) {
        const sample = view.at(beat, i);
        assert.deepEqual(fields.map(k => Number(sample[k])), row);
      }
      const peak = col => {
        const value = Math.max(...rows.map(row => row[col]));
        return rows.findIndex(row => row[col] === value);
      };
      assert.deepEqual(view.landmarks(beat), {aorticOpen:rows.findIndex(row => row[8] === 1), peakOutflow:peak(6), peakFilling:peak(5)});
      const [, openTick] = lines[start + 2].slice(2).split(" ").map(Number);
      assert.equal(view.at(beat, view.landmarks(beat).aorticOpen).time_ms, Math.ceil(openTick / 16) * 4);
    }
    for (const [beat, index] of [[0,0],[14,0],[1,-1],[1,211],[1,.5]]) assert.throws(() => view.at(beat,index));
  });
}

test("a reopened JSON capture can be verified after signed zero is normalized and retains the split-valve frame", async () => {
  const [low, high] = await Promise.all(archive.cases.map(r => inspectEchoRun(JSON.parse(JSON.stringify(r)),archive)));
  assert.equal(low.at(4,121).aortic_ml_s, 2.554808);
  assert.equal(low.at(4,121).aortic_open,true);
  assert.equal(high.at(4,121).aortic_ml_s, 0);
  assert.equal(high.at(4,121).aortic_open,false);
});

test("changed waveforms and invalid or reused guest transactions are refused", async () => {
  const run = structuredClone(archive.cases[0]);
  run.beats[0].samples[1].lv_ml += .1;
  await assert.rejects(inspectEchoRun(run,archive),/samples/);
  const altered = structuredClone(archive);
  altered.cases[0].beats[3].samples[74].aortic_ml_s = 0;
  await assert.rejects(inspectEchoRun(altered.cases[0],altered),/transcript/);
  const live = structuredClone(archive.cases[0]);
  live.mode = "live";
  await assert.rejects(inspectEchoRun(live,archive),/earlier guest/);
  for (const k of ["send_ns","receive_ns","done_ns","reply_ns"]) live.receipt[k] = String(BigInt(live.receipt[k]) + 100_000_000n);
  assert.equal((await inspectEchoRun(live,archive)).receipt,live.receipt);
  await assert.rejects(inspectEchoRun(live,archive,live),/earlier guest/);
  live.receipt.compute_ns += 1;
  await assert.rejects(inspectEchoRun(live,archive),/elapsed intervals/);
});
