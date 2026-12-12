import {createReceiverAnatomy} from "./receiver-anatomy.js";

const nsPerMs = 1_000_000;
const costText = us => (us / 1000).toFixed(2) + " ms";
const policyName = {fifo:"FIFO", latest:"Keep latest"};
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

export function compareWindowHolds(left, right, policy, beat, load) {
  const startNs = Math.max(left.report.startNs, right.report.startNs);
  const endNs = Math.min(left.report.endNs, right.report.endNs);
  if (endNs <= startNs) throw Error("The two paint costs do not share a completed display interval.");
  const edges = new Set([startNs, endNs]);
  for (const trial of [left, right]) {
    for (const hold of trial.report.policies[policy].holds) {
      if (hold.startNs > startNs && hold.startNs < endNs) edges.add(hold.startNs);
    }
  }
  const ticks = [...edges].sort((a,b) => a - b);
  let first = null;
  for (let i = 0; i + 1 < ticks.length; i++) {
    const cursor = ticks[i];
    const a = left.at(cursor, beat, load)[policy], b = right.at(cursor, beat, load)[policy];
    if (a.open !== b.open) {
      first ??= {startNs:cursor, endNs:ticks[i+1]};
      first.endNs = ticks[i+1];
    } else if (first) break;
  }
  return {startNs, endNs, first};
}

export function createWindowAnatomy(host, {onChange} = {}) {
  let checked = null, left, right, selectionKey, pending, coverage, beat, load, policy, cursorNs;
  let animation = 0, timeline, pendingZoom = false;
  const viewer = createReceiverAnatomy(host, {comparison:"window", anchor:"#pw-pair",
    seek:ns => seek(ns), togglePlayback:play, getStudies:() => left.trial.studies});
  const el = id => host.querySelector("#" + id);
  host.querySelector(".ra-header h2").textContent = "Adjacent paint costs";
  const intro = host.querySelector(".ra-header > div");
  intro.insertAdjacentHTML("beforeend", '<p id="pwa-event" role="status"></p>');
  el("ra-toggle").insertAdjacentHTML("beforebegin", '<button id="pwa-first" type="button">First valve difference</button>');
  host.querySelector(".ra-tools").insertAdjacentHTML("afterbegin",
    '<label>Adjacent cost <select id="pwa-neighbor"></select></label><label>Beat <select id="pwa-beat"></select></label>');
  for (let n = 1; n <= 13; n++) el("pwa-beat").add(new Option(n,n));
  el("ra-view").value = "valve";

  const transport = host.querySelector(".ra-transport");
  transport.insertAdjacentHTML("afterend",
    '<form id="pwa-seek" class="ra-tools"><label>Exact cursor (ns) <input required id="pwa-cursor-ns" inputmode="numeric" size="11" autocomplete="off"></label><button>Go</button></form>' +
    '<details class="ra-tools"><summary>Held QNX jobs</summary><div id="pwa-rows"></div></details>');
  const rows = [0,1].map(() => {
    const block = document.createElement("p");
    el("pwa-rows").append(block);
    return block;
  });
  const slider = el("ra-time"), exact = el("pwa-cursor-ns"), toggle = el("ra-toggle");
  const isOpen = () => toggle.getAttribute("aria-expanded") === "true";
  host.hidden = true;

  function stop() {
    cancelAnimationFrame(animation);
    animation = 0;
    viewer.setPlaying(false);
  }
  function paint() {
    const frames = [left,right].map((point, index) => {
      const frame = point.trial.at(cursorNs, beat, load)[policy];
      const label = costText(point.costUs) + " · #" + frame.slot;
      rows[index].textContent = label + " · stdout line " + frame.lineNumber + " · " + frame.text;
      return {label, ms:frame.sourceMs};
    });
    exact.value = String(cursorNs);
    exact.setCustomValidity("");
    slider.value = String(cursorNs);
    slider.setAttribute("aria-valuetext", String(cursorNs / nsPerMs) + " milliseconds");
    el("ra-load").value = String(load);
    el("pwa-beat").value = String(beat);
    host.dataset.cursorNs = String(cursorNs);
    timeline?.setCursor(cursorNs);
    viewer.update({beat, timeMs:cursorNs / nsPerMs, cursorNs, run:left.file.run, comparisonFrames:frames});
  }
  function seek(ns) {
    if (!checked || !Number.isSafeInteger(ns)) return;
    stop();
    cursorNs = clamp(ns, coverage.startNs, coverage.endNs - 1);
    paint();
    onChange?.();
  }
  function prepare() {
    coverage = timeline ? timeline.prepare(left,right,policy,beat,load)
      : compareWindowHolds(left.trial,right.trial,policy,beat,load);
    cursorNs = clamp(cursorNs, coverage.startNs, coverage.endNs - 1);
    slider.min = String(coverage.startNs);
    slider.max = String(coverage.endNs - 1);
    const {first} = coverage;
    el("pwa-first").disabled = !first;
    const prefix = policyName[policy] + " · " + costText(left.costUs) + " / " + costText(right.costUs) +
      " · beat " + beat + " · " + load + "% · ";
    el("pwa-event").textContent = prefix + (first
      ? "First valve difference at " + first.startNs / nsPerMs + " ms for " + (first.endNs - first.startNs) / nsPerMs + " ms."
      : "Valves agree throughout the common interval. Choose another beat or inspect the held pressures.");
    paint();
    if (pendingZoom && timeline) {timeline.zoomToCursor(); pendingZoom=false;}
  }
  function play() {
    if (!checked) return;
    if (animation) {stop(); onChange?.(); return;}
    const from = cursorNs === coverage.endNs - 1 ? coverage.startNs : cursorNs;
    const origin = performance.now();
    viewer.setPlaying(true);
    function advance(now) {
      cursorNs = Math.min(coverage.endNs - 1, from + Math.floor((now - origin) * nsPerMs / 4));
      paint();
      if (cursorNs === coverage.endNs - 1) {stop(); onChange?.();}
      else animation = requestAnimationFrame(advance);
    }
    animation = requestAnimationFrame(advance);
  }
  el("ra-play").title = "Replay the shared interval at quarter speed";
  el("pwa-first").onclick = () => {
    if (!coverage?.first) return;
    seek(coverage.first.startNs);
    openPair();
  };
  function openPair() {if (!isOpen()) toggle.click();}
  el("pwa-neighbor").onchange = () => {
    stop();
    right = checked.points.find(point => point.costUs === Number(el("pwa-neighbor").value));
    prepare(); onChange?.();
  };
  el("pwa-beat").onchange = () => {stop(); beat = Number(el("pwa-beat").value); prepare(); onChange?.();};
  el("ra-load").addEventListener("change", () => {stop(); load = Number(el("ra-load").value); prepare(); onChange?.();});
  toggle.addEventListener("click", () => {if (!isOpen()) stop(); onChange?.();});
  el("ra-plane").addEventListener("input", () => onChange?.());
  el("ra-view").addEventListener("change", () => onChange?.());
  document.addEventListener("visibilitychange", () => {if (document.hidden && animation) {stop(); onChange?.();}});
  exact.oninput = () => exact.setCustomValidity("");
  el("pwa-seek").onsubmit = e => {
    e.preventDefault();
    const ns = Number(exact.value);
    if (!/^\d+$/.test(exact.value) || !Number.isSafeInteger(ns) || ns < coverage.startNs || ns >= coverage.endNs) {
      exact.setCustomValidity("Choose a whole nanosecond inside the common replay interval."); exact.reportValidity(); return;
    }
    seek(ns);
  };

  if (host.hasAttribute("data-interval-timeline")) {
    import("./policy-interval-view.js").then(({createIntervalView}) => {
      timeline=createIntervalView(host,{seek,show:openPair,onZoom:onChange});
      if (checked) prepare();
    }).catch(error => {
      const warning=document.createElement("p");
      warning.setAttribute("role","status");
      warning.textContent="Could not load the disagreement timeline. "+error.message;
      intro.append(warning);
    });
  }

  return {
    restore(params) {pending = new URLSearchParams(params); pendingZoom=params.get("pairZoom")==="1";},
    link(params) {
      if (!checked) return;
      if (pendingZoom || timeline?.zoomed) params.set("pairZoom","1");
      params.set("pairNeighbor", right.costUs);
      params.set("pairBeat", beat); params.set("pairLoad", load);
      params.set("pairCursorNs", cursorNs); params.set("pairView", el("ra-view").value);
      params.set("pairPlane", el("ra-plane").value); params.set("pairOpen", isOpen() ? "1" : "0");
    },
    update(next, selection) {
      if (!next || !selection) {
        stop(); viewer.clear(); timeline?.clear(); checked = null; left = right = coverage = selectionKey = null;
        host.hidden = true; return;
      }
      const key = [selection.costUs, selection.policy, selection.beat, selection.load, selection.cursorNs].join(".");
      if (next === checked && key === selectionKey && !pending) return;
      const wasOpen = isOpen();
      stop();
      if (checked && next !== checked) viewer.clear();
      const retainedNeighbor = next === checked ? right?.costUs : null;
      checked = next; selectionKey = key; host.hidden = false;
      left = checked.points.find(point => point.costUs === selection.costUs);
      const index = checked.points.indexOf(left);
      const neighbors = [checked.points[index-1], checked.points[index+1]].filter(Boolean);
      const optional = name => {
        const value = pending?.get(name);
        return value != null && /^-?\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
      };
      right = neighbors.find(p => p.costUs === (optional("pairNeighbor") ?? retainedNeighbor)) ?? neighbors[0];
      el("pwa-neighbor").replaceChildren(...neighbors.map(point => new Option(costText(point.costUs),point.costUs)));
      el("pwa-neighbor").value = right.costUs;
      beat = optional("pairBeat") ?? selection.beat;
      if (beat < 1 || beat > 13) beat = selection.beat;
      load = optional("pairLoad") ?? selection.load;
      if (![75,145].includes(load)) load = selection.load;
      cursorNs = optional("pairCursorNs") ?? selection.cursorNs;
      policy = selection.policy;
      const view = pending?.get("pairView"), plane = optional("pairPlane");
      const previousView = el("ra-view").value, previousPlane = el("ra-plane").value;
      if (["heart","valve","section"].includes(view)) el("ra-view").value = view;
      if (plane !== null && Math.abs(plane) <= 30) el("ra-plane").value = plane;
      if (isOpen() && previousView !== el("ra-view").value) el("ra-view").onchange();
      else if (isOpen() && previousPlane !== el("ra-plane").value) el("ra-plane").oninput();
      const open = pending?.get("pairOpen");
      pending = null;
      prepare();
      const requestedOpen = open === "1" || (open !== "0" && (wasOpen || isOpen()));
      if (requestedOpen !== isOpen()) toggle.onclick();
    }
  };
}
