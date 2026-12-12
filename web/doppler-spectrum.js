// Return the signed Doppler spectrum of the complex, uniformly sampled gate signal.
// Column centers are spaced by 2 ms; the 32 ms Hann window is zero-padded to 256.
const FFT_SIZE = 256;
const COLUMN_MS = 2;
const WINDOW_MS = 32;
const FLOOR_DB = -52;

export function decodeIQ(encoded, count) {
  if (!Number.isInteger(count) || count < 2 || count > 10000 || typeof encoded !== "string" ||
      encoded.length !== 4 * Math.ceil(4 * count / 3)) throw Error("Incomplete complex sample buffer.");
  const bytes = atob(encoded);
  if (bytes.length !== count * 4) throw Error("The I/Q sample count differs from the payload.");
  const data = Uint8Array.from(bytes, char => char.charCodeAt(0));
  const view = new DataView(data.buffer);
  const result = new Int16Array(2 * count);
  for (let i = 0; i < result.length; i++) result[i] = view.getInt16(2 * i, true);
  return result;
}

const reverse = new Uint8Array(FFT_SIZE);
const cos = new Float64Array(FFT_SIZE / 2), sin = new Float64Array(FFT_SIZE / 2);
for (let i = 0; i < FFT_SIZE; i++) {
  let bits = i, reversed = 0;
  for (let b = 1; b < FFT_SIZE; b *= 2) {
    reversed = (reversed << 1) | (bits & 1);
    bits >>>= 1;
  }
  reverse[i] = reversed;
  if (i < FFT_SIZE / 2) {
    cos[i] = Math.cos(-2 * Math.PI * i / FFT_SIZE);
    sin[i] = Math.sin(-2 * Math.PI * i / FFT_SIZE);
  }
}

function transform(real, imag) {
  for (let len = 2; len <= FFT_SIZE; len *= 2) {
    const half = len / 2, stride = FFT_SIZE / len;
    for (let base = 0; base < FFT_SIZE; base += len) {
      for (let j = 0; j < half; j++) {
        const a = base + j, b = a + half, k = j * stride;
        const r = real[b] * cos[k] - imag[b] * sin[k];
        const q = real[b] * sin[k] + imag[b] * cos[k];
        real[b] = real[a] - r; imag[b] = imag[a] - q;
        real[a] += r; imag[a] += q;
      }
    }
  }
}

export function signedSpectrum(iq, prfHz) {
  if (![2000, 4000, 8000].includes(prfHz) || iq.length < 4 || iq.length % 2) throw Error("Invalid Doppler sampling grid.");
  const samples = iq.length / 2, hop = prfHz * COLUMN_MS / 1000;
  const windowSize = prfHz * WINDOW_MS / 1000;
  const weights = Float64Array.from({length:windowSize}, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (windowSize - 1)));
  const width = 1 + Math.floor((samples - 1) / hop), height = FFT_SIZE;
  const power = new Float32Array(width * height);
  const real = new Float64Array(FFT_SIZE), imag = new Float64Array(FFT_SIZE);
  let maximum = 0;
  for (let col = 0; col < width; col++) {
    const first = col * hop - windowSize / 2;
    // Unrecorded pulses cannot support a full analysis window at the edges.
    if (first < 0 || first + windowSize > samples) continue;
    real.fill(0); imag.fill(0);
    for (let n = 0; n < windowSize; n++) {
      const pos = first + n;
      const dest = reverse[n];
      real[dest] = weights[n] * iq[2 * pos];
      imag[dest] = weights[n] * iq[2 * pos + 1];
    }
    transform(real, imag);
    for (let y = 0; y < height; y++) {
      const k = (FFT_SIZE / 2 - 1 - y + FFT_SIZE) % FFT_SIZE;
      const p = real[k] * real[k] + imag[k] * imag[k];
      power[y * width + col] = p;
      maximum = Math.max(maximum, p);
    }
  }
  const intensity = new Uint8ClampedArray(power.length);
  if (maximum) for (let i = 0; i < power.length; i++) {
    const decibels = 10 * Math.log10(power[i] / maximum);
    intensity[i] = 255 * (decibels - FLOOR_DB) / -FLOOR_DB;
  }
  return {width, height, intensity, windowMs:WINDOW_MS, floorDb:FLOOR_DB};
}

function raster(spectrum) {
  const {width, height, intensity} = spectrum;
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext("2d"), image = ctx.createImageData(width, height);
  const colors = [[12,22,29],[48,65,72],[115,129,124],[193,199,176],[253,242,206]];
  for (let i = 0; i < intensity.length; i++) {
    const x = intensity[i] * (colors.length - 1) / 255;
    const lo = Math.min(colors.length - 2, Math.floor(x)), f = x - lo;
    for (let c = 0; c < 3; c++) image.data[i*4+c] = colors[lo][c] * (1-f) + colors[lo+1][c] * f;
    image.data[i*4+3] = 255;
  }
  ctx.putImageData(image,0,0);
  return canvas;
}

export function createSpectrumView(canvas, onSeek) {
  const ctx = canvas.getContext("2d");
  let active, field, layer, cursor = 314, projected = false, measured = false, selection = null;
  let area;
  function prepare() {
    if (!active || !field) return;
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const scale = Math.min(2, devicePixelRatio || 1);
    canvas.width = Math.round(w*scale); canvas.height = Math.round(h*scale);
    layer = document.createElement("canvas"); layer.width=canvas.width; layer.height=canvas.height;
    const g=layer.getContext("2d");g.scale(canvas.width/w,canvas.height/h);
    const left=w<550?44:53, right=w-13, top=30, bottom=h-31, span=active.summary.nyquist_cm_s/100;
    const x=t=>left+(right-left)*t/active.period_ms;
    const y=v=>top+(bottom-top)*(1-v/span)/2;
    area={w,h,left,right,top,bottom,x,y};
    g.fillStyle="#0c161d";g.fillRect(0,0,w,h);
    // Align pixel centers to their sample times and signed FFT-bin frequencies.
    const colWidth=(right-left)/(field.width-1), rowHeight=(bottom-top)/field.height;
    g.save();g.beginPath();g.rect(left,top,right-left,bottom-top);g.clip();
    g.imageSmoothingEnabled=true;
    g.drawImage(field,left-colWidth/2,top+rowHeight/2,colWidth*field.width,bottom-top);
    g.restore();
    g.font='11px Consolas,monospace';g.textBaseline="middle";g.textAlign="right";
    for (const f of [1,.5,0,-.5,-1]) {
      const at=y(f*span);
      g.strokeStyle=f===0?"#657278":"#344048";g.lineWidth=f===0?.8:.5;
      g.beginPath();g.moveTo(left,at);g.lineTo(right,at);g.stroke();
      g.fillStyle="#b4c3cb";g.fillText(f===0?"0":(f>0?"+":"−")+(Math.abs(f)*span).toFixed(span<.5?3:2),left-7,at);
    }
    g.textAlign="right";g.fillText("m/s",left-7,12);
    const tick=w<490?200:100;
    for(let t=0;t<=active.period_ms;t+=tick){
      const at=x(t);
      g.strokeStyle="#344048";g.lineWidth=.6;g.beginPath();g.moveTo(at,top);g.lineTo(at,bottom);g.stroke();
      g.textAlign="center";g.fillStyle="#a8bac3";g.fillText((t/1000).toFixed(1),at,bottom+14);
    }
    g.textAlign="right";g.fillText("s",right,bottom+14);
    const open=x(active.ejection_open_ms),close=x(active.ejection_close_ms);
    g.strokeStyle="#5c8888";g.fillStyle="#96c6bc";g.lineWidth=1;
    g.beginPath();g.moveTo(open,20);g.lineTo(close,20);g.moveTo(open,17);g.lineTo(open,24);g.moveTo(close,17);g.lineTo(close,24);g.stroke();
    g.textAlign="center";g.fillText("Ejection",(open+close)/2,11);
    g.save();g.beginPath();g.rect(left,top,right-left,bottom-top);g.clip();
    function velocity(fieldName,color,dash,wrapped) {
      g.strokeStyle=color;g.lineWidth=1.7;g.setLineDash(dash);g.beginPath();let prev=null;
      for (const r of active.frames) {
        const v=r[fieldName]/100;
        const move=prev===null || (wrapped && Math.abs(v-prev)>span);
        if(move)g.moveTo(x(r.time_ms),y(v));else g.lineTo(x(r.time_ms),y(v));
        prev=v;
      }
      g.stroke();g.setLineDash([]);
    }
    if(projected)velocity("projected_cm_s","#71d9c9",[5,3],false);
    if(measured)velocity("measured_cm_s","#f2af90",[],true);
    if(selection && (selection.startMs>0 || selection.endMs<active.period_ms)){
      g.strokeStyle="#a69fef";g.lineWidth=1;g.setLineDash([3,4]);
      for(const t of [selection.startMs,selection.endMs]){
        g.beginPath();g.moveTo(x(t),top);g.lineTo(x(t),bottom);g.stroke();
      }
    }
    g.restore();
  }
  function draw() {
    if(!layer || !area)return;
    const {w,h,top,bottom,x}=area;
    ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(layer,0,0);
    ctx.setTransform(canvas.width/w,0,0,canvas.height/h,0,0);
    const px=x(cursor);ctx.strokeStyle="#ffd381";ctx.lineWidth=1;ctx.setLineDash([2,3]);
    ctx.beginPath();ctx.moveTo(px,top);ctx.lineTo(px,bottom);ctx.stroke();ctx.setLineDash([]);
    ctx.fillStyle="#ffd381";ctx.beginPath();ctx.moveTo(px-4,top-5);ctx.lineTo(px+4,top-5);ctx.lineTo(px,top);ctx.fill();
  }
  function refresh(){prepare();draw();}
  new ResizeObserver(refresh).observe(canvas);
  function pick(e){
    if(!area || !active)return;
    const at=e.clientX-canvas.getBoundingClientRect().left;
    onSeek(Math.round(active.period_ms*Math.max(0,Math.min(1,(at-area.left)/(area.right-area.left)))));
  }
  canvas.addEventListener("pointerdown",e=>{canvas.setPointerCapture(e.pointerId);pick(e);});
  canvas.addEventListener("pointermove",e=>{if(canvas.hasPointerCapture(e.pointerId))pick(e);});
  canvas.addEventListener("keydown",e=>{
    if(!active)return;
    const step=active.frame_ms*(e.shiftKey?10:1);
    const dest={ArrowLeft:cursor-step,ArrowRight:cursor+step,Home:0,End:active.period_ms}[e.key];
    if(dest!==undefined){e.preventDefault();onSeek(dest);}
  });
  return {
    setCase(c,spectrum){active=c;field=raster(spectrum);selection=null;refresh();},
    setOverlays(p,m){projected=p;measured=m;refresh();},
    setWindow(bounds){selection=bounds;refresh();},
    seek(t){cursor=t;draw();},
    snapshot(){return layer ? canvas.toDataURL("image/png") : null;}
  };
}
