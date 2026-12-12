import {requireEvidence, sameKeys} from "./native-pair.js";
import {evidenceChecksum} from "./studio-pair-point.js";
import {verifyRuleSweep} from "./rule-sweep-data.js";
import {assessSweepBudget} from "./rule-sweep-budget.js";
import {verifySweepWitness} from "./rule-sweep-witness-data.js";

export const REGRESSION_CASE_SCHEMA = "ecg-regression-case/v1";
const nominalFields = {thresholdMmhg:0, holdMs:0, limit:0};
const caseFields = {schema:0, nominal:0, sweep:0, witness:0, finding:0, crc32:0};

async function replay(sources, archive, sweep, witness, nominal) {
  requireEvidence(sameKeys(nominal, nominalFields), "The case needs one nominal threshold, hold and unequal-sample budget.");
  const grid = await verifyRuleSweep(sources, sweep, archive);
  const assessment = assessSweepBudget(grid, nominal.thresholdMmhg, nominal.holdMs, nominal.limit);
  const nominalCell = grid.cells.find(cell => cell.thresholdMmhg === nominal.thresholdMmhg && cell.holdMs === nominal.holdMs);
  requireEvidence(nominalCell.unequal <= nominal.limit, "The nominal setting already exceeds the selected budget.");
  requireEvidence(!assessment.pass, "Every sampled neighbor meets the budget. There is no regression to reproduce.");
  const worst = assessment.worst;
  requireEvidence(witness?.rule?.direction === grid.direction && witness.rule.thresholdMmhg === worst.thresholdMmhg &&
    witness.rule.holdMs === worst.holdMs, "The direct QNX witness must cover the worst neighboring setting (" +
    worst.thresholdMmhg + " mmHg / " + worst.holdMs + " ms, " + grid.direction + ").");
  const witnessResult = await verifySweepWitness(sources, sweep, grid, witness, archive);
  const cursor = witnessResult.map.firstDifference;
  return {grid, nominalCell, assessment, witnessResult, cursor};
}

function findingFrom({grid, nominalCell, assessment, cursor}, limit) {
  const {worst} = assessment;
  return {direction:grid.direction, nominalUnequal:nominalCell.unequal,
    worstThresholdMmhg:worst.thresholdMmhg, worstHoldMs:worst.holdMs, worstUnequal:worst.unequal,
    overBudget:worst.unequal-limit, settingsTested:assessment.tested, settingsFailed:assessment.failed,
    stops75:worst.stops75, stops145:worst.stops145, cursor};
}

export async function createRegressionCase(sources, archive, sweep, witness, nominal) {
  // Own the inputs across the asynchronous replay and any later changes in the acquisition panel.
  const body = structuredClone({schema:REGRESSION_CASE_SCHEMA, nominal, sweep, witness});
  const result = await replay(sources, archive, body.sweep, body.witness, body.nominal);
  body.finding = findingFrom(result, body.nominal.limit);
  return {...body, crc32:evidenceChecksum(body)};
}

function sameCursor(actual, expected) {
  if (expected === null) return actual === null;
  return sameKeys(actual, expected) && Object.keys(expected).every(key => actual[key] === expected[key]);
}

export async function verifyRegressionCase(sources, archive, file) {
  requireEvidence(sameKeys(file, caseFields) && file.schema === REGRESSION_CASE_SCHEMA,
    "Choose an ECG Replay Lab regression case.");
  const {crc32, ...body} = structuredClone(file);
  requireEvidence(crc32 === evidenceChecksum(body), "The regression case checksum differs from its contents.");
  const checked = await replay(sources, archive, body.sweep, body.witness, body.nominal);
  const expected = findingFrom(checked, body.nominal.limit);
  requireEvidence(sameKeys(body.finding, expected) && Object.keys(expected).every(key =>
    key === "cursor" ? sameCursor(body.finding.cursor, expected.cursor) : body.finding[key] === expected[key]),
    "The saved finding or source sample differs from the verified QNX replay.");
  return checked;
}
