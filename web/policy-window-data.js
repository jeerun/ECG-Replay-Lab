import {FRAME_COSTS_US} from "./frame-budget-data.js";
import {requireEvidence, sameKeys} from "./native-pair.js";
import {PAINT_POLICIES} from "./paint-queue-data.js";
import {inspectPolicyTrial, policyTrialDecision} from "./policy-trial-data.js";

export async function inspectPolicyWindow(input, archives) {
  requireEvidence(sameKeys(input, {schema:0, study:0, run:0, atNs:0, points:0}) &&
    input.schema === "ecg-policy-window/v1" && Array.isArray(input.points) &&
    input.points.length >= 2 && input.points.length <= 5,
    "Choose a policy window with two to five consecutive paint costs.");

  const {study, run, atNs} = input;
  const cases = [];
  for (const point of input.points) {
    requireEvidence(sameKeys(point, {costUs:0, proofs:0}) && FRAME_COSTS_US.includes(point.costUs) &&
      (!cases.length || point.costUs === cases.at(-1).costUs + 250),
      "The paint costs must be consecutive, ascending 250 microsecond settings on the worker grid.");
    cases.push({schema:"ecg-policy-trial/v1", study, run, atNs, costUs:point.costUs, proofs:point.proofs});
  }

  const points = [];
  for (const file of cases) {
    const trial = await inspectPolicyTrial(file, archives);
    const previous = points[0]?.trial.report;
    if (previous) {
      const {report} = trial;
      // inspectPolicyTrial binds the FIFO and Keep latest transactions to the same two inputs.
      // Only the cost varies across this second comparison. First completion can move with it.
      requireEvidence(report.clockSha256 === previous.clockSha256 && report.auditSha256 === previous.auditSha256 &&
        report.observedNs === previous.observedNs && report.receiverPid === previous.receiverPid &&
        report.policies.fifo.observedInputSha256 === previous.policies.fifo.observedInputSha256 &&
        report.policies.fifo.inputSha256 === previous.policies.fifo.inputSha256,
        "All paint costs must replay the same verified receiver, original reads and retimed reads.");
    }
    points.push({costUs:file.costUs, file, trial});
  }
  return {points};
}

function summarizePolicy(rows, name) {
  const passingRuns = [];
  let passedCount = 0, firstFailedCostUs = null, current = null;
  for (const {costUs, policies} of rows) {
    if (policies[name].eligible) {
      passedCount++;
      if (!current) {
        current = {firstCostUs:costUs, lastCostUs:costUs, count:0};
        passingRuns.push(current);
      }
      current.lastCostUs = costUs;
      current.count++;
    } else {
      firstFailedCostUs ??= costUs;
      current = null;
    }
  }
  return {passedCount, firstFailedCostUs, passingRuns};
}

export function policyWindowDecision(window, channel, maxDeltaUnits, maxAgeNs) {
  const rows = window.points.map(({trial}) => {
    const {costUs, startNs, endNs, eligible, policies} =
      policyTrialDecision(trial.report, channel, maxDeltaUnits, maxAgeNs);
    return {costUs, startNs, endNs, eligible, policies};
  });
  const policies = Object.fromEntries(PAINT_POLICIES.map(name => [name, summarizePolicy(rows, name)]));
  const eligible = PAINT_POLICIES.filter(name => policies[name].passedCount === rows.length);
  const {run, atNs, observedNs, receiverPid, clockSha256, auditSha256, cardiacSha256, cerebralSha256,
    unitsPerMmHg, cellCount} = window.points[0].trial.report;
  const {observedInputSha256, inputSha256} = rows[0].policies.fifo;
  return {schema:"ecg-policy-window-decision/v1", run, atNs, observedNs, receiverPid, clockSha256, auditSha256,
    cardiacSha256, cerebralSha256, observedInputSha256, inputSha256, channel, maxDeltaUnits, maxAgeNs,
    unitsPerMmHg, cellCount, eligible, policies, rows};
}
