import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const source = await readFile(new URL("../web/doppler-review.js", import.meta.url));
const {pulseDistances, measureWindow, inPhaseSignal} = await import("data:text/javascript;base64," + source.toString("base64"));
function near(actual, expected, tolerance=1e-7) {
  assert.ok(Math.abs(actual-expected)<=tolerance, `${actual} vs ${expected}`);
}

// A quarter-turn every pulse at 2 kHz is an observed shift of ±500 Hz.
function tone(direction=1, folded=false) {
  const bytes=Buffer.alloc(17*4);
  for(let n=0;n<17;n++) {
    const phase=direction*n*Math.PI/2;
    bytes.writeInt16LE(Math.round(32000*Math.cos(phase)), 4*n);
    bytes.writeInt16LE(Math.round(32000*Math.sin(phase)), 4*n+2);
  }
  return {period_ms:8,frame_ms:4,prf_hz:2000,angle_deg:60,diameter_cm:2,
    frequency_hz:2e6,sound_speed_m_s:1540,iq_count:17,iq_format:"s16le-iq",iq_b64:bytes.toString("base64"),
    frames:[{flow_ml_s:40,aliased_pulses:0},{flow_ml_s:65,aliased_pulses:folded?8:0}]};
}
test("Signed phase integral, grid partition, area and angle compensation",()=>{
  for(const sign of [1,-1]){
    const c=tone(sign), d=pulseDistances(c);
    const left=measureWindow(c,d,0,4),right=measureWindow(c,d,4,8),whole=measureWindow(c,d,0,8);
    near(left.signedVti,sign*.077); near(left.signedVti+right.signedVti,whole.signedVti);
    near(whole.alongBeamVolume,Math.PI*sign*.154);near(whole.correctedVolume,2*whole.alongBeamVolume);
    near(whole.flowVolume,.42);
    for(const [a,b] of [[1,8],[4,4],[0,12],[-4,8]])assert.throws(()=>measureWindow(c,d,a,b),RangeError);
  }
});
test("The folded-pulse reference withholds angle compensation only inside the selected window",()=>{
  const c=tone(-1,true), d=pulseDistances(c);
  assert.notEqual(measureWindow(c,d,0,4).correctedVolume,null);
  assert.equal(measureWindow(c,d,4,8).correctedVolume,null);
  near(measureWindow(c,d,4,8).signedVti,-.077);
});
test("Audition uses the stored in-phase channel and leaves out the duplicate beat endpoint",()=>{
  const c=tone(), buf=inPhaseSignal(c);
  assert.equal(buf.length/c.prf_hz,.008);
  for(const [n,x] of [0,-32000/32768,-64000/32768,-32000/32768].entries())near(buf[n],x);
  assert.deepEqual(buf,inPhaseSignal(tone(-1)));
});
test("Malformed and zero-amplitude pulse trains cannot produce a VTI",()=>{
  const c=tone();
  assert.throws(()=>pulseDistances({...c,iq_count:18}));
  assert.throws(()=>inPhaseSignal({...c,iq_b64:""}));
  const buf=Buffer.from(c.iq_b64,"base64");buf.fill(0,4,8);
  assert.throws(()=>pulseDistances({...c,iq_b64:buf.toString("base64")}));
});
test("All archived QNX signed volume integrals can be recomputed from the stored raw I/Q",async()=>{
  const archive=JSON.parse(await readFile(new URL("../evidence/qnx-doppler.json",import.meta.url)));
  for(const c of archive.cases) {
    const full=measureWindow(c,pulseDistances(c),0,c.period_ms);
    near(full.signedVti,c.summary.measured_vti_cm,2e-6);
    near(full.alongBeamVolume,c.summary.apparent_sv_ml,2e-6);
    near(full.flowVolume,c.summary.flow_sv_ml,2e-6);
    assert.equal(full.aliasedPulses,c.summary.aliased_pulses);
    if(c.summary.aliased_pulses)assert.equal(full.correctedVolume,null);
    else near(full.correctedVolume,c.summary.flow_sv_ml,.02);
    const audio=inPhaseSignal(c);
    assert.equal(audio.length/c.prf_hz,.84);
    assert.ok(audio.some(v=>Math.abs(v)>.25));
  }
});
