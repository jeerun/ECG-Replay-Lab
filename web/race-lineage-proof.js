import {requireEvidence} from "./native-pair.js";
import {verifyReceiptRace} from "./receipt-race-proof.js";

// Index only the transcript that passed the full input, IPC, snapshot and job check.
// Native timestamps in J rows are relative to replay origin, unlike the IPC clocks.
export async function verifyLineageProof(clock, rawProof, report) {
  const proof = {...rawProof};
  const verified = await verifyReceiptRace(clock, proof, report);
  const trials = new Map(verified.calls.map(call => [call.atNs, {
    atNs: call.atNs, inputSha256: call.inputSha256, callerPid: call.callerPid,
    workerPid: call.workerPid, rows: new Map(), completions: []
  }]));
  let trial;
  for (const [index, text] of proof.stdout.split("\n").entries()) {
    if (text.startsWith("TRIAL ")) {
      trial = trials.get(Number(text.split(" ")[1]));
    } else if (text.startsWith("J ")) {
      const [slot, startNs, finishNs, replacedNs, bySlot] =
        text.slice(2).split(" ").map(field => field === "-1" ? null : Number(field));
      const row = Object.freeze({slot, startNs, finishNs, replacedNs, bySlot, lineNumber: index + 1, text});
      trial.rows.set(slot, row);
      if (finishNs !== null) trial.completions.push(row);
    }
  }
  for (const {completions} of trials.values()) completions.sort((a, b) => a.finishNs - b.finishNs);

  const endNs = report.beatEndNs;
  function matches(selection) {
    return selection?.clockSha256 === proof.clock_sha256 && selection.runId === proof.run &&
      selection.policy === proof.policy && selection.costUs === proof.cost_us;
  }
  return {...verified, matches, at(readNs, cursorNs) {
    requireEvidence(Number.isSafeInteger(cursorNs) && cursorNs >= 0 && cursorNs <= endNs,
      "Choose a whole nanosecond inside the recorded beat to inspect the guest rows.");
    const source = trials.get(readNs);
    if (!source) return null;
    const {atNs, inputSha256, callerPid, workerPid, rows, completions} = source;
    return {atNs, inputSha256, callerPid, workerPid,
      held: completions.findLast(row => row.finishNs <= cursorNs) ?? null,
      job: slot => rows.get(slot) ?? null};
  }};
}
