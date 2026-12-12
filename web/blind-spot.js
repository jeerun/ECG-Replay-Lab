import {alternateDipole, orthogonalPair, leadVoltage, sampleBeat, CYCLE_MS} from "./cardiac-model.js";

// Render both histories on one fixed gain so switching sources cannot rescale a difference away.
function makeWitnessScope(canvas) {
  const context = canvas.getContext("2d");
  const scale = 2.5;
  let previousPair, previousDelay, signals;
  return (pair, witness, sample) => {
    const delay = sample.qrsOnsetMs - 100;
    if (delay !== previousDelay || pair !== previousPair) {
      previousPair = pair;
      previousDelay = delay;
      signals = [[], []];
      for (let t = 0; t <= CYCLE_MS; t += 3) {
        const a = sampleBeat(t, delay).dipole;
        signals[0].push(leadVoltage(a, witness));
        signals[1].push(leadVoltage(alternateDipole(a, pair), witness));
      }
    }
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!context || w < 1 || h < 1) return;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.round(w * pixelRatio), height = Math.round(h * pixelRatio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    context.clearRect(0, 0, w, h);
    const x = t => 3 + (w - 6) * t / CYCLE_MS;
    const y = v => h / 2 - v * (h - 6) / (2 * scale);
    context.lineWidth = 1;
    context.strokeStyle = "#30494c";
    context.beginPath();
    for (let t = 0; t < CYCLE_MS; t += 100) {
      context.moveTo(x(t), 0); context.lineTo(x(t), h);
    }
    for (const v of [-2,-1,0,1,2]) {
      context.moveTo(0,y(v)); context.lineTo(w,y(v));
    }
    context.stroke();
    signals.forEach((signal, index) => {
      context.strokeStyle = ["#8bdac6","#ffbd77"][index];
      context.lineWidth = 1.6;
      context.beginPath();
      signal.forEach((v,i) => { if (i === 0) context.moveTo(x(0), y(v)); else context.lineTo(x(3*i), y(v)); });
      context.stroke();
    });
    context.strokeStyle = "#d2d8d5";
    context.lineWidth = 1;
    context.setLineDash([2,3]);
    context.beginPath(); context.moveTo(x(sample.timeMs),0); context.lineTo(x(sample.timeMs),h); context.stroke();
    context.setLineDash([]);
  };
}

export function setupBlindSpot(host) {
  host.classList.add("blind-spot");
  host.innerHTML = `<h2>Single-lead blind spot</h2>
    <p>Switch the source. Compare the same beat on the selected lead and a perpendicular lead.</p>
    <div class="blind-switch" role="group" aria-label="Modeled electrical source">
      <button type="button" data-source="A" aria-pressed="true">Source A</button>
      <button type="button" data-source="B" aria-pressed="false">Source B</button>
    </div>
    <button type="button" class="witness-toggle" aria-expanded="false">Reveal second lead</button>
    <div class="witness" hidden><div class="blind-row"><span>Lead difference · B − A</span><span>a.u.</span></div>
      <div class="difference"><span>Selected</span><meter min="0" max="2.5" value="0"></meter><output>0.000</output></div>
      <div class="difference orthogonal"><span>Perpendicular</span><meter min="0" max="2.5" value="0"></meter><output>0.000</output></div>
      <div class="witness-key"><span>Second lead</span><i>A</i><i>B</i></div>
      <canvas class="witness-wave" role="img" aria-label="Perpendicular lead waveforms for sources A and B over one beat, drawn with identical gain"></canvas>
      <div class="witness-units"><span>0 ms</span><span>±2.5 a.u.</span><span>840 ms</span></div></div>`;
  const sourceButtons = Array.from(host.querySelectorAll("[data-source]"));
  const reveal = host.querySelector(".witness-toggle");
  const panel = host.querySelector(".witness");
  const outputs = [...host.querySelectorAll("output")];
  const meters = [...host.querySelectorAll("meter")];
  meters.forEach((meter, index) => meter.setAttribute("aria-label", ["Selected lead difference magnitude","Perpendicular lead difference magnitude"][index]));
  const drawWave = makeWitnessScope(host.querySelector(".witness-wave"));
  let source = "A";
  for (const button of sourceButtons) button.addEventListener("click", () => {
    source = button.dataset.source;
    for (const other of sourceButtons) other.setAttribute("aria-pressed", String(other === button));
    host.dispatchEvent(new Event("sourcechange", {bubbles:true}));
  });
  reveal.addEventListener("click", () => {
    panel.hidden = !panel.hidden;
    reveal.setAttribute("aria-expanded", String(!panel.hidden));
    reveal.textContent = panel.hidden ? "Reveal second lead" : "Hide second lead";
    host.dispatchEvent(new Event("sourcechange", {bubbles:true}));
  });
  return {observe(sample, pair) {
    const a = sample.dipole;
    const b = alternateDipole(a, pair);
    if (!panel.hidden) {
      const witness = orthogonalPair(pair);
      drawWave(pair, witness, sample);
      for (const [index, lead] of [pair, witness].entries()) {
        const delta = leadVoltage(b, lead) - leadVoltage(a, lead);
        const reading = Math.abs(delta) < 0.0005 ? "0.000" : (delta > 0 ? "+" : "") + delta.toFixed(3);
        outputs[index].value = reading;
        meters[index].value = Math.abs(delta);
      }
    }
    return source === "B" ? b : a;
  }};
}
