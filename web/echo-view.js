import {createEchoImager, beamPoint, ECHO_DEPTH_MM, ECHO_HALF_ANGLE} from "./echo-imaging.js";

const mint = "#91e4cd";
const amber = "#f0bd73";
const mono = '10px Consolas, "Lucida Console", monospace';
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const signedAngle = (value) => (value > 0 ? "+" : "") + value + "°";

function writeRaster(target, raster) {
  if (target.width !== raster.width || target.height !== raster.height) {
    target.width = raster.width;
    target.height = raster.height;
  }
  target.getContext("2d").putImageData(new ImageData(raster.data, raster.width, raster.height), 0, 0);
}

function surface(canvas) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  const scale = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return {ctx, w, h};
}

function plotBox(w, h) {
  return {left: 40, right: w - 14, top: 24, bottom: h - 22};
}

function path(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function drawAxes(ctx, plot, maxY, totalMs, downward) {
  const {left, right, top, bottom} = plot;
  ctx.lineWidth = 1;
  ctx.font = mono;
  ctx.textBaseline = "middle";
  for (let i = 0; i <= 2; i++) {
    const f = i / 2,
      y = top + (bottom - top) * f;
    ctx.strokeStyle = downward ? "rgba(201,211,218,.13)" : "#26373c";
    path(ctx, left, y, right, y);
    ctx.textAlign = "right";
    ctx.fillStyle = "#aab9bc";
    ctx.fillText(String(Math.round((downward ? f : 1 - f) * maxY)), left - 6, y);
  }
  for (let i = 0; i <= 4; i++) {
    const f = i / 4,
      x = left + (right - left) * f;
    ctx.strokeStyle = downward ? "rgba(201,211,218,.1)" : "#26373c";
    path(ctx, x, top, x, bottom);
    ctx.textAlign = i === 4 ? "right" : i === 0 ? "left" : "center";
    ctx.fillStyle = "#aab9bc";
    ctx.fillText(Math.round(totalMs * f) + (i === 4 ? " ms" : ""), x, bottom + 12);
  }
}

function drawCursor(ctx, box, index, last) {
  const x = box.left + ((box.right - box.left) * index) / last;
  ctx.strokeStyle = "#f6d5a0";
  ctx.lineWidth = 1;
  path(ctx, x, box.top - 3, x, box.bottom);
  ctx.fillStyle = "#f6d5a0";
  ctx.beginPath();
  ctx.moveTo(x - 3.5, box.top - 5);
  ctx.lineTo(x + 3.5, box.top - 5);
  ctx.lineTo(x, box.top + 1);
  ctx.fill();
  return x;
}

function makeTrace(ctx, box, rows, key, upper, color) {
  const {left, right, top, bottom} = box;
  ctx.beginPath();
  rows.forEach((s, i) => {
    const x = left + ((right - left) * i) / (rows.length - 1);
    const y = bottom - ((bottom - top) * s[key]) / upper;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.lineTo(right, bottom);
  ctx.lineTo(left, bottom);
  ctx.closePath();
  const gradient = ctx.createLinearGradient(0, top, 0, bottom);
  gradient.addColorStop(0, color + "35");
  gradient.addColorStop(1, color + "06");
  ctx.fillStyle = gradient;
  ctx.fill();
}

function updateEvidence(element, run, source) {
  const r = run.receipt;
  const values = [
    ["Source", source + " · receipt mode " + run.mode],
    [
      "Message passing",
      "Caller PID " +
        r.caller_pid +
        " → worker PID " +
        r.worker_pid +
        " · " +
        r.ipc_messages +
        " exchange",
    ],
    ["Worker compute", r.compute_ns.toLocaleString("en-US") + " ns"],
    ["IPC round trip", r.roundtrip_ns.toLocaleString("en-US") + " ns"],
    [
      "Guest clock · ns",
      ["send " + r.send_ns, "receive " + r.receive_ns, "done " + r.done_ns, "reply " + r.reply_ns].join(
        "  /  ",
      ),
    ],
    ["Native samples", r.sample_count.toLocaleString("en-US") + " rows · 13 beats · 4 ms spacing"],
    ["Waveform SHA-256", r.waveform_sha256],
    ["Guest ELF SHA-256", r.guest_elf_sha256],
  ];
  element.replaceChildren(
    ...values.flatMap(([name, value]) => {
      const term = document.createElement("dt"),
        detail = document.createElement("dd");
      term.textContent = name;
      detail.textContent = value;
      return [term, detail];
    }),
  );
}

export function createEchoView(host, actions) {
  const get = (key) => document.getElementById("echo-" + key);
  const imager = createEchoImager();
  const bmode = get("bmode"),
    motion = get("mmode"),
    flow = get("flow");
  const bRaster = document.createElement("canvas"),
    mRaster = document.createElement("canvas");
  let state = null,
    lastSample = null,
    lastColor = null,
    lastBeat = null,
    lastAngle = null;
  let flowPeak = 100,
    fit = null,
    busy = false,
    live = false;
  const controls = Array.from(host.querySelectorAll("select, button, input")).filter(
    (el) => !["echo-capture", "echo-file", "echo-open", "echo-load"].includes(el.id),
  );
  const setText = (key, value) => {
    const el = get(key);
    if (el.textContent !== String(value)) el.textContent = value;
  };

  function gating() {
    controls.forEach((el) => {
      el.disabled = busy || !state;
    });
    get("open").disabled = busy;
    get("load").disabled = busy;
    get("capture").disabled = busy || !live;
  }

  function scan(s, sample) {
    if (sample !== lastSample || s.color !== lastColor) {
      writeRaster(bRaster, imager.frame(sample, {color: s.color}));
      lastSample = sample;
      lastColor = s.color;
    }
    const {ctx, w, h} = surface(bmode);
    const factor = Math.min((w - 8) / bRaster.width, (h - 8) / bRaster.height);
    const iw = bRaster.width * factor,
      ih = bRaster.height * factor;
    fit = {x: (w - iw) / 2, y: (h - ih) / 2, w: iw, h: ih};
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(bRaster, fit.x, fit.y, iw, ih);
    const a = beamPoint(s.angle, 0),
      b = beamPoint(s.angle, 1);
    ctx.strokeStyle = "rgba(244,199,117,.69)";
    ctx.lineWidth = 1.1;
    ctx.setLineDash([4, 5]);
    path(ctx, fit.x + iw * a.x, fit.y + ih * a.y, fit.x + iw * b.x, fit.y + ih * b.y);
    ctx.setLineDash([]);
    ctx.fillStyle = amber;
    ctx.beginPath();
    ctx.arc(fit.x + iw * b.x, fit.y + ih * b.y, 2.2, 0, 2 * Math.PI);
    ctx.fill();
    const axisX = Math.min(w - (w < 490 ? 70 : 48), fit.x + iw * 0.96);
    ctx.font = mono;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    for (let i = 0; i <= 7; i++) {
      const p = beamPoint(0, i / 7),
        y = fit.y + p.y * ih;
      ctx.strokeStyle = "#63716f";
      path(ctx, axisX, y, axisX + (i % 2 ? 4 : 7), y);
      if (i % 2 === 0 || i === 7) {
        ctx.fillStyle = "#aab4b2";
        ctx.fillText(String(Math.round((i * ECHO_DEPTH_MM) / 7)), axisX + 9, y);
      }
    }
  }

  function paint() {
    if (!state) return;
    const {run, beat, index, angle} = state;
    const selected = run.beats[beat - 1],
      rows = selected.samples,
      sample = rows[index];
    scan(state, sample);
    if (lastBeat !== selected) {
      flowPeak = Math.max(
        100,
        Math.ceil(Math.max(...rows.map((r) => Math.max(r.mitral_ml_s, r.aortic_ml_s))) / 100) * 100,
      );
    }
    if (lastBeat !== selected || angle !== lastAngle) {
      writeRaster(mRaster, imager.mMode(selected, angle));
      lastBeat = selected;
      lastAngle = angle;
    }
    const m = surface(motion),
      mb = plotBox(m.w, m.h);
    m.ctx.imageSmoothingEnabled = true;
    m.ctx.drawImage(mRaster, mb.left, mb.top, mb.right - mb.left, mb.bottom - mb.top);
    drawAxes(m.ctx, mb, ECHO_DEPTH_MM, run.period_ms, true);
    drawCursor(m.ctx, mb, index, rows.length - 1);

    const f = surface(flow),
      fb = plotBox(f.w, f.h);
    drawAxes(f.ctx, fb, flowPeak, run.period_ms, false);
    makeTrace(f.ctx, fb, rows, "aortic_ml_s", flowPeak, mint);
    makeTrace(f.ctx, fb, rows, "mitral_ml_s", flowPeak, amber);
    const x = drawCursor(f.ctx, fb, index, rows.length - 1);
    for (const [key, color] of [
      ["mitral_ml_s", amber],
      ["aortic_ml_s", mint],
    ]) {
      f.ctx.beginPath();
      f.ctx.arc(x, fb.bottom - ((fb.bottom - fb.top) * sample[key]) / flowPeak, 3.2, 0, 2 * Math.PI);
      f.ctx.fillStyle = color;
      f.ctx.fill();
      f.ctx.strokeStyle = "#0c1518";
      f.ctx.stroke();
    }
  }

  function render(next) {
    if (!next?.run) return;
    const {run, beat, index, angle, playing, speed, color, studioHref} = next;
    if (state?.run !== run || state?.provenance !== next.provenance) {
      const opts = run.beats.map((entry, i) => new Option(String(i + 1), String(i + 1)));
      get("beat").replaceChildren(...opts);
      const sources = {
        archive: "QNX recording",
        captured: "New QNX reply",
        imported: "Imported QNX study",
        session: "Restored QNX receipt",
      };
      const source =
        sources[next.provenance] || (run.mode === "live" ? "QNX acquisition" : "QNX recording");
      setText("origin", source);
      setText("identity", "Worker PID " + run.receipt.worker_pid + "  ·  4 ms sample interval");
      get("origin").hidden = false;
      get("identity").hidden = false;
      setText(
        "proof-label",
        "MsgSend → MsgReply · " + (run.receipt.roundtrip_ns / 1000000).toFixed(2) + " ms round trip",
      );
      updateEvidence(get("evidence"), run, source);
    }
    state = next;
    const rows = run.beats[beat - 1].samples,
      sample = rows[index];
    Object.assign(host.dataset, {
      ready: "true",
      index: String(index),
      beat: String(beat),
      load: String(run.step_pct),
      angle: String(angle),
    });
    get("load").value = String(run.step_pct);
    get("beat").value = String(beat);
    get("angle").value = String(angle);
    get("seek").max = String(rows.length - 1);
    get("seek").value = String(index);
    get("seek").setAttribute("aria-valuetext", sample.time_ms + " milliseconds");
    get("speed").value = String(speed);
    get("play").setAttribute("aria-pressed", String(playing));
    get("play").querySelector("span").textContent = playing ? "Pause cine" : "Play cine";
    get("color").setAttribute("aria-pressed", String(color));
    get("flow-scale").hidden = !color;
    setText("angle-value", signedAngle(angle));
    setText("m-angle", "Beam " + signedAngle(angle));
    setText("image-mode", color ? "B + COLOR" : "B MODE");
    setText(
      "phase",
      sample.aortic_open
        ? "Aortic valve open"
        : sample.mitral_open
          ? "Mitral valve open"
          : "Both valves closed",
    );
    setText("volume", sample.lv_ml.toFixed(1));
    setText("aortic", sample.aortic_ml_s.toFixed(1));
    setText("mitral", sample.mitral_ml_s.toFixed(1));
    setText("sample", index + 1 + " / " + rows.length);
    setText("time", sample.time_ms + " ms");
    setText("image-stamp", String(sample.time_ms).padStart(3, "0") + " ms");
    for (const canvas of [motion, flow]) {
      canvas.setAttribute("aria-valuemax", String(run.period_ms));
      canvas.setAttribute("aria-valuenow", String(sample.time_ms));
    }
    if (studioHref) get("studio").setAttribute("href", studioHref);
    get("studio").title = "Open the matching modeled waveform at this beat and sample";
    gating();
    paint();
  }

  function actionEvent(target, type, fn) {
    get(target).addEventListener(type, (event) => {
      if (!busy) fn(event);
    });
  }
  actionEvent("beat", "change", (e) => actions.onBeat(Number(e.target.value)));
  actionEvent("load", "change", (e) => actions.onLoad(Number(e.target.value)));
  actionEvent("angle", "input", (e) => actions.onAngle(Number(e.target.value)));
  actionEvent("seek", "input", (e) => actions.onSeek(Number(e.target.value)));
  actionEvent("speed", "change", (e) => actions.onSpeed(Number(e.target.value)));
  actionEvent("color", "click", () => actions.onColor(!state.color));
  actionEvent("play", "click", () => actions.onPlay());
  actionEvent("capture", "click", () => actions.onCapture());
  actionEvent("cine", "click", () => actions.onCine());
  actionEvent("open", "click", () => get("file").click());
  actionEvent("file", "change", (e) => {
    const file = e.target.files[0];
    if (file) actions.onOpen(file);
    e.target.value = "";
  });
  actionEvent("save", "click", () => actions.onSave());
  for (const key of ["aortic-open", "peak-outflow", "mitral-filling"]) {
    actionEvent(key, "click", () => actions.onEvent(key));
  }
  for (const canvas of [motion, flow]) {
    canvas.addEventListener("pointerdown", (event) => {
      if (!state || busy || event.button !== 0) return;
      const rect = canvas.getBoundingClientRect(),
        plot = plotBox(rect.width, rect.height);
      const x = event.clientX - rect.left,
        y = event.clientY - rect.top;
      if (x < plot.left || x > plot.right || y < plot.top || y > plot.bottom + 16) return;
      const last = state.run.beats[state.beat - 1].samples.length - 1;
      actions.onSeek(Math.round((last * (x - plot.left)) / (plot.right - plot.left)));
    });
    canvas.addEventListener("keydown", (event) => {
      if (!state || busy) return;
      const last = state.run.beats[state.beat - 1].samples.length - 1;
      const target = {ArrowLeft: state.index - 1, ArrowRight: state.index + 1, Home: 0, End: last}[
        event.key
      ];
      if (target === undefined) return;
      event.preventDefault();
      actions.onSeek(clamp(target, 0, last));
    });
  }
  bmode.addEventListener("pointerdown", (event) => {
    if (!state || !fit || busy || event.button !== 0) return;
    const rect = bmode.getBoundingClientRect(),
      apex = beamPoint(0, 0),
      far = beamPoint(0, 1);
    const dx = ((event.clientX - rect.left - fit.x) / fit.w) * bRaster.width - apex.x * bRaster.width;
    const dy = ((event.clientY - rect.top - fit.y) / fit.h) * bRaster.height - apex.y * bRaster.height;
    if (
      dy <= 0 ||
      Math.hypot(dx, dy) >
        Math.hypot((far.x - apex.x) * bRaster.width, (far.y - apex.y) * bRaster.height)
    )
      return;
    const angle = ((Math.atan2(dx, dy) * 180) / Math.PI) * Math.sign(beamPoint(1, 1).x - far.x);
    if (Math.abs(angle) <= ECHO_HALF_ANGLE) actions.onAngle(Math.round(angle));
  });
  get("angle").min = String(-ECHO_HALF_ANGLE);
  get("angle").max = String(ECHO_HALF_ANGLE);
  const resize = new ResizeObserver(paint);
  for (const canvas of [bmode, motion, flow]) resize.observe(canvas);
  gating();
  return {
    render,
    status(text, {busy: pending = false, live: available = false, error = false} = {}) {
      busy = pending;
      live = available;
      const el = get("status");
      el.textContent = text;
      el.dataset.error = String(error);
      host.setAttribute("aria-busy", String(busy));
      gating();
    },
  };
}
