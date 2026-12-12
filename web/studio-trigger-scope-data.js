// The scan and its comparison share the verified closed sample grid for each beat.
// Keep absolute beat times for seeking and relative times for overlaying the traces.
const radiusMs = 80;

export function nearestEvent(events, beat, timeMs) {
  let index = -1, minDistance = Infinity;
  for (const [i,event] of events.entries()) {
    const distance = Math.abs(timeMs-event.triggerMs);
    if (event.beat === beat && distance < minDistance) { index = i; minDistance = distance; }
  }
  return index;
}

export function makeTriggerScope(pair, scan) {
  const stepMs = pair.receipts.low.cerebral_step_ms;
  const radiusSamples = Math.floor(radiusMs / stepMs);
  let maxAbsMmhg = scan.rule.thresholdMmhg;
  const events = scan.hits.map(hit => {
    const rows = pair.beats[hit.beat - 1].samples;
    const trigger = hit.triggerMs / stepMs;
    const start = hit.startMs / stepMs;
    const end = hit.endMs / stepMs;
    const relative = row => ({
      relativeMs: row.timeMs - hit.triggerMs,
      timeMs: row.timeMs,
      deltaMmhg: row.deltaMmhg
    });
    const first = Math.max(0, trigger - radiusSamples);
    const last = Math.min(rows.length - 1, trigger + radiusSamples);
    const samples = rows.slice(first, last + 1).map(relative);
    for (const sample of samples) maxAbsMmhg = Math.max(maxAbsMmhg, Math.abs(sample.deltaMmhg));

    return {
      ...hit, samples,
      startDeltaMmhg: rows[start].deltaMmhg,
      endDeltaMmhg: rows[end].deltaMmhg,
      beforeStart: start > 0 ? relative(rows[start - 1]) : null,
      afterEnd: end + 1 < rows.length ? relative(rows[end + 1]) : null
    };
  });
  return {rule: scan.rule, stepMs, radiusMs, events, maxAbsMmhg};
}

// Each CSV row represents one visible native sample in one triggered sweep.
// Separate landmark columns preserve coincident events such as a zero hold.
export function triggerScopeCsv(scope) {
  const rows = ["event,beat,trigger_ms,relative_ms,beat_ms,delta_mmhg,onset,confirmed,peak,end,direction,threshold_mmhg,hold_ms"];
  const {direction, thresholdMmhg, holdMs} = scope.rule;
  for (const [index, event] of scope.events.entries()) {
    for (const sample of event.samples) {
      const time = sample.timeMs;
      rows.push([index + 1, event.beat, event.triggerMs, sample.relativeMs, time,
        sample.deltaMmhg.toFixed(8), Number(time === event.startMs), Number(time === event.triggerMs),
        Number(time === event.peakMs), Number(time === event.endMs), direction, thresholdMmhg, holdMs].join(","));
    }
  }
  return rows.join("\n") + "\n";
}
