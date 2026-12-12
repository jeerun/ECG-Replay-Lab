// Source rows change on each completed paint. Merge the two lists at equal
// timestamps so simultaneous presentations never create an artificial interval.
export function raceExposure(baselineCompleted, candidateCompleted, source, stepMs, beatEndNs) {
  const exposure = {75:{durationNs:0, intervals:[]},145:{durationNs:0, intervals:[]}};
  let i = 0, j = 0, now = 0, original = null, adjusted = null;
  while (now < beatEndNs) {
    while (i < baselineCompleted.length && baselineCompleted[i].finishNs <= now) {
      original = source.samples[baselineCompleted[i++].sourceMs / stepMs];
    }
    while (j < candidateCompleted.length && candidateCompleted[j].finishNs <= now) {
      adjusted = source.samples[candidateCompleted[j++].sourceMs / stepMs];
    }
    const until = Math.min(beatEndNs, baselineCompleted[i]?.finishNs ?? Infinity,
      candidateCompleted[j]?.finishNs ?? Infinity);
    if (original && adjusted) {
      for (const load of [75,145]) {
        if (original["open"+load] === adjusted["open"+load]) continue;
        const row = exposure[load], last = row.intervals.at(-1);
        if (last?.endNs === now) last.endNs = until;
        else row.intervals.push({startNs:now, endNs:until});
        row.durationNs += until-now;
      }
    }
    now = until;
  }
  return exposure;
}
