import {decimalU} from "./origin-window.js";

function leaderOf(advantage) {
  if (advantage > 0) return "next";
  if (advantage < 0) return "previous";
  return "tie";
}

// Each input value is the signed difference of two retained QNX cerebral pools.
// Positive advantage means the next omission has a smaller absolute difference.
export function compareReplays(previousTicks, nextTicks, {target, marginSamples, sampleMs, budgetTicks}) {
  const length = previousTicks?.length;
  if (!Number.isSafeInteger(length) || length < 1 || nextTicks?.length !== length ||
      !Number.isSafeInteger(sampleMs) || sampleMs <= 0 || !Number.isSafeInteger((length-1)*sampleMs)) {
    throw new RangeError("Supply two equally long recordings on a valid millisecond grid.");
  }
  if (!Number.isSafeInteger(target) || target < 0 || target >= length ||
      !Number.isSafeInteger(marginSamples) || marginSamples < 0 ||
      marginSamples > target || marginSamples >= length-target ||
      !Number.isSafeInteger(budgetTicks) || budgetTicks < 0) {
    throw new RangeError("Choose a complete readout band and a nonnegative integer budget.");
  }

  const bandStart = target-marginSamples, bandEnd = target+marginSamples;
  const previous = new Float64Array(length), next = new Float64Array(length);
  const advantageTicks = new Float64Array(length);
  const counts = {previous:0, next:0, tie:0}, bandCounts = {previous:0, next:0, tie:0};
  const runs = [], switches = [];
  let lastStrict, lastStrictIndex, gainIndex = null, lossIndex = null;
  for (let i = 0; i < length; i++) {
    const a = previousTicks[i], b = nextTicks[i];
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) {
      throw new RangeError("Use signed cerebral gaps in integer ticks.");
    }
    previous[i] = a; next[i] = b;
    const advantage = Math.abs(a)-Math.abs(b);
    advantageTicks[i] = advantage;
    const leader = leaderOf(advantage);
    counts[leader]++;
    if (i >= bandStart && i <= bandEnd) {
      bandCounts[leader]++;
      if (advantage > 0 && (gainIndex === null || advantage > advantageTicks[gainIndex])) gainIndex = i;
      if (advantage < 0 && (lossIndex === null || advantage < advantageTicks[lossIndex])) lossIndex = i;
    }
    const run = runs[runs.length-1];
    if (run?.leader === leader) run.end = i;
    else runs.push({start:i, end:i, leader});

    // Equal samples form their own runs. Bridge them only when strict leaders
    // on either side differ. No sub-sample crossover time is inferred.
    if (leader !== "tie") {
      if (lastStrict && lastStrict !== leader) switches.push({before:lastStrictIndex, after:i, from:lastStrict, to:leader});
      lastStrict = leader;
      lastStrictIndex = i;
    }
  }
  return {previousTicks:previous, nextTicks:next, advantageTicks, runs, switches, counts, bandCounts,
    bandStart, bandEnd, gainIndex, lossIndex, target, sampleMs, budgetTicks};
}

export function comparisonCsv(comparison, meta) {
  const {previousTicks, nextTicks, advantageTicks, switches, target, bandStart, bandEnd, sampleMs, budgetTicks} = comparison;
  const {side, preset, previousStartMs, previousEndMs, nextStartMs, nextEndMs} = meta;
  const boundaries = [previousStartMs, previousEndMs, nextStartMs, nextEndMs];
  if (!["left","right","both"].includes(side) || !["obstructed","symmetric"].includes(preset) ||
      !boundaries.every(ms => Number.isSafeInteger(ms) && ms >= 0 && ms % sampleMs === 0) ||
      previousEndMs < previousStartMs || nextEndMs < nextStartMs) {
    throw new RangeError("Select an airway, a source side and input intervals on the sample grid.");
  }
  const rows = ["readout_ms,target_ms,margin_ms,side,selected_preset,previous_start_ms,previous_end_ms,next_start_ms,next_end_ms,budget_u,previous_gap_u,next_gap_u,advantage_u,leader,previous_pass,next_pass,in_required_band,reversal"];
  const context = [target*sampleMs, (target-bandStart)*sampleMs, side, preset, ...boundaries, decimalU(budgetTicks)].join(",");
  const changes = new Set(switches.map(s => s.after));
  for (let i = 0; i < previousTicks.length; i++) {
    const a = previousTicks[i], b = nextTicks[i], advantage = advantageTicks[i];
    rows.push([i*sampleMs, context, decimalU(a), decimalU(b), decimalU(advantage), leaderOf(advantage),
      Number(Math.abs(a) <= budgetTicks), Number(Math.abs(b) <= budgetTicks),
      Number(i >= bandStart && i <= bandEnd), Number(changes.has(i))].join(","));
  }
  return rows.join("\n")+"\n";
}
