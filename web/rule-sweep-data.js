import {assertDistinct, requireEvidence, sameKeys} from "./native-pair.js";
import {scanBreakpoints} from "./studio-breakpoint-data.js";
import {verifyNativeBreakpoint} from "./studio-native-breakpoint.js";
import {computeLoadMap} from "./load-map-data.js";

export const SWEEP_SCHEMA = "ecg-rule-sweep/v1";
export const SWEEP_THRESHOLDS = Object.freeze([2,3,4,5,6,7,8,9,10]);
export const SWEEP_HOLDS = Object.freeze([0,4,8,12,16,20,24,32,40,60,80]);
const loads = [75,145];

// Each zero-hold window is a whole uninterrupted run within its original beat.
// Its onset, final sample and absolute peak are independent of the hold.
function heldWindows(zeroHits, pair, holdMs) {
  const step = pair.receipts.low.cerebral_step_ms;
  const elapsedMs = Math.ceil(holdMs / step) * step;
  const held = [];
  for (const hit of zeroHits) {
    const triggerMs = hit.startMs + elapsedMs;
    if (triggerMs > hit.endMs) continue;
    const sample = pair.beats[hit.beat - 1].samples[triggerMs / step];
    held.push({...hit, triggerMs, triggerDeltaMmhg:sample.deltaMmhg});
  }
  return held;
}

export function compareHeldWindows(load, pair, zeroProof, rule, expected) {
  const actual = heldWindows(zeroProof.hits, pair, rule.holdMs);
  const context = load + "% at " + rule.thresholdMmhg + " mmHg / " + rule.holdMs + " ms";
  requireEvidence(actual.length === expected.length, context + " has a different stop count.");
  for (const [i, hit] of expected.entries()) {
    const key = Object.keys(hit).find(field => hit[field] !== actual[i][field]);
    requireEvidence(key === undefined, context + ", stop " + (i+1) + " differs at " + key + ".");
  }
}

function gridFrom(sources, direction, proofs) {
  const cells = [];
  let sampleCount;
  for (const [row, thresholdMmhg] of SWEEP_THRESHOLDS.entries()) {
    for (const holdMs of SWEEP_HOLDS) {
      const rule = {direction, thresholdMmhg, holdMs};
      const map = computeLoadMap(sources, rule);
      if (proofs) {
        for (const [i, load] of loads.entries()) {
          const source = map.loads[load];
          compareHeldWindows(load, source.pair, proofs[2*row+i], rule, source.scan.hits);
        }
      }
      sampleCount = map.sampleCount;
      const first = map.firstDifference;
      cells.push({...rule, stops75:map.loads[75].scan.hits.length, stops145:map.loads[145].scan.hits.length,
        counts:map.counts, unequal:map.counts[1] + map.counts[2],
        firstDifference:first ? {beat:first.beat, timeMs:first.timeMs, mask:first.mask} : null});
    }
  }
  return {direction, thresholds:SWEEP_THRESHOLDS, holds:SWEEP_HOLDS, cells, sampleCount, proofCount:proofs?.length ?? 0};
}

export function computeRuleSweep(sources, direction = "absolute") {
  return gridFrom(sources, direction);
}

export async function verifyRuleSweep(sources, file, archive) {
  requireEvidence(sameKeys(file, {schema:0,direction:0,proofs:0}) && file.schema === SWEEP_SCHEMA &&
    ["absolute","above","below"].includes(file.direction), "Choose an ECG Replay Lab rule-sweep proof.");
  requireEvidence(Array.isArray(file.proofs) && file.proofs.length === SWEEP_THRESHOLDS.length * loads.length,
    "A complete sweep requires all 18 original guest replies.");

  const receipts = [];
  for (const [index, proof] of file.proofs.entries()) {
    const load = loads[index % loads.length];
    const thresholdMmhg = SWEEP_THRESHOLDS[Math.floor(index / loads.length)];
    const rule = {direction:file.direction, thresholdMmhg, holdMs:0};
    const pair = sources[load].pair;
    try {
      requireEvidence(proof?.mode === "live", "The sweep requires a fresh acquisition for each zero-hold scan.");
      const check = await verifyNativeBreakpoint(pair,load,scanBreakpoints(pair,rule),proof,archive);
      requireEvidence(check.matched, "The host and guest zero-hold scans differ. " + check.firstMismatch);
      for (const prior of receipts) assertDistinct(proof.receipt, prior);
      const previous = receipts.at(-1);
      requireEvidence(!previous || BigInt(previous.reply_ns) <= BigInt(proof.receipt.send_ns),
        "The next scan started before the previous guest reply.");
      receipts.push(proof.receipt);
    } catch (error) {
      throw Error("Scan " + (index+1) + " (" + load + "%, " + thresholdMmhg + " mmHg) failed. " + error.message);
    }
  }
  const grid=gridFrom(sources,file.direction,file.proofs);
  grid.transcriptHashes=file.proofs.map(proof=>proof.stdout_sha256);
  return grid;
}

export function ruleSweepCsv(grid) {
  const rows = ["direction,threshold_mmhg,hold_ms,stops_75,stops_145,neither,only_75,only_145,both,unequal,first_beat,first_beat_ms,first_mask"];
  for (const cell of grid.cells) {
    const first = cell.firstDifference;
    rows.push([cell.direction,cell.thresholdMmhg,cell.holdMs,cell.stops75,cell.stops145,...cell.counts,cell.unequal,
      first?.beat ?? "",first?.timeMs ?? "",first?.mask ?? ""].join(","));
  }
  return rows.join("\n") + "\n";
}
