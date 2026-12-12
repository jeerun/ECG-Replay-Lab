import {sampleBeat} from "./loadstep-plots.js";

// For a well-mixed LV with tracer-free inflow, dM/dt = -(Qout / V) M.
// Preintegrate the native flow samples so scrubbing and frame rate give the
// same result. Keep the native valve edges as knots: closed-valve slots lose no mass.
export function createTracerModel(run) {
  const first = run.beats.findIndex(beat => beat.phase === "step");
  if (first < 0) throw Error("The experiment contains no challenge beat.");
  const period = run.period_ms;
  const injectionMs = first * period;
  const knots = [];
  let exposure = 0;
  for (let i = first; i < run.beats.length; i++) {
    const beat = run.beats[i];
    const open = beat.events.find(e => e.kind === "aortic_open").time_ms;
    const close = beat.events.find(e => e.kind === "aortic_close").time_ms;
    const times = new Set(beat.samples.map(row => row.time_ms));
    times.add(open);
    times.add(close);
    for (const t of [...times].sort((a,b) => a-b)) {
      const time = i*period + t;
      const previous = knots.at(-1);
      if (previous?.time === time) continue;
      const sample = sampleBeat(beat,t);
      const rate = t > open && t < close ? sample.outflow / sample.lv : 0;
      if (!Number.isFinite(rate) || rate < 0 || !(sample.lv > 0)) throw Error("Invalid native flow or volume.");
      if (previous) exposure += (time-previous.time)/1000 * (previous.rate+rate)/2;
      knots.push({time, volume:sample.lv, rate, exposure});
    }
  }
  function at(time) {
    if (!Number.isFinite(time) || time < injectionMs) return {active:false, remainingPct:0, concentration:0};
    const t = Math.min(time,knots.at(-1).time);
    let lo=0, hi=knots.length-1;
    while (hi-lo>1) {
      const mid=Math.floor((lo+hi)/2);
      if (knots[mid].time<=t) lo=mid; else hi=mid;
    }
    const a=knots[lo], b=knots[hi];
    const weight=(t-a.time)/(b.time-a.time);
    const rate=a.rate+(b.rate-a.rate)*weight;
    const volume=a.volume+(b.volume-a.volume)*weight;
    const mass=Math.exp(-(a.exposure + (t-a.time)/1000*(a.rate+rate)/2));
    return {
      active:true, remainingPct:mass*100,
      concentration:Math.min(1, mass*knots[0].volume/volume)
    };
  }
  return {injectionMs, at};
}
