import {requireEvidence,assertDistinct} from "./native-pair.js";
import {openLoadMapEvidence} from "./load-map-evidence.js";
import {SWEEP_THRESHOLDS,SWEEP_HOLDS,verifyRuleSweep,compareHeldWindows} from "./rule-sweep-data.js";

// A witness can come from a different session. It must be a separate pair of
// transactions, including when the selected cell itself has zero hold.
export async function verifySweepWitness(sources,sweepFile,verifiedGrid,pairFile,archive) {
  const rule=pairFile?.rule;
  requireEvidence(rule && rule.direction===sweepFile?.direction && rule.direction===verifiedGrid?.direction,
    "The witness direction differs from the selected sweep.");
  const row=SWEEP_THRESHOLDS.indexOf(rule.thresholdMmhg);
  const column=SWEEP_HOLDS.indexOf(rule.holdMs);
  requireEvidence(row>=0 && column>=0,"The witness rule is outside the sampled sweep grid.");

  // Reopening a witness also validates the supplied sweep file. A different
  // experiment can have the same displayed counts and different receipts.
  const checked=await verifyRuleSweep(sources,sweepFile,archive);
  const index=row*SWEEP_HOLDS.length+column;
  const checkedCell=checked.cells[index],cell=verifiedGrid.cells?.[index];
  requireEvidence(Array.isArray(verifiedGrid.transcriptHashes) && verifiedGrid.transcriptHashes.length===checked.proofCount &&
    checked.transcriptHashes.every((digest,i)=>digest===verifiedGrid.transcriptHashes[i]),
    "The displayed sweep comes from different guest transcripts.");
  requireEvidence(cell && verifiedGrid.proofCount===checked.proofCount &&
    cell.direction===rule.direction && cell.thresholdMmhg===rule.thresholdMmhg && cell.holdMs===rule.holdMs,
    "The displayed grid does not identify this verified rule.");
  const {map,proofs}=await openLoadMapEvidence(sources,pairFile,archive);
  for (const [i,load] of [75,145].entries()) {
    const proof=proofs[i];
    for (const basis of sweepFile.proofs) assertDistinct(proof.receipt,basis.receipt);
    compareHeldWindows(load,map.loads[load].pair,sweepFile.proofs[2*row+i],rule,proof.hits);
  }
  for (const selected of [checkedCell,cell]) {
    requireEvidence(selected.stops75===proofs[0].hits.length && selected.stops145===proofs[1].hits.length &&
      Array.isArray(selected.counts) && selected.counts.length===4 && map.counts.every((count,i)=>selected.counts[i]===count) &&
      selected.unequal===map.counts[1]+map.counts[2],"The witness occupancy or stop count differs from the sweep cell.");
    const first=map.firstDifference, previous=selected.firstDifference;
    requireEvidence(first ? previous?.beat===first.beat && previous.timeMs===first.timeMs && previous.mask===first.mask :
      previous===null,"The first unequal occupancy sample differs from the sweep cell.");
  }
  return {cell,proofs,map};
}
