import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {prepareTransit} from "../web/transit-data.js";
import {prepareOrigins} from "../web/origin-model.js";
import {checkOriginProof, rowBalance} from "../web/origin-proof.js";

const read = name => JSON.parse(readFileSync(new URL("../evidence/" + name,import.meta.url)));
const model = await prepareTransit(read("qnx-transit.json"),read("qnx-ventilation.json"));
const origins = prepareOrigins(model);
const early = read("qnx-origin.json"), late = read("qnx-origin-opposing.json");
const source = early.cases[0].receipt.source_sha256;

test("both native omissions and signed compensation reproduce the paired exposure map", async () => {
  for (const proof of [early,late]) assert.equal(await checkOriginProof(proof,model,origins,source),proof);
  const gap = proof => proof.cases.find(c=>c.preset==="obstructed").samples[129].brain_u -
    proof.cases.find(c=>c.preset==="symmetric").samples[129].brain_u;
  assert.ok(Math.abs(gap(early) + .05828041) < 1e-9);
  assert.ok(Math.abs(gap(late) - .00361846) < 1e-9);
  const {positiveSum,negativeSum,opposingIndex} = rowBalance(origins,"obstructed","left",129);
  assert.equal(opposingIndex,late.source_index);
  assert.ok(Math.abs(positiveSum + negativeSum + .37157327) < 1e-8);
  const reverse = rowBalance(origins,"symmetric","left",129);
  assert.equal(reverse.opposingIndex,opposingIndex);
  assert.equal(reverse.negativeSum,-positiveSum);
  assert.deepEqual(rowBalance(origins,"obstructed","right",129),{positiveSum:0,negativeSum:0,opposingIndex:null});
  assert.deepEqual(rowBalance(origins,"obstructed","both",0),{positiveSum:0,negativeSum:0,opposingIndex:null});
});

test("source selections, native parents and independently computed effects stay bound", async () => {
  for (const change of [
    proof => { proof.source_index = 44; },
    proof => { proof.side = "right"; },
    proof => { proof.cases[1].receipt.transit_stdout_sha256 = proof.cases[0].receipt.transit_stdout_sha256; },
    proof => { proof.cases[1].samples[129].brain_u += .1; },
    proof => {
      // Forge two fields while keeping subtraction, displayed samples and both file hashes consistent.
      const c = proof.cases[1], rows = c.stdout.trimEnd().split("\n");
      const at = 6 + 129, tokens = rows[at].split(" ");
      tokens[4] = (Number(tokens[4]) - .02).toFixed(8);
      tokens[8] = (Number(tokens[8]) + .02).toFixed(8);
      rows[at] = tokens.join(" ");
      c.samples[129].brain_u = Number(tokens[8]);
      c.stdout = rows.join("\n") + "\n";
      const hash = s => createHash("sha256").update(s).digest("hex");
      c.receipt.stdout_sha256 = hash(c.stdout);
      c.receipt.waveform_sha256 = hash(rows.slice(6).join("\n") + "\n");
    }
  ]) {
    const altered = structuredClone(early);
    change(altered);
    await assert.rejects(checkOriginProof(altered,model,origins,source));
  }
});
