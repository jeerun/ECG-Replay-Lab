import {matchesValue, requireEvidence} from "./native-pair.js";
import {PAINT_POLICIES} from "./paint-queue-data.js";

function heldSample(trial, t, policy, beat, load) {
  // at() also checks the original read. This comparison uses the retimed lane from both windows.
  const {original, ...frame} = trial.at(t, beat, load)[policy];
  return frame;
}

export function scanValveIntervals(leftTrial, rightTrial, policy, beat, load) {
  const startNs = Math.max(leftTrial.report.startNs, rightTrial.report.startNs);
  const endNs = Math.min(leftTrial.report.endNs, rightTrial.report.endNs);
  requireEvidence(startNs < endNs, "The two paint costs have no common completed display time.");
  requireEvidence(PAINT_POLICIES.includes(policy) && Number.isInteger(beat) && beat >= 1 && beat <= 13 &&
    [75,145].includes(load), "Choose a queue policy, a recorded beat and a protocol arm.");
  const edges = new Set([startNs, endNs]);
  for (const trial of [leftTrial,rightTrial]) {
    for (const hold of trial.report.policies[policy].holds) {
      if (hold.startNs > startNs && hold.startNs < endNs) edges.add(hold.startNs);
    }
  }
  const ticks = [...edges].sort((a,b) => a - b);
  const segments = [], intervals = [];
  let totalNs = 0;
  for (let i = 0; i + 1 < ticks.length; i++) {
    const start = ticks[i], end = ticks[i+1];
    const left = heldSample(leftTrial, start, policy, beat, load);
    const right = heldSample(rightTrial, start, policy, beat, load);
    segments.push({startNs:start, endNs:end, left, right});
    if (left.open === right.open) continue;

    totalNs += end - start;
    const last = intervals.at(-1);
    if (last?.endNs === start) {
      last.endNs = end;
      last.durationNs = end - last.startNs;
      last.segmentCount++;
    } else {
      intervals.push({startNs:start,endNs:end,durationNs:end-start,firstSegment:i,segmentCount:1,left,right});
    }
  }
  let longestIndex = null;
  for (const [i, interval] of intervals.entries()) {
    if (longestIndex === null || interval.durationNs > intervals[longestIndex].durationNs) longestIndex = i;
  }
  return {startNs, endNs, totalNs, longestIndex, segments, intervals};
}

// Points come from the completely verified sweep. Reject cross-case or non-neighbor selections.
export function policyIntervals(left, right, policy, beat, load) {
  const a = left?.trial?.report, b = right?.trial?.report;
  requireEvidence(a?.schema === "ecg-policy-trial-report/v1" && b?.schema === a.schema &&
    a.costUs === left.costUs && b.costUs === right.costUs && Math.abs(a.costUs-b.costUs) === 250,
    "Choose two adjacent verified paint costs.");
  const p = a.policies[policy], q = b.policies[policy];
  requireEvidence(p && q && a.clockSha256 === b.clockSha256 && a.auditSha256 === b.auditSha256 &&
    a.run === b.run && a.atNs === b.atNs && a.observedNs === b.observedNs &&
    matchesValue(b.cardiacSha256,a.cardiacSha256) && matchesValue(b.cerebralSha256,a.cerebralSha256) &&
    p.inputSha256 === q.inputSha256 && p.observedInputSha256 === q.observedInputSha256,
    "Both costs must replay the same receiver and the same read adjustment.");
  const {run, atNs, observedNs, clockSha256, auditSha256, cardiacSha256, cerebralSha256, receiverPid} = a;
  return {schema:"ecg-valve-intervals/v1",run,atNs,observedNs,clockSha256,auditSha256,cardiacSha256,cerebralSha256,
    receiverPid,inputSha256:p.inputSha256,observedInputSha256:p.observedInputSha256,
    leftProofSha256:p.proofSha256,rightProofSha256:q.proofSha256,
    leftCostUs:a.costUs,rightCostUs:b.costUs,policy,beat,load,...scanValveIntervals(left.trial,right.trial,policy,beat,load)};
}
