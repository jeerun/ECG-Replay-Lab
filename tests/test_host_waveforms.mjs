import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {hostCandidate,compareHost} from "../web/circulation-diff.js";
import {waveCapture,waveSample,lensBounds} from "../web/host-waveforms.js";
const cases=name=>JSON.parse(readFileSync(new URL("../evidence/"+name+".json",import.meta.url))).cases;
const heart=cases("qnx-loadstep").find(c=>c.step_pct===145);
const [low,high]=cases("qnx-cerebral").filter(c=>c.step_pct===145);
const study={heart,low,high};
test("microscope overlays one host observation with actual clock and signed pressure residual",()=>{
  const c=hostCandidate(study,true),report=compareHost(study,c,"injected"),cap=waveCapture(study,report);
  const row=waveSample(cap,8,80,80);
  assert.equal(row.ms,320);assert.equal(row.sourceMs,316);assert.equal(row.age,4);
  assert.equal(row.received,low.beats[7].samples[79].ao_mmhg);
  assert.equal(row.residual,row.received-heart.beats[7].samples[80].ao_mmhg);
  assert.equal(row.highBed,high.beats[7].samples[80].bed_mmhg);assert.equal(row.lowOut,low.beats[7].samples[80].runoff_ml_s);
  assert.equal(row.fault,true);assert.equal(waveSample(cap,8,80,320).fault,false);
  assert.deepEqual(lensBounds(0,64,840),[0,64]);assert.deepEqual(lensBounds(840,64,840),[776,840]);
});
test("adjacent beat endpoint still has a distinct identity at identical absolute time",()=>{
  const c=hostCandidate(study);Object.assign(c.samples[0],{time_ms:0,source_beat:7,source_time_ms:840,ao_mmhg:heart.beats[7].samples[0].ao_mmhg});
  const report=compareHost(study,c,"file"),cap=waveCapture(study,report),row=waveSample(cap,8,0,80);
  assert.equal(report.result.first.reason,"timestamp");assert.equal(row.age,0);assert.equal(row.residual,0);assert.equal(row.fault,true);
});
test("a foreign primary waveform prevents misleading residuals",()=>{
  const c=hostCandidate(study,true);c.source_waveform_sha256="0".repeat(64);
  const cap=waveCapture(study,compareHost(study,c,"file"));
  assert.equal(cap.valid,false);assert.equal(cap.edits.size,0);
});

