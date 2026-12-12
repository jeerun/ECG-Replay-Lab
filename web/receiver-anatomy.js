import {recordedStudy, checkCirculationStudy} from "./circulation-data.js";

const sides = ["source", "receiver"];

function specimen(side, title) {
  return `<article class="ra-specimen" data-side="${side}">
    <header><h3>${title}</h3><output data-field="stamp">—</output></header>
    <div class="ra-field"><div class="ra-viewport"></div><span class="ra-empty" hidden>Awaiting first receipt</span></div>
    <dl><div><dt>Aortic valve</dt><dd data-field="valve">—</dd></div>
        <div><dt>Aortic pressure</dt><dd data-field="pressure">—</dd></div>
        <div><dt>Cerebral bed</dt><dd data-field="cerebral">—</dd></div></dl>
  </article>`;
}

export function createReceiverAnatomy(host, {seek, setRun, togglePlayback, policyPicker, comparison, getStudies, receiverTitle = "Receiver display", anchor = "#rc-anatomy"} = {}) {
  const compareCosts = comparison === "costs";
  const trialPair = comparison === "trial";
  const windowPair = comparison === "window";
  const fixedPair = trialPair || windowPair;
  const rendererComparison = compareCosts || fixedPair || Boolean(policyPicker);
  host.classList.add("receiver-anatomy");
  host.innerHTML = `<header class="ra-header"><div><h2>Anatomical replay</h2>
    <p>${windowPair ? "Compare retimed displays using the same policy and pulse reads at two adjacent paint costs." : trialPair ? "Compare the last completed frames from the FIFO and Keep latest renderers at the same cursor." : compareCosts ? "Compare the last completed frame at two paint times using the same replay cursor." : policyPicker ? "Inspect the two renderer policies on synchronized anatomy, or compare either one with its native source." : "Compare the source sample with the last frame delivered to the receiver."}</p></div>
    <button type="button" id="ra-toggle" aria-controls="ra-desk" aria-expanded="false" disabled>Open paired anatomy</button></header>
    <div id="ra-desk" hidden><div class="ra-tools">
      <label id="ra-compare-wrap" hidden>Compare <select id="ra-compare"><option value="policies">FIFO / Keep latest</option><option value="source">Source / selected policy</option></select></label>
      <label>View <select id="ra-view"><option value="heart">Aortic valve cutaway</option><option value="section">Coronal brain section</option></select></label>
      <label>Protocol <select id="ra-load"><option value="145">145% resistance</option><option value="75">75% resistance</option></select></label>
      <label id="ra-plane-wrap" hidden>Plane <input id="ra-plane" type="range" min="-30" max="30" step="1" value="10"><output for="ra-plane" id="ra-offset"></output></label>
    </div><p id="ra-source-state" hidden></p><div class="ra-pair">${specimen("source","Native source")}${specimen("receiver","Receiver display")}</div>
    <div class="ra-transport"><button id="ra-play" type="button" aria-pressed="false">Play beat</button><label>Run <select id="ra-run"><option value="reference">Reference</option><option value="stall">Receiver stall</option></select></label>
      <label class="ra-scrub">Replay cursor <input id="ra-time" type="range" min="0" max="840" step="1" value="485"></label>
      <output id="ra-cursor" for="ra-time"></output></div><p id="ra-status" role="status"></p></div>`;
  const el = key => host.querySelector("#ra-" + key);
  if (fixedPair) el("run").closest("label").hidden=true;
  if (compareCosts || fixedPair) el("view").add(new Option("Aortic valve close-up","valve"),1);
  const receiverHeading = host.querySelector('[data-side="receiver"] h3');
  receiverHeading.textContent = receiverTitle;
  if (policyPicker) {
    const label = document.createElement("label"), select = document.createElement("select");
    select.id = "ra-policy";
    for (const [value,title] of policyPicker.options) select.add(new Option(title,value));
    label.append(policyPicker.label + " ",select);
    el("run").closest("label").after(label);
    select.onchange = () => policyPicker.change(select.value);
  }
  if (rendererComparison) {
    if (compareCosts) el("compare").replaceChildren(new Option("Selected / next paint time","costs"), new Option("Source / selected paint time","source"));
    el("load").value = compareCosts ? "145" : "75";
    el("compare-wrap").hidden = fixedPair;
    el("compare").onchange = paint;
    el("source-state").hidden = false;
    host.querySelector('[data-side="receiver"] .ra-empty').textContent = "Awaiting first completed paint";
  }
  const cards = sides.map(side => {
    const card = host.querySelector('[data-side="' + side + '"]');
    return {card, heading:card.querySelector("h3"), port:card.querySelector(".ra-viewport"), empty:card.querySelector(".ra-empty"),
      fields:Object.fromEntries([...card.querySelectorAll("[data-field]")].map(node => [node.dataset.field,node]))};
  });
  let position, studies, models = [], epoch = 0, open = false, linked = false, autoOpen = true;
  function camera(refocus = true) {
    const section = el("view").value === "section", offset = Number(el("plane").value);
    el("plane-wrap").hidden = !section;
    el("offset").textContent = (offset > 0 ? "+" : "") + offset + " mm";
    linked = true;
    try {
      for (const model of models) {
        if (section) model.setSection({axis:"coronal",offset},{animate:false,refocus});
        else { model.setView(el("view").value,{animate:false}); model.setReveal(true); }
      }
    } finally { linked = false; }
  }
  function paint() {
    if (!open || !position) return;
    const {beat,timeMs,heldMs,run} = position;
    el("time").value = String(windowPair ? position.cursorNs : Math.floor(timeMs));
    el("run").value = run;
    if (policyPicker) el("policy").value = position.policy;
    el("cursor").textContent = "Beat " + beat + " · " + Number(timeMs.toFixed(windowPair ? 6 : 3)) + " ms";
    if (!studies) return;
    const study = studies[el("load").value];
    const cardiac = study.heart.beats[beat - 1], cerebral = study.high.beats[beat - 1];
    const sourceMs = Math.floor(timeMs / 4) * 4;
    const frames = compareCosts || fixedPair ? position.comparisonFrames : position.policyFrames && [
      {label:"FIFO", ms:position.policyFrames.fifo}, {label:"Keep latest", ms:position.policyFrames.latest}
    ];
    const showPair = rendererComparison && frames?.length === 2 && el("compare").value !== "source";
    const times = showPair ? frames.map(frame => frame.ms) : [sourceMs, heldMs];
    if (rendererComparison) {
      const native = cardiac.samples[sourceMs / 4];
      el("source-state").textContent = "Native at " + sourceMs + " ms · Aortic valve " + (native.aortic_open ? "open" : "closed") +
        " · " + native.ao_mmhg.toFixed(2) + " mmHg";
      cards[0].heading.textContent = showPair ? frames[0].label : "Native source";
      cards[1].heading.textContent = showPair ? frames[1].label : compareCosts ? frames?.[0]?.label || receiverTitle : receiverTitle + " · " + el("policy").selectedOptions[0].textContent;
      cards[0].empty.textContent = "Awaiting first completed paint";
      if (policyPicker) el("policy").closest("label").hidden = showPair;
    }
    for (const [index, ms] of times.entries()) {
      const {card,port,empty,fields} = cards[index];
      const row = ms === null ? null : cardiac.samples[ms / 4];
      const brain = ms === null ? null : cerebral.samples[ms / 4];
      port.style.visibility = row ? "" : "hidden"; empty.hidden = Boolean(row);
      card.dataset.sampleMs = row ? String(ms) : "";
      card.dataset.valveDifference = String(Boolean(row && row.aortic_open !== cardiac.samples[sourceMs / 4].aortic_open));
      fields.stamp.textContent = row ? ms + " ms" : "—";
      if (row && rendererComparison && (showPair || index === 1)) {
        fields.stamp.textContent += " · age " + Number((timeMs - ms).toFixed(3)) + " ms";
      }
      fields.valve.textContent = row ? (row.aortic_open ? "Open" : "Closed") : "—";
      fields.pressure.textContent = row ? row.ao_mmhg.toFixed(2) + " mmHg" : "—";
      fields.cerebral.textContent = brain ? brain.bed_mmhg.toFixed(2) + " mmHg" : "—";
      if (row) models[index]?.update({heart:row,brain,heartBeat:cardiac,brainBeat:cerebral,
        beat,phase:ms / study.heart.period_ms,period_ms:study.heart.period_ms,events:cardiac.events});
    }

  }
  function release() {
    for (const model of models) model.dispose();
    models = [];
    for (const {port} of cards) {port.replaceChildren(); delete port.dataset.anatomy;}
  }
  let studyRequest, studyHeart;
  function studiesForReplay(heart) {
    if (getStudies) return Promise.resolve(getStudies());
    if (!studyRequest || studyHeart !== heart) {
      studyHeart = heart;
      const request = (async () => {
        const response = await fetch("/api/brain/archive");
        if (!response.ok) throw Error("Could not load the cerebral recording.");
        const archives = {heart,brain:await response.json()};
        return Object.fromEntries([75,145].map(load => [load,checkCirculationStudy(recordedStudy(archives,load),archives)]));
      })();
      studyRequest = request;
      request.catch(() => { if (studyRequest === request) studyRequest = null; });
    }
    return studyRequest;
  }
  async function activate() {
    if (!position || open) return;
    open = true;
    const request = ++epoch;
    el("desk").hidden = false; el("toggle").textContent = "Close anatomy"; el("toggle").setAttribute("aria-expanded","true");
    el("status").textContent = "Loading the anatomical study…";
    try {
      const [library, studiesForStudy] = await Promise.all([import("./studio-scene.js"), studiesForReplay(position.heart)]);
      if (request !== epoch) return;
      studies = studiesForStudy;
      for (const [i,{port}] of cards.entries()) {
        models.push(library.createStudioScene(port,{valveCloseup:compareCosts || fixedPair,onPose:pose => {
          if (linked || !models[1-i]) return;
          linked = true;
          try {models[1-i].applyPose(pose);} finally {linked = false;}
        }}));
      }
      camera(); paint(); el("status").textContent = "";
    } catch (error) {
      if (request !== epoch) return;
      release(); el("status").textContent = "Could not open the anatomical study. " + error.message;
    }
  }
  function close() {
    open = false; epoch++; release();
    el("desk").hidden = true; el("toggle").textContent = "Open paired anatomy"; el("toggle").setAttribute("aria-expanded","false");
  }
  el("toggle").onclick = () => open ? close() : activate();
  el("load").onchange = paint;
  el("play").onclick = () => togglePlayback?.();
  function setPlaying(playing) {
    el("play").textContent = playing ? "Pause" : "Play beat";
    el("play").setAttribute("aria-pressed",String(playing));
  }
  el("view").onchange = () => camera();
  el("plane").oninput = () => camera(false);
  el("time").oninput = () => seek?.(Number(el("time").value));
  el("run").onchange = () => setRun?.(el("run").value);
  function openAtAnchor() {
    if (location.hash === anchor && position) {
      activate();
      requestAnimationFrame(() => host.scrollIntoView({block:"start"}));
    }
  }
  window.addEventListener("hashchange",openAtAnchor);
  document.querySelector('a[href="' + anchor + '"]')?.addEventListener("click",activate);
  for (const {port} of cards) {
    port.addEventListener("keydown",event => {
      if (event.key === "0") {event.preventDefault(); event.stopPropagation(); camera();}
    },true);
  }
  return {setPlaying, studiesForReplay, clear() {
    close(); studies = null; position = null; el("toggle").disabled = true; setPlaying(false);
  }, update(next) {
    position = next; el("toggle").disabled = false;
    if (autoOpen) {autoOpen = false; openAtAnchor();}
    paint();
  }};
}
