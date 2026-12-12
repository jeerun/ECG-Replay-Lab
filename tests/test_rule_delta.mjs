import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {prepareLoadMap} from "../web/load-map-data.js";
import {verifyRegressionCase} from "../web/regression-case-data.js";
import {explainRuleDelta,inspectDeltaSample,ruleDeltaCsv} from "../web/rule-delta-data.js";
import {verifyNominalPair} from "../web/rule-delta-proof.js";

const read = name => JSON.parse(readFileSync(new URL("../evidence/"+name+".json",import.meta.url),"utf8"));
const sources = prepareLoadMap({heart:read("qnx-loadstep"),brain:read("qnx-cerebral")});
const archive = read("qnx-breakpoint-worker");
async function replay(name) {
  const file = read(name), checked = await verifyRegressionCase(sources,archive,file);
  return {file,checked,result:explainRuleDelta(file,checked)};
}

const absolute = await replay("regression-case"), below = await replay("regression-case-below");
const mixed = await replay("regression-case-mixed");
const expectedSpans = [
  {beat:4,startMs:448,endMs:484,beforeMask:3,afterMask:2,kind:"added",count:10},
  {beat:8,startMs:460,endMs:492,beforeMask:3,afterMask:1,kind:"added",count:9}
];

test("both signed and absolute cases account for each additional unequal sample in two disjoint intervals", () => {
  for (const [example,retained] of [[absolute,625],[below,278]]) {
    const d = example.result;
    assert.deepEqual([d.added,d.removed,d.persisting,d.net,d.nominalUnequal,d.worstUnequal],[19,0,retained,19,retained,retained+19]);
    assert.deepEqual(d.spans,expectedSpans);
    const rows = ruleDeltaCsv(d).trimEnd().split("\n");
    assert.equal(rows.length,3);
    assert.equal(rows[1],[d.caseId,d.nominalRule.direction,6,32,6,40,4,448,484,3,2,"added",10].join(","));
    assert.equal(rows[2],[d.caseId,d.nominalRule.direction,6,32,6,40,8,460,492,3,1,"added",9].join(","));
    assert.equal(d.receipts.worst[75].stdout_sha256,example.file.witness.proofs[0].stdout_sha256);
    assert.equal(d.receipts.nominal[75].rule.holdMs,0);
  }
});

test("a hold needs elapsed time between samples, including the last qualified sample", () => {
  const sample = t => inspectDeltaSample(absolute.result,4,t);
  const onset = sample(448);
  assert.deepEqual(onset.nominal[75],{phase:"pending",outcome:"confirmed",occupied:true,elapsedMs:0,
    missingMs:32,startMs:448,triggerMs:480,endMs:484});
  assert.deepEqual(onset.worst[75],{phase:"pending",outcome:"dropped",occupied:false,elapsedMs:0,
    missingMs:40,startMs:448,triggerMs:null,endMs:484});
  assert.equal(onset.delta75,-6.05891614);
  assert.equal(onset.worst[145].phase,"confirmed");
  assert.equal(sample(476).nominal[75].phase,"pending");
  assert.equal(sample(480).nominal[75].phase,"confirmed");
  assert.equal(sample(484).worst[75].elapsedMs,36);
  assert.equal(sample(484).worst[75].missingMs,4);
  assert.deepEqual(sample(488).worst[75],{phase:"idle",outcome:"none",occupied:false,elapsedMs:0,
    missingMs:40,startMs:null,triggerMs:null,endMs:null});
  for (const [b,t] of [[0,0],[1,2],[14,0],[13,844],[1,-4]]) {
    assert.throws(() => inspectDeltaSample(absolute.result,b,t),/exact native beat/);
  }
});

test("mixed threshold and hold changes classify each of 2,743 native samples once and reset at closed beat boundaries", () => {
  const d = mixed.result;
  assert.deepEqual([d.added,d.removed,d.persisting,d.net,d.spans.length],[262,196,363,66,69]);
  let counts = [0,0,0,0];
  const seen = new Set();
  for (const span of d.spans) {
    assert.equal(span.count,1+(span.endMs-span.startMs)/d.stepMs);
    for (let t=span.startMs;t<=span.endMs;t+=d.stepMs) {
      const key = span.beat+"/"+t;
      assert.equal(seen.has(key),false);
      seen.add(key);
      const sample = inspectDeltaSample(d,span.beat,t);
      assert.deepEqual([sample.beforeMask,sample.afterMask],[span.beforeMask,span.afterMask]);
    }
  }
  for (const beat of d.beats) for (const row of beat.samples) {
    const p = inspectDeltaSample(d,beat.beat,row.timeMs);
    const before = p.nominal[75].occupied !== p.nominal[145].occupied;
    const after = p.worst[75].occupied !== p.worst[145].occupied;
    counts[Number(before)*2+Number(after)]++;
    assert.equal(seen.has(beat.beat+"/"+row.timeMs),before!==after);
  }
  assert.deepEqual(counts,[d.sampleCount-d.added-d.removed-d.persisting,d.added,d.removed,d.persisting]);
  assert.equal(inspectDeltaSample(d,4,840).nominal[75].phase,"confirmed");
  assert.equal(inspectDeltaSample(d,5,0).nominal[75].elapsedMs,0);
  assert.equal(inspectDeltaSample(d,5,0).nominal[75].phase,"pending");
  assert.equal(inspectDeltaSample(d,5,16).nominal[75].phase,"confirmed");
});

test("attribution rejects wrongly bound rule files and edits to dropped interval bounds", () => {
  assert.throws(() => explainRuleDelta(below.file,absolute.checked),/differ/);
  const edited = structuredClone(absolute.file);
  const zero = edited.sweep.proofs.find(p => p.step_pct===75 && p.rule.thresholdMmhg===6);
  zero.hits.find(h => h.beat===4 && h.startMs===448).endMs = 480;
  assert.throws(() => explainRuleDelta(edited,absolute.checked),/endMs/);
});

test("independent direct scans verify the mixed case's nominal rule, waveform pairs and sample map", async () => {
  const pair = read("rule-delta-nominal");
  const prove = p => verifyNominalPair(sources,archive,mixed.file,mixed.checked,p);
  const result = await prove(pair);
  assert.deepEqual(result.proofs.map(p => p.hits.length),[27,24]);
  assert.equal(result.cell.unequal,559);
  await assert.rejects(prove(mixed.file.witness),/nominal rule/);
  const wrong = structuredClone(pair);
  wrong.proofs[1].waveforms.low = "0".repeat(64);
  await assert.rejects(prove(wrong),/waveform fingerprints/);

  // A self-consistent unsigned clock record may still reuse the transaction
  // already attached to the other setting in this case.
  const duplicate = structuredClone(pair), first = duplicate.proofs[0], peer = mixed.file.witness.proofs[0];
  first.receipt = structuredClone(peer.receipt);
  const lines = first.stdout.trimEnd().split("\n"), header = lines[0].split(" ");
  header.splice(2,6,...peer.stdout.split("\n")[0].split(" ").slice(2,8));
  lines[0] = header.join(" ");
  first.stdout = lines.join("\n")+"\n";
  first.stdout_sha256 = createHash("sha256").update(first.stdout).digest("hex");
  await assert.rejects(prove(duplicate),/earlier guest transaction/);
});
