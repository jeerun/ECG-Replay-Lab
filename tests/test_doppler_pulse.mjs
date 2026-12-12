import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const read = name => readFile(new URL(name, import.meta.url), "utf8");
const moduleURL = text => "data:text/javascript;base64," + Buffer.from(text).toString("base64");
let code = await read("../web/doppler-pulse-core.js");
for (const name of ["doppler-spectrum.js", "doppler-blind-core.js"]) {
  code = code.replace('"./' + name + '"', JSON.stringify(moduleURL(await read("../web/" + name))));
}
const {analyzePair, verifyPulsePair} = await import(moduleURL(code));
const archive = JSON.parse(await read("../evidence/qnx-doppler.json"));
const control = JSON.parse(await read("../evidence/qnx-doppler-control.json"));
const proof = JSON.parse(await read("../evidence/qnx-doppler-pair-live.json"));
const [low, high] = [...proof.acquired].sort((a,b) => a.prf_hz - b.prf_hz);
function near(actual, expected, tolerance = 1e-8) {
  assert.ok(Math.abs(actual - expected) < tolerance, actual + " vs " + expected);
}

test("Four measured phase advances resolve zero, one or two whole turns in the QNX pulse train", async () => {
  const verified = await verifyPulsePair(proof, archive, control);
  assert.strictEqual(verified.low, low);
  assert.strictEqual(verified.high, high);
  const {rows, counts, firstFold, peak} = analyzePair(low, high);
  assert.equal(rows.length, 1680);
  assert.deepEqual(counts, {0:1269, 1:239, 2:172});
  assert.equal(firstFold, 483);
  assert.equal(peak, 599);
  const r = rows[peak];
  assert.deepEqual([r.startMs, r.endMs], [299.5, 300]);
  assert.deepEqual(r.highSamples, [[29925,2125],[-29962,-1510],[29987,898],[-29999,-290],[29998,-316]]);
  assert.deepEqual(r.lowSamples, [r.highSamples[0], r.highSamples[4]]);
  near(r.highHz, 3974.081455855267);
  near(r.lowHz, -25.918544144733);
  near(r.highVelocity, 1.5300213605042776);
  near(r.lowVelocity, -0.00997863949572);
  for (const row of rows) {
    assert.deepEqual(row.lowSamples, [row.highSamples[0], row.highSamples[4]]);
    assert.ok(row.highSteps.every(x => Math.abs(x) <= Math.PI));
    near(row.highSteps.reduce((sum,x) => sum+x,0) - row.lowStep, 2*Math.PI*row.turns, 1e-12);
    near(row.highHz - row.lowHz, 2000*row.turns);
  }
});

test("Reversing the physical phase progression reverses the measured rotations and signed velocities", () => {
  // Conjugate each complex pulse train and its signed frame readout. This is
  // a mathematical test fixture; the original QNX evidence remains intact.
  function conjugate(c) {
    const bytes = Buffer.from(c.iq_b64, "base64");
    for (let i = 2; i < bytes.length; i += 4) bytes.writeInt16LE(-bytes.readInt16LE(i), i);
    return {...c, iq_b64:bytes.toString("base64"),
      frames:c.frames.map(f => ({...f, measured_hz:-f.measured_hz, flow_ml_s:-f.flow_ml_s}))};
  }
  const {rows, counts} = analyzePair(conjugate(low), conjugate(high));
  assert.deepEqual(counts, {"-2":172, "-1":239, 0:1269});
  near(rows[599].lowHz, 25.918544144733);
  near(rows[599].highHz, -3974.081455855267);
  assert.equal(rows[599].turns, -2);
});

test("A shared clock, observable phase, and an unfolded high-rate reference are required", () => {
  assert.throws(() => analyzePair(high, low), /grid/);
  assert.throws(() => analyzePair({...low, period_ms:500}, high), /grid/);
  assert.throws(() => analyzePair({...low, source_waveform_sha256:"b".repeat(64)}, high), /source beat/);
  assert.throws(() => analyzePair({...low, ejection_open_ms:low.ejection_open_ms+1}, high), /ejection/);
  assert.throws(() => analyzePair(low, {...high, summary:{...high.summary, aliased_pulses:1}}), /folded/);
  assert.throws(() => analyzePair(low, {...high, iq_b64:high.iq_b64.slice(0,-4)}), /complex sample/);
  const badEndpoints = Buffer.from(low.iq_b64, "base64");
  badEndpoints[0] ^= 1;
  assert.throws(() => analyzePair({...low, iq_b64:badEndpoints.toString("base64")}, high), /endpoints/);
  const badPhase = Buffer.from(high.iq_b64, "base64");
  badPhase.fill(0, 4, 8);
  assert.throws(() => analyzePair(low, {...high, iq_b64:badPhase.toString("base64")}), /zero I\/Q/);
});

test("Native per-frame folded counts and observed frequency independently cross-check the comparison", () => {
  for (const [field, error] of [["measured_hz", /frame record/], ["aliased_pulses", /frame record/]]) {
    const drift = structuredClone(low);
    drift.frames[69][field]++;
    assert.throws(() => analyzePair(drift, high), error);
  }
  assert.throws(() => analyzePair({...low, summary:{...low.summary, aliased_pulses:0}}, high), /count differs/);
});

test("The reader checks acquisition order before sorting the two rates", async () => {
  const reversed = structuredClone(proof);
  reversed.reference.reverse();
  reversed.acquired.reverse();
  await assert.rejects(verifyPulsePair(reversed, archive, control), /second acquisition/);
  // Put the second transaction later in this synthetic chronology. Durations
  // and signal bytes remain the same. A caller can acquire the slow side first.
  const second = reversed.acquired[1].receipt;
  const delta = BigInt(reversed.acquired[0].receipt.reply_ns) + 1n - BigInt(second.send_ns);
  for (const key of ["send_ns","receive_ns","done_ns","reply_ns"]) second[key] = String(BigInt(second[key]) + delta);
  const verified = await verifyPulsePair(reversed, archive, control);
  assert.equal(verified.low.prf_hz, 2000);
  assert.equal(verified.high.prf_hz, 8000);
});

test("A changed reference, a different kind and a reused or edited acquisition are rejected before review", async () => {
  await assert.rejects(verifyPulsePair({...proof,kind:"both"}, archive, control), /rate-only pair/);
  const changed = structuredClone(proof);
  changed.reference[0].receipt.caller_pid++;
  await assert.rejects(verifyPulsePair(changed, archive, control), /references differs/);
  const copied = structuredClone(proof);
  const fast = copied.acquired.findIndex(c => c.prf_hz === 8000);
  copied.acquired[fast] = control;
  await assert.rejects(verifyPulsePair(copied, archive, control), /independent guest/);
  const edited = structuredClone(proof);
  edited.acquired[0].frames[50].measured_hz += .5;
  await assert.rejects(verifyPulsePair(edited, archive, control), /fingerprints/);
});
