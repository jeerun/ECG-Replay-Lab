import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import {createReceiverClock} from "../web/receiver-clock-data.js";
import {createFrameBudget, verifyFrameBudgetTarget} from "../web/frame-budget-data.js";
import {heldRaceFrame, inspectReceiptRace} from "../web/receipt-race-data.js";
import {verifyLineageProof} from "../web/race-lineage-proof.js";

const fixture = name => JSON.parse(readFileSync(new URL("../evidence/" + name + ".json", import.meta.url)));
const clock = await createReceiverClock(fixture("qnx-loadstep"), fixture("refresh-target"), fixture("display-clock"));
const sweep = createFrameBudget(clock);
const audit = await verifyFrameBudgetTarget(sweep, fixture("frame-budget-target"));
const selection = {runId: "reference", beat: 4, policy: "latest", costUs: 19000};
const report = inspectReceiptRace(sweep, selection, audit);
const receipt = fixture("receipt-race-target");
const proof = await verifyLineageProof(clock, receipt, report);
const lines = receipt.stdout.split("\n");

test("both held frames and both displaced counterparts point to the exact guest J rows", () => {
  const cursorNs = 519959089;
  const original = proof.at(report.challenger.readNs, cursorNs);
  const retimed = proof.at(report.atNs, cursorNs);
  assert.deepEqual([original.callerPid, original.workerPid, retimed.callerPid, retimed.workerPid],
    [21626945, 21631042, 21700673, 21704770]);
  assert.notEqual(original.inputSha256, retimed.inputSha256);
  const rows = [original.held, original.job(retimed.held.slot), retimed.held, retimed.job(original.held.slot)];
  assert.deepEqual(rows.map(r => [r.lineNumber, r.text]), [
    [43, "J 31 500959089 519959089 -1 -1"],
    [42, "J 30 -1 -1 500629695 31"],
    [184, "J 30 500959089 519959089 -1 -1"],
    [185, "J 31 -1 -1 516818762 32"]
  ]);
  assert.equal(original.held.finishNs, cursorNs);
  assert.equal(original.held.bySlot, null);
  assert.equal(retimed.job(31).bySlot, 32);
  assert.equal(retimed.job(31).finishNs, null);
});

test("every native trial and job is addressable and holds the replay frame on either side of each completion", () => {
  assert.ok(proof.matches(report));
  assert.ok(proof.matches({...report, atNs: report.atNs - 1, beat: 1}));
  for (const other of [null, {...report, runId: "stall"}, {...report, clockSha256: "x"},
    {...report, policy: "fifo"}, {...report, costUs: 19250}]) assert.equal(proof.matches(other), false);
  assert.equal(proof.calls.length, 4);
  assert.equal(proof.jobs, 256);
  assert.equal(proof.stdoutSha256, receipt.stdout_sha256);
  const pointers = new Set();
  for (const call of proof.calls) {
    const r = inspectReceiptRace(sweep, {...selection, atNs: call.atNs}, audit);
    const start = proof.at(call.atNs, 0);
    assert.equal(start.held, null);
    assert.equal(start.job(64), null);
    assert.equal(start.inputSha256, call.inputSha256);
    for (let slot = 0; slot < 64; slot++) {
      const row = start.job(slot);
      pointers.add(row.lineNumber);
      assert.equal(row.slot, slot);
      assert.equal(lines[row.lineNumber - 1], row.text);
      if (row.finishNs === null || row.finishNs > r.beatEndNs) continue;
      for (const t of [row.finishNs - 1, row.finishNs]) {
        assert.equal(proof.at(call.atNs, t).held?.slot, heldRaceFrame(r.candidate.frames, t)?.slot);
      }
    }
  }
  assert.equal(pointers.size, 256);
  assert.equal(proof.at(report.atNs + 2, 0), null);
  for (const cursor of [-1, 0.5, report.beatEndNs + 1])
    assert.throws(() => proof.at(report.atNs, cursor), /whole nanosecond/);
});

test("a mismatched clock, selection or rehashed changed job cannot supply native lineage", async () => {
  await assert.rejects(verifyLineageProof(clock, receipt, {...report, atNs: report.atNs + 1}));
  await assert.rejects(verifyLineageProof({...clock, stdoutSha256: "0".repeat(64)}, receipt, report));
  const stdout = receipt.stdout.replace("J 30 -1 -1 500629695 31", "J 30 -1 -1 500629695 32");
  const stdout_sha256 = createHash("sha256").update(stdout).digest("hex");
  assert.notEqual(stdout_sha256, receipt.stdout_sha256);
  await assert.rejects(verifyLineageProof(clock, {...receipt, stdout, stdout_sha256}, report), /differs from this race/);
});
