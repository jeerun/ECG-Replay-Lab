// Distances are measured in the ortho-normal coordinates of the sampled plane.
// A closed path contributes its even-odd interior, irrespective of its winding.
const clamp01 = value => Math.max(0, Math.min(1, value));

function validPoint(point) {
  return point?.length === 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]);
}

export function measureTransect(section, surface, endpoints) {
  const result = {status:"invalid", distanceMm:null, coveredMm:null, intervals:[], crossings:[]};
  if (!section || !Array.isArray(section.paths) || !Number.isFinite(section.mmPerWorldUnit)
      || section.mmPerWorldUnit <= 0 || !Array.isArray(endpoints) || endpoints.length !== 2 || !endpoints.every(validPoint)) return result;
  const [a,b] = endpoints;
  const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
  const distanceMm = length * section.mmPerWorldUnit;
  if (!Number.isFinite(distanceMm)) return result;
  result.distanceMm = distanceMm;
  if (length === 0) return result;
  const rings = section.paths.filter(p => p.name === surface);
  if (!rings.length) return {...result, status:"missing"};
  if (rings.some(ring => !ring.closed)) return {...result, status:"open"};

  // Work in distances along and normal to the infinite oriented line. An
  // even-odd sweep from minus infinity also handles endpoints inside tissue.
  const ux = dx/length, uy = dy/length, hits = [];
  let extent = Math.max(1, length, Math.abs(a[0]), Math.abs(a[1]), Math.abs(b[0]), Math.abs(b[1]));
  for (const {points} of rings) {
    if (!points || points.length < 6 || points.length % 2) return result;
    for (const value of points) {
      if (!Number.isFinite(value)) return result;
      extent = Math.max(extent, Math.abs(value));
    }
  }
  const tolerance = 64 * Number.EPSILON * extent;
  if (length <= tolerance) return result;
  for (const {points} of rings) {
    let x = points.at(-2) - a[0], y = points.at(-1) - a[1];
    let prevS = x*ux + y*uy, prevN = y*ux - x*uy;
    if (Math.abs(prevN) <= tolerance) prevN = 0;
    for (let i = 0; i < points.length; i += 2) {
      x = points[i] - a[0]; y = points[i+1] - a[1];
      const s = x*ux + y*uy;
      let n = y*ux - x*uy;
      if (Math.abs(n) <= tolerance) n = 0;
      if (prevN === 0 && n === 0) {
        const overlap = Math.min(length, Math.max(prevS,s)) - Math.max(0,Math.min(prevS,s));
        if (overlap > tolerance) return {...result, status:"boundary"};
      } else if ((prevN > 0) !== (n > 0)) {
        // Half-open normal ranges count a vertex traversed by the line once.
        hits.push(prevS + (s-prevS)*(prevN/(prevN-n)));
      }
      prevS = s; prevN = n;
    }
  }
  hits.sort((u,v) => u-v);
  const transitions = [];
  for (let i = 0; i < hits.length;) {
    let end = i+1;
    while (end < hits.length && hits[end]-hits[i] <= tolerance) end++;
    // Two coincident hits (a tangent vertex, for example) do not change parity.
    if ((end-i) % 2 === 1) transitions.push((hits[i]+hits[end-1])/2);
    i = end;
  }
  if (transitions.length % 2) return result;
  const intervals = [];
  let covered = 0;
  for (let i = 0; i < transitions.length; i += 2) {
    const start = Math.max(0, transitions[i]), end = Math.min(length, transitions[i+1]);
    if (end-start <= tolerance) continue;
    intervals.push([start/length, end/length]);
    covered += end-start;
  }
  const crossings = transitions.filter(s => s >= -tolerance && s <= length+tolerance)
    .map(s => clamp01(s/length));
  return {...result, status:"ok", coveredMm:covered*section.mmPerWorldUnit, intervals, crossings};
}

// Use the selected surface at one reference pose. Reuse these two points,
// without repositioning them, for the comparison pose at the same depth.
export function exampleTransect(section, surface = "heart left ventricle") {
  const rings = section?.paths?.filter(path => path.name === surface);
  if (!rings?.length || rings.some(ring => !ring.closed)) return null;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const {points} of rings) for (let i = 0; i < points.length; i += 2) {
    minX = Math.min(minX,points[i]); maxX = Math.max(maxX,points[i]);
    minY = Math.min(minY,points[i+1]); maxY = Math.max(maxY,points[i+1]);
  }
  const pad = (maxX-minX)*0.02;
  for (const fraction of [.5,.45,.55,.35,.65]) {
    const y = minY + (maxY-minY)*fraction;
    const points = [[minX-pad,y],[maxX+pad,y]];
    if (measureTransect(section,surface,points).coveredMm > 0) return points;
  }
  return null;
}

