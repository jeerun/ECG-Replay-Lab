import {requireEvidence, sameKeys} from "./native-pair.js";
import {compareStudioPair} from "./studio-pair-data.js";
import {evidenceChecksum, openPairPoint, savePairPoint} from "./studio-pair-point.js";
import {scanBreakpoints} from "./studio-breakpoint-data.js";

const schema = "ecg-studio-breakpoint-report/v1";
const reportKeys = {schema:null, point:null, rule:null, hits:null, crc32:null};

export function makeBreakpointReport(data, view, cursor, rule) {
  const point = savePairPoint(data, view, cursor);
  const result = scanBreakpoints(compareStudioPair(view.study), rule);
  const body = {schema, point, rule:result.rule, hits:result.hits};
  return {...body, crc32:evidenceChecksum(body)};
}

export function openBreakpointReport(data, value) {
  requireEvidence(sameKeys(value, reportKeys) && value.schema === schema && Array.isArray(value.hits),
    "Choose an ECG Replay Lab breakpoint report.");
  const point = openPairPoint(data, value.point);
  const result = scanBreakpoints(compareStudioPair(point.study), value.rule);
  requireEvidence(value.hits.length === result.hits.length,
    "The reported trigger count differs from the native replay.");
  for (const [i, expected] of result.hits.entries()) {
    const actual = value.hits[i];
    requireEvidence(sameKeys(actual, expected) && Object.keys(expected).every(key => actual[key] === expected[key]),
      "Trigger " + (i + 1) + " differs from the native replay.");
  }
  // Canonical CRC sorts object keys, preserves array order, and also covers a rule with zero hits.
  const body = {schema, point:value.point, rule:result.rule, hits:result.hits};
  requireEvidence(value.crc32 === evidenceChecksum(body), "The breakpoint report checksum differs from its contents.");
  return {point, result};
}
