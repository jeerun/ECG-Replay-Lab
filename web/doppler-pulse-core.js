import {verifyIqDigests, verifyReacquisition} from "./doppler-blind-core.js";
import {decodeIQ} from "./doppler-spectrum.js";

const TAU = 2 * Math.PI;
const LOW_RATE = 2000;
const HIGH_RATE = 8000;
const RATIO = HIGH_RATE / LOW_RATE;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

// Compare with the trusted, JSON-parsed reference as the first argument. The
// reference bounds the shape traversed here; JSON property order is immaterial.
function matchesReference(reference, value) {
  if (reference === value) return true;
  if (reference === null || value === null || typeof reference !== "object" ||
      typeof value !== "object" || Array.isArray(reference) !== Array.isArray(value)) return false;
  const keys = Object.keys(reference);
  return keys.length === Object.keys(value).length &&
    keys.every(key => Object.hasOwn(value, key) && matchesReference(reference[key], value[key]));
}

export async function verifyPulsePair(proof, archive, control) {
  check(proof?.schema === "ecg-doppler-pair/v1" && proof.kind === "rate" &&
    [proof.reference, proof.acquired].every(pair => Array.isArray(pair) && pair.length === 2),
    "Choose a QNX rate-only pair with aligned 8 kHz and 2 kHz acquisitions.");
  await verifyIqDigests(archive, control);
  const known = [...archive.cases, control];
  const rates = new Map();
  for (let i = 0; i < proof.acquired.length; i++) {
    const submitted = proof.reference[i];
    const rate = submitted?.prf_hz;
    check(submitted?.angle_deg === 0 && [LOW_RATE, HIGH_RATE].includes(rate) && !rates.has(rate),
      "The pair must contain one aligned recording at each pulse rate.");
    const reference = archive.cases.find(c => c.angle_deg === 0 && c.prf_hz === rate);
    check(reference && matchesReference(reference, submitted),
      "One of the two references differs from the bundled QNX recording.");
    const actual = await verifyReacquisition(proof.acquired[i], reference, [...known, ...rates.values()]);
    rates.set(rate, actual);
  }
  // A and B describe sequential requests. Check those clocks before sorting the two rates.
  check(BigInt(proof.acquired[0].receipt.reply_ns) <= BigInt(proof.acquired[1].receipt.send_ns),
    "The second acquisition must follow the first guest reply.");
  return {low:rates.get(LOW_RATE), high:rates.get(HIGH_RATE)};
}

function checkGrid(c, rate) {
  check(c?.schema === "ecg-doppler/v1" && c.backend === "qnx" && c.angle_deg === 0 &&
    c.prf_hz === rate && c.period_ms === 840 && c.frame_ms === 4 &&
    c.frequency_hz === 2000000 && c.sound_speed_m_s === 1540 && c.diameter_cm === 2 &&
    c.iq_format === "s16le-iq" && c.iq_count === c.period_ms * rate / 1000 + 1 &&
    Array.isArray(c.frames) && c.frames.length === c.period_ms / c.frame_ms &&
    Number.isFinite(c.ejection_open_ms) && Number.isFinite(c.ejection_close_ms) &&
    c.ejection_open_ms >= 0 && c.ejection_open_ms < c.ejection_close_ms && c.ejection_close_ms <= c.period_ms,
    "The sample counts or model settings do not match the aligned 2/8 kHz grid.");
}

function sample(iq, index) {
  const i = iq[2 * index], q = iq[2 * index + 1];
  check(i !== 0 || q !== 0, "A zero I/Q vector has no measurable phase.");
  return [i, q];
}

function phaseAdvance(a, b) {
  return Math.atan2(a[0]*b[1] - a[1]*b[0], a[0]*b[0] + a[1]*b[1]);
}

function checkFrames(rows, low, high) {
  const perFrame = LOW_RATE * low.frame_ms / 1000;
  let totalFolded = 0;
  for (let frame = 0; frame < low.frames.length; frame++) {
    const a = low.frames[frame], b = high.frames[frame];
    const time = (frame + 0.5) * low.frame_ms;
    check(a?.time_ms === time && b?.time_ms === time && b.aliased_pulses === 0 &&
      Number.isFinite(a.flow_ml_s) && a.flow_ml_s === b.flow_ml_s,
      "The frames must follow the same source flow with an unfolded 8 kHz reference.");
    let lowHz = 0, highHz = 0, folds = 0;
    for (let j = 0; j < perFrame; j++) {
      const row = rows[frame * perFrame + j];
      lowHz += row.lowHz;
      highHz += row.highHz;
      if (row.turns !== 0) folds++;
    }
    // The native text format prints eight decimal places. Every 4 ms average is
    // computed independently from the original signed 16-bit sample vectors.
    check(folds === a.aliased_pulses && Math.abs(lowHz / perFrame - a.measured_hz) < 1e-7 &&
      Math.abs(highHz / perFrame - b.measured_hz) < 1e-7,
      "The pulse measurements disagree with the QNX frame record.");
    totalFolded += folds;
  }
  check(totalFolded === low.summary?.aliased_pulses, "The folded interval count differs from the QNX summary.");
}

// Compare the two observations over identical 0.5 ms intervals. This measures
// a cycle difference between QNX captures; the slow observation alone is ambiguous.
// firstFold and peak are row indices. Peak is the earliest maximum signed 8 kHz
// frequency averaged over the four subintervals. Velocities are in m/s.
export function analyzePair(low, high) {
  checkGrid(low, LOW_RATE);
  checkGrid(high, HIGH_RATE);
  check(/^[0-9a-f]{64}$/.test(low.source_waveform_sha256) &&
    low.source_waveform_sha256 === high.source_waveform_sha256 &&
    low.ejection_open_ms === high.ejection_open_ms && low.ejection_close_ms === high.ejection_close_ms,
    "The recordings must use the same source beat and ejection times.");
  check(high.summary?.aliased_pulses === 0, "The 8 kHz reference itself contains folded intervals.");
  const slow = decodeIQ(low.iq_b64, low.iq_count);
  const fast = decodeIQ(high.iq_b64, high.iq_count);
  const velocityPerHz = high.sound_speed_m_s / (2 * high.frequency_hz);
  const rows = [], counts = {};
  let firstFold = -1, peak = 0;
  for (let index = 0; index < low.iq_count - 1; index++) {
    const lowSamples = [sample(slow, index), sample(slow, index + 1)];
    const highSamples = Array.from({length:RATIO + 1}, (_, j) => sample(fast, RATIO * index + j));
    for (const [s, f] of [[lowSamples[0], highSamples[0]], [lowSamples[1], highSamples[RATIO]]]) {
      check(s[0] === f[0] && s[1] === f[1], "The raw I/Q endpoints at a common sample time differ.");
    }
    const lowStep = phaseAdvance(lowSamples[0], lowSamples[1]);
    const highSteps = highSamples.slice(1).map((end, j) => phaseAdvance(highSamples[j], end));
    const highAdvance = highSteps.reduce((sum, step) => sum + step, 0);
    const difference = highAdvance - lowStep;
    const turns = Math.round(difference / TAU) || 0;
    // Identical endpoints close exactly modulo a turn. Allow only floating point
    // roundoff from four atan2 evaluations and their sum (radians).
    check(Math.abs(difference - TAU * turns) < 1e-12, "The two sampled phase paths do not close.");
    const lowHz = lowStep * LOW_RATE / TAU, highHz = highAdvance * LOW_RATE / TAU;
    rows.push({index, startMs:index * 1000 / LOW_RATE, endMs:(index + 1) * 1000 / LOW_RATE,
      highSamples, lowSamples, highSteps, lowStep, lowHz, highHz,
      lowVelocity:lowHz * velocityPerHz, highVelocity:highHz * velocityPerHz, turns});
    counts[turns] = (counts[turns] || 0) + 1;
    if (firstFold < 0 && turns !== 0) firstFold = index;
    if (highHz > rows[peak].highHz) peak = index;
  }
  checkFrames(rows, low, high);
  return {rows, counts, firstFold, peak};
}
