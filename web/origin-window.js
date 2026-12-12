// Each candidate mutes the same [start, end) entry interval in both presets.
// The full cerebral inventory always includes both lungs, even for a single-side mute.
const presets = ["symmetric", "obstructed"];
const unitsPerU = 100_000_000;
const maxMarginSamples = 25;

function amountTicks(amount) {
  // Native inventories are published per preset at eight decimal places.
  // Quantize each predicted nonnegative pool independently, half ticks upward,
  // then subtract integers. Never round individual sources or the signed effect.
  return Math.round(Math.max(0, amount) * unitsPerU);
}

function windowResult(start, end, activeTicks, otherTicks) {
  return {
    start, end,
    gap: (activeTicks - otherTicks) / unitsPerU,
    activeU: activeTicks / unitsPerU,
    otherU: otherTicks / unitsPerU
  };
}

export function createWindowSearch(origins) {
  const {sourceCount, observationCount} = origins;
  const stride = sourceCount + 1;
  const candidateCount = sourceCount * (sourceCount + 1) / 2;
  const full = {};
  for (const preset of presets) {
    full[preset] = Float64Array.from({length: observationCount}, (_, tick) => origins.total(preset, "both", tick));
  }
  const prefixBySide = new Map();
  let lastCurves;

  function prefixes(side) {
    if (!["both", "left", "right"].includes(side)) throw new RangeError("Unknown source side.");
    if (prefixBySide.has(side)) return prefixBySide.get(side);
    const pair = {};
    for (const preset of presets) {
      const prefix = new Float64Array(observationCount * stride);
      for (let source = 0; source < sourceCount; source++) {
        for (let tick = 0; tick < observationCount; tick++) {
          const i = tick * stride + source;
          prefix[i + 1] = prefix[i] + origins.cell(preset, side, source, tick);
        }
      }
      pair[preset] = prefix;
    }
    prefixBySide.set(side, pair);
    return pair;
  }

  function postTicks(fullAmount, prefix, startIndex, endIndex) {
    return amountTicks(fullAmount - (prefix[endIndex] - prefix[startIndex]));
  }

  function searchInputs(preset, side, observation, budgetU) {
    if (!presets.includes(preset)) throw new RangeError("Unknown airway preset.");
    if (!Number.isInteger(observation) || observation < 0 || observation >= observationCount) {
      throw new RangeError("Observation outside the native sample grid.");
    }
    const budgetTicks = Math.round(budgetU * unitsPerU);
    if (!Number.isFinite(budgetU) || budgetU < 0 || !Number.isSafeInteger(budgetTicks)) {
      throw new RangeError("Budget must be a finite, nonnegative tracer amount in range.");
    }
    const other = preset === "symmetric" ? "obstructed" : "symmetric";
    const prefix = prefixes(side);
    return {budgetTicks, activePrefix: prefix[preset], otherPrefix: prefix[other],
      activeFull: full[preset], otherFull: full[other]};
  }

  function find(preset, side, observation, budgetU, marginSamples = 0) {
    if (!Number.isInteger(marginSamples) || marginSamples < 0 || marginSamples > maxMarginSamples) {
      throw new RangeError("Choose a readout margin of zero to 25 samples.");
    }
    const {budgetTicks, activePrefix, otherPrefix, activeFull, otherFull} = searchInputs(preset, side, observation, budgetU);
    const bandStart = observation - marginSamples, bandEnd = observation + marginSamples;
    const settings = {budgetU: budgetTicks / unitsPerU, marginSamples, bandStart, bandEnd};
    if (bandStart < 0 || bandEnd >= observationCount) {
      const closest = windowResult(0, 0, amountTicks(activeFull[observation]), amountTicks(otherFull[observation]));
      return {...settings, status: "outside-recording", baselineGap: closest.gap, baselineWorstGap: null,
        baselineWorstIndex: null, closest: {...closest, worstGap: null, worstIndex: null}, winner: null,
        bestShorter: null, passingCount: 0, candidateCount: 0, shorterCount: 0};
    }

    function measure(start, end) {
      let distance = -1, worstGapTicks = 0, worstIndex = bandStart;
      let targetActive, targetOther;
      for (let i = bandStart; i <= bandEnd; i++) {
        const offset = i * stride;
        const a = postTicks(activeFull[i], activePrefix, offset + start, offset + end);
        const b = postTicks(otherFull[i], otherPrefix, offset + start, offset + end);
        const gap = a - b;
        if (Math.abs(gap) > distance) {
          distance = Math.abs(gap);
          worstGapTicks = gap;
          worstIndex = i;
        }
        if (i === observation) { targetActive = a; targetOther = b; }
      }
      return {start, end, distance, worstGapTicks, worstIndex, targetActive, targetOther};
    }

    function resultOf(score) {
      if (!score) return null;
      const window = windowResult(score.start, score.end, score.targetActive, score.targetOther);
      if (marginSamples > 0) {
        window.worstGap = score.worstGapTicks / unitsPerU;
        window.worstIndex = score.worstIndex;
      }
      return window;
    }

    const empty = measure(0, 0);
    let closest = empty, winner = empty.distance <= budgetTicks ? empty : null;
    let bestShorter = null, shorterCount = 0, passingCount = 0, tested = 1;

    // Ascending width establishes minimality. Equal widths prefer the lowest
    // maximum absolute gap across the whole band, then the earliest entry.
    for (let width = 1; width <= sourceCount; width++) {
      let widthBest = null;
      for (let start = 0; start <= sourceCount - width; start++) {
        const candidate = measure(start, start + width);
        if (candidate.distance <= budgetTicks) passingCount++;
        if (!widthBest || candidate.distance < widthBest.distance) widthBest = candidate;
      }
      if (!winner && widthBest.distance <= budgetTicks) {
        winner = widthBest;
        bestShorter = closest;
        shorterCount = tested;
      }
      if (widthBest.distance < closest.distance) closest = widthBest;
      tested += sourceCount - width + 1;
    }
    const status = winner === empty ? "already-passes" : winner ? "found" : "no-solution";
    return {...settings, status, baselineGap: (empty.targetActive - empty.targetOther) / unitsPerU,
      baselineWorstGap: empty.worstGapTicks / unitsPerU, baselineWorstIndex: empty.worstIndex,
      passingCount, candidateCount, winner: resultOf(winner), bestShorter: resultOf(bestShorter),
      shorterCount, closest: resultOf(closest)};
  }

  function frontier(preset, side, observation, budgetU) {
    const {budgetTicks, activePrefix, otherPrefix, activeFull, otherFull} = searchInputs(preset, side, observation, budgetU);
    const peakTicks = new Float64Array(candidateCount + 1);
    const peakIndices = new Float64Array(candidateCount + 1);
    const rows = [], transitions = [];
    let previous = null;

    function gapAt(start, end, tick) {
      const offset = tick * stride;
      return postTicks(activeFull[tick], activePrefix, offset + start, offset + end)
        - postTicks(otherFull[tick], otherPrefix, offset + start, offset + end);
    }

    for (let marginSamples = 0; marginSamples <= maxMarginSamples; marginSamples++) {
      const first = observation - marginSamples, last = observation + marginSamples;
      if (first < 0 || last >= observationCount) {
        rows.push({marginSamples, status: "outside-recording", winner: null, passingCount: 0});
        continue;
      }

      let best = null, passingCount = 0, id = 0;
      // ID zero is the untouched baseline. Every subsequent ID represents one
      // nonempty interval in ascending width, then ascending start order.
      for (let width = 0; width <= sourceCount; width++) {
        const finalStart = width === 0 ? 0 : sourceCount - width;
        for (let start = 0; start <= finalStart; start++, id++) {
          const end = start + width;
          const left = gapAt(start, end, first);
          const right = first === last ? left : gapAt(start, end, last);
          // The earlier edge wins a magnitude tie. The later edge must strictly
          // exceed every prior magnitude to become the witness.
          if (marginSamples === 0 || Math.abs(left) >= Math.abs(peakTicks[id])) {
            peakTicks[id] = left;
            peakIndices[id] = first;
          }
          if (Math.abs(right) > Math.abs(peakTicks[id])) {
            peakTicks[id] = right;
            peakIndices[id] = last;
          }
          const distance = Math.abs(peakTicks[id]);
          if (distance > budgetTicks) continue;
          if (width > 0) passingCount++;
          if (!best || (width === best.width && distance < best.distance)) {
            best = {id, width, start, end, distance, left, right};
          }
        }
      }
      const winner = best ? {start: best.start, end: best.end, worstGap: peakTicks[best.id] / unitsPerU,
        worstIndex: peakIndices[best.id]} : null;
      const status = !best ? "no-solution" : best.width === 0 ? "already-passes" : "found";
      rows.push({marginSamples, status, winner, passingCount});
      if (previous && best && previous.id !== best.id) {
        // Widening the band cannot improve a candidate's score. If the former
        // winner loses, its maximum increased at one of these two new samples.
        const witnessIndex = peakIndices[previous.id], previousTicks = peakTicks[previous.id];
        const nextTicks = witnessIndex === first ? best.left : best.right;
        transitions.push({rowIndex: marginSamples, previous: {start: previous.start, end: previous.end},
          next: {start: best.start, end: best.end}, witnessIndex,
          previousGap: previousTicks / unitsPerU, nextGap: nextTicks / unitsPerU,
          kind: Math.abs(previousTicks) > budgetTicks ? "breach" : "tie-break"});
      }
      previous = best;
    }
    return {rows, transitions};
  }

  function curves(side, start, end) {
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > sourceCount) {
      throw new RangeError("Entry window outside the native sample grid.");
    }
    if (lastCurves && lastCurves.side === side && lastCurves.start === start && lastCurves.end === end) {
      return lastCurves.series;
    }
    const prefix = prefixes(side);
    const series = {};
    for (const preset of presets) {
      const fullSeries = new Float64Array(observationCount);
      const post = new Float64Array(observationCount);
      const removed = new Float64Array(observationCount);
      for (let tick = 0; tick < observationCount; tick++) {
        const offset = tick * stride;
        const fullTicks = amountTicks(full[preset][tick]);
        const after = postTicks(full[preset][tick], prefix[preset], offset + start, offset + end);
        fullSeries[tick] = fullTicks / unitsPerU;
        post[tick] = after / unitsPerU;
        removed[tick] = (fullTicks - after) / unitsPerU;
      }
      series[preset] = {full: fullSeries, removed, post};
    }
    lastCurves = {side, start, end, series};
    return series;
  }

  return {find, curves, frontier};
}

// A fixed omission is assessed on recorded sample times. Consecutive indices
// describe inclusive observations, with no extrapolation past either endpoint.
export function analyzeTimingMargin(activeTicks, referenceTicks, budgetTicks, target, sampleMs = 20) {
  const sampleCount = activeTicks?.length;
  if (!Number.isSafeInteger(sampleCount) || sampleCount < 1 || referenceTicks?.length !== sampleCount) {
    throw new RangeError("Expected two nonempty tracer timelines of the same length.");
  }
  if (!Number.isSafeInteger(sampleMs) || sampleMs <= 0 || !Number.isSafeInteger((sampleCount - 1) * sampleMs)) {
    throw new RangeError("Sample times must fit a positive integer millisecond grid.");
  }
  if (!Number.isSafeInteger(budgetTicks) || budgetTicks < 0 || !Number.isInteger(target) || target < 0 || target >= sampleCount) {
    throw new RangeError("Choose a nonnegative integer budget and a target on the sample grid.");
  }

  const selected = new Float64Array(sampleCount), referenceSeries = new Float64Array(sampleCount);
  const gapTicks = new Float64Array(sampleCount);
  const ranges = [];
  let passingCount = 0, before = null, after = null, run;
  for (let i = 0; i < sampleCount; i++) {
    const active = activeTicks[i], reference = referenceTicks[i];
    if (!Number.isSafeInteger(active) || active < 0 || !Number.isSafeInteger(reference) || reference < 0) {
      throw new RangeError("Tracer inventories must be nonnegative integer ticks.");
    }
    selected[i] = active;
    referenceSeries[i] = reference;
    gapTicks[i] = active - reference;
    const pass = Math.abs(gapTicks[i]) <= budgetTicks;
    if (pass) passingCount++;
    else if (i < target) before = i;
    else if (i > target && after === null) after = i;

    let range = ranges[ranges.length - 1];
    if (!range || range.pass !== pass) {
      range = {start: i, end: i, pass};
      ranges.push(range);
    } else {
      range.end = i;
    }
    if (i === target) run = range;
  }
  return {ranges, target, pass: run.pass, run, before, after, passingCount, sampleCount, sampleMs, gapTicks, budgetTicks,
    activeTicks: selected, referenceTicks: referenceSeries};
}

// Insert the decimal point in integer tick text to preserve every published digit.
export function decimalU(ticks) {
  const digits = String(Math.abs(ticks)).padStart(9, "0");
  return (ticks < 0 ? "-" : "") + digits.slice(0, -8) + "." + digits.slice(-8);
}

export function frontierCsv(profile, {sampleMs, target, preset, side, budgetTicks}, nativeAt = () => null) {
  if (!presets.includes(preset) || !["left", "right", "both"].includes(side) ||
      !Number.isSafeInteger(sampleMs) || sampleMs <= 0 || !Number.isSafeInteger(target) || target < 0 ||
      !Number.isSafeInteger(target * sampleMs) || !Number.isSafeInteger(budgetTicks) || budgetTicks < 0) {
    throw new RangeError("Invalid timing sweep selection.");
  }
  const changes = new Map(profile.transitions.map(change => [change.rowIndex, change]));
  const header = "margin_ms,target_ms,side,selected_preset,budget_u,status,input_start_ms,input_end_ms,worst_ms,worst_gap_u,passing_count,previous_start_ms,previous_end_ms,witness_ms,previous_gap_u,new_gap_u,qnx_previous_gap_u,qnx_new_gap_u,change";
  const lines = [header];
  function gapText(value) {
    if (value == null) return "";
    const ticks = Math.round(value * unitsPerU);
    if (!Number.isFinite(value) || !Number.isSafeInteger(ticks)) throw new RangeError("Invalid cerebral gap.");
    return decimalU(ticks);
  }
  for (const {marginSamples, status, winner, passingCount} of profile.rows) {
    const row = [marginSamples * sampleMs, target * sampleMs, side, preset, decimalU(budgetTicks), status];
    if (winner) row.push(winner.start * sampleMs, winner.end * sampleMs, winner.worstIndex * sampleMs, gapText(winner.worstGap));
    else row.push("", "", "", "");
    row.push(status === "outside-recording" ? "" : passingCount);
    const change = changes.get(marginSamples);
    if (change) {
      const {previous, next, witnessIndex} = change;
      row.push(previous.start * sampleMs, previous.end * sampleMs, witnessIndex * sampleMs,
        gapText(change.previousGap), gapText(change.nextGap), gapText(nativeAt(previous, witnessIndex)),
        gapText(nativeAt(next, witnessIndex)), change.kind);
    } else {
      row.push("", "", "", "", "", "", "", "");
    }
    lines.push(row.join(","));
  }
  return lines.join("\n") + "\n";
}

export function timingSampleCsv(timing, {startMs, endMs, side, preset, marginMs = 0}) {
  const {sampleCount, sampleMs, activeTicks, referenceTicks, gapTicks, budgetTicks, target, source} = timing;
  if (!["qnx", "host"].includes(source) || !presets.includes(preset) || !["left", "right", "both"].includes(side)) {
    throw new RangeError("Unknown timing source or airway selection.");
  }
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < 0 || endMs < startMs ||
      startMs % sampleMs !== 0 || endMs % sampleMs !== 0) {
    throw new RangeError("Choose an input interval on the sample grid.");
  }
  if (!Number.isSafeInteger(marginMs) || marginMs < 0 || marginMs > 500 || marginMs % sampleMs !== 0) {
    throw new RangeError("Choose a readout margin of 0 to 500 ms on the sample grid.");
  }
  const margin = marginMs / sampleMs;
  const first = target - margin, last = target + margin;
  if (first < 0 || last >= sampleCount) throw new RangeError("The requested band extends outside the recording.");
  let worst = first;
  for (let i = first + 1; i <= last; i++) {
    if (Math.abs(gapTicks[i]) > Math.abs(gapTicks[worst])) worst = i;
  }

  const header = "readout_ms,target_ms,input_start_ms,input_end_ms,side,selected_preset,source,budget_u,selected_u,reference_u,signed_gap_u,within_budget";
  const rows = [margin ? header + ",margin_ms,in_required_band,worst_in_band" : header];
  const context = [target * sampleMs, startMs, endMs, side, preset, source, decimalU(budgetTicks)].join(",");
  for (let i = 0; i < sampleCount; i++) {
    const pass = Math.abs(gapTicks[i]) <= budgetTicks;
    const row = [i * sampleMs, context, decimalU(activeTicks[i]), decimalU(referenceTicks[i]),
      decimalU(gapTicks[i]), Number(pass)];
    if (margin) row.push(marginMs, Number(i >= first && i <= last), Number(i === worst));
    rows.push(row.join(","));
  }
  return rows.join("\n") + "\n";
}

