// Orthographic reconstruction from the ordered, posed short-axis sections.
// The display separation is adjustable. Plane coordinates remain in atlas world units.
const clamp = (v, low, high) => Math.max(low, Math.min(v, high));
const TAU = 2 * Math.PI;
const FACE = {
  "left-ventricle": ["#874138", "#d99076", "#efbc9c"],
  "right-ventricle": ["#385965", "#83a2a7", "#b6ccca"],
  "left-atrium": ["#97545c", "#c18b85", "#ebc5b2"],
  "right-atrium": ["#527583", "#92adb4", "#bed3d4"],
  septum: ["#915c46", "#c99771", "#ead0ad"],
  valve: ["#95815d", "#d5bf91", "#f1daac"],
  muscle: ["#96584d", "#c9957c", "#ebbfaa"],
  artery: ["#9b5949", "#d39a80", "#e8b69c"],
  vein: ["#526d80", "#8eafbd", "#b6cbd6"]
};

function material(name, region) {
  if (FACE[region]) return FACE[region];
  if (name.includes("septum")) return FACE.septum;
  if (region === "vessel") {
    if (/pulmonary.*vein/i.test(name)) return FACE.artery;
    return /vein|cava|sinus|pulmonary trunk|pulmonary artery/i.test(name) ? FACE.vein : FACE.artery;
  }
  return FACE.muscle;
}

function buildLayer(section) {
  const pieces = new Map();
  let left = Infinity, right = -Infinity, top = -Infinity, bottom = Infinity;
  for (const {name, region, points, closed} of section.paths) {
    if (points.length < 4) continue;
    if (!pieces.has(name)) {
      pieces.set(name, {name, region, fill: new Path2D(), outline: new Path2D()});
    }
    const line = new Path2D();
    line.moveTo(points[0], points[1]);
    for (let i = 0; i < points.length; i += 2) {
      const x = points[i], y = points[i + 1];
      left = Math.min(left, x); right = Math.max(right, x);
      top = Math.max(top, y); bottom = Math.min(bottom, y);
      if (i) line.lineTo(x, y);
    }
    if (closed) {
      line.closePath();
      pieces.get(name).fill.addPath(line);
    }
    pieces.get(name).outline.addPath(line);
  }
  if (!pieces.size) return {section, pieces: [], texture: null};
  // Cache anatomy at high resolution. Rendering an orbit then only moves nine
  // transparent slices. Open surface intersections retain their open outlines.
  const order = p => p.region.includes("ventricle") || p.region.includes("atrium") ? 0 :
    p.region === "valve" ? 3 : p.region === "vessel" ? 1 : 2;
  const ordered = [...pieces.values()].sort((a, b) => order(a) - order(b));
  const pad = .012;
  left -= pad; right += pad; bottom -= pad; top += pad;
  const width = right - left, height = top - bottom;
  const density = 680 / Math.max(width, height);
  const texture = document.createElement("canvas");
  texture.width = Math.ceil(width * density);
  texture.height = Math.ceil(height * density);
  const g = texture.getContext("2d");
  if (!g) return {section, pieces: ordered, texture: null};
  g.setTransform(density, 0, 0, -density, -left * density, top * density);
  g.lineJoin = "round"; g.lineCap = "round";
  for (const piece of ordered) {
    const [shadow, flesh, rim] = material(piece.name, piece.region);
    const wash = g.createLinearGradient(left, top - .1 * height, right, bottom);
    wash.addColorStop(0, rim); wash.addColorStop(.25, flesh); wash.addColorStop(.78, shadow); wash.addColorStop(1, flesh);
    g.fillStyle = wash;
    g.fill(piece.fill, "evenodd");
    // Shade the cut faces inward from the real tissue boundaries. Keep the
    // edge relief in illustration space so it cannot change any measurement.
    g.save();
    g.clip(piece.fill, "evenodd");
    for (const [width, colour] of [[.10,"#271a1b09"],[.055,"#281b1e12"],[.027,"#24191e1a"],[.013,"#41252539"]]) {
      g.lineWidth = width; g.strokeStyle = colour; g.stroke(piece.outline);
    }
    g.restore();
    g.lineWidth = piece.region === "vessel" ? .0033 : .005;
    g.strokeStyle = rim; g.stroke(piece.outline);
  }
  // Fine surface stipple is an illustration treatment only; it is clipped to tissue.
  g.globalCompositeOperation = "source-atop";
  g.setTransform(1, 0, 0, 1, 0, 0);
  let seed = 20391;
  function random() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }
  g.fillStyle = "#fff0ce30";
  for (let i = 0; i < 5200; i++) g.fillRect(random() * texture.width, random() * texture.height, 1, 1);
  const underside = document.createElement("canvas");
  underside.width = texture.width; underside.height = texture.height;
  const side = underside.getContext("2d");
  side.drawImage(texture, 0, 0);
  side.globalCompositeOperation = "source-atop";
  side.fillStyle = "#1f2028b5"; side.fillRect(0, 0, underside.width, underside.height);
  return {section, pieces: ordered, texture, underside, left, top,
    width: texture.width / density, height: texture.height / density};
}

function polygon(ctx, corners) {
  ctx.beginPath(); ctx.moveTo(corners[0][0], corners[0][1]);
  for (const [x, y] of corners.slice(1)) ctx.lineTo(x, y);
  ctx.closePath();
}

function segment(ctx, a, b) {
  ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
}

export function createStackView(canvas, {onSelect = () => {}} = {}) {
  const ctx = canvas.getContext("2d"), hitCanvas = document.createElement("canvas");
  const hit = hitCanvas.getContext("2d"), textures = new WeakMap();
  let layers = [], selected = 4, spread = 1, yaw = .27, elevation = .6;
  let current = [], pending = 0, down = null, drag = false, disposed = false;
  let bounds = null;
  const abort = new AbortController();
  const event = {signal: abort.signal};
  canvas.style.touchAction = "none";
  canvas.style.cursor = "grab";

  function paint() {
    pending = 0;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!ctx || !w || !h || disposed) return;
    const ratio = Math.min(2.5, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
      canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const bg = ctx.createRadialGradient(w * .43, h * .45, 0, w * .48, h * .5, Math.max(w * .68, h * .8));
    bg.addColorStop(0, "#1d3436"); bg.addColorStop(.62, "#10262a"); bg.addColorStop(1, "#0b1c20");
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    if (!layers.length) return;
    // The stack tilts across a wide viewport, turning upright on a phone.
    const roll = -.45 - clamp((w / h - .95) / .84, 0, 1) * .79;
    const c = Math.cos(roll), s = Math.sin(roll), cy = Math.cos(yaw), sy = Math.sin(yaw);
    const se = Math.sin(elevation), ce = Math.cos(elevation);
    const xx = c * cy + s * se * sy, xy = s * cy - c * se * sy;
    const yx = -c * sy + s * se * cy, yy = -s * sy - c * se * cy;
    const zx = -s * ce, zy = c * ce;
    const {minX, maxX, minY, maxY} = bounds;
    const mx = (minX + maxX) / 2, my = (minY + maxY) / 2;
    const edges = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]];
    // Match origin and axis scale for both phases; zoom accounts for the
    // maximum separation so closing up the stack doesn't magnify the anatomy.
    const range = Math.max(maxX - minX, maxY - minY);
    const physicalRange = Math.abs(layers.at(-1).section.offset - layers[0].section.offset) || 1;
    const separation = (amount, offset) => offset * (1 + amount * range * 1.94 / physicalRange);
    const raw = (x, y, z) => [xx * (x - mx) + yx * (y - my) + zx * z,
      xy * (x - mx) + yy * (y - my) + zy * z];
    const fitted = [layers[0], layers.at(-1)].flatMap(layer =>
      edges.map(([x, y]) => raw(x, y, separation(Math.max(1, spread), layer.section.offset))));
    const xs = fitted.map(p => p[0]), ys = fitted.map(p => p[1]);
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    const marginX = w < 470 ? 20 : 40, marginY = h < 360 ? 22 : 31;
    const scale = Math.min((w - marginX * 2) / Math.max(.01, right - left),
      (h - marginY * 2) / Math.max(.01, bottom - top));
    if (scale <= 0) return;
    const ox = w / 2 - (left + right) * scale / 2, oy = h / 2 - (top + bottom) * scale / 2;
    const project = (x, y, z) => {
      const [u, v] = raw(x, y, z);
      return [ox + u * scale, oy + v * scale];
    };
    current = layers.map((layer, i) => {
      const z = separation(spread, layer.section.offset);
      return {layer, i, z, corners: edges.map(([x, y]) => project(x, y, z)), origin: project(0, 0, z),
        a: xx * scale, b: xy * scale, c: yx * scale, d: yy * scale};
    });
    const backside = [...current].reverse();
    // Dashed tracks follow the same section coordinates from base toward apex.
    ctx.lineWidth = .75; ctx.strokeStyle = "#89aaa231"; ctx.setLineDash([2, 6]);
    ctx.beginPath();
    for (let j = 0; j < 4; j++) segment(ctx, current[0].corners[j], current.at(-1).corners[j]);
    ctx.stroke(); ctx.setLineDash([]);

    for (const item of backside) {
      const {layer, i, corners, origin, a, b, c: ac, d} = item;
      const focus = i === selected;
      polygon(ctx, corners);
      if (focus) {
        ctx.fillStyle = "#64d6d416"; ctx.fill();
        ctx.strokeStyle = "#89e2dcbe"; ctx.lineWidth = 1.1; ctx.stroke();
        // Fine datum ticks are in the plane, so they rotate with the specimen.
        ctx.strokeStyle = "#9fd7ce50"; ctx.lineWidth = .65; ctx.beginPath();
        for (let k = 1; k < 10; k++) {
          const t = k / 10, a0 = corners[0], a1 = corners[1], a3 = corners[3];
          const px = a0[0] + (a1[0] - a0[0]) * t, py = a0[1] + (a1[1] - a0[1]) * t;
          segment(ctx, [px, py], [px + (a3[0] - a0[0]) * .018, py + (a3[1] - a0[1]) * .018]);
        }
        ctx.stroke();
      } else {
        ctx.fillStyle = "#51928c08"; ctx.fill();
        ctx.strokeStyle = "#89b5a923"; ctx.lineWidth = .7; ctx.stroke();
      }
      const tex = layer.texture;
      if (tex) {
        const relief = clamp(scale * .026, 1.65, 6);
        const surface = (picture, shift) => {
          ctx.save();
          ctx.transform(a, b, ac, d, origin[0] + zx * shift, origin[1] + zy * shift);
          ctx.translate(layer.left, layer.top); ctx.scale(1, -1);
          ctx.drawImage(picture, 0, 0, layer.width, layer.height);
          ctx.restore();
        };
        ctx.save();
        // A narrow illustrative edge separates overlapping sheets. The actual
        // sampled surface is exactly at the grid, independent of this relief.
        surface(layer.underside, relief);
        surface(layer.underside, relief * .5);
        surface(tex, 0);
        if (!focus && i > 0) {
          ctx.globalAlpha = .14 * i / Math.max(1, current.length - 1);
          surface(layer.underside, 0);
        }
        ctx.restore();
      }
      if (focus) {
        ctx.lineWidth = 2; ctx.strokeStyle = "#aff3e7"; ctx.beginPath();
        for (let j = 0; j < 4; j++) {
          const corner = corners[j];
          for (const neighbor of [corners[(j + 1) % 4], corners[(j + 3) % 4]]) {
            const dx = neighbor[0] - corner[0], dy = neighbor[1] - corner[1], len = Math.hypot(dx, dy) || 1;
            segment(ctx, corner, [corner[0] + dx / len * 9, corner[1] + dy / len * 9]);
          }
        }
        ctx.stroke();
      }
    }
    // Plane identifiers sit on the free edge of the stack and remain clickable.
    const edge = current[0].corners.reduce((best, p, j, pts) =>
      p[0] * c + p[1] * s > pts[best][0] * c + pts[best][1] * s ? j : best, 0);
    for (const item of current) {
      const focus = item.i === selected;
      if (!focus && spread < .48 && item.i !== 0 && item.i !== layers.length - 1) continue;
      const anchor = item.corners[edge], tx = clamp(anchor[0] + c * 13, 13, w - 15);
      const ty = clamp(anchor[1] + s * 13, 10, h - 10);
      item.label = [tx, ty];
      ctx.font = (focus ? "bold " : "") + "10px Consolas, monospace";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillStyle = focus ? "#a8eade" : "#9eb5b4";
      if (focus) {
        ctx.fillRect(tx - 12, ty - 7, 24, 14);
        ctx.fillStyle = "#112d30";
      }
      ctx.fillText(String(item.i + 1).padStart(2, "0"), tx, ty + .5);
    }
    canvas.dataset.planes = String(layers.length);
    canvas.dataset.selected = String(selected);
  }

  function schedule() {
    if (!pending && !disposed) pending = requestAnimationFrame(paint);
  }
  function pick(x, y) {
    if (!current.length) return;
    const label = current.filter(item => item.label)
      .find(item => Math.hypot(x - item.label[0], y - item.label[1]) < 11);
    if (label) { onSelect(label.i); return; }
    let nearest = null, distance = Infinity;
    for (const item of current) {
      const {a, b, c, d, origin, layer} = item, det = a * d - b * c;
      if (Math.abs(det) < .0001) continue;
      const dx = x - origin[0], dy = y - origin[1];
      const lx = (d * dx - c * dy) / det, ly = (a * dy - b * dx) / det;
      if (lx < bounds.minX || lx > bounds.maxX || ly < bounds.minY || ly > bounds.maxY) continue;
      if (hit && layer.pieces.some(p => hit.isPointInPath(p.fill, lx, ly, "evenodd"))) {
        onSelect(item.i); return;
      }
      const dist = Math.hypot(lx - (bounds.minX + bounds.maxX) / 2, ly - (bounds.minY + bounds.maxY) / 2);
      if (dist < distance) { nearest = item.i; distance = dist; }
    }
    if (nearest !== null) onSelect(nearest);
  }
  canvas.addEventListener("pointerdown", e => {
    if (!e.isPrimary || e.button !== 0) return;
    down = {x:e.clientX, y:e.clientY, yaw, elevation}; drag = false;
    canvas.setPointerCapture(e.pointerId); canvas.style.cursor = "grabbing";
  }, event);
  canvas.addEventListener("pointermove", e => {
    if (!down || !e.isPrimary) return;
    const dx = e.clientX - down.x, dy = e.clientY - down.y;
    if (!drag && Math.hypot(dx, dy) < 4) return;
    drag = true; yaw = (down.yaw + dx * .009) % TAU;
    elevation = clamp(down.elevation + dy * .005, .18, 1.12);
    schedule();
  }, event);
  canvas.addEventListener("pointerup", e => {
    if (!down || !e.isPrimary) return;
    if (!drag) {
      const r = canvas.getBoundingClientRect();
      pick(e.clientX - r.left, e.clientY - r.top);
    }
    down = null; canvas.style.cursor = "grab";
  }, event);
  canvas.addEventListener("lostpointercapture", () => {down = null; canvas.style.cursor = "grab";}, event);
  const observer = new ResizeObserver(schedule);
  observer.observe(canvas);
  schedule();
  return {
    setSections(sections, sharedBounds = null) {
      layers = sections.map(section => {
        if (!textures.has(section)) textures.set(section, buildLayer(section));
        return textures.get(section);
      });
      if (sharedBounds) bounds = sharedBounds;
      else if (layers.length) {
        // Fit to the union of the displayed series. Once seen, an extent is
        // retained so changing a phase cannot shrink the coordinate frame.
        const drawn = layers.filter(layer => layer.texture);
        if (drawn.length) {
          const next = {minX:Math.min(...drawn.map(l => l.left)) - .05, maxX:Math.max(...drawn.map(l => l.left + l.width)) + .05,
            minY:Math.min(...drawn.map(l => l.top - l.height)) - .05, maxY:Math.max(...drawn.map(l => l.top)) + .05};
          bounds = bounds ? {minX:Math.min(bounds.minX, next.minX), maxX:Math.max(bounds.maxX, next.maxX),
            minY:Math.min(bounds.minY, next.minY), maxY:Math.max(bounds.maxY, next.maxY)} : next;
        } else bounds = sections[0].bounds;
      }
      schedule();
    },
    setSelected(index) {
      if (Number.isFinite(index)) selected = clamp(Math.round(index), 0, layers.length ? layers.length - 1 : 8);
      schedule();
    },
    setSpread(value) { if (Number.isFinite(value)) {spread = clamp(value, 0, 1.4); schedule();} },
    resetCamera() { yaw = .27; elevation = .6; schedule(); },
    dispose() {
      disposed = true; observer.disconnect(); abort.abort();
      if (pending) cancelAnimationFrame(pending);
      layers = []; current = [];
    }
  };
}
