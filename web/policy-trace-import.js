import {matchesValue, requireEvidence} from "./native-pair.js";
import {policyIntervals} from "./policy-intervals.js";
import {policyIntervalTrace} from "./policy-perfetto.js";

export function findCostPair(window, leftCostUs, rightCostUs) {
  const leftIndex = window.points.findIndex(point => point.costUs === leftCostUs);
  const rightIndex = window.points.findIndex(point => point.costUs === rightCostUs);
  requireEvidence(leftIndex >= 0 && rightIndex >= 0 && Math.abs(leftIndex - rightIndex) === 1,
    "Choose two adjacent paint costs in the verified sweep.");
  return [window.points[leftIndex], window.points[rightIndex]];
}

export function verifyValveTrace(window, trace) {
  const metadata = trace?.otherData;
  requireEvidence(metadata?.schema === "ecg-valve-timeline/v1" && metadata.selection,
    "Choose a valve timeline trace exported by Paint cost sweep.");
  const {leftCostUs, rightCostUs, policy, beat, load, cursorNs} = metadata.selection;
  const [left, right] = findCostPair(window, leftCostUs, rightCostUs);
  requireEvidence(left.file.study.clock.stdout_sha256 === metadata.clockSha256 &&
    left.file.proofs[policy]?.stdout_sha256 === metadata.leftProofSha256 &&
    right.file.proofs[policy]?.stdout_sha256 === metadata.rightProofSha256,
    "Open the saved sweep containing both QNX receipts for this trace.");
  const expected = policyIntervalTrace(left, right, policy, beat, load, cursorNs);
  requireEvidence(matchesValue(trace, expected),
    "The trace events, timestamps or evidence fields differ from the replay of this sweep.");
  const report = policyIntervals(left, right, policy, beat, load);
  const replayCursorNs = cursorNs ?? report.intervals[0]?.startNs ?? report.startNs;
  return {schema:"ecg-valve-trace-check/v1", selection:expected.otherData.selection, replayCursorNs,
    intervalCount:report.intervals.length, totalNs:report.totalNs, clockSha256:metadata.clockSha256,
    leftProofSha256:metadata.leftProofSha256, rightProofSha256:metadata.rightProofSha256};
}
