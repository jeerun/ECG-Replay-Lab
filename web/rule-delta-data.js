import {requireEvidence} from "./native-pair.js";
import {scanBreakpoints} from "./studio-breakpoint-data.js";
import {computeLoadMap} from "./load-map-data.js";
import {compareHeldWindows} from "./rule-sweep-data.js";

const loads = [75,145];
const unequal = mask => mask === 1 || mask === 2;
const sameRule = (a,b) => a.direction === b.direction && a.thresholdMmhg === b.thresholdMmhg && a.holdMs === b.holdMs;

function basisForRule(file, checked, rule) {
  const row = checked.grid.thresholds.indexOf(rule.thresholdMmhg);
  requireEvidence(row >= 0, "The selected threshold is absent from the verified sweep.");
  return Object.fromEntries(loads.map((load,i) => {
    const index = 2*row+i, basis = file.sweep.proofs[index];
    requireEvidence(basis.step_pct === load && basis.stdout_sha256 === checked.grid.transcriptHashes[index] &&
      sameRule(basis.rule,{...rule,holdMs:0}), "The zero-hold receipt belongs to a different rule or case.");
    return [load,basis];
  }));
}

function buildTracks(map, bases, direct) {
  const tracks = {};
  for (const load of loads) {
    const basis = bases[load], side = map.loads[load];
    const hits = direct ? direct[load].hits : side.scan.hits;
    // Dropped runs do not appear in held hits. Compare their boundaries too.
    compareHeldWindows(load,side.pair,basis,basis.rule,scanBreakpoints(side.pair,basis.rule).hits);
    compareHeldWindows(load,side.pair,basis,map.rule,hits);
    // An original zero-hold interval survives even when the longer rule has no hit.
    // The trigger in a surviving interval comes from the held scan at the tested rule.
    const byBeat = map.beats.map(() => []);
    let heldIndex = 0;
    for (const {beat,startMs,endMs} of basis.hits) {
      const held = hits[heldIndex];
      const matches = held?.beat === beat && held.startMs === startMs;
      byBeat[beat-1].push({startMs,endMs,triggerMs:matches ? held.triggerMs : null});
      if (matches) heldIndex++;
    }
    tracks[load] = byBeat;
  }
  return tracks;
}

// Call after verifyRegressionCase. Both maps use the same original pressure
// pairs. Each state track also keeps short excursions that never produced a stop.
export function explainRuleDelta(file, checked) {
  const {map:after,proofs} = checked.witnessResult;
  const nominalRule = {direction:file.sweep.direction,thresholdMmhg:file.nominal.thresholdMmhg,holdMs:file.nominal.holdMs};
  requireEvidence(sameRule(nominalRule,checked.nominalCell) && sameRule(file.witness.rule,after.rule) &&
    sameRule(after.rule,checked.assessment.worst) &&
    proofs.every((p,i) => p.stdout_sha256 === file.witness.proofs[i].stdout_sha256),
    "The selected case and its verified rules or witness differ.");
  const before = computeLoadMap(after.loads,nominalRule);
  const receipts = {nominal:basisForRule(file,checked,nominalRule),worstBasis:basisForRule(file,checked,after.rule),
    worst:Object.fromEntries(proofs.map(p => [p.step_pct,p]))};
  const tracks = {nominal:buildTracks(before,receipts.nominal),worst:buildTracks(after,receipts.worstBasis,receipts.worst)};
  const spans = [];
  let added = 0, removed = 0, persisting = 0;
  const beats = after.beats.map((entry,i) => {
    const samples = entry.samples.map((sample,j) => {
      const beforeMask = before.beats[i].samples[j].mask, afterMask = sample.mask;
      const was = unequal(beforeMask), now = unequal(afterMask);
      if (was && now) persisting++;
      if (was !== now) {
        const kind = now ? "added" : "removed";
        if (now) added++; else removed++;
        const last = spans.at(-1);
        if (last?.beat === entry.beat && last.endMs + after.stepMs === sample.timeMs &&
            last.beforeMask === beforeMask && last.afterMask === afterMask) {
          last.endMs = sample.timeMs;
          last.count++;
        } else {
          spans.push({beat:entry.beat,startMs:sample.timeMs,endMs:sample.timeMs,beforeMask,afterMask,kind,count:1});
        }
      }
      return {beat:entry.beat,timeMs:sample.timeMs,delta75:sample.delta75,delta145:sample.delta145,beforeMask,afterMask};
    });
    return {beat:entry.beat,samples};
  });
  const nominalUnequal = persisting+removed, worstUnequal = persisting+added;
  requireEvidence(nominalUnequal === checked.nominalCell.unequal && worstUnequal === checked.assessment.worstUnequal &&
    before.sampleCount === after.sampleCount, "Changed samples do not reconcile to the two verified settings.");
  return {caseId:file.crc32,nominalRule,worstRule:after.rule,stepMs:after.stepMs,periodMs:after.periodMs,
    beatCount:beats.length,sampleCount:after.sampleCount,nominalUnequal,worstUnequal,added,removed,persisting,
    net:added-removed,spans,beats,tracks,receipts};
}

function stateAt(intervals,timeMs,holdMs,occupied) {
  const run = intervals.find(hit => hit.startMs <= timeMs && timeMs <= hit.endMs);
  requireEvidence(occupied === Boolean(run && run.triggerMs !== null),
    "The rule state disagrees with the verified occupancy mask.");
  if (!run) return {phase:"idle",outcome:"none",occupied:false,elapsedMs:0,missingMs:holdMs,startMs:null,triggerMs:null,endMs:null};
  const {startMs,endMs,triggerMs} = run, elapsedMs = timeMs-startMs;
  return {phase:triggerMs !== null && timeMs >= triggerMs ? "confirmed" : "pending",
    outcome:triggerMs === null ? "dropped" : "confirmed",occupied,elapsedMs,
    missingMs:Math.max(0,holdMs-elapsedMs),startMs,triggerMs,endMs};
}

export function inspectDeltaSample(result,beat,timeMs) {
  requireEvidence(Number.isInteger(beat) && beat >= 1 && beat <= result.beatCount &&
    Number.isInteger(timeMs) && timeMs >= 0 && timeMs <= result.periodMs && timeMs % result.stepMs === 0,
    "Choose an exact native beat and sample time for this case.");
  const sample = result.beats[beat-1].samples[timeMs/result.stepMs];
  function states(tracks,rule,mask) {
    return Object.fromEntries(loads.map((load,i) => [load,stateAt(tracks[load][beat-1],timeMs,rule.holdMs,Boolean(mask & (1<<i)))]));
  }
  return {...sample,nominal:states(result.tracks.nominal,result.nominalRule,sample.beforeMask),
    worst:states(result.tracks.worst,result.worstRule,sample.afterMask)};
}

export function ruleDeltaCsv(result) {
  const rows = ["case_crc32,direction,nominal_threshold_mmhg,nominal_hold_ms,worst_threshold_mmhg,worst_hold_ms,beat,start_ms,end_ms,before_mask,after_mask,kind,sample_count"];
  const {nominalRule,worstRule} = result;
  for (const s of result.spans) {
    rows.push([result.caseId,nominalRule.direction,nominalRule.thresholdMmhg,nominalRule.holdMs,
      worstRule.thresholdMmhg,worstRule.holdMs,s.beat,s.startMs,s.endMs,s.beforeMask,s.afterMask,s.kind,s.count].join(","));
  }
  return rows.join("\n")+"\n";
}
