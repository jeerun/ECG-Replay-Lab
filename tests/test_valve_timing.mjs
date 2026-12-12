import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const moduleUrl = bytes => "data:text/javascript;base64,"+Buffer.from(bytes).toString("base64");
const plots = moduleUrl(await readFile(new URL("../web/loadstep-plots.js",import.meta.url)));
const source = await readFile(new URL("../web/valve-timing.js",import.meta.url),"utf8");
const {compareBeat,strongestBeat,valveReading} = await import(moduleUrl(source.replace('"./loadstep-plots.js"',JSON.stringify(plots))));
const {cases} = JSON.parse(await readFile(new URL("../evidence/qnx-loadstep.json",import.meta.url)));
const [low, high]=[75,145].map(setting=>cases.find(run=>run.step_pct===setting));

test("the repeatable strongest challenge beat uses the later equal maximum",()=>{
  assert.equal(strongestBeat(low,high),7);
  const gaps=low.beats.map((beat,i)=>compareBeat(beat,high.beats[i]).gapMs);
  assert.deepEqual(gaps.slice(0,3),[0,0,0]);
  assert.equal(gaps[6],35.25);
  assert.equal(gaps[7],35.25);
  assert.equal(gaps[8],28.5);
  assert.equal(gaps[12],0);
});

test("native edges bracket an inspectable mixed-valve cursor in either arm order",()=>{
  const a=low.beats[7],b=high.beats[7];
  const t=compareBeat(a,b);
  assert.deepEqual(t.low,{openMs:219,closeMs:484.5});
  assert.deepEqual(t.high,{openMs:254.25,closeMs:481.75});
  assert.equal(t.midpointMs,236.5);
  assert.equal(compareBeat(b,a).midpointMs,t.midpointMs);
  assert.equal(compareBeat(b,a).gapMs,-35.25);
  assert.ok(valveReading(a,t.midpointMs).flow>0);
  assert.deepEqual([valveReading(a,t.midpointMs).open,valveReading(b,t.midpointMs).open],[true,false]);
  assert.equal(valveReading(b,t.midpointMs).flow,0);
  assert.throws(()=>compareBeat(a,high.beats[6]));
});

test("every native gate is open at its opening tick and closed at its closing tick",()=>{
  for (const run of cases) for (const beat of run.beats) {
    const {low:edges,windowStartMs,windowEndMs}=compareBeat(beat,beat);
    assert.ok(windowStartMs<edges.openMs && windowEndMs>edges.openMs);
    const opened=valveReading(beat,edges.openMs),closed=valveReading(beat,edges.closeMs);
    assert.equal(valveReading(beat,edges.openMs-.25).open,false);
    assert.equal(opened.open,true);
    assert.equal(valveReading(beat,edges.closeMs-.25).open,true);
    assert.equal(closed.open,false);
    assert.equal(closed.flow,0);
    for (const sample of beat.samples) {
      const observed=valveReading(beat,sample.time_ms);
      assert.equal(observed.open,sample.aortic_open);
      assert.ok(Math.abs(observed.flow-sample.aortic_ml_s)<1e-8);
      assert.ok(Math.abs(observed.pressure-sample.lv_mmhg)<1e-8);
      assert.ok(Math.abs(observed.volume-sample.lv_ml)<1e-8);
    }
  }
});

test("a one-tick interval stays inside its half-open gate; coincident openings use the shared edge",()=>{
  const beat=low.beats[1];
  const moved={...beat,events:beat.events.map(e=>e.kind==="aortic_open"?{...e,time_ms:e.time_ms+.25}:e)};
  const tiny=compareBeat(beat,moved);
  assert.equal(tiny.midpointMs,tiny.firstOpenMs);
  assert.equal(valveReading(moved,tiny.midpointMs).open,false);
  assert.equal(valveReading(beat,tiny.midpointMs).open,true);
  const tied=compareBeat(beat,high.beats[1]);
  assert.equal(tied.gapMs,0);
  assert.equal(tied.midpointMs,tied.firstOpenMs);
  assert.throws(()=>compareBeat({...beat,events:[]},beat));
});

