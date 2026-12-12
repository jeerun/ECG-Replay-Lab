import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const moduleBytes = await readFile(new URL("../web/doppler-blind-core.js", import.meta.url));
const {buildDeck, verifyIqDigests, verifyReacquisition} = await import("data:text/javascript;base64," + moduleBytes.toString("base64"));
async function recording(filename) {
  return JSON.parse(await readFile(new URL("../evidence/" + filename, import.meta.url), "utf8"));
}
const archive = await recording("qnx-doppler.json");
const control = await recording("qnx-doppler-control.json");
const baseline = archive.cases.find(c => c.angle_deg === 0 && c.prf_hz === 8000);

test("Every question is bound to the native settings and a shared source, independent of archive order", () => {
  const reversed = {...archive, cases:[...archive.cases].reverse(), host_comparisons:[...archive.host_comparisons].reverse()};
  const deck = buildDeck(reversed, control);
  assert.deepEqual(deck.map(q => q.kind).sort(), ["angle", "both", "rate", "repeat"]);
  for (const {a, b, kind} of deck) {
    assert.ok(a === baseline || b === baseline);
    assert.equal(a.source_waveform_sha256, b.source_waveform_sha256);
    assert.equal(a.summary.source_sv_ml, b.summary.source_sv_ml);
    assert.notDeepEqual([a.receipt.caller_pid, a.receipt.worker_pid, a.receipt.send_ns],
      [b.receipt.caller_pid, b.receipt.worker_pid, b.receipt.send_ns]);
    assert.equal(a.angle_deg !== b.angle_deg, kind === "angle" || kind === "both");
    assert.equal(a.prf_hz !== b.prf_hz, kind === "rate" || kind === "both");
    assert.equal(a.iq_b64 === b.iq_b64, kind === "repeat");
    assert.equal(a.receipt.waveform_sha256 === b.receipt.waveform_sha256, kind === "repeat");
    assert.equal(a === control || b === control, kind === "repeat");
  }
});

test("The shuffle can produce each round order and both A/B orientations", () => {
  const orders = new Set();
  for (let j = 0; j < 4; j++) for (let k = 0; k < 3; k++) for (let l = 0; l < 2; l++) {
    const draws = [0, .9, 0, .9, (j+.5)/4, (k+.5)/3, (l+.5)/2];
    const deck = buildDeck(archive, control, () => draws.shift());
    assert.equal(draws.length, 0);
    assert.deepEqual(deck.filter(q => q.a === baseline).map(q => q.kind).sort(), ["angle", "both"]);
    orders.add(deck.map(q => q.kind).join("/"));
  }
  assert.equal(orders.size, 24);
  assert.ok(buildDeck(archive, control, () => .99).every(q => q.b === baseline));
});

test("Cloned executions, a different source, missing presets, and inconsistent timing cannot enter a deck", () => {
  assert.throws(() => buildDeck(archive, baseline), /independent/);
  const oblique = archive.cases.find(c => c.angle_deg === 60);
  const replayed = {...control, receipt:{...oblique.receipt, iq_sha256:control.receipt.iq_sha256,
    waveform_sha256:control.receipt.waveform_sha256}};
  assert.throws(() => buildDeck(archive, replayed), /independent/);
  assert.throws(() => buildDeck(archive, {...control, source_waveform_sha256:"f".repeat(64)}), /source beat/);
  assert.throws(() => buildDeck({...archive, cases:archive.cases.slice(1)}, control), /one recording/);
  assert.throws(() => buildDeck({...archive, cases:[...archive.cases,baseline]}, control), /one recording/);
  assert.throws(() => buildDeck(archive, {...control, receipt:{...control.receipt, roundtrip_ns:control.receipt.roundtrip_ns+1}}), /timing/);
  assert.throws(() => buildDeck(archive, {...control, receipt:{...control.receipt, guest_elf_sha256:"f".repeat(64)}}), /execution record/);
  assert.throws(() => buildDeck(archive, {...control, angle_deg:60}), /aligned/);
  assert.throws(() => buildDeck(archive, {...control, backend:"host"}), /native Doppler/);
  const wrongFlow = structuredClone(control);
  wrongFlow.frames[70].flow_ml_s += .1;
  assert.throws(() => buildDeck(archive, wrongFlow), /source beat/);
});

test("Every independent I/Q fingerprint and complete waveform fingerprint matches the shipping evidence", async () => {
  await verifyIqDigests(archive, control);
  const recorded = {...control, mode:"recorded"};
  await verifyIqDigests(archive, recorded);
});

test("A changed sample, a changed measurement, or a mismatched host digest fails verification", async () => {
  const capture = archive.cases.find(c => c.angle_deg === 60);
  function replaceCase(next) {
    return {...archive, cases:archive.cases.map(c => c === capture ? next : c)};
  }
  const corrupted = Buffer.from(capture.iq_b64, "base64");
  corrupted[165] ^= 1;
  await assert.rejects(verifyIqDigests(replaceCase({...capture, iq_b64:corrupted.toString("base64")}), control), /fingerprints/);
  const changed = structuredClone(capture);
  changed.frames[75].measured_cm_s += .5;
  await assert.rejects(verifyIqDigests(replaceCase(changed), control), /fingerprints/);
  await assert.rejects(verifyIqDigests(archive, {...control, summary:{...control.summary, measured_vti_cm:4}}), /fingerprints/);
  assert.throws(() => buildDeck(replaceCase({...capture, receipt:{...capture.receipt, waveform_sha256:"f".repeat(64)}}), control), /native reference/);
});

test("Reacquisition verifies the stored live control against the aligned archive and checks modified response bytes", async () => {
  assert.equal(await verifyReacquisition(control, baseline, archive.cases), control);
  await assert.rejects(verifyReacquisition(baseline, control, archive.cases), /fresh QNX/);
  await assert.rejects(verifyReacquisition(control, archive.cases.find(c => c.angle_deg === 60), []), /settings/);
  await assert.rejects(verifyReacquisition({...control, source_waveform_sha256:"f".repeat(64)}, baseline, []), /source beat/);
  const bytes = Buffer.from(control.iq_b64, "base64");
  bytes[43] ^= 4;
  await assert.rejects(verifyReacquisition({...control, iq_b64:bytes.toString("base64")}, baseline, archive.cases), /fingerprints/);
  const altered = structuredClone(control);
  altered.summary.apparent_sv_ml += .01;
  await assert.rejects(verifyReacquisition(altered, baseline, archive.cases), /fingerprints/);
});

test("A replayed request tuple or a copied four-clock record cannot stand in for a new pair member", async () => {
  await assert.rejects(verifyReacquisition(control, baseline, [...archive.cases, control]), /independent/);
  const r = control.receipt;
  const sameRequest = {...r, reply_ns:String(BigInt(r.reply_ns) + 1n), roundtrip_ns:r.roundtrip_ns + 1};
  await assert.rejects(verifyReacquisition({...control, receipt:sameRequest}, baseline, [control]), /independent/);
  const sameClocks = {...r, caller_pid:r.caller_pid + 1, worker_pid:r.worker_pid + 1};
  await assert.rejects(verifyReacquisition({...control, receipt:sameClocks}, baseline, [control]), /independent/);
});

test("PID reuse after a reboot can represent a distinct guest execution", async () => {
  const receipt = {...control.receipt, caller_pid:baseline.receipt.caller_pid, worker_pid:baseline.receipt.worker_pid};
  const crossBoot = {...control, receipt};
  assert.equal(await verifyReacquisition(crossBoot, baseline, archive.cases), crossBoot);
  assert.equal(buildDeck(archive, crossBoot).length, 4);
});
