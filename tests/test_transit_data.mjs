import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {prepareTransit, transitLandmarks, massResidual} from "../web/transit-data.js";

const read = name => JSON.parse(readFileSync(new URL("../evidence/" + name, import.meta.url)));
const transit = read("qnx-transit.json");
const breaths = read("qnx-ventilation.json");

test("Fixed display scales, exact native peaks and correct lung phase throughout four cycles", async () => {
  const model = await prepareTransit(transit,breaths);
  const a = model.cases.get("symmetric"), b = model.cases.get("obstructed");
  const ma = transitLandmarks(a,b), mb = transitLandmarks(b,a);
  assert.deepEqual(ma,{pulseEnd:90,arterialPeak:101,brainPeak:202,maxGap:129});
  assert.deepEqual(mb,{pulseEnd:90,arterialPeak:114,brainPeak:215,maxGap:129});
  assert.equal(model.normalizeFor("symmetric")(a.samples[ma.brainPeak]).brain,1);
  const colored = model.normalizeFor("obstructed")(b.samples[mb.brainPeak]);
  assert.equal(colored.brain,b.samples[mb.brainPeak].brain_u/a.samples[ma.brainPeak].brain_u);
  for (const run of [a,b]) {
    const normalize=model.normalizeFor(run.preset);
    const breath=model.lungs.get(run.preset);
    for (const row of run.samples) {
      const mapped=normalize(row), source=breath.samples[row.time_ms % 5000 / 20];
      assert.equal(mapped.leftMl,source.left_ml);
      assert.equal(mapped.rightMl,source.right_ml);
      assert.ok(Math.abs(massResidual(row)) <= 5e-8);
    }
  }
});

test("Transit replay binds numerical readouts and both guest transcripts before rendering", async () => {
  const changes=[
    source => { source.cases[1].samples[129].brain_u += .01; },
    source => { source.cases[0].upstream_receipt.worker_pid++; },
    source => { source.cases[0].upstream_stdout=source.cases[1].upstream_stdout; },
    source => { source.cases[1].receipt.input_sha256=source.cases[0].receipt.input_sha256; },
    source => { source.cases[1]=source.cases[0]; }
  ];
  for (const change of changes) {
    const broken=structuredClone(transit);
    change(broken);
    await assert.rejects(prepareTransit(broken,breaths));
  }
  const model=await prepareTransit(transit,breaths);
  const reused=structuredClone(model.cases.get("obstructed"));
  reused.mode="live";
  await assert.rejects(model.inspectLive(reused));
});
