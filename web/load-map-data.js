import {checkCirculationStudy, recordedStudy} from "./circulation-data.js";
import {requireEvidence} from "./native-pair.js";
import {compareStudioPair} from "./studio-pair-data.js";
import {DEFAULT_BREAKPOINT_RULE, scanBreakpoints} from "./studio-breakpoint-data.js";

const steps = [75, 145];

// Preparing the original recordings is independent of the rule and is shared by
// the host map and the checker for each individual native worker response.
export function prepareLoadMap(archives) {
  const sources = {};
  for (const load of steps) {
    const study = checkCirculationStudy(recordedStudy(archives, load), archives);
    sources[load] = {study, pair:compareStudioPair(study)};
  }
  return sources;
}

export function computeLoadMap(sources, rule = DEFAULT_BREAKPOINT_RULE) {
  const loads = {};
  for (const load of steps) {
    const source = sources[load];
    requireEvidence(source.study.heart.step_pct === load, "The pressure pair belongs to a different load protocol.");
    loads[load] = {...source, scan:scanBreakpoints(source.pair, rule)};
  }
  const stepMs = loads[75].pair.receipts.low.cerebral_step_ms;
  const periodMs = loads[75].study.heart.period_ms;
  requireEvidence(stepMs === 4 && stepMs === loads[145].pair.receipts.low.cerebral_step_ms &&
    periodMs === 840 && periodMs === loads[145].study.heart.period_ms,
    "Both load recordings must use the same 4 ms sample grid and 840 ms beat.");

  // Each bit covers the whole closed interval of a confirmed window, including
  // the samples which accrued its hold. Adjacent beat endpoints remain distinct.
  const occupancy = loads[75].pair.beats.map(beat => new Uint8Array(beat.samples.length));
  for (const [index, load] of steps.entries()) {
    for (const hit of loads[load].scan.hits) {
      const row = occupancy[hit.beat - 1];
      for (let i = hit.startMs / stepMs; i <= hit.endMs / stepMs; i++) row[i] |= 1 << index;
    }
  }

  const counts = [0, 0, 0, 0];
  let firstDifference = null;
  const beats = loads[75].pair.beats.map((a, i) => {
    const b = loads[145].pair.beats[i];
    requireEvidence(a.phase === b.phase, "The two protocols have different phases at beat " + a.beat + ".");
    const spans = [], beatCounts = [0, 0, 0, 0];
    const samples = a.samples.map((row, j) => {
      const mask = occupancy[i][j], timeMs = row.timeMs;
      const sample = {beat:a.beat, timeMs, mask, delta75:row.deltaMmhg, delta145:b.samples[j].deltaMmhg};
      counts[mask]++;
      beatCounts[mask]++;
      if (firstDifference === null && (mask === 1 || mask === 2)) firstDifference = sample;
      const last = spans.at(-1);
      if (last && last.mask === mask) last.endMs = timeMs;
      else spans.push({startMs:timeMs, endMs:timeMs, mask});
      return sample;
    });
    return {beat:a.beat, phase:a.phase, resistance75:a.resistancePct, resistance145:b.resistancePct,
      spans, counts:beatCounts, samples};
  });
  return {rule:loads[75].scan.rule, stepMs, periodMs, loads, beats, counts,
    sampleCount:counts.reduce((sum, n) => sum + n, 0), firstDifference};
}

export function loadMapCsv(map) {
  const rows = ["beat,beat_ms,resistance_75_pct,resistance_145_pct,delta_75_mmhg,delta_145_mmhg,in_window_75,in_window_145,direction,threshold_mmhg,hold_ms"];
  const {direction, thresholdMmhg, holdMs} = map.rule;
  for (const beat of map.beats) {
    for (const sample of beat.samples) {
      rows.push([beat.beat, sample.timeMs, beat.resistance75, beat.resistance145,
        sample.delta75.toFixed(8), sample.delta145.toFixed(8), sample.mask & 1, (sample.mask >> 1) & 1,
        direction, thresholdMmhg, holdMs].join(","));
    }
  }
  return rows.join("\n") + "\n";
}
