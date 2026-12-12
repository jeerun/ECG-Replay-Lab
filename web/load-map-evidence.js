import {assertDistinct, requireEvidence, sameKeys} from "./native-pair.js";
import {verifyNativeBreakpoint} from "./studio-native-breakpoint.js";
import {computeLoadMap, loadMapCsv} from "./load-map-data.js";

export const loadMapEvidenceSchema = "ecg-load-map-proof/v1";

async function csvDigest(map) {
  const bytes = new TextEncoder().encode(loadMapCsv(map));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2,"0")).join("");
}

export async function createLoadMapEvidence(map, proofs, archive) {
  requireEvidence(Array.isArray(proofs) && proofs.length === 2 && proofs[0] && proofs[1],
    "A paired proof needs both QNX replies in 75%, 145% order.");
  const [first, second] = proofs;
  requireEvidence(first.mode === second.mode, "The two QNX replies must share the same acquisition mode.");
  for (const [index, load] of [75,145].entries()) {
    const source = map.loads[load];
    try {
      const check = await verifyNativeBreakpoint(source.pair, load, source.scan, proofs[index], archive);
      requireEvidence(check.matched, "QNX and the host differ. " + check.firstMismatch);
    } catch (error) {
      throw Error(load + "% scanner check failed. " + error.message);
    }
  }
  assertDistinct(first.receipt, second.receipt);
  if (first.mode === "live") {
    requireEvidence(BigInt(first.receipt.reply_ns) <= BigInt(second.receipt.send_ns),
      "The live 75% request must finish before the 145% request starts.");
  }
  return {schema:loadMapEvidenceSchema, mode:first.mode, rule:{...map.rule}, sample_count:map.sampleCount,
    counts:[...map.counts], csv_sha256:await csvDigest(map), proofs};
}

export async function openLoadMapEvidence(sources, file, archive) {
  const fields = {schema:0, mode:0, rule:0, sample_count:0, counts:0, csv_sha256:0, proofs:0};
  requireEvidence(sameKeys(file, fields) && file.schema === loadMapEvidenceSchema,
    "Choose a paired ECG Replay Lab load-map proof.");
  const map = computeLoadMap(sources, file.rule);
  const checked = await createLoadMapEvidence(map, file.proofs, archive);
  requireEvidence(file.mode === checked.mode, "The saved acquisition mode differs from its two receipts.");
  requireEvidence(file.sample_count === checked.sample_count && Array.isArray(file.counts) && file.counts.length === 4 &&
    checked.counts.every((n,i) => n === file.counts[i]), "The saved occupancy counts differ from the native replay.");
  requireEvidence(file.csv_sha256 === checked.csv_sha256, "The saved CSV SHA-256 differs from the reconstructed sample grid.");
  return {map, proofs:checked.proofs};
}
