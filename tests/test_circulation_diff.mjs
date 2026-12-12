import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {hostCandidate,compareHost} from "../web/circulation-diff.js";
const load=name=>JSON.parse(readFileSync(new URL("../evidence/"+name+".json",import.meta.url)));
const heart=load("qnx-loadstep").cases.find(r=>r.step_pct===145);
const [low,high]=load("qnx-cerebral").cases.filter(r=>r.step_pct===145);
const study={heart,low,high};
test("both pressure channels pass all native sample times; injected stale row is isolated",()=>{
  const fingerprint=JSON.stringify(study);
  assert.equal(compareHost(study).result.compared_rows,5486);
  assert.equal(compareHost(study,hostCandidate(study),"file").result.verdict,"PASS");
  const failed=compareHost(study,hostCandidate(study,true),"injected").result;
  assert.equal(failed.mismatched_rows,1);assert.equal(failed.first.age_ms,4);assert.equal(failed.first.time_ms,320);
  assert.equal(failed.first.reason,"timestamp");assert.equal(JSON.stringify(study),fingerprint);
});
test("wrong source/channel/pressure fail independently; duplicate or off-grid destinations are rejected",()=>{
  for(const [field,value,reason] of [["channel","bed_mmhg","channel"],["source_time_ms",319,"timestamp"],["ao_mmhg",0,"pressure"]]){
    const c=hostCandidate(study);c.samples[0][field]=value;
    assert.equal(compareHost(study,c,"file").result.first.reason,reason);
  }
  const c=hostCandidate(study);c.source_waveform_sha256="0".repeat(64);
  assert.equal(compareHost(study,c,"file").result.first.reason,"source-digest");
  const bad=hostCandidate(study);bad.samples[0].time_ms=317;assert.throws(()=>compareHost(study,bad,"file"));
  const twice=hostCandidate(study);twice.samples.push({...twice.samples[0]});assert.throws(()=>compareHost(study,twice,"file"));
});

