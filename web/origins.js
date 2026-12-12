import {prepareTransit} from "./transit-data.js";
import {prepareOrigins} from "./origin-model.js";
import {checkOriginProof, rowBalance} from "./origin-proof.js";
import {createOriginView} from "./origin-view.js";

const root = document.querySelector("#origin-app");
const query = new URLSearchParams(location.search);
const initialFragment = location.hash;
const ciAvailable = Boolean(document.querySelector('meta[name="paired-ci"]'));
const bundleAvailable = ciAvailable && Boolean(document.querySelector('meta[name="paired-ci-bundle"]'));
const windowFragments = ["#timing-margin", "#tolerance-sweep", "#paired-replay"];
if (ciAvailable) windowFragments.push("#paired-ci");

function gateCursor(sample, open = false) {
  if (!ciAvailable || workspace !== "window" || (!open && location.hash !== "#paired-ci")) return;
  const ms = String(sample * origins.sampleMs);
  const url = new URL(location.href);
  if (url.hash === "#paired-ci" && url.searchParams.get("readout") === ms) return;
  url.hash = "paired-ci";
  url.searchParams.set("readout", ms);
  history.replaceState(null, "", url);
}

function closeGate() {
  const url = new URL(location.href);
  url.searchParams.delete("readout");
  if (url.hash === "#paired-ci") url.hash = "paired-replay";
  history.replaceState(null, "", url);
}
const sectionAvailable=Boolean(document.querySelector('meta[name="anatomical-section"]'));
let sectionSettings=null;
if (sectionAvailable && query.getAll("section").length===1 && ["axial","coronal","sagittal"].includes(query.get("section"))) {
  sectionSettings={plane:query.get("section")};
  if (query.getAll("depth").length===1 && /^-?\d+$/.test(query.get("depth")) && Number.isSafeInteger(Number(query.get("depth"))))
    sectionSettings.depth=Number(query.get("depth"));
}
function sectionParams(params) {
  if (sectionSettings) {
    params.set("section",sectionSettings.plane);
    if (Number.isInteger(sectionSettings.depth)) params.set("depth",String(sectionSettings.depth));
  }
}
function sectionEdited(next) {
  sectionSettings=next;
  if (workspace!=="window") return;
  const url=new URL(location.href);
  url.searchParams.delete("section");url.searchParams.delete("depth");
  sectionParams(url.searchParams);
  history.replaceState(null,"",url);
}
const savedProofs = new Map();
const recordedProofs = new Map();
const regions = ["left","right","arterial","brain"];
let model, origins, modelSha, series, peerSeries, normalize;
let preset = "obstructed", side = "left", mode = "difference", sourceIndex = 0, index = 129;
let playing = false, busy = true, live = false, animation = 0;
const tabs = root.querySelector(".origin-workspace-switch");
const mapTab = document.querySelector("#origin-map-tab"), windowTab = document.querySelector("#origin-window-tab");
const mapHost = document.querySelector("#source-workspace"), windowHost = document.querySelector("#window-workspace");
let workspace = "map", windowUI, budget = 0.10, marginMs = 0;
const robustAvailable = Boolean(document.querySelector('meta[name="robust-window"]'));
const ui = createOriginView(root, {
  onSource:value => point(value,index), onSeek:value => point(sourceIndex,value), onPoint:point,
  onStrongest:() => { if (origins) point(origins.maxSource(preset,side,index,mode),index); },
  onOpposing:() => {
    if (!origins || mode !== "difference") return;
    const {opposingIndex} = rowBalance(origins,preset,side,index);
    if (opposingIndex !== null) point(opposingIndex,index);
  },
  onSide:value => changeSelection(() => { side = value; }),
  onMode:value => changeSelection(() => { mode = value; }),
  onPreset:value => changeSelection(() => { preset = value; }),
  onPlay:() => { if (playing) freeze(); else play(); },
  onCapture:capture, onExport:exportPoint, onOpen:openPoint
});

function status(text,error = false) {
  ui.status(text,{busy,live,error});
  if (workspace === "window") windowUI?.status(text,error);
  if (tabs) for (const tab of [mapTab,windowTab]) tab.disabled = busy;
}
async function request(path, payload, format = "json") {
  const options = {cache:"no-store"};
  if (payload) {
    const archive = payload instanceof Blob;
    options.method = "POST";
    options.headers = {"Content-Type":archive ? "application/zip" : "application/json"};
    options.body = archive ? payload : JSON.stringify(payload);
  }
  const response = await fetch(path,options);
  if (!response.ok) {
    const error = await response.json();
    throw Error(error.error || "The request failed (" + response.status + ").");
  }
  return format === "blob" ? response.blob() : response.json();
}
function other() { return preset === "symmetric" ? "obstructed" : "symmetric"; }
function key(s,i) { return s + "." + i; }
function currentProof() {
  const entry = savedProofs.get(key(side,sourceIndex));
  if (entry) return entry;
  const recorded = recordedProofs.get(key(side,sourceIndex));
  if (recorded) return {proof:recorded,proofKind:"recorded"};
  return {proof:null,proofKind:null};
}
function remember(proof,proofKind) {
  const id = key(proof.side,proof.source_index);
  savedProofs.delete(id);
  if (savedProofs.size >= 4) savedProofs.delete(savedProofs.keys().next().value);
  savedProofs.set(id,{proof,proofKind});
}
function updateSeries() {
  series = origins.selected(preset,side,sourceIndex);
  peerSeries = origins.selected(other(),side,sourceIndex);
  const scales = {};
  for (const region of regions) {
    const k = region + "_u";
    scales[region] = Math.max(...series.map(row => row[k]),...peerSeries.map(row => row[k]));
  }
  const breath = model.lungs.get(preset);
  normalize = row => {
    const lung = breath.samples[(row.time_ms % breath.period_ms) / breath.sample_ms];
    const display = {leftMl:lung.left_ml,rightMl:lung.right_ml};
    for (const region of regions) display[region] = scales[region] ? row[region + "_u"] / scales[region] : 0;
    return display;
  };
}
function render() {
  if (!series) return;
  const ms = index * origins.sampleMs;
  const transitHref = "/transit?" + new URLSearchParams({preset,ms,compare:1,focus:"brain"});
  const lungHref = "/lungs?" + new URLSearchParams({preset,ms:sourceIndex * origins.sampleMs,cutaway:1});
  ui.render({origins,run:model.cases.get(preset),reference:model.cases.get(other()),preset,side,mode,
    sourceIndex,index,playing,series,peerSeries,normalize,transitHref,lungHref,...currentProof(),
    ...rowBalance(origins,preset,side,index)});
}
function refresh() {
  render();
  if (!series) return;
  const params = new URLSearchParams({preset,side,mode,entry:sourceIndex * origins.sampleMs,ms:index * origins.sampleMs});
  if (workspace === "window" && windowUI) {
    params.set("workspace","window"); params.set("budget",budget.toFixed(8).replace(/\.?0+$/,"") || "0");
    if (marginMs) params.set("margin",String(marginMs));
    sectionParams(params);
    windowUI.update({preset,side,index,budget,marginMs});
    if (ciAvailable && location.hash === "#paired-ci") params.set("readout", String(windowUI.cursor() * origins.sampleMs));
  }
  const fragment = workspace === "window" && windowFragments.includes(location.hash) ? location.hash : "";
  history.replaceState(null,"",location.pathname + "?" + params + fragment);
}
function showWorkspace(next) {
  stop(); windowUI?.leave();
  workspace = next;
  const isWindow = next === "window";
  mapHost.hidden = isWindow; windowHost.hidden = !isWindow;
  mapHost.setAttribute("role","tabpanel"); mapHost.setAttribute("aria-labelledby",mapTab.id);
  for (const [tab,selected] of [[mapTab,!isWindow],[windowTab,isWindow]]) {
    tab.setAttribute("aria-selected",String(selected)); tab.tabIndex=selected ? 0 : -1;
  }
  const skip = document.querySelector(".skip");
  skip.href=isWindow ? "#window-workspace" : "#origin-map";
  skip.textContent=isWindow ? "Skip to minimum input" : "Skip to source map";
  root.dataset.workspace=next; refresh(); status("");
  if (isWindow) windowUI.loadArchive();
}
async function prepareWindow() {
  if (!document.querySelector('meta[name="minimum-window"]')) return;
  const {createWindowWorkspace} = await import("./window-workspace.js");
  const createSweep = document.querySelector('meta[name="tolerance-sweep"]') ?
    (await import("./sweep-study.js")).createSweepStudy : null;
  const pairedFactory=document.querySelector('meta[name="paired-replay"]') ?
    (await import("./comparison-workspace.js")).createPairedReplay : null;
  const createGateInspector = ciAvailable ? (await import("./paired-gate-inspector.js")).createGateInspector : null;
  const createPair=pairedFactory ? (host,options)=>pairedFactory(host,{...options,createGateInspector,
    gateInitiallyOpen:ciAvailable && initialFragment === "#paired-ci",
    onGatePreview:sample=>gateCursor(sample,true), onGateClose:closeGate,
    sectionOptions:sectionAvailable?{initial:sectionSettings,onEdited:sectionEdited}:null}) : null;
  windowUI = createWindowWorkspace(windowHost,{model,origins,request,live,robustAvailable,createSweep,createPair,
    ciAvailable,bundleAvailable,questionsAvailable:Boolean(document.querySelector('meta[name="replay-questions"]')),jobAvailable:Boolean(document.querySelector('meta[name="replay-ci-job"]')),repeatAvailable:bundleAvailable && Boolean(document.querySelector('meta[name="paired-repeat"]')),onCursor:ciAvailable ? gateCursor : null,
    apply(next) {
      ({preset,side,index,budget,marginMs} = next); updateSeries(); refresh();
    },
    report(message,pending,error) { busy=pending; status(message,error); },
    onMap(i) {
      if (Number.isInteger(i) && i>=0 && i<origins.sourceCount) {
        sourceIndex=i; updateSeries();
      }
      showWorkspace("map"); mapTab.focus();
    }
  });
  tabs.hidden=false;
  mapTab.onclick=()=>{ if (!busy) showWorkspace("map"); };
  windowTab.onclick=()=>{ if (!busy) showWorkspace("window"); };
  tabs.onkeydown=e=>{
    if (busy || !["ArrowLeft","ArrowRight","Home","End"].includes(e.key)) return;
    e.preventDefault();
    const next=e.key==="Home" ? "map" : e.key==="End" ? "window" : workspace==="window" ? "map" : "window";
    showWorkspace(next); (next==="window" ? windowTab : mapTab).focus();
  };
  const destination=choice("workspace","map",["map","window"]);
  const values=query.getAll("budget");
  if (values.length) {
    if (values.length!==1 || !/^\d+(?:\.\d{1,8})?$/.test(values[0]) ||
        !Number.isSafeInteger(Math.round(Number(values[0])*1e8))) throw Error("Choose a nonnegative budget with at most eight decimal places.");
    budget=Number(values[0]);
  }
  const margins=query.getAll("margin");
  if (margins.length) {
    const margin=Number(margins[0]);
    if (margins.length!==1 || !/^\d+$/.test(margins[0]) || margin>500 || margin%origins.sampleMs!==0)
      throw Error("Choose a readout tolerance from 0 to 500 ms on the 20 ms grid.");
    if (margin && !robustAvailable) throw Error("Open this tolerance search with the updated ECG Replay Lab host.");
    marginMs=margin;
  }
  const inspectGate = destination === "window" && ciAvailable && initialFragment === "#paired-ci";
  const initialReadout = inspectGate ? timeIndex("readout",index,origins.observationCount) : null;
  showWorkspace(destination);
  if (inspectGate) {
    windowUI.preview(initialReadout);
    gateCursor(initialReadout,true);
    if (bundleAvailable && query.getAll("artifact").length === 1 && query.get("artifact") === "example") {
      if (!await windowUI.openBundleExample()) return;
    } else {
      await windowUI.loadArchive("change");
    }
    if (workspace !== destination || location.hash !== initialFragment) return;
    if (query.getAll("repeat").length === 1 && query.get("repeat") === "example")
      await windowUI.startRepeatExample();
    if (workspace !== destination || location.hash !== initialFragment) return;
  }
  if (destination === "window" && windowFragments.includes(initialFragment)) {
    const panel=document.getElementById(initialFragment.slice(1));
    if (panel) {
      history.replaceState(null,"",location.pathname+location.search+initialFragment);
      requestAnimationFrame(() => {
        const replay = inspectGate && panel.closest(".pair-workstation");
        const fits = replay && panel.getBoundingClientRect().bottom - replay.getBoundingClientRect().top <= innerHeight;
        (fits ? replay : panel).scrollIntoView({block:"start"});
      });
    }
  }
}
function stop() { playing = false; cancelAnimationFrame(animation); }
function freeze() { stop(); refresh(); }
function point(entryIndex,readoutIndex) {
  if (!series || busy || !Number.isInteger(entryIndex) || entryIndex < 0 || entryIndex >= origins.sourceCount ||
      !Number.isInteger(readoutIndex) || readoutIndex < 0 || readoutIndex >= origins.observationCount) return;
  stop();
  if (entryIndex !== sourceIndex) { sourceIndex = entryIndex; updateSeries(); }
  index = readoutIndex;
  refresh();
  status("");
}
function changeSelection(change) {
  if (busy || !origins) return;
  stop(); change(); updateSeries(); root.dataset.ready = "true"; refresh(); status("");
}
function play() {
  if (!series || busy || playing) return;
  if (index === origins.observationCount-1) index = 0;
  const start = performance.now() - index * origins.sampleMs;
  playing = true; render();
  function tick(now) {
    if (!playing) return;
    const next = Math.min(origins.observationCount-1,Math.floor(Math.max(0,now-start)/origins.sampleMs));
    if (next === origins.observationCount-1) { index = next; freeze(); return; }
    if (next !== index) { index = next; render(); }
    animation = requestAnimationFrame(tick);
  }
  animation = requestAnimationFrame(tick);
}
async function capture() {
  if (!series || busy || !live) return;
  freeze(); busy = true; status("Rerunning both airway cases on QNX with the selected input omitted…");
  try {
    const old = currentProof().proof;
    const proof = await request("/api/origins/run",{source_index:sourceIndex,side});
    if (proof.mode !== "live" || proof.source_index !== sourceIndex || proof.side !== side)
      throw Error("The guest reply identifies a different omission.");
    await checkOriginProof(proof,model,origins,modelSha);
    if (old && old.cases.some(item => proof.cases.some(c => c.receipt.stdout_sha256 === item.receipt.stdout_sha256)))
      throw Error("A guest reply repeats a previous omission receipt.");
    remember(proof,"live");
    busy = false; render(); status("Two new QNX omission runs verified.");
  } catch(error) { busy = false; status(error.message,true); }
}
function exportPoint() {
  const {proof} = currentProof();
  if (!proof || busy) return;
  freeze();
  const view = {preset,mode,at_ms:index * origins.sampleMs};
  const body = JSON.stringify({schema:"ecg-tracer-origin-point/v1",view,proof});
  const url = URL.createObjectURL(new Blob([body],{type:"application/json"}));
  const link = document.createElement("a");
  link.href = url;
  link.download = "qnx-origin-" + side + "-" + sourceIndex * origins.sampleMs + "ms-at-" + view.at_ms + "ms.json";
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url),60000);
}
async function openPoint(file) {
  if (!file || busy || !origins) return;
  if (file.size > 2*1024*1024) { status("Choose a QNX verification under 2 MiB.",true); return; }
  freeze(); busy = true; status("Recalculating the omission and verifying both QNX transcripts…");
  try {
    const input = JSON.parse(await file.text());
    const saved = await request("/api/origins/verify",input);
    const isPoint = saved.schema === "ecg-tracer-origin-point/v1";
    const proof = isPoint ? saved.proof : saved;
    await checkOriginProof(proof,model,origins,modelSha);
    if (isPoint) {
      ({preset,mode} = saved.view);
      index = saved.view.at_ms / origins.sampleMs;
    }
    side = proof.side; sourceIndex = proof.source_index;
    remember(proof,"opened"); updateSeries(); busy = false;
    root.dataset.ready = "true"; refresh(); status("Opened verified omission experiment.");
  } catch(error) { busy = false; status(error.message,true); }
}
function choice(name,fallback,allowed) {
  const values = query.getAll(name);
  if (!values.length) return fallback;
  if (values.length !== 1 || !allowed.includes(values[0])) throw Error("Invalid " + name + " in this source map link.");
  return values[0];
}
function timeIndex(name,fallback,limit) {
  const values = query.getAll(name);
  if (!values.length) return fallback;
  if (values.length !== 1 || !/^\d+$/.test(values[0])) throw Error("Invalid time in source map link.");
  const i = Number(values[0]) / origins.sampleMs;
  if (!Number.isInteger(i) || i < 0 || i >= limit) throw Error("Choose an exact time on the native 20 ms grid.");
  return i;
}
async function init() {
  status("Preparing paired QNX transport recordings…");
  try {
    const [native,breaths,proof,opposing,config] = await Promise.all([
      request("/api/transit/archive"),request("/api/ventilation/archive"),request("/api/origins/archive"),
      request("/api/origins/opposing"), request("/api/origins/status").catch(() => ({}))
    ]);
    model = await prepareTransit(native,breaths);
    origins = prepareOrigins(model);
    modelSha = proof.cases[0].receipt.source_sha256;
    await Promise.all([proof,opposing].map(async witness => {
      await checkOriginProof(witness,model,origins,modelSha);
      recordedProofs.set(key(witness.side,witness.source_index),witness);
    }));
    live = config.live_configured === true;
    preset = choice("preset","obstructed",["obstructed","symmetric"]);
    side = choice("side","left",["left","right","both"]);
    mode = choice("mode","difference",["amount","difference"]);
    index = timeIndex("ms",129,origins.observationCount);
    sourceIndex = timeIndex("entry",origins.maxSource(preset,side,index,mode),origins.sourceCount);
    updateSeries(); busy = false;
    refresh(); status("");
    try { await prepareWindow(); }
    catch (error) { status("Minimum input: " + error.message,true); }
    root.dataset.ready = "true";
  } catch(error) {
    busy = false;
    preset = "obstructed"; side = "left"; mode = "difference"; index = 129; sourceIndex = 0;
    root.dataset.ready = "error"; status(error.message,true);
  }
}
document.addEventListener("visibilitychange",() => { if (document.hidden) { if (playing) freeze(); windowUI?.pause(); } });
window.addEventListener("pagehide",() => { if (playing) freeze(); windowUI?.pause(); });
init();
