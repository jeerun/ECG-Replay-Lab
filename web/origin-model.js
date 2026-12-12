// Each tagged 20 ms input is advanced on the original, fixed ventilation history.
// All transfers in a given step are linear in tracer amount, so independent
// source histories add to the full run, including expiratory washout.
const presets = ["symmetric", "obstructed"];
const sides = ["both", "left", "right"];
const modes = ["amount", "difference"];

function indexIn(value, count, name) {
  if (!Number.isInteger(value) || value < 0 || value >= count) {
    throw new RangeError(name + " outside the native sample grid.");
  }
}

function settingsFor(run, breath) {
  const seconds = run.sample_ms / 1000;
  const model = run.settings;
  const perSide = {};
  for (const side of ["left", "right"]) {
    const key = side + "_ml";
    const steps = breath.samples.length - 1;
    const inspired = new Float64Array(steps);
    const expiredFraction = new Float64Array(steps);
    for (let i = 0; i < steps; i++) {
      const volume = breath.samples[i][key];
      const displacement = breath.samples[i + 1][key] - volume;
      inspired[i] = Math.max(0, displacement) * model.input_u_per_ml;
      expiredFraction[i] = Math.max(0, -displacement) / (model.mixing_ml_per_side + volume);
    }
    perSide[side] = {inspired, expiredFraction};
  }
  return {
    perSide,
    stepCount: run.samples.length - 1,
    pulmonary: 1 - Math.exp(-seconds / model.pulmonary_tau_s),
    arterial: 1 - Math.exp(-seconds / model.arterial_tau_s),
    cerebral: 1 - Math.exp(-seconds / model.brain_tau_s),
    brainShare: model.brain_fraction
  };
}

// The callback receives endpoint states. The tracer introduced in interval k
// first appears in the arterial pool at k+1 and in the cerebral pool at k+2.
function replaySource(config, side, source, observe) {
  const {inspired, expiredFraction} = config.perSide[side];
  const input = inspired[source];
  let gas = 0, artery = 0, brain = 0, exhaled = 0, drained = 0;
  for (let tick = source; tick < config.stepCount; tick++) {
    const expired = gas * expiredFraction[tick % expiredFraction.length];
    gas += (tick === source ? input : 0) - expired;
    exhaled += expired;
    const toArtery = gas * config.pulmonary;
    const outOfArtery = artery * config.arterial;
    const outOfBrain = brain * config.cerebral;
    gas -= toArtery;
    artery += toArtery - outOfArtery;
    brain += config.brainShare * outOfArtery - outOfBrain;
    drained += (1 - config.brainShare) * outOfArtery + outOfBrain;
    observe(tick + 1, gas, artery, brain, exhaled, drained, input);
  }
}

function buildCase(run, breath, sourceCount) {
  const config = settingsFor(run, breath);
  const count = run.samples.length;
  const matrix = {}, totals = {};
  for (const side of ["left", "right"]) {
    const cells = new Float64Array(sourceCount * count);
    const sum = new Float64Array(count);
    for (let source = 0; source < sourceCount; source++) {
      const start = source * count;
      replaySource(config, side, source, (tick, gas, artery, brain) => {
        cells[start + tick] = brain;
        sum[tick] += brain;
      });
    }
    matrix[side] = cells;
    totals[side] = sum;
  }
  // Compare against the original 8-decimal QNX report at every observation.
  // The extra 1e-12 allows for floating-point summation of the 180 sources.
  for (const [tick, row] of run.samples.entries()) {
    const sum = totals.left[tick] + totals.right[tick];
    if (Math.abs(sum - row.brain_u) > 5e-9 + 1e-12) {
      throw Error("Source contributions differ from the QNX cerebral inventory at " + row.time_ms + " ms.");
    }
  }
  return {config, matrix, totals};
}

function component(pair, side, i) {
  if (side === "both") return pair.left[i] + pair.right[i];
  return pair[side][i];
}

function sharedScales(first, second) {
  const scales = {};
  for (const side of sides) {
    let amount = 0, difference = 0;
    for (let i = 0; i < first.left.length; i++) {
      const a = component(first, side, i), b = component(second, side, i);
      amount = Math.max(amount, a, b);
      difference = Math.max(difference, Math.abs(a - b));
    }
    scales[side] = {amount, difference};
  }
  return scales;
}

function checkView(preset, side) {
  if (!presets.includes(preset) || !sides.includes(side)) throw Error("Unknown airway preset or source side.");
}

function checkMode(mode) {
  if (!modes.includes(mode)) throw Error("Unknown source map quantity.");
}

export function prepareOrigins(transitModel) {
  const first = transitModel.cases.get("symmetric");
  const sampleMs = first.sample_ms;
  const observationCount = first.samples.length;
  const sourceCount = first.pulse_ms / sampleMs;
  const studies = {};
  for (const preset of presets) {
    studies[preset] = buildCase(transitModel.cases.get(preset), transitModel.lungs.get(preset), sourceCount);
  }
  const scales = sharedScales(studies.symmetric.matrix, studies.obstructed.matrix);
  const selections = new Map();

  function cell(preset, side, source, observation) {
    checkView(preset, side);
    indexIn(source, sourceCount, "Input interval");
    indexIn(observation, observationCount, "Observation");
    return component(studies[preset].matrix, side, source * observationCount + observation);
  }

  function total(preset, side, observation) {
    checkView(preset, side);
    indexIn(observation, observationCount, "Observation");
    return component(studies[preset].totals, side, observation);
  }

  function maxSource(preset, side, observation, mode = "amount") {
    checkView(preset, side);
    checkMode(mode);
    indexIn(observation, observationCount, "Observation");
    const active = studies[preset].matrix;
    const other = studies[preset === "symmetric" ? "obstructed" : "symmetric"].matrix;
    let best = 0, largest = 0;
    for (let source = 0; source < sourceCount; source++) {
      const i = source * observationCount + observation;
      const amount = component(active, side, i);
      const magnitude = mode === "difference" ? Math.abs(amount - component(other, side, i)) : amount;
      if (magnitude > largest) { largest = magnitude; best = source; }
    }
    return best;
  }

  function selected(preset, side, source) {
    checkView(preset, side);
    indexIn(source, sourceCount, "Input interval");
    const cached = selections.get(preset);
    if (cached && cached.side === side && cached.source === source) return cached.rows;
    const rows = Array.from({length: observationCount}, (_, i) => ({
      time_ms: i * sampleMs, left_u: 0, right_u: 0, arterial_u: 0, brain_u: 0,
      exhaled_u: 0, drained_u: 0, input_u: 0
    }));
    for (const lung of side === "both" ? ["left", "right"] : [side]) {
      const gasKey = lung + "_u";
      replaySource(studies[preset].config, lung, source, (i, gas, artery, brain, exhaled, drained, input) => {
        const row = rows[i];
        row[gasKey] = gas;
        row.arterial_u += artery;
        row.brain_u += brain;
        row.exhaled_u += exhaled;
        row.drained_u += drained;
        row.input_u += input;
      });
    }
    selections.set(preset, {side, source, rows});
    return rows;
  }

  function scale(side, mode = "amount") {
    if (!sides.includes(side)) throw Error("Unknown source side.");
    checkMode(mode);
    return scales[side][mode];
  }

  return {sourceCount, observationCount, sampleMs, cell, total, maxSource, selected, scale};
}
