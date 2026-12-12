import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
// Load the browser ES modules on Node versions that default .js to CommonJS.
const moduleUrl = bytes => "data:text/javascript;base64,"+Buffer.from(bytes).toString("base64");
const plots = moduleUrl(await readFile(new URL("../web/loadstep-plots.js",import.meta.url)));
const tracerSource = await readFile(new URL("../web/loadstep-tracer.js",import.meta.url),"utf8");
const {createTracerModel} = await import(moduleUrl(tracerSource.replace('"./loadstep-plots.js"',JSON.stringify(plots))));
const {sampleBeat} = await import(plots);

const archive = JSON.parse(await readFile(new URL("../evidence/qnx-loadstep.json",import.meta.url),"utf8"));
for (const run of archive.cases) {
  test(run.step_pct+"% tracer conserves mass across closed valves and drains with native ejection",()=>{
    const tracer=createTracerModel(run);
    const start=tracer.injectionMs;
    assert.equal(start,3*run.period_ms);
    assert.equal(tracer.at(start-0.25).active,false);
    assert.deepEqual(tracer.at(start),{active:true,remainingPct:100,concentration:1});
    let previous=100;
    for(const beat of run.beats.slice(3)) {
      const t=beat.index*run.period_ms;
      const opened=beat.events.find(e=>e.kind==="aortic_open").time_ms;
      const closed=beat.events.find(e=>e.kind==="aortic_close").time_ms;
      const first=tracer.at(t+opened), last=tracer.at(t+closed);
      assert.equal(first.remainingPct,previous,"mass cannot escape before aortic opening");
      assert.equal(tracer.at(t+run.period_ms).remainingPct,last.remainingPct);
      // An independently mixed parcel keeps its concentration during forward-only ejection.
      const volumeRatio=sampleBeat(beat,closed).lv/sampleBeat(beat,opened).lv;
      assert.ok(Math.abs(last.remainingPct/first.remainingPct-volumeRatio)<0.001);
      assert.ok(last.remainingPct<first.remainingPct);
      previous=last.remainingPct;
    }
    assert.equal(tracer.at(start).remainingPct,100,"rewinding must not retain later state");
    assert.equal(tracer.at(run.beats.length*run.period_ms+10000).remainingPct,previous);
  });
}
test("more virtual tracer remains after five raised-resistance beats on the captured QNX model",()=>{
  const remaining = new Map(archive.cases.map(run => [run.step_pct,createTracerModel(run).at(8*run.period_ms).remainingPct]));
  assert.ok(remaining.get(145)>remaining.get(75));
  assert.ok(remaining.get(75)>0 && remaining.get(145)<100);
});
