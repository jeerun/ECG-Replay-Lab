import {requireEvidence} from "./native-pair.js";
import {schedulePaintUs} from "./paint-queue-data.js";
import {heldRaceFrame} from "./receipt-race-data.js";

function stateAt(job, cursorNs, heldUntilNs) {
  if (cursorNs < job.receiveNs) return "upcoming";
  if (job.replacedNs !== null && cursorNs >= job.replacedNs) return "replaced";
  if (job.startNs === null || cursorNs < job.startNs) return "waiting";
  if (cursorNs < job.finishNs) return "painting";
  return heldUntilNs !== null && cursorNs >= heldUntilNs ? "superseded" : "held";
}

function laneFor(run, recorded, report, expectedFrames) {
  const {jobs,completed} = schedulePaintUs(run,report.costUs,report.policy);
  const bySlot = new Map(jobs.map(job => [job.slot,job]));
  const nextFinish = new Map(completed.map((job,i) => [job.slot,completed[i+1]?.finishNs ?? null]));
  const shown = completed.filter(job => job.finishNs <= report.beatEndNs);
  requireEvidence(shown.length === expectedFrames.length && shown.every((job,i) =>
    job.slot === expectedFrames[i].slot && job.sourceMs === expectedFrames[i].sourceMs &&
    job.finishNs === expectedFrames[i].finishNs), "The replayed lineage differs from the displayed frames.");

  function frame(slot, cursorNs) {
    if (slot === null) return null;
    const job = bySlot.get(slot), raw = recorded.get(slot);
    const recordedReadNs = Number(BigInt(raw.receiveNs) - BigInt(run.originNs));
    const heldUntilNs = nextFinish.get(slot) ?? null;
    return {slot,sourceMs:job.sourceMs,order:job.order,recordedAbsoluteNs:raw.receiveNs,recordedReadNs,
      readNs:job.receiveNs,readKind:job.receiveNs === recordedReadNs ? "recorded" : "retimed",
      startNs:job.startNs,finishNs:job.finishNs,replacedNs:job.replacedNs,bySlot:job.bySlot,
      waitNs:(job.startNs ?? job.replacedNs) - job.receiveNs,heldUntilNs,state:stateAt(job,cursorNs,heldUntilNs)};
  }
  return {frame,heldSlot:cursorNs => heldRaceFrame(shown,cursorNs)?.slot ?? null};
}

// Use the verified receiver clock as the source of read order and timestamps.
// The alternate renderer changes only the read immediately following the target.
export function createRaceLineage(clock, report) {
  const run = clock.runs.find(entry => entry.id === report.runId);
  requireEvidence(run && report.clockSha256 === clock.stdoutSha256 && report.runPid === run.pid &&
    report.beatEndNs === clock.beatMs * 1e6 && report.candidate && report.challenger,
    "Select a receipt race with a candidate from this receiver clock.");
  const target = run.receipts.findIndex(row => row.slot === report.tag.slot);
  const next = run.receipts[target+1];
  requireEvidence(target >= 0 && next?.slot === report.challenger.slot && next.index === report.challenger.order &&
    BigInt(next.receiveNs) - BigInt(run.originNs) === BigInt(report.challenger.readNs) &&
    Number.isSafeInteger(report.atNs) && report.atNs >= report.bounds.minNs && report.atNs <= report.bounds.maxNs,
    "The challenger read differs from the selected race.");
  const receipts = run.receipts.slice();
  receipts[target+1] = {...next,receiveNs:String(BigInt(run.originNs) + BigInt(report.atNs))};
  const recorded = new Map(run.receipts.map(row => [row.slot,row]));
  const original = laneFor(run,recorded,report,report.baseline.frames);
  const adjusted = laneFor({...run,receipts},recorded,report,report.candidate.frames);

  function at(cursorNs) {
    requireEvidence(Number.isSafeInteger(cursorNs) && cursorNs >= 0 && cursorNs <= report.beatEndNs,
      "Choose a cursor in integer nanoseconds inside the selected beat.");
    const before = original.heldSlot(cursorNs), after = adjusted.heldSlot(cursorNs);
    function inspect(lane, own, other) {
      return {held:lane.frame(own,cursorNs),counterpart:own === other ? null : lane.frame(other,cursorNs)};
    }
    return {schema:"ecg-frame-lineage/v1",runId:report.runId,receiverPid:run.pid,originNs:run.originNs,
      beat:report.beat,beatEndNs:report.beatEndNs,policy:report.policy,costUs:report.costUs,atNs:report.atNs,
      cursorNs,clockSha256:report.clockSha256,auditSha256:report.auditSha256,cardiacSha256:report.cardiacSha256,
      original:inspect(original,before,after),adjusted:inspect(adjusted,after,before)};
  }
  return {at};
}

function sameNativeJob(row, frame) {
  if (!row || !frame) return row === null && frame === null;
  return row.slot === frame.slot && row.startNs === frame.startNs && row.finishNs === frame.finishNs &&
    row.replacedNs === frame.replacedNs && row.bySlot === frame.bySlot;
}

// A saved receipt can cover several trial times. Attach only the native rows
// belonging to this clock, renderer, trial input and selected replay cursor.
export function lineageRecord(view, report, proof = null) {
  requireEvidence(view.schema === "ecg-frame-lineage/v1" && view.receiverPid === report.runPid &&
    view.clockSha256 === report.clockSha256 && view.auditSha256 === report.auditSha256 &&
    view.runId === report.runId && view.beat === report.beat && view.beatEndNs === report.beatEndNs &&
    view.policy === report.policy && view.costUs === report.costUs && view.atNs === report.atNs &&
    view.cardiacSha256.length === report.cardiacSha256.length &&
    view.cardiacSha256.every((hash,i) => hash === report.cardiacSha256[i]),
    "The displayed frame lineage belongs to another race.");
  if (!proof) return view;
  requireEvidence(proof.matches(report), "The native receipt belongs to another clock or renderer.");
  function withNative(lane, readNs) {
    const trial = proof.at(readNs,view.cursorNs);
    if (!trial) return lane;
    const counterpart = lane.counterpart ? trial.job(lane.counterpart.slot) : null;
    requireEvidence(sameNativeJob(trial.held,lane.held) && sameNativeJob(counterpart,lane.counterpart),
      "The selected native frame rows differ from the display lineage.");
    return {...lane,native:{atNs:trial.atNs,inputSha256:trial.inputSha256,callerPid:trial.callerPid,
      workerPid:trial.workerPid,held:trial.held,counterpart}};
  }
  return {...view,original:withNative(view.original,report.challenger.readNs),
    adjusted:withNative(view.adjusted,report.atNs),nativeProofSha256:proof.stdoutSha256};
}
