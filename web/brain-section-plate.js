// Orthographic cuts through the registered atlas, in millimetres. Part colors
// describe the intersected surfaces; only the vessel ink uses tracer exposure.
// These paired views share a plane. Reuse the raster surfaces while the depth
// slider moves, so each new cut does not allocate another set of GPU buffers.
let lastSection, lastLayers;
const palette = {
  left: ["#cfb1a4", "#bd9a8e", "#ae8780"],
  right: ["#cfb1a4", "#bd9a8e", "#ae8780"],
  cerebellum: ["#bcab97", "#ad9584", "#977c70"],
  stem: ["#d4bda4", "#c3a488", "#ac8a73"]
};
const limit = value => Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

function surface(reference, width, height) {
  const canvas = reference.ownerDocument
    ? reference.ownerDocument.createElement("canvas") : new OffscreenCanvas(width, height);
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function paths(lines, closed) {
  const path = new Path2D();
  for (const points of lines) {
    if (points.length < (closed ? 6 : 4)) continue;
    path.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) path.lineTo(points[i], points[i + 1]);
    if (closed) path.closePath();
  }
  return path;
}

// Build base and fully exposed layers on the same geometry. During replay
// both viewports composite these cached rasters at their own native exposure.
function layers(reference, section) {
  if (lastSection === section) return lastLayers;
  const {uMin, uMax, vMin, vMax} = section.bounds;
  const uSpan = uMax - uMin, vSpan = vMax - vMin;
  const resolution = 960 / Math.max(uSpan, vSpan);
  const width = Math.max(1, Math.round(uSpan * resolution));
  const height = Math.max(1, Math.round(vSpan * resolution));
  const base = lastLayers?.base ?? surface(reference, width, height);
  const tracer = lastLayers?.tracer ?? surface(reference, width, height);
  const open = lastLayers?.open ?? surface(reference, width, height);
  for (const canvas of [base, tracer, open]) {
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
  }
  const tissue = base.getContext("2d"), hot = tracer.getContext("2d"), edges = open.getContext("2d");
  for (const g of [tissue, hot, edges]) {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, width, height);
    g.setTransform(width / uSpan, 0, 0, -height / vSpan, -uMin * width / uSpan, vMax * height / vSpan);
    g.lineJoin = "round";
    g.lineCap = "round";
  }
  // The vascular overlay stays visible where its real cut passes through
  // another structure. Open mesh boundaries are strokes only in the 2D view.
  const ordered = [...section.parts.filter(p => p.kind !== "artery"), ...section.parts.filter(p => p.kind === "artery")];
  for (const part of ordered) {
    const artery = part.kind === "artery";
    if (part.open.length) {
      edges.strokeStyle = artery ? "#d78370" : "#9e867e";
      edges.lineWidth = artery ? 0.48 : 0.42;
      edges.stroke(paths(part.open, false));
    }
    if (!part.closed.length) continue;
    const area = paths(part.closed, true);
    if (artery) {
      for (const [g, fill, rim] of [[tissue, "#ad494b", "#783d42"], [hot, "#ff9a74", "#d75047"]]) {
        g.save();
        g.clip(area, "evenodd");
        g.fillStyle = fill;
        g.fillRect(uMin, vMin, uSpan, vSpan);
        g.strokeStyle = rim;
        g.lineWidth = 0.38;
        g.stroke(area);
        g.restore();
      }
    } else {
      const colors = palette[part.kind];
      if (!colors) continue;
      const grad = tissue.createLinearGradient(uMin, vMax, uMax, vMin);
      grad.addColorStop(0, colors[0]);
      grad.addColorStop(0.56, colors[1]);
      grad.addColorStop(1, colors[2]);
      tissue.fillStyle = grad;
      tissue.fill(area, "evenodd");
      // Edge relief follows only the true intersected boundary, including holes.
      tissue.save();
      tissue.clip(area, "evenodd");
      tissue.strokeStyle = "rgba(79,45,46,0.13)";
      tissue.lineWidth = 2.35;
      tissue.stroke(area);
      tissue.strokeStyle = "rgba(246,214,193,0.68)";
      tissue.lineWidth = 0.51;
      tissue.stroke(area);
      tissue.restore();
    }
  }
  const result = {base, tracer, open, uSpan, vSpan};
  lastSection = section;
  lastLayers = result;
  return result;
}

function composite(g, art, x, y, width, height, exposure, outlines) {
  g.drawImage(art.base, x, y, width, height);
  g.globalAlpha = limit(exposure);
  if (g.globalAlpha) g.drawImage(art.tracer, x, y, width, height);
  g.globalAlpha = 1;
  if (outlines) g.drawImage(art.open, x, y, width, height);
}

// Paint an RGBA cut-plane texture. The caller owns the backing-store dimensions.
// Top left is (uMin,vMax); standard bottom-left texture UVs map 1:1 to the atlas.
export function paintSectionAtlas(canvas, section, {exposure = 0} = {}) {
  if (!canvas || !section || !canvas.width || !canvas.height) return;
  const g = canvas.getContext("2d");
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.imageSmoothingEnabled = true;
  composite(g, layers(canvas, section), 0, 0, canvas.width, canvas.height, exposure, false);
  g.restore();
}

// Keep the same millimetre field of view for all depths of one anatomical plane.
export function drawSectionPlate(canvas, section, exposure = 0, {leftSign = 1} = {}) {
  if (!canvas || !section) return;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (w < 2 || h < 2) return;
  const ratio = Math.min(2, globalThis.devicePixelRatio || 1);
  const width = Math.round(w * ratio), height = Math.round(h * ratio);
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const g = canvas.getContext("2d");
  const art = layers(canvas, section);
  g.save();
  g.setTransform(width / w, 0, 0, height / h, 0, 0);
  const backdrop = g.createRadialGradient(w * 0.48, h * 0.46, 0, w * 0.48, h * 0.46, Math.max(w, h) * 0.68);
  backdrop.addColorStop(0, "#20313a");
  backdrop.addColorStop(1, "#0c1920");
  g.fillStyle = backdrop;
  g.fillRect(0, 0, w, h);
  const inset = w < 165 ? 12 : 17;
  const scale = Math.min((w - 2 * inset) / art.uSpan, (h - 36) / art.vSpan);
  if (scale <= 0) { g.restore(); return; }
  const dw = art.uSpan * scale, dh = art.vSpan * scale;
  const x = (w - dw) / 2, y = (h - dh) / 2 - 2;
  g.imageSmoothingEnabled = true;
  composite(g, art, x, y, dw, dh, exposure, true);

  const sagittal = section.plane === "sagittal", axial = section.plane === "axial";
  const left = sagittal ? "P" : leftSign >= 0 ? "R" : "L";
  const right = sagittal ? "A" : leftSign >= 0 ? "L" : "R";
  g.font = '10px Consolas, monospace';
  g.fillStyle = "#bbccce";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(left, 7, h / 2);
  g.fillText(right, w - 7, h / 2);
  g.fillText(axial ? "A" : "S", w / 2, 8);
  g.fillText(axial ? "P" : "I", w / 2, h - 9);

  const span = 20 * scale, barX = 7, barY = h - 6.5;
  g.strokeStyle = "#acc6c8";
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(barX, barY - 3);
  g.lineTo(barX, barY);
  g.lineTo(barX + span, barY);
  g.lineTo(barX + span, barY - 3);
  g.stroke();
  g.fillStyle = "#a8bdc1";
  g.textAlign = "left";
  g.fillText("20 mm", barX, barY - 9);
  g.restore();
}

