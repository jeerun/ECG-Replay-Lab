// Illustrative pacing and an equivalent dipole, in normalized model units.
export const CYCLE_MS = 840;
export const DEFAULT_AV_DELAY = 90;
export const MIN_AV_DELAY = 40;
export const MAX_AV_DELAY = 200;

function ramp(time, start, duration) {
  return Math.max(0, Math.min(1, (time - start) / duration));
}

function lobe(time, start, width) {
  const u = ramp(time, start, width);
  return u > 0 && u < 1 ? Math.sin(Math.PI * u) ** 2 : 0;
}

export function sampleBeat(timeMs, avDelayMs = DEFAULT_AV_DELAY) {
  const t = ((timeMs % CYCLE_MS) + CYCLE_MS) % CYCLE_MS;
  const qrs = 100 + Math.max(MIN_AV_DELAY, Math.min(MAX_AV_DELAY, avDelayMs));
  const p = lobe(t, 20, 80);
  const q = lobe(t, qrs, 22);
  const r = lobe(t, qrs + 10, 53);
  const s = lobe(t, qrs + 52, 38);
  const recovery = lobe(t, qrs + 175, 165);
  const bend = lobe(t, qrs + 22, 52);
  let phase = "Rest";
  if (t >= 20 && t < 100) phase = "Atrial activation";
  else if (t >= 100 && t < qrs) phase = "AV delay";
  else if (t >= qrs && t < qrs + 90) phase = "Ventricular activation";
  else if (t >= qrs + 90 && t < qrs + 175) phase = "Plateau";
  else if (t >= qrs + 175 && t < qrs + 340) phase = "Ventricular recovery";
  return {timeMs:t, phase, qrsOnsetMs:qrs,
    atrialProgress:ramp(t, 20, 80), ventricularProgress:ramp(t, qrs, 90),
    recoveryProgress:ramp(t, qrs + 175, 165),
    dipole:[0.11*p - 0.13*q + 0.58*r - 0.20*s + 0.18*recovery,
           -0.16*p + 0.09*q - 0.82*r + 0.28*s - 0.25*recovery,
            0.05*p + 0.20*q + 0.42*bend - 0.31*s + 0.08*recovery]};
}

// The origin is the dipole center; the numerical convention there is zero.
export function potentialAt(point, dipole) {
  const [x,y,z] = point;
  const distanceSquared = x*x + y*y + z*z;
  if (distanceSquared < 1e-12) return 0;
  return (dipole[0]*x + dipole[1]*y + dipole[2]*z) / (distanceSquared ** 1.5);
}

export function electrodePair(angleDeg = 60, reversed = false) {
  const theta = angleDeg * Math.PI / 180;
  const z = 0.26;
  const k = Math.sqrt(1 - (z / 0.5) ** 2);
  const x = k * Math.cos(theta);
  const y = -1.2 * k * Math.sin(theta);
  const a = [x,y,z], b = [-x,-y,z];
  return reversed ? {positive:b, negative:a} : {positive:a, negative:b};
}

export function leadVoltage(dipole, pair) {
  return potentialAt(pair.positive, dipole) - potentialAt(pair.negative, dipole);
}

// Unit direction orthogonal to the selected pair's lead field in the frontal plane.
export function alternateDipole(dipole, pair) {
  const gx = leadVoltage([1,0,0], pair);
  const gy = leadVoltage([0,1,0], pair);
  const norm = Math.hypot(gx, gy);
  if (norm < 1e-9) return [...dipole];
  // Keep the same physical source when the operator swaps amplifier inputs.
  const orientation = gy > 1e-10 || (Math.abs(gy) <= 1e-10 && gx < 0) ? -1 : 1;
  const strength = Math.hypot(...dipole) * 0.78 * orientation;
  return [dipole[0] - strength*gy/norm, dipole[1] + strength*gx/norm, dipole[2]];
}

export function orthogonalPair(pair) {
  const gx = leadVoltage([1,0,0], pair);
  const gy = leadVoltage([0,1,0], pair);
  // The 1.2 axis ratio converts the physical tangent to the ellipse parameter.
  return electrodePair(Math.atan2(-gx/1.2, -gy) * 180/Math.PI);
}
