import {nearestEvent} from "./studio-trigger-scope-data.js";

const signed = (value, digits = 0) => (value < 0 ? "−" : value > 0 ? "+" : "") + Math.abs(value).toFixed(digits);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const landmarks = [
  {id:"onset", label:"Onset", field:"startMs"},
  {id:"confirm", label:"Confirm", field:"triggerMs"},
  {id:"peak", label:"Peak |Δ|", field:"peakMs"},
  {id:"end", label:"Last", field:"endMs"}
];

function ruleLabel(rule) {
  const operator = {absolute:"|Δ| ≥ ", above:"Δ ≥ +", below:"Δ ≤ −"};
  return operator[rule.direction] + rule.thresholdMmhg + " mmHg · " + rule.holdMs + " ms hold";
}

function pressureExtent(maximum) {
  const scale = 10 ** Math.floor(Math.log10(Math.max(maximum, 1e-8)));
  const multiple = [1, 2, 2.5, 5, 10].find(value => value*scale >= maximum);
  return (multiple || 10)*scale;
}

function createScopeChart(canvas, seek) {
  const context = canvas.getContext("2d");
  const background = document.createElement("canvas");
  const bg = background.getContext("2d");
  const left = 33, right = 10, top = 19, bottom = 22;
  let study, event, row, width = 0, height = 0, dpi = 1, extent = 1;
  const x = offset => left + (offset+study.radiusMs)/(2*study.radiusMs)*(width-left-right);
  const y = value => top + (1-value/extent)*0.5*(height-top-bottom);

  function line(pen, ax, ay, bx, by) {
    pen.beginPath(); pen.moveTo(ax,ay); pen.lineTo(bx,by); pen.stroke();
  }
  function trace(samples) {
    bg.beginPath();
    samples.forEach((sample, i) => {
      const px = x(sample.relativeMs), py = y(sample.deltaMmhg);
      if (i === 0) bg.moveTo(px,py); else bg.lineTo(px,py);
    });
    bg.stroke();
  }
  function redraw() {
    if (!width || !height || !event) return;
    context.setTransform(1,0,0,1,0,0);
    context.drawImage(background,0,0);
    if (!row) return;
    context.setTransform(dpi,0,0,dpi,0,0);
    const px = x(row.relativeMs), py = y(row.deltaMmhg);
    context.lineWidth = 1; context.strokeStyle = "#eef5df";
    context.setLineDash([2,3]); line(context,px,top,px,height-bottom);
    context.setLineDash([]); context.fillStyle = "#f8d49a"; context.lineWidth = 1.5;
    context.beginPath(); context.arc(px,py,3.5,0,Math.PI*2); context.fill(); context.stroke();
  }
  function grid() {
    if (!study || !event) return;
    width = canvas.clientWidth; height = canvas.clientHeight;
    if (width <= left+right || height <= top+bottom) return;
    dpi = Math.min(2,window.devicePixelRatio || 1);
    canvas.width = background.width = Math.round(width*dpi);
    canvas.height = background.height = Math.round(height*dpi);
    bg.setTransform(dpi,0,0,dpi,0,0);
    bg.fillStyle = "#0c1b21"; bg.fillRect(0,0,width,height);
    const xmax = width-right, ymax = height-bottom;
    const radius = study.radiusMs;
    extent = pressureExtent(study.maxAbsMmhg);
    bg.font = '10px Consolas, "Courier New", monospace';
    bg.textBaseline = "middle"; bg.setLineDash([]);
    for (let i = -4; i <= 4; i++) {
      const tick = i*extent/4, py = y(tick);
      bg.lineWidth = i === 0 ? 1 : .7;
      bg.strokeStyle = i === 0 ? "#647e7f" : i%2 === 0 ? "#2b454d" : "#1a323a";
      line(bg,left,py,xmax,py);
      if (i === -4 || i === 4 || i === 0) {
        bg.textAlign = "right"; bg.fillStyle = "#b4c8c4";
        bg.fillText(String(Number(tick.toPrecision(3))).replace("-","−"),left-4,py);
      }
    }
    for (let offset = -radius; offset <= radius; offset += study.stepMs) {
      const px = x(offset), major = offset % 20 === 0;
      bg.strokeStyle = major ? "#304a50" : "#172e36"; bg.lineWidth = major ? .75 : .55;
      line(bg,px,top,px,ymax);
      if (offset % 40 === 0) {
        bg.textAlign = offset === -radius ? "left" : offset === radius ? "right" : "center";
        bg.fillStyle = offset === 0 ? "#d2dfd6" : "#b4c8c4";
        bg.fillText(signed(offset)+(offset === radius ? " ms" : ""),px,ymax+11);
      }
    }
    bg.textAlign = "left"; bg.fillStyle = "#b5c9c3";
    bg.fillText("Δ mmHg",5,8);
    const direction = study.rule.direction, threshold = study.rule.thresholdMmhg;
    const levels = direction === "absolute" ? [-threshold,threshold] : [direction === "above" ? threshold : -threshold];
    bg.strokeStyle = "#c59882"; bg.lineWidth = 1; bg.setLineDash([4,4]);
    for (const level of levels) line(bg,left,y(level),xmax,y(level));
    bg.setLineDash([]);
    const onset = event.startMs-event.triggerMs, end = event.endMs-event.triggerMs;
    const from = x(clamp(onset,-radius,radius)), until = x(clamp(end,-radius,radius));
    bg.fillStyle = "#f3be7720"; bg.fillRect(from,top,Math.max(.75,x(0)-from),ymax-top);
    bg.strokeStyle = "#b4cabe"; bg.setLineDash([2,3]); line(bg,x(0),top,x(0),ymax); bg.setLineDash([]);
    bg.fillStyle = "#c0d7ca"; bg.textAlign = "center"; bg.fillText("TRIGGER",x(0),8);
    bg.save(); bg.beginPath(); bg.rect(left-1,top-1,xmax-left+2,ymax-top+2); bg.clip();
    bg.lineJoin = "round"; bg.lineCap = "round";
    bg.strokeStyle = "#7ac4b37a"; bg.lineWidth = 1;
    for (const other of study.events) if (other !== event) trace(other.samples);
    bg.strokeStyle = "#ffd18e"; bg.lineWidth = 2.15; trace(event.samples);
    bg.fillStyle = "#ffda9d";
    for (const sample of event.samples) {
      bg.beginPath(); bg.arc(x(sample.relativeMs),y(sample.deltaMmhg),1.4,0,2*Math.PI); bg.fill();
    }
    bg.restore();
    // Edge-clipped intervals keep their true endpoints in the landmark controls.
    const peak = event.samples.find(sample => sample.timeMs === event.peakMs);
    if (peak) {
      const px = x(peak.relativeMs), py = y(peak.deltaMmhg);
      bg.fillStyle = "#102027"; bg.strokeStyle = "#f7ca8a"; bg.lineWidth = 1.5;
      bg.beginPath(); bg.moveTo(px,py-4); bg.lineTo(px+4,py); bg.lineTo(px,py+4);
      bg.lineTo(px-4,py); bg.closePath(); bg.fill(); bg.stroke();
    }
    bg.strokeStyle = "#d6af78"; bg.lineWidth = 1.4;
    line(bg,from,ymax-2,until,ymax-2);
    if (onset >= -radius) line(bg,from,ymax-7,from,ymax-2);
    if (end <= radius) line(bg,until,ymax-7,until,ymax-2);
    redraw();
  }
  function seekAt(eventX) {
    if (!event || width <= left+right) return;
    const rect = canvas.getBoundingClientRect();
    const local = (eventX-rect.left)/rect.width*width;
    if (local < left-1 || local > width-right+1) return;
    const relative = ((local-left)/(width-left-right)*2-1)*study.radiusMs;
    const ms = Math.round(relative/study.stepMs)*study.stepMs;
    const sample = event.samples.find(sample => sample.relativeMs === ms);
    if (sample) seek(event.beat,sample.timeMs);
  }
  canvas.addEventListener("pointerdown", e => { if(e.button === 0) { canvas.focus({preventScroll:true}); seekAt(e.clientX); } });
  canvas.addEventListener("keydown", e => {
    if (!event || !["ArrowLeft","ArrowRight","Home","End"].includes(e.key)) return;
    const samples = event.samples;
    const current = row || samples.find(sample => sample.relativeMs === 0);
    const index = samples.indexOf(current);
    const to = e.key === "Home" ? 0 : e.key === "End" ? samples.length-1 :
      clamp(index+(e.key === "ArrowLeft" ? -1 : 1),0,samples.length-1);
    e.preventDefault(); seek(event.beat,samples[to].timeMs);
  });
  const observer = new ResizeObserver(grid);
  observer.observe(canvas);
  return {
    configure(next, chosen) { study = next; event = chosen; row = null; grid(); },
    cursor(sample) { if (sample !== row) { row = sample; redraw(); } },
    dispose() { observer.disconnect(); }
  };
}

export function createTriggerScope(host,{onEvent,onSample,onInspectRule,onExport}) {
  host.classList.add("trigger-scope");
  host.innerHTML = '<header class="scope-head"><h3>Trigger scope</h3><div class="scope-actions"><button type="button" id="scope-export">Export CSV</button><button type="button" id="scope-rule" title="Inspect the breakpoint rule and QNX receipt">Rule &amp; receipt ↗</button></div></header>'+
    '<div class="scope-condition"><span id="scope-rule-value"></span><span id="scope-proof">Checking evidence</span></div>'+
    '<p id="scope-empty" role="status">Opening the paired pressure study…</p>'+
    '<div class="scope-work" hidden><div class="scope-nav"><label for="scope-event">Stop</label>'+
    '<select id="scope-event"></select><button type="button" id="scope-prev" aria-label="Previous stop">‹</button>'+
    '<button type="button" id="scope-next" aria-label="Next stop">›</button></div>'+
    '<div class="scope-plot"><canvas id="scope-chart" tabindex="0" role="slider" aria-label="Sample time on the selected signed pressure difference trace" aria-describedby="scope-chart-help"></canvas></div>'+
    '<span class="scope-sr" id="scope-chart-help">Traces align on rule confirmation. Use the arrow keys to seek by one sample. Home and End seek to the first and last sample in the visible window.</span>'+
    '<div class="scope-legend"><span class="scope-selected">Selected</span><span class="scope-all" id="scope-population"></span><span class="scope-hold">Hold</span><span class="scope-threshold">Threshold</span></div>'+
    '<div id="scope-cursor"><span class="scope-cursor-title">Cursor</span><span id="scope-cursor-time"></span><strong id="scope-cursor-pressure"></strong></div>'+
    '<div class="scope-jumps" role="group" aria-label="Seek to a qualifying interval milestone"></div></div>';
  const get = id => host.querySelector("#scope-"+id);
  const chart = get("chart"), plot = createScopeChart(chart,onSample);
  const navigator = get("event"), prev = get("prev"), next = get("next");
  const work = host.querySelector(".scope-work"), empty = get("empty"), proof = get("proof");
  const jumps = host.querySelector(".scope-jumps");
  let study, selection = -1, cursorBeat = null, cursorMs = null;
  let previousRow;
  for (const mark of landmarks) {
    const button = document.createElement("button");
    button.type = "button"; button.id = "scope-"+mark.id;
    const name = document.createElement("span"), value = document.createElement("strong");
    name.textContent = mark.label; button.append(name,value);
    button.onclick = () => {
      const event = study?.events[selection];
      if (event) onSample(event.beat,event[mark.field]);
    };
    jumps.append(button);
  }
  function updateCursor() {
    const event = study?.events[selection];
    if (!event) return;
    const sample = cursorBeat === event.beat ? event.samples.find(entry => entry.timeMs === cursorMs) : undefined;
    if (previousRow === sample && sample) return;
    previousRow = sample; plot.cursor(sample);
    host.dataset.inWindow = String(Boolean(sample));
    chart.setAttribute("aria-valuenow",String(sample?.timeMs ?? event.triggerMs));
    if (sample) {
      get("cursor-time").textContent = sample.timeMs+" ms · T"+signed(sample.relativeMs)+" ms";
      get("cursor-pressure").textContent = signed(sample.deltaMmhg,2)+" mmHg";
      chart.setAttribute("aria-valuetext","Beat "+event.beat+", "+sample.timeMs+" milliseconds, "+signed(sample.deltaMmhg,2)+" millimetres of mercury");
    } else {
      get("cursor-time").textContent = cursorBeat === null ? "Awaiting replay cursor" : "Beat "+cursorBeat+" · "+cursorMs+" ms";
      get("cursor-pressure").textContent = cursorBeat === null ? "—" : "Outside window";
      chart.setAttribute("aria-valuetext","Replay cursor outside the selected event window. Arrow keys seek from its confirmation.");
    }
    for (const mark of landmarks) {
      const active = cursorBeat === event.beat && cursorMs === event[mark.field];
      get(mark.id).dataset.current = String(active);
    }
  }
  function selectEvent(index, force = false) {
    if (!Number.isInteger(index) || !study?.events[index] || (selection === index && !force)) return;
    selection = index; previousRow = null;
    const event = study.events[index];
    navigator.value = String(index); prev.disabled = index === 0; next.disabled = index === study.events.length-1;
    chart.setAttribute("aria-valuemin",String(event.samples[0].timeMs));
    chart.setAttribute("aria-valuemax",String(event.samples.at(-1).timeMs));
    for (const mark of landmarks) {
      const ms = event[mark.field], button = get(mark.id);
      button.lastElementChild.textContent = ms+" ms";
      button.title = mark.label+" · beat "+event.beat+", "+ms+" ms ("+signed(ms-event.triggerMs)+" ms relative to confirmation)";
    }
    plot.configure(study,event); updateCursor();
  }
  function choose(index) {
    if (!study?.events[index]) return;
    selectEvent(index); onEvent(index);
  }
  navigator.onchange = () => choose(Number(navigator.value));
  prev.onclick = () => choose(selection-1);
  next.onclick = () => choose(selection+1);
  get("rule").onclick = () => onInspectRule();
  get("export").onclick = () => onExport();
  function setStudy(value) {
    if (study === value) return;
    study = value; selection = -1; previousRow = null;
    navigator.replaceChildren(); get("rule").disabled = !value; get("export").disabled = !value;
    get("rule-value").textContent = value ? ruleLabel(value.rule) : "";
    const events = value?.events || [];
    const filled = events.length > 0;
    empty.hidden = filled; work.hidden = !filled;
    if (!filled) {
      empty.textContent = value ? "No confirmed stops for this rule. Adjust the threshold or hold to inspect a trace." : "Opening the paired pressure study…";
      plot.configure(null,null); return;
    }
    const options = events.map((event,index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = (index+1)+"/"+events.length+" · Beat "+event.beat+" · "+event.triggerMs+" ms";
      return option;
    });
    navigator.replaceChildren(...options);
    get("population").textContent = events.length+" aligned "+(events.length === 1 ? "stop" : "stops");
    selectEvent(Math.max(0,nearestEvent(events,cursorBeat,cursorMs)),true);
  }
  function setCursor(beat,timeMs) {
    const changedBeat = beat !== cursorBeat;
    cursorBeat = beat; cursorMs = timeMs;
    if (!study?.events.length) return;
    if (changedBeat && study.events[selection]?.beat !== beat) {
      const nearest = nearestEvent(study.events,beat,timeMs);
      if (nearest !== -1 && nearest !== selection) { selectEvent(nearest); return; }
    }
    updateCursor();
  }
  function setProof(state) {
    const kind = state?.kind || "none", label = state?.label || "Host scan";
    proof.dataset.kind = kind; proof.textContent = label;
  }
  setStudy(null); setProof(null);
  return {setStudy,setCursor,setProof,selectEvent,dispose:plot.dispose};
}
