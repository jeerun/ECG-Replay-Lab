import {requireEvidence, sameKeys} from "./native-pair.js";

export const DEFAULT_BREAKPOINT_RULE = Object.freeze({direction:"absolute", thresholdMmhg:6, holdMs:20});
const periodMs = 840;

export function validateBreakpointRule(rule) {
  requireEvidence(sameKeys(rule, DEFAULT_BREAKPOINT_RULE) &&
    ["absolute","above","below"].includes(rule.direction), "Choose a valid pressure breakpoint direction.");
  requireEvidence(Number.isFinite(rule.thresholdMmhg) && rule.thresholdMmhg > 0 && rule.thresholdMmhg <= 300,
    "Choose a pressure threshold greater than 0 and at most 300 mmHg.");
  requireEvidence(Number.isInteger(rule.holdMs) && rule.holdMs >= 0 && rule.holdMs <= periodMs,
    "Choose a whole-number hold between 0 and 840 ms.");
  return {direction:rule.direction, thresholdMmhg:rule.thresholdMmhg, holdMs:rule.holdMs || 0};
}

const magnitude = {
  absolute:Math.abs,
  above:value => value,
  below:value => -value
};

// The upstream comparison has verified the source and paired inlet. Validate the
// sampled clock and difference used by the trigger before reporting any hits.
export function scanBreakpoints(pair, rawRule) {
  const rule = validateBreakpointRule(rawRule);
  const stepMs = pair?.receipts?.low?.cerebral_step_ms;
  requireEvidence(Number.isInteger(stepMs) && stepMs > 0 && periodMs % stepMs === 0 &&
    stepMs === pair?.receipts?.high?.cerebral_step_ms && Array.isArray(pair.beats) && pair.beats.length === 13,
    "Pressure breakpoints require both matched native clocks and all 13 beats.");
  const hits = [], holdSteps = Math.ceil(rule.holdMs / stepMs);
  const qualifies = row => magnitude[rule.direction](row.deltaMmhg) >= rule.thresholdMmhg;
  for (const [beatIndex,entry] of pair.beats.entries()) {
    const beat = beatIndex+1, samples = entry?.samples;
    requireEvidence(entry?.beat === beat && Array.isArray(samples) && samples.length === 1+periodMs/stepMs,
      "The native breakpoint sample grid is incomplete at beat "+beat+".");
    for (const [index,row] of samples.entries()) {
      requireEvidence(row?.beat === beat && row.index === index && row.timeMs === index*stepMs &&
        Number.isFinite(row.deltaMmhg), "Invalid native sample for the pressure breakpoint at beat "+beat+".");
    }

    // Each closed beat has its own endpoint. A hold never accrues the shared
    // wall-clock boundary twice, or carries its elapsed time into the next beat.
    let start = 0;
    while (start < samples.length) {
      if (!qualifies(samples[start])) {start++;continue;}
      let end = start, peak = samples[start];
      while (end+1 < samples.length && qualifies(samples[end+1])) {
        const row = samples[++end];
        if (Math.abs(row.deltaMmhg) > Math.abs(peak.deltaMmhg)) peak = row;
      }
      const trigger = start+holdSteps;
      if (trigger <= end) hits.push({beat, startMs:samples[start].timeMs, triggerMs:samples[trigger].timeMs,
        endMs:samples[end].timeMs, peakMs:peak.timeMs, peakDeltaMmhg:peak.deltaMmhg,
        triggerDeltaMmhg:samples[trigger].deltaMmhg});
      start = end+1;
    }
  }
  return {rule,hits};
}

