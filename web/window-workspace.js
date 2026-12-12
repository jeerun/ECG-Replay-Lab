import {analyzeTimingMargin, createWindowSearch, timingSampleCsv} from "./origin-window.js";
import {checkWindowProof} from "./origin-proof.js";
import {createWindowView} from "./window-view.js";

const pools = ["left","right","arterial","brain"];
const units = 100_000_000;
const key = (side,start,end) => [side,start,end].join("/");
const peer = preset => preset === "symmetric" ? "obstructed" : "symmetric";

export function createWindowWorkspace(host,{model,origins,request,apply,report,onMap,live,robustAvailable,createSweep,createPair,ciAvailable,bundleAvailable,repeatAvailable,jobAvailable,questionsAvailable,onCursor}) {
  const search = createWindowSearch(origins);
  const proofs = new Map();
  const recordedProofs = new Map();
  const archiveRequests = new Map();
  const reconstructions = new Map();
  let selection, result, displayWindow, series, previewIndex, running = false, frame;
  let busy = false, workerHash, active = false;
  let timingCache, interaction = 0;
  const baselineTicks = new Map();
  for (const [name,run] of model.cases) {
    baselineTicks.set(name,run.samples.map(row=>Math.round(row.brain_u*units)));
  }
  const sweep=createSweep?.({search,sampleMs:origins.sampleMs,baselineTicks,
    baselinePids:[...model.cases.values()].map(run=>run.receipt.worker_pid),
    lookup:(side,start,end)=>lookup(key(side,start,end))});
  const scaling = {};
  for (const pool of pools) {
    const column = pool + "_u";
    scaling[pool] = Math.max(...[...model.cases.values()].map(run => Math.max(...run.samples.map(s => s[column]))));
  }
  // Every frame uses the same paired full-run scale, including a muted replay.
  function normalize(row) {
    const breath = model.lungs.get(selection.preset);
    const lung = breath.samples[(row.time_ms % breath.period_ms) / breath.sample_ms];
    const scaled = {leftMl:lung.left_ml,rightMl:lung.right_ml};
    for (const p of pools) scaled[p] = scaling[p] ? Math.max(0,row[p+"_u"]) / scaling[p] : 0;
    return scaled;
  }
  function effects(preset,side,start,end) {
    const id = preset + "/" + key(side,start,end);
    if (!reconstructions.has(id)) {
      const rows = Array.from({length:origins.observationCount},(_,i) =>
        ({time_ms:i*origins.sampleMs,left_u:0,right_u:0,arterial_u:0,brain_u:0}));
      for (let source = start; source < end; source++) {
        const contribution = origins.selected(preset,side,source);
        rows.forEach((row,i) => {
          for (const pool of pools) row[pool+"_u"] += contribution[i][pool+"_u"];
        });
      }
      if (reconstructions.size >= 4) reconstructions.delete(reconstructions.keys().next().value);
      reconstructions.set(id,rows);
    }
    return reconstructions.get(id);
  }
  function retained(i) {
    const {preset,side} = selection;
    const full = model.cases.get(preset).samples[i];
    const diff = effects(preset,side,displayWindow.start,displayWindow.end)[i];
    const row = {...full};
    for (const pool of pools) row[pool+"_u"] = Math.max(0,full[pool+"_u"] - diff[pool+"_u"]);
    row.brain_u = series[preset].post[i];
    return row;
  }
  function lookup(id) { return proofs.get(id) ?? recordedProofs.get(id); }
  function witness() {
    return result?.status === "found" ? lookup(key(selection.side,displayWindow.start,displayWindow.end)) : null;
  }
  function timingMargin() {
    const {side,preset,budget,index}=selection;
    const {start,end}=displayWindow;
    const entry=lookup(key(side,start,end));
    if (timingCache?.result === result && timingCache.entry === entry) return timingCache.timing;
    function ticks(name) {
      if (start === end) return baselineTicks.get(name);
      if (entry) return entry.mutedTicks[name];
      return Float64Array.from(series[name].post, amount=>Math.round(amount*units));
    }
    const timing=analyzeTimingMargin(ticks(preset),ticks(peer(preset)),Math.round(budget*units),index,origins.sampleMs);
    timing.source=start === end || entry ? "qnx" : "host";
    timing.sourceDetail=start === end ? "baseline" : entry?.proofKind ?? "prediction";
    let robust=null;
    if (selection.marginMs>0 && result.status!=="outside-recording") {
      const radius=selection.marginMs/origins.sampleMs, first=index-radius, last=index+radius;
      let worst=first;
      for (let i=first+1;i<=last;i++)
        if (Math.abs(timing.gapTicks[i])>Math.abs(timing.gapTicks[worst])) worst=i;
      robust={start:first,end:last,worstIndex:worst,worstGap:timing.gapTicks[worst]/units,
        pass:Math.abs(timing.gapTicks[worst])<=timing.budgetTicks,source:timing.source};
    }
    timingCache={result,entry,timing,robust};
    return timing;
  }
  function render() {
    if (!active || !selection) return;
    const {preset,side,index,budget} = selection;
    const {proof=null,proofKind=null,mutedTicks} = witness() || {};
    let nativeAmounts=null, nativeGap=null;
    if (proof) {
      const other=peer(preset);
      nativeAmounts={};
      for (const name of [preset,other]) nativeAmounts[name]=mutedTicks[name][index]/units;
      nativeGap=(mutedTicks[preset][index]-mutedTicks[other][index])/units;
    }
    const timing=timingMargin();
    const sweepState=sweep?.state(selection);
    view.render({preset,side,index,previewIndex,budget,origins,marginMs:selection.marginMs,
      robustAvailable,robust:timingCache.robust,sweepAvailable:Boolean(sweep),...sweepState,run:model.cases.get(preset),
      reference:model.cases.get(peer(preset)),series,result,displayWindow,proof,proofKind,nativeGap,nativeAmounts,
      playing:running,normalize,retained,busy,live,timing});
    pair?.render(selection,sweepState.step,previewIndex,running,busy);
    if (!running) onCursor?.(previewIndex);
  }
  function status(message,error=false) {
    report(message,busy,error);
    view.status(message,{busy,live,error});
  }
  function stop() { interaction++; running = false; cancelAnimationFrame(frame); }
  function preview(i) {
    if (busy || !Number.isInteger(i) || i<0 || i>=origins.observationCount) return;
    stop(); previewIndex = i; render();
  }
  function play() {
    if (busy || !active) return;
    if (running) { stop(); render(); return; }
    if (previewIndex === origins.observationCount-1) previewIndex=0;
    interaction++;
    const origin = performance.now()-previewIndex*origins.sampleMs;
    running = true; render();
    function tick(now) {
      if (!running || !active) return;
      const next = Math.min(origins.observationCount-1,Math.floor(Math.max(0,now-origin)/origins.sampleMs));
      if (next !== previewIndex) {
        previewIndex=next;
        if (next === origins.observationCount-1) stop();
        render();
      }
      if (running) frame=requestAnimationFrame(tick);
    }
    frame=requestAnimationFrame(tick);
  }
  function update(next) {
    active = true;
    if (!selection || ["index","budget","side","preset","marginMs"].some(k=>selection[k] !== next[k])) {
      stop(); selection = {...next}; previewIndex=next.index;
      result = search.find(next.preset,next.side,next.index,next.budget,next.marginMs/origins.sampleMs);
      displayWindow = result.winner ?? result.closest;
      series = search.curves(next.side,displayWindow.start,displayWindow.end);
    }
    render();
    if (sweep || selection.marginMs>0) loadArchive("band");
    if (pair) loadArchive("change");
  }
  function change(patch) {
    if (busy) return;
    stop(); previewIndex=patch.index ?? selection.index;
    apply({...selection,...patch}); status("");
  }
  async function verify(proof,expectedHash) {
    // The local verifier binds each transcript to the bundled worker source.
    // The recorded worker additionally anchors subsequent reruns and imports.
    return checkWindowProof(proof,model,origins,expectedHash ?? proof.cases[0].receipt.source_sha256,
      preset=>effects(preset,proof.side,proof.start_index,proof.end_index));
  }
  function remember(proof,proofKind) {
    const id = key(proof.side,proof.start_index,proof.end_index);
    const cache=proofKind==="recorded" ? recordedProofs : proofs;
    cache.delete(id);
    if (cache.size>=6) cache.delete(cache.keys().next().value);
    // Column five is the guest's retained cerebral amount, printed to eight decimals.
    const mutedTicks={};
    for (const item of proof.cases) {
      mutedTicks[item.preset]=item.stdout.trimEnd().split("\n").slice(6)
        .map(row=>Number(row.split(" ")[4].replace(".","")));
    }
    cache.set(id,{proof,proofKind,mutedTicks});
  }
  async function fetchArchive(kind) {
    const routes={point:"archive",band:"robust-case",change:"change-case"};
    const archive=await request("/api/origin-window/"+routes[kind]);
    const saved=await request("/api/origin-window/verify",archive);
    const pairs=kind==="change" ? [saved.previous,saved.next].filter(Boolean) : [kind==="band" ? saved.proof : saved];
    const hash=pairs[0].cases[0].receipt.source_sha256;
    await Promise.all(pairs.map(proof=>verify(proof,workerHash ?? hash)));
    workerHash=hash;
    for (const proof of pairs) remember(proof,"recorded");
    render();
  }
  function loadArchive(kind="point") {
    if (!archiveRequests.has(kind)) {
      const pending=fetchArchive(kind).catch(error=>{
        archiveRequests.delete(kind);
        if (active && !busy) status("Archive unavailable: " + error.message,true);
      });
      archiveRequests.set(kind,pending);
    }
    return archiveRequests.get(kind);
  }
  async function acquire(side,start,end) {
    const old=lookup(key(side,start,end))?.proof;
    const proof=await request("/api/origin-window/run",{side,start_index:start,end_index:end});
    if (proof.mode!=="live" || proof.start_index!==start || proof.end_index!==end || proof.side!==side)
      throw Error("The target returned a different input window.");
    await verify(proof,workerHash);
    if (old && proof.cases.some(item=>old.cases.some(c=>c.receipt.stdout_sha256===item.receipt.stdout_sha256)))
      throw Error("A QNX worker repeated a previous receipt.");
    return proof;
  }
  async function capture() {
    if (busy || !live || result.status!=="found") return;
    stop(); busy=true; render(); status("Running the minimum input window on both QNX airway models…");
    try {
      const proof=await acquire(selection.side,result.winner.start,result.winner.end);
      remember(proof,"live"); busy=false; render(); status("Two new QNX worker transcripts verified.");
    } catch (error) { busy=false; render(); status(error.message,true); }
  }
  function inspectStep(rowIndex, cursor) {
    if (!sweep || busy || !active) return null;
    const step=sweep.profile(selection).transitions.find(t=>t.rowIndex===rowIndex);
    if (step) {
      change({marginMs:rowIndex*origins.sampleMs});
      preview(cursor ?? step.witnessIndex);
    }
    return step;
  }
  async function rerunStep(rowIndex, cursor) {
    if (!live || busy) return;
    const step=inspectStep(rowIndex, cursor);
    if (!step) return;
    const reference = repeatAvailable ? sweep.toDocument(selection) : null;
    const atStart = interaction;
    busy=true; render(); status("Running the adjacent input choices on QNX…");
    try {
      const fresh=[];
      for (const window of [step.previous,step.next]) {
        if (window.start!==window.end) fresh.push(await acquire(selection.side,window.start,window.end));
      }
      for (const proof of fresh) remember(proof,"live");
      const candidate = reference ? sweep.toDocument(selection) : null;
      if (candidate && active && interaction === atStart) {
        status("Checking every measured field against the previous capture…");
        const report = await compareDocuments(reference,candidate);
        busy=false; render();
        if (active && interaction === atStart)
          pair.showRepeat(report,"QNX rerun",cursor !== undefined);
      } else { busy=false; render(); }
      status("Verified "+(fresh.length*2)+" fresh QNX worker transcripts at the same readout.");
    } catch (error) { busy=false; render(); status(error.message,true); }
  }
  function saveChange() {
    if (!active || busy || !sweep) return;
    const doc=sweep.toDocument(selection);
    if (doc) download("qnx-change-"+doc.side+"-at-"+doc.view.at_ms+"ms-pm"+doc.view.margin_ms+"ms.json",
      "application/json",JSON.stringify(doc));
  }
  async function exportComparisonJunit() {
    if (!active || busy) return;
    const doc = sweep?.toDocument(selection);
    if (!doc) throw Error("Open a verified comparison to export its CI results.");
    const xml = await request("/api/origin-window/comparison-junit", doc, "blob");
    const name = "qnx-paired-" + doc.side + "-" + doc.view.at_ms + "ms-pm" + doc.view.margin_ms + "ms.junit.xml";
    download(name, "application/xml", xml);
  }
  async function prepareJob(repeatReport) {
    const input = repeatReport ? reportInputs.get(repeatReport) : {case:sweep?.toDocument(selection)};
    if (!input?.case) throw Error("Open a verified comparison to save its CI report.");
    const html = await request("/api/origin-window/ci-job-review",input,"blob");
    return {html, input, name:"qnx-ci-" + input.case.side + "-" + input.case.view.at_ms + "ms.html"};
  }
  async function exportJob(repeatReport) {
    if (!active || busy) return;
    const {html,name} = await prepareJob(repeatReport);
    download(name,"text/html",html);
  }
  async function askJob(repeatReport,readoutMs,inBand) {
    if (!active || busy) return;
    if (running) {
      stop();
      render();
    }
    const revision = interaction;
    const [{html,input},{openReplayQuestions}] = await Promise.all([
      prepareJob(repeatReport),import("./replay-question-dialog.js")
    ]);
    if (active && revision === interaction) await openReplayQuestions(html,readoutMs,inBand,input);
  }
  async function exportBundle(check) {
    if (!active || busy) return;
    const doc = sweep?.toDocument(selection);
    if (!doc) throw Error("Open a verified comparison to save a replay bundle.");
    const zip = await request("/api/origin-window/ci-bundle", {case:doc,check}, "blob");
    download("qnx-paired-" + doc.side + "-" + check + ".zip", "application/zip", zip);
  }
  const reportInputs = new WeakMap();
  async function compareDocuments(reference,candidate) {
    const report = await request("/api/origin-window/compare-captures",{reference,candidate});
    if (jobAvailable) reportInputs.set(report,{case:reference,candidate});
    return report;
  }
  async function compareRerun(file) {
    const reference = sweep?.toDocument(selection);
    if (!active || busy || !reference) return null;
    const selected = selection;
    const revision = interaction;
    const current = () => {
      if (!active || busy || interaction !== revision || selected !== selection) return false;
      const doc = sweep.toDocument(selection);
      return doc?.previous === reference.previous && doc?.next === reference.next;
    };
    let candidate;
    if (!file) {
      candidate = await request("/api/origin-window/repeat-example");
    } else if (/\.zip$/i.test(file.name)) {
      if (file.size > 3*1024*1024) throw Error("Choose a replay bundle of at most 3 MiB.");
      candidate = (await request("/api/origin-window/open-ci-bundle",file)).case;
    } else {
      if (file.size > 2*1024*1024) throw Error("Choose a comparison case of at most 2 MiB.");
      candidate = JSON.parse(await file.text());
      if (candidate?.schema !== "ecg-tracer-change/v1") throw Error("Choose a saved paired comparison case or replay bundle.");
    }
    if (!current()) return null;
    const report = await compareDocuments(reference,candidate);
    return current() ? report : null;
  }
  function exportRepeat(report) {
    download("qnx-repeat-"+report.side+"-"+report.view.at_ms+"ms.json","application/json",
      JSON.stringify(report,null,2)+"\n");
  }
  function exportSweep() {
    if (!active || busy || !sweep) return;
    download("qnx-tolerance-sweep-"+selection.side+"-at-"+selection.index*origins.sampleMs+"ms.csv",
      "text/csv;charset=utf-8",sweep.csv(selection));
  }
  function download(name,type,body) {
    const url=URL.createObjectURL(new Blob([body],{type}));
    const a=document.createElement("a");
    a.href=url; a.download=name;
    document.body.append(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  function exportTiming() {
    if (busy || !active || !selection || result.status==="outside-recording") return;
    const {side,preset,index}=selection;
    const startMs=displayWindow.start*origins.sampleMs, endMs=displayWindow.end*origins.sampleMs;
    const timing=timingMargin();
    const name="tracer-timing-"+timing.source+"-"+side+"-"+startMs+"-"+endMs+"ms-at-"+index*origins.sampleMs+"ms.csv";
    download(name,"text/csv;charset=utf-8",timingSampleCsv(timing,{side,preset,startMs,endMs,marginMs:selection.marginMs}));
  }
  function save() {
    const entry=witness();
    if (busy || !entry) return;
    stop(); render();
    const {preset,index,budget,side} = selection;
    const viewData = {preset,at_ms:index*origins.sampleMs,budget_ticks:Math.round(budget*units)};
    if (selection.marginMs) viewData.margin_ms=selection.marginMs;
    const file = {schema:selection.marginMs ? "ecg-tracer-window-point/v2" : "ecg-tracer-window-point/v1",view:viewData,proof:entry.proof};
    const name="qnx-window-"+side+"-"+displayWindow.start*origins.sampleMs+"-"+displayWindow.end*origins.sampleMs+"ms-at-"+viewData.at_ms+"ms"+(selection.marginMs ? "-pm"+selection.marginMs+"ms" : "")+".json";
    download(name,"application/json",JSON.stringify(file));
  }
  async function restoreChange(saved,proofKind,cursor,stillCurrent) {
    if (!sweep) throw Error("Open this comparison with the updated ECG Replay Lab host.");
    const restored=sweep.restore(saved);
    const pairs=[saved.previous,saved.next].filter(Boolean);
    await Promise.all(pairs.map(proof=>verify(proof,workerHash)));
    if (stillCurrent && !stillCurrent()) return false;
    if (!active) throw Error("The replay workspace was closed.");
    for (const proof of pairs) {
      if (proofKind==="recorded") proofs.delete(key(proof.side,proof.start_index,proof.end_index));
      remember(proof,proofKind);
    }
    busy=false; apply(restored.selection); preview(cursor ?? restored.index);
    return true;
  }
  async function openExample() {
    if (!sweep || busy || !active) return;
    stop(); busy=true; render(); status("Opening the recorded equal-duration comparison…");
    try {
      const example=await request("/api/origin-window/change-case");
      await restoreChange(await request("/api/origin-window/verify",example),"recorded");
      status("Loaded both recorded QNX experiments for the equal-duration change.");
    } catch (error) { busy=false; render(); status(error.message,true); }
  }
  async function restoreBundle(file,stillCurrent) {
    if (file.size > 3*1024*1024) throw Error("Choose a replay bundle of at most 3 MiB.");
    const result = await request("/api/origin-window/open-ci-bundle", file);
    if (stillCurrent && !stillCurrent()) return false;
    const restored = await restoreChange(result.case,"opened",result.readout_ms/origins.sampleMs,stillCurrent);
    if (!restored) return false;
    pair.showBundle(result);
    status("Opened " + result.check + " from the verified replay bundle.");
    return true;
  }
  async function openBundleExample() {
    if (!active || busy) return false;
    // A Dashboard example can still be downloading after the engineer has moved on.
    const initial = interaction;
    const stillCurrent = () => active && !busy && initial === interaction && location.hash === "#paired-ci";
    try {
      const file = await request("/api/origin-window/ci-bundle-example",null,"blob");
      return stillCurrent() && await restoreBundle(file,stillCurrent);
    } catch (error) {
      if (!stillCurrent()) return false;
      status(error.message,true);
      pair.bundleError(error.message);
      return true;
    }
  }
  async function open(file, comparisonOnly=false) {
    if (!file || busy) return;
    const archive = comparisonOnly && bundleAvailable && /\.zip$/i.test(file.name);
    if (!archive && file.size>2*1024*1024) {
      const error = "Choose a window case of at most 2 MiB.";
      if (comparisonOnly) throw Error(error);
      status(error,true);
      return;
    }
    stop(); busy=true; render(); status("Checking both transcripts and recalculating the minimum…");
    try {
      if (archive) {
        await restoreBundle(file);
        return;
      }
      const doc=JSON.parse(await file.text());
      if (comparisonOnly && doc.schema !== "ecg-tracer-change/v1")
        throw Error("Choose a saved paired comparison case.");
      if (doc.schema==="ecg-tracer-change/v1") {
        const old = selection;
        const cursor = previewIndex;
        await restoreChange(await request("/api/origin-window/verify",doc),"opened");
        if (comparisonOnly && ["index","budget","side","preset","marginMs"].every(k => old[k] === selection[k]))
          preview(cursor);
        status("Opened both sides of the verified tolerance change.");
        return;
      }
      if (doc.schema==="ecg-tracer-window-point/v2" && !robustAvailable) throw Error("Open this case with the updated ECG Replay Lab host.");
      if (!["ecg-tracer-window-point/v1","ecg-tracer-window-point/v2"].includes(doc.schema)) throw Error("Choose an exported minimum input case with a readout and budget.");
      const {view:v,proof} = await request("/api/origin-window/verify",doc);
      const next={preset:v.preset,side:proof.side,index:v.at_ms/origins.sampleMs,budget:v.budget_ticks/units,marginMs:v.margin_ms ?? 0};
      const checked=search.find(next.preset,next.side,next.index,next.budget,next.marginMs/origins.sampleMs);
      if (checked.status!=="found" || checked.winner.start!==proof.start_index || checked.winner.end!==proof.end_index)
        throw Error("This window does not reproduce the canonical minimum for the saved readout.");
      await verify(proof,workerHash); remember(proof,"opened"); busy=false;
      previewIndex=next.index; apply(next); status("Opened verified minimum input case.");
    } catch (error) {
      busy=false; render(); status(error.message,true);
      if (comparisonOnly) throw error;
    }
  }
  const view=createWindowView(host,{onBudget:budget=>change({budget}),onMargin:marginMs=>change({marginMs}),onSeek:index=>change({index}),
    onUsePreview:()=>change({index:previewIndex}),onPreview:preview,onPlay:play,onCapture:capture,
    onStep:inspectStep,onSweepExample:openExample,onSweepRun:rerunStep,onSaveChange:saveChange,onSweepCsv:exportSweep,
    onOpen:open,onSave:save,onTimingCsv:exportTiming,onMap:()=>onMap(),onSource:i=>onMap(i)});
  const pair=createPair?.(host,{model,baselineTicks,sampleMs:origins.sampleMs,normalize,download,live,
    onAskJob:questionsAvailable ? askJob : undefined,
    onSaveJob:jobAvailable ? exportJob : undefined,
    onJunit:ciAvailable ? exportComparisonJunit : undefined,
    onSaveBundle:bundleAvailable ? exportBundle : undefined,
    repeatActions:repeatAvailable ? {compare:compareRerun,download:exportRepeat} : null,
    onSaveGateCase:saveChange,onOpenGateCase:file=>open(file,true),
    lookup:(side,start,end)=>lookup(key(side,start,end)),onPreview:preview,onPlay:play,onExample:openExample,onRun:rowIndex=>rerunStep(rowIndex,previewIndex)});
  return {update,loadArchive,openBundleExample,startRepeatExample:()=>pair?.startRepeatExample(),preview,cursor:()=>previewIndex,status:(message,error=false)=>view.status(message,{busy,live,error}),
    leave(){ stop(); active=false; pair?.leave(); },pause(){ stop(); render(); }};
}
