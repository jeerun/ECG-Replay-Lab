import { airways } from "./lung-paths.js";

const W = 640, H = 616;
const carina = {x: 312, y: 238};
const accents = [[105, 222, 206], [249, 155, 123]];
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const latest = new WeakMap();
let layers;
let loading;

function tintLayer(atlas, index, color, strength) {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(atlas, index*W, 0, W, H, 0, 0, W, H);
  if (strength) {
    const pixels = ctx.getImageData(0, 0, W, H);
    for (let i = 0; i < pixels.data.length; i += 4) {
      if (!pixels.data[i+3]) continue;
      const luma = 0.25*pixels.data[i] + 0.6*pixels.data[i+1] + 0.15*pixels.data[i+2];
      for (let c = 0; c < 3; c++) {
        const lit = (0.15 + luma/215)*color[c];
        pixels.data[i+c] += (lit - pixels.data[i+c])*strength;
      }
    }
    ctx.putImageData(pixels,0,0);
  }
  return canvas;
}

function getLayers() {
  if (!loading) loading = new Promise((resolve, reject) => {
    const atlas = new Image();
    atlas.onload = () => {
      try {
        layers = {
          tissue: [tintLayer(atlas, 0), tintLayer(atlas, 1)],
          shell: [tintLayer(atlas, 5), tintLayer(atlas, 6)],
          shellTinted: accents.map((c, side) => tintLayer(atlas, side+5, c, 0.80)),
          bronchi: [tintLayer(atlas, 2), tintLayer(atlas, 3)],
          tinted: accents.map((c, side) => tintLayer(atlas, side, c, 0.72)),
          bronchiTinted: accents.map((c, side) => tintLayer(atlas, side+2, c, 0.92)),
          trachea: tintLayer(atlas, 4)
        };
        resolve(layers);
      } catch (error) { reject(error); }
    };
    atlas.onerror = () => reject(new Error("Unable to load the bundled lung atlas"));
    atlas.src = new URL("./lung-atlas.webp", import.meta.url).href;
  });
  return loading;
}

function pointAt(curve, t) {
  const u = clamp(t, 0, 0.9999) * (curve.length-1);
  const i = Math.floor(u), f = u-i;
  return [curve[i][0] + f*(curve[i+1][0]-curve[i][0]), curve[i][1] + f*(curve[i+1][1]-curve[i][1])];
}

// Arrows follow the projected centrelines of the atlas bronchi. Recorded volume
// provides a repeatable transport coordinate; signed native flux sets direction.
function flowArrows(ctx, side, volume, flow) {
  const q = Math.min(1, Math.sqrt(Math.abs(flow)/1100));
  if (q < 0.055) return;
  const rgb = accents[side];
  const phase = volume / 155;
  ctx.strokeStyle = `rgba(${rgb},${0.33+0.58*q})`;
  ctx.fillStyle = `rgba(244,251,246,${0.33+0.62*q})`;
  ctx.lineCap = "round";
  for (let k = 0; k < airways[side].length; k++) {
    const points = airways[side][k];
    const t = 0.09 + 0.83*((phase+k*0.39) % 1);
    const dir = Math.sign(flow);
    const [x,y] = pointAt(points,t);
    const [xPrev,yPrev] = pointAt(points,t-dir*0.055);
    const mag = Math.hypot(x-xPrev,y-yPrev);
    if (mag < 0.15) continue;
    const dx = (x-xPrev)/mag, dy = (y-yPrev)/mag;
    const len = (k ? 4.2 : 8.8)*(0.72+q*0.45), half = len*0.48;
    ctx.lineWidth = k ? 1.4 : 2.7;
    ctx.beginPath();
    ctx.moveTo(x-dx*len*1.55,y-dy*len*1.55);
    ctx.lineTo(x,y);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x+dx*1.4,y+dy*1.4);
    ctx.lineTo(x-dx*len+dy*half, y-dy*len-dx*half);
    ctx.lineTo(x-dx*len-dy*half, y-dy*len+dx*half);
    ctx.fill();
  }
}

function drawSide(ctx, side, volume, flow, showFlow, cutaway) {
  const fill = clamp(volume/350,0,1.18);
  const sx = 0.97+0.12*fill;
  // Expansion stays small near the apex. Below the carina, the diaphragm-facing
  // surface descends farther; the central connection remains in register.
  const syUpper = 0.995+0.022*fill, syLower = 0.98+0.155*fill;
  const dx = carina.x*(1-sx);
  function layer(source, alpha = 1) {
    ctx.globalAlpha = alpha;
    const top = carina.y*(1-syUpper);
    ctx.drawImage(source, 0, 0, W, carina.y, dx, top, W*sx, carina.y*syUpper);
    ctx.drawImage(source, 0, carina.y, W,H-carina.y, dx,carina.y, W*sx,(H-carina.y)*syLower);
    ctx.globalAlpha = 1;
  }
  // The shell has per-pixel alpha from the registered pleural boundary,
  // fissures and viewing angle. Draw once so its translucency is preserved.
  if (cutaway) layer(showFlow ? layers.shellTinted[side] : layers.shell[side]);
  else {
    layer(layers.tissue[side]);
    if (showFlow) layer(layers.tinted[side],0.36+0.55*fill);
  }
  layer(layers.bronchi[side]);
  if (showFlow) {
    const rate = Math.min(1, Math.sqrt(Math.abs(flow)/1100));
    layer(layers.bronchiTinted[side],0.35+0.58*rate);
    ctx.save();
    ctx.translate(carina.x,carina.y);
    ctx.scale(sx,syLower);
    ctx.translate(-carina.x,-carina.y);
    flowArrows(ctx,side,volume,flow);
    ctx.restore();
  }
}

export function drawLungs(canvas, sample) {
  const cssWidth = canvas.clientWidth || 620, cssHeight = canvas.clientHeight || 380;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  const width = Math.round(cssWidth*ratio), height = Math.round(cssHeight*ratio);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  if (!layers) {
    const waiting = latest.has(canvas);
    latest.set(canvas,sample);
    if (!waiting) getLayers().then(() => {
      const state = latest.get(canvas);
      latest.delete(canvas);
      drawLungs(canvas,state);
    }).catch(() => { canvas.dataset.atlas = "unavailable"; });
    return;
  }
  canvas.dataset.atlas = "ready";
  const ctx = canvas.getContext("2d", {willReadFrequently: true});
  ctx.setTransform(ratio,0,0,ratio,0,0);
  ctx.clearRect(0,0,cssWidth,cssHeight);
  const backdrop = ctx.createRadialGradient(cssWidth/2,cssHeight*0.56,cssHeight*0.07,cssWidth/2,cssHeight*0.5,cssHeight*0.72);
  backdrop.addColorStop(0,"#1b2e37");
  backdrop.addColorStop(1,"#0b171e");
  ctx.fillStyle = backdrop;
  ctx.fillRect(0,0,cssWidth,cssHeight);
  const scale = Math.min((cssWidth-16)/710,(cssHeight-5)/680);
  ctx.save();
  ctx.translate((cssWidth-W*scale)/2,Math.max(0,(cssHeight-665*scale)/2));
  ctx.scale(scale,scale);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const show = sample.flowOverlay !== false;
  const cutaway = sample.airwayCutaway === true;
  drawSide(ctx,0,sample.rightMl,sample.rightMlS,show,cutaway);
  drawSide(ctx,1,sample.leftMl,sample.leftMlS,show,cutaway);
  ctx.drawImage(layers.trachea,0,0);
  if (sample.obstructed && show) {
    // A site marker identifies the model branch whose resistance was changed.
    // Its position and size stay fixed; the R multiplier specifies no diameter.
    ctx.save();
    ctx.translate(362,271);
    ctx.rotate(-0.98);
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = "#ffc498";
    for (const sign of [-1,1]) {
      ctx.beginPath();
      ctx.moveTo(-13*sign,-4);
      ctx.lineTo(-16*sign,-4);
      ctx.lineTo(-16*sign,4);
      ctx.lineTo(-13*sign,4);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.restore();
}
