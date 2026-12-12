import { atlasSection } from "./echo-atlas.js";

export const ECHO_WIDTH = 468;
export const ECHO_HEIGHT = 328;
export const ECHO_HALF_ANGLE = 44;
export const ECHO_DEPTH_MM = 140;
export const DEFAULT_BEAM = -10;

const radius = ECHO_HEIGHT * 0.952;
const originY = ECHO_HEIGHT * 0.023;
const deg = Math.PI / 180;
const mmPerPixel = ECHO_DEPTH_MM / radius;
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
const W = atlasSection.width;
const H = atlasSection.height;
const S = atlasSection.pixelsPerMm;
const [mx, mz] = atlasSection.mitral;
const [ax, az] = atlasSection.aortic;

export function beamPoint(angleDeg, depthFraction) {
  const a = clamp(angleDeg, -ECHO_HALF_ANGLE, ECHO_HALF_ANGLE) * deg;
  const r = radius * clamp(depthFraction, 0, 1);
  return { x: 0.5 + r * Math.sin(a) / ECHO_WIDTH, y: (originY + r * Math.cos(a)) / ECHO_HEIGHT };
}

function seededUniform() {
  let state = 0x6c2a734d;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

function decodeSection() {
  const packed = atob(atlasSection.rle);
  const mask = new Uint8Array(W * H);
  let cursor = 0;
  for (let i = 0; i < packed.length; i += 3) {
    const length = packed.charCodeAt(i) | (packed.charCodeAt(i + 1) << 8);
    mask.fill(packed.charCodeAt(i + 2), cursor, cursor + length);
    cursor += length;
  }
  if (cursor !== mask.length) throw new Error("Incomplete echo atlas section");
  return mask;
}

// Coherent random scatterers, filtered laterally more than axially to approximate
// a pulse-echo point-spread function. Two quadrature channels yield an envelope.
function scatterChannel(random) {
  const n = W * H;
  const input = Float32Array.from({length: n}, () => (random() - 0.5) * Math.sqrt(12));
  const lateral = new Float32Array(n);
  const output = new Float32Array(n);
  for (let i = 2; i < n - 2; i++) {
    lateral[i] = (input[i - 2] + 2 * input[i - 1] + 3 * input[i] + 2 * input[i + 1] + input[i + 2]) / Math.sqrt(19);
  }
  for (let i = W; i < n - W; i++) {
    output[i] = (lateral[i - W] + 2 * lateral[i] + lateral[i + W]) / Math.sqrt(6);
  }
  return output;
}

function interfaceDistances(mask) {
  const d = new Float32Array(mask.length).fill(90);
  const diagonal = Math.SQRT2;
  for (let i = W + 1; i < mask.length - W - 1; i++) {
    const tissue = mask[i] >= 2;
    if (tissue !== (mask[i - 1] >= 2) || tissue !== (mask[i - W] >= 2)) d[i] = 0;
    d[i] = Math.min(d[i], 1 + d[i - 1], 1 + d[i - W], diagonal + d[i - W - 1], diagonal + d[i - W + 1]);
  }
  for (let i = mask.length - W - 2; i >= W + 1; i--) {
    d[i] = Math.min(d[i], 1 + d[i + 1], 1 + d[i + W], diagonal + d[i + W - 1], diagonal + d[i + W + 1]);
  }
  return d;
}

function tissueTexture() {
  const mask = decodeSection();
  const n = mask.length;
  const random = seededUniform();
  const channelI = scatterChannel(random);
  const channelQ = scatterChannel(random);
  const distance = interfaceDistances(mask);
  const texture = new Uint8Array(n);
  const granular = new Uint8Array(n);
  // Nested, aperiodic correlated fields: variation in collagen and local insonation.
  const fields = [10, 27, 77].map(step => {
    const stride = Math.ceil(W / step) + 1;
    const values = Float32Array.from({length: stride * (Math.ceil(H / step) + 1)}, random);
    return (x, y) => {
      const u = x / step, v = y / step;
      const i = (v | 0) * stride + (u | 0), du = u % 1, dv = v % 1;
      return (1-dv)*((1-du)*values[i]+du*values[i+1]) + dv*((1-du)*values[i+stride]+du*values[i+stride+1]);
    };
  });
  for (let i = 0; i < n; i++) {
    const px = i % W, py = (i / W) | 0;
    const x = (px - W / 2) / S, z = py / S;
    const fine = fields[0](px, py), medium = fields[1](px, py), broad = fields[2](px, py);
    const env = Math.hypot(channelI[i], channelQ[i]) * 0.8;
    granular[i] = Math.min(255, env * 115);
    const d = distance[i];
    const label = mask[i];
    let scatter;
    if (label >= 2) {
      const fibers = Math.sin(0.85 * x + 0.13 * z + 0.004 * z * z + 5 * medium);
      const region = label === 6 ? 1.24 : label === 3 ? 0.78 : 1;
      scatter = region * (22 + 38 * fine + 29 * medium + 29 * broad + 9 * fibers);
    } else if (label === 1) {
      scatter = 1.8 + 3 * fine + 4.8 * medium;
      if (z > 27 && z < 92 && d < 18) {
        const ridge = Math.max(0, Math.sin(2.8*x + 0.48*z + 8.5*medium + 4*fine));
        scatter += 65 * ridge**5 * Math.exp(-d/5) * (0.35 + medium);
      }
    } else {
      const fascial = Math.cos(0.55 * z - 0.09 * Math.abs(x) + 9 * broad + 2 * medium);
      scatter = (6 + 24 * fine + 26 * medium + 15 * broad) * (0.66 + 0.44 * fascial * fascial);
    }
    // Interfaces reflect most strongly where the ray meets the surface head-on.
    const horizontal = Math.abs((distance[i + 1] ?? d) - (distance[i - 1] ?? d));
    const vertical = Math.abs((distance[i + W] ?? d) - (distance[i - W] ?? d));
    const incidence = vertical / (0.4 + horizontal + vertical);
    const specular = (20 + 92 * incidence) * (0.28 + 1.05 * medium) * Math.exp(-d * d / 8.3);
    const attenuation = 0.97 - 0.11 * z / 140;
    texture[i] = Math.min(247, Math.round(attenuation * (scatter * env + specular * (0.42 + 0.58 * env))));
  }
  return { mask, texture, granular };
}

function rasterGeometry() {
  const n = ECHO_WIDTH * ECHO_HEIGHT;
  const x0 = new Float32Array(n), z0 = new Float32Array(n);
  const dx = new Float32Array(n), dz = new Float32Array(n);
  const indices = [];
  const tan = Math.tan(ECHO_HALF_ANGLE * deg);
  for (let y = 0; y < ECHO_HEIGHT; y++) {
    const z = (y + 0.5 - originY) * mmPerPixel;
    for (let x = 0; x < ECHO_WIDTH; x++) {
      const lateral = (x + 0.5 - ECHO_WIDTH / 2) * mmPerPixel;
      if (z < 0 || Math.abs(lateral) > z * tan || z*z + lateral*lateral > ECHO_DEPTH_MM ** 2) continue;
      const i = y * ECHO_WIDTH + x;
      indices.push(i);
      x0[i] = lateral;
      z0[i] = z;
      // Inverse displacement field. Apical anchoring, radial shortening, and
      // base-to-apex excursion; the surrounding tissue falls off smoothly.
      const center = -0.035 * z + 2;
      const far = Math.exp(-((lateral-center)**2 / 3300 + (z-72)**2 / 12800));
      dx[i] = (lateral - center) * far * 1.65;
      dz[i] = Math.max(0, z - 13) * far * 0.48;
    }
  }
  return {x0, z0, dx, dz, indices: Uint32Array.from(indices)};
}

function segment(x1, z1, x2, z2) {
  const dx = x2-x1, dz = z2-z1;
  return {x1, z1, dx, dz, scale: 1 / (dx*dx+dz*dz)};
}

function sampleState(s, gain) {
  // Flux changes opening excursion while the native valve flag selects the
  // configuration. Both leaflets occupy the same displaced space as the annuli.
  const mitral = s.mitral_open ? clamp(s.mitral_ml_s / 295, 0, 1) : 0;
  const aortic = s.aortic_open ? clamp(s.aortic_ml_s / 510, 0, 1) : 0;
  const mo = s.mitral_open ? 0.34 + 0.66 * Math.sqrt(mitral) : 0;
  const ao = s.aortic_open ? 0.4 + 0.60 * Math.sqrt(aortic) : 0;
  const ml = [mx - 11, mz + 4.3], mr = [mx + 11.8, mz - 4.9];
  const al = [ax - 6.7, az - 2.6], ar = [ax + 7.3, az + 2.8];
  return {
    compress: clamp(1 - Math.cbrt(s.lv_ml / 128.4), -0.1, 0.42),
    mitral, aortic, phase: s.time_ms * 0.027, gain,
    mitralLeaflets: [
      segment(...ml, mx + 2.3 - 10.5*mo, mz - 2.1 - 17*mo),
      segment(...mr, mx + 2.3 + 6.9*mo, mz - 2.1 - 11.4*mo)
    ],
    chordae: [
      segment(6, 72, mx + 2.3 - 10.5*mo, mz - 2.1 - 17*mo),
      segment(7, 71, mx - 4 - 4.4*mo, mz + 1 - 9*mo),
      segment(14.5, 68, mx + 2.3 + 6.9*mo, mz - 2.1 - 11.4*mo)
    ],
    aorticLeaflets: [
      segment(...al, ax - 1.7 - 6.3*ao, az + 3.2 + 4.5*ao),
      segment(...ar, ax - 1.7 + 5.7*ao, az + 3.2 + 5.9*ao)
    ]
  };
}

function leafletDistance(x, z, leaflets) {
  let nearest = Infinity;
  for (let j = 0; j < leaflets.length; j++) {
    const l = leaflets[j];
    const u = x-l.x1, v = z-l.z1;
    const f = clamp((u*l.dx + v*l.dz)*l.scale, 0, 1);
    nearest = Math.min(nearest, (u-l.dx*f)**2 + (v-l.dz*f)**2);
  }
  return nearest;
}

let phantom;

// RGB is packed little-endian for a single 32-bit raster write.
function pixel(i, state, color) {
  const {x0, z0, dx, dz, texture, mask, granular} = phantom;
  const x = x0[i] + dx[i]*state.compress;
  const z = z0[i] + dz[i]*state.compress;
  const u = clamp(W / 2 + x * S - 0.5, 0, W-2);
  const v = clamp(z * S - 0.5, 0, H-2);
  const left = u | 0, top = v | 0;
  const p = top*W + left, fx = u-left, fy = v-top;
  const pNear = p + (fx >= 0.5 ? 1 : 0) + (fy >= 0.5 ? W : 0);
  let gray = (1-fy)*(texture[p] + fx*(texture[p+1]-texture[p])) +
             fy*(texture[p+W] + fx*(texture[p+W+1]-texture[p+W]));
  let d2 = Infinity;
  if (Math.abs(x-mx) < 13.5 && z > mz-22 && z < mz+6.2) d2 = leafletDistance(x, z, state.mitralLeaflets);
  else if (Math.abs(x-ax) < 10 && z > az-4 && z < az+12) d2 = leafletDistance(x, z, state.aorticLeaflets);
  if (d2 < 4) gray += (50 + 0.72*granular[pNear]) * Math.exp(-d2 / 0.57);
  if (z > 67 && z < mz+2 && x > 5 && x < mx+11 && mask[pNear] === 1) {
    const filament = leafletDistance(x, z, state.chordae);
    if (filament < 0.8) gray += (13 + 0.23*granular[pNear])*Math.exp(-filament/0.105);
  }
  gray = Math.min(255, Math.round(gray*state.gain));
  const grayscale = (0xff000000 | gray*0x010101) >>> 0;
  if (!color || mask[pNear] >= 2 || d2 < 0.28) return grayscale;
  const inflow = state.mitral > 0;
  const flow = inflow ? state.mitral : state.aortic;
  if (flow <= 0.001) return grayscale;

  // Illustrative directional signal, normalized from volume flux. No estimate
  // of spectral velocity, insonation correction or clinical pressure gradient.
  const along = inflow ? mz-z : z-az;
  const length = 12 + (inflow ? 32 : 29) * Math.sqrt(flow);
  if (along < -11 || along > length) return grayscale;
  const jetX = inflow ? mx - 0.13*along + 0.0028*along*along : ax - 0.44*along;
  const stripe = Math.sin(0.24*along - state.phase + Math.sin(along*0.07));
  const lateral = x - jetX - (inflow ? 1 : 0.65)*stripe;
  const spread = (2.1 + Math.max(0, along)*0.092 + Math.abs(Math.min(0, along))*0.18) * (0.56 + 0.64*Math.sqrt(flow));
  const r = Math.abs(lateral)/spread;
  if (r > 1.28) return grayscale;
  const ends = clamp((along+11)/6,0,1) * clamp((length-along)/10,0,1);
  const core = Math.max(0,1-r*r/1.64);
  const signal = Math.min(1, (0.26+0.74*flow) * core * ends * (0.76+0.22*stripe+granular[pNear]/580));
  const opacity = Math.min(0.94, signal * 1.7);
  const red = inflow ? 132 + 119*signal : 13 + 30*signal;
  const green = inflow ? 28 + 157*signal**1.8 : 59 + 152*signal;
  const blue = inflow ? 23 + 15*signal : 139 + 107*signal;
  return (0xff000000 | (Math.round(gray+(blue-gray)*opacity)<<16) |
          (Math.round(gray+(green-gray)*opacity)<<8) | Math.round(gray+(red-gray)*opacity)) >>> 0;
}

function raster(width, height) {
  const data = new Uint8ClampedArray(width * height * 4);
  const rgba = new Uint32Array(data.buffer);
  rgba.fill(0xff000000);
  return {image: {width, height, data}, rgba};
}

function beamIndices(angle, height) {
  const indices = new Int32Array(height);
  for (let y = 0; y < height; y++) {
    const pt = beamPoint(angle, y / (height-1));
    const col = Math.floor(pt.x*ECHO_WIDTH), row = Math.floor(pt.y*ECHO_HEIGHT);
    const i = row*ECHO_WIDTH + col;
    indices[y] = phantom.z0[i] > 0 ? i : -1;
  }
  return indices;
}

export function createEchoImager() {
  phantom ??= {...tissueTexture(), ...rasterGeometry()};
  return {
    frame(sample, {color = false, gain = 1} = {}) {
      const {image, rgba} = raster(ECHO_WIDTH, ECHO_HEIGHT);
      const state = sampleState(sample, clamp(gain, 0, 4));
      for (const i of phantom.indices) rgba[i] = pixel(i, state, color);
      return image;
    },
    mMode(beat, angleDeg = DEFAULT_BEAM, {gain = 1} = {}) {
      const width = beat.samples.length, height = 256;
      const {image, rgba} = raster(width, height);
      const beam = beamIndices(angleDeg, height);
      const level = clamp(gain, 0, 4);
      for (let col = 0; col < width; col++) {
        const state = sampleState(beat.samples[col], level);
        for (let row = 0; row < height; row++) {
          if (beam[row] >= 0) rgba[row*width+col] = pixel(beam[row], state, false);
        }
      }
      return image;
    }
  };
}
