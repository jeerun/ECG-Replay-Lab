import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {checkValvePair,valvePair} from "../web/valve-pair.js";
import {brainPair,checkBrainPair,referencesFor} from "../web/brain-pair.js";

const read=name=>JSON.parse(readFileSync(new URL("../evidence/"+name+".json",import.meta.url)));
const [low,high]=read("qnx-loadstep").cases;
const reference={low,high};
const position={beat:8,time_ms:236.5};
const valves=()=>structuredClone(valvePair(low,high,position));
const cerebral=read("qnx-cerebral");
const brainRefs=referencesFor(cerebral,145);
const brain=()=>structuredClone(brainPair(brainRefs.low,brainRefs.high,{beat:8,time_ms:320,compliance_milli:80}));

test("recorded and fresh saved valve pairs preserve the selected instant",()=>{
  assert.equal(checkValvePair(valves(),reference).position.time_ms,236.5);
  assert.equal(checkValvePair(read("qnx-valve-pair-live"),reference).low.mode,"live");
});
test("a valve comparison rejects an edited event, partial data, false freshness and an impossible cursor",()=>{
  for(const alter of [p=>p.low.beats[7].events[1].time_ms+=.25,p=>delete p.high.receipt,
    p=>p.low.mode="live",p=>p.low.receipt.roundtrip_ns++,p=>p.position.time_ms=.12,p=>p.position.beat=14]){
    const pair=valves();alter(pair);assert.throws(()=>checkValvePair(pair,reference));
  }
});
test("both cerebral arms reproduce the same upstream pressure and different storage pulses",()=>{
  const p=checkBrainPair(brain(),cerebral);
  assert.equal(p.low.source_waveform_sha256,p.high.source_waveform_sha256);
  assert.deepEqual(p.low.beats[7].samples.map(s=>s.ao_mmhg),p.high.beats[7].samples.map(s=>s.ao_mmhg));
  assert.ok(p.low.beats[7].summary.pulse_bed_mmhg>p.high.beats[7].summary.pulse_bed_mmhg);
});
test("cerebral import rejects mismatched inputs, tampered flow, swapped compliances and invalid cursor",()=>{
  for(const alter of [p=>p.high=referencesFor(cerebral,75).high,p=>p.high=p.low,p=>p.low.beats[0].samples[50].runoff_ml_s=0,
    p=>p.high.mode="live",p=>p.position.time_ms=null,p=>p.position.time_ms=3,p=>p.position.compliance_milli=79]){
    const pair=brain();alter(pair);assert.throws(()=>checkBrainPair(pair,cerebral));
  }
});
