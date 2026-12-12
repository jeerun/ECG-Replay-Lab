import {loadSweepSources,sweepRequest,sweepTarget} from "./rule-sweep-control.js";
import {computeLoadMap} from "./load-map-data.js";
import {createLoadMapEvidence} from "./load-map-evidence.js";
import {assertDistinct, requireEvidence} from "./native-pair.js";
import {verifySweepWitness} from "./rule-sweep-witness-data.js";

export async function verifyNominalPair(sources,archive,file,checked,pair) {
  const nominal = checked.nominalCell;
  requireEvidence(pair?.rule?.direction === nominal.direction && pair.rule.thresholdMmhg === nominal.thresholdMmhg &&
    pair.rule.holdMs === nominal.holdMs && file.nominal.thresholdMmhg === nominal.thresholdMmhg &&
    file.nominal.holdMs === nominal.holdMs && file.sweep.direction === nominal.direction,
    "The direct QNX pair must cover this case's nominal rule.");
  const worst = checked.witnessResult.proofs;
  requireEvidence(worst.every((p,i) => file.witness.proofs[i]?.stdout_sha256 === p.stdout_sha256),
    "The case and the verified worst-setting witness differ.");
  const result = await verifySweepWitness(sources,file.sweep,checked.grid,pair,archive);
  requireEvidence(result.cell.unequal === nominal.unequal, "The nominal load map has a different unequal-sample count.");
  for (const [i,p] of result.proofs.entries()) {
    requireEvidence(p.step_pct === worst[i].step_pct && p.pair_fnv64 === worst[i].pair_fnv64,
      "The two rules do not use the same load and pressure pair.");
    for (const peer of worst) assertDistinct(p.receipt,peer.receipt);
  }
  return result;
}

export function createDeltaPair(host) {
  host.innerHTML = `<details class="pane" id="rd-pair-details"><summary>Direct QNX comparison <span id="rd-pair-badge"></span></summary>
    <p id="rd-pair-status" class="panel-note" role="status"></p>
    <div id="rd-pair-rows" class="worker-list"></div>
    <div id="rd-pair-actions" class="actions"><button id="rd-pair-open" type="button">Open nominal pair…</button>
      <button id="rd-pair-run" type="button">Run nominal pair on QNX</button>
      <button id="rd-pair-save" type="button">Save nominal pair ↓</button>
      <input id="rd-pair-file" type="file" accept=".json,application/json" hidden></div>
    <p id="rd-pair-note" role="status" hidden></p></details>`;
  const get = name => host.querySelector("#rd-pair-"+name);
  let current,active,connected = false,pending = false,revision = 0;
  const seen = new Map();

  function note(text = "") {
    get("note").textContent = text;
    get("note").hidden = !text;
  }
  function controls() {
    get("open").disabled = !current || pending;
    get("save").disabled = !active || pending;
    get("run").disabled = !current || pending || !connected || sweepTarget.busy;
    get("run").title = connected ? "Acquire 75% and 145% at the nominal threshold and hold." : "Connect a QNX guest to acquire a new pair.";
    host.setAttribute("aria-busy",String(pending));
  }
  function showRows() {
    const hostRows = get("rows");
    hostRows.replaceChildren();
    const worst = current.checked.witnessResult.proofs;
    function record(dl,label,proof) {
      const dt = document.createElement("dt"),dd = document.createElement("dd");
      dt.textContent = label;
      dd.textContent = proof ? proof.hits.length+" stops · PID "+proof.receipt.worker_pid+
        " · "+(proof.receipt.roundtrip_ns/1e6).toFixed(3)+" ms RTT" : "Awaiting pair";
      dl.append(dt,dd);
    }
    for (const [i,load] of [75,145].entries()) {
      const row = document.createElement("div"),heading = document.createElement("h3"),dl = document.createElement("dl");
      row.className = "worker";heading.className = "worker-heading";heading.textContent = load+"% load";
      record(dl,"Nominal · "+current.nominal.thresholdMmhg+" mmHg / "+current.nominal.holdMs+" ms",active?.proofs[i]);
      record(dl,"Worst · "+worst[i].rule.thresholdMmhg+" mmHg / "+worst[i].rule.holdMs+" ms",worst[i]);
      row.append(heading,dl);hostRows.append(row);
    }
  }
  function publish(pair,source) {
    active = pair;host.dataset.source = source;
    for (const p of pair.proofs) seen.set(p.stdout_sha256,p.receipt);
    const label = {recorded:"Bundled nominal pair",opened:"Opened nominal pair",live:"Live nominal pair"};
    get("badge").textContent = "4 verified replies";
    get("status").textContent = label[source]+" verified at both loads. The 20-reply case includes the two worst-setting scans. Save the two nominal scans as a companion file.";
    showRows();note();
  }
  function clear() {
    revision++;current = null;active = null;pending = false;host.hidden = true;host.dataset.source = "none";
    get("badge").textContent = "";get("status").textContent = "";get("rows").replaceChildren();note();controls();
  }
  async function reviewed(pair,source,ticket) {
    if (ticket!==revision) return;
    const {file,checked} = current;
    const {sources,archive} = await loadSweepSources();
    if (ticket!==revision) return;
    await verifyNominalPair(sources,archive,file,checked,pair);
    if (ticket===revision) publish(pair,source);
  }
  async function action(task,message) {
    if (pending || !current) return;
    const ticket = ++revision;
    pending = true;controls();note();
    try { await task(ticket); }
    catch (error) { if (ticket===revision) note(message+" "+error.message); }
    finally { if (ticket===revision) {pending = false;controls();} }
  }
  async function show(file,checked) {
    clear();
    current = {file,checked,nominal:{direction:file.sweep.direction,thresholdMmhg:file.nominal.thresholdMmhg,holdMs:file.nominal.holdMs}};
    host.hidden = false;
    get("badge").textContent = "Nominal pair needed";
    get("status").textContent = "The case includes two direct worst-setting scans. Open a nominal pair or run both loads to check the other rule.";
    showRows();controls();
    const {direction,thresholdMmhg,holdMs} = current.nominal;
    if (direction==="absolute" && thresholdMmhg===5 && holdMs===16) {
      await action(async ticket => {
        const pair = await sweepRequest("/api/regression-case/nominal-pair");
        await reviewed(pair,"recorded",ticket);
      },"Could not check the recorded nominal pair.");
    }
  }

  get("open").onclick = () => get("file").click();
  get("file").onchange = () => {
    const selected = get("file").files[0];get("file").value = "";
    if (!selected) return;
    action(async ticket => {
      if (selected.size>2*1024*1024) throw Error("Choose a paired proof no larger than 2 MiB.");
      await reviewed(JSON.parse(await selected.text()),"opened",ticket);
    },"Could not open the nominal pair.");
  };
  get("run").onclick = () => {
    if (get("run").disabled || !sweepTarget.take()) return;
    action(async ticket => {
      const rule = current.nominal;
      const {sources,archive} = await loadSweepSources(), proofs = [];
      for (const step_pct of [75,145]) {
        if (ticket!==revision) return;
        note("Running the "+step_pct+"% nominal scan on QNX…");
        const proof = await sweepRequest("/api/breakpoint/run",{step_pct,rule});
        if (ticket!==revision) return;
        if (proof.mode!=="live") throw Error("The scanner returned a recorded transaction.");
        for (const prior of seen.values()) assertDistinct(proof.receipt,prior);
        proofs.push(proof);
      }
      const pair = await createLoadMapEvidence(computeLoadMap(sources,rule),proofs,archive);
      await reviewed(pair,"live",ticket);
    },"Nominal QNX check failed.").finally(() => {sweepTarget.release();controls();});
  };
  get("save").onclick = () => {
    if (!active || get("save").disabled) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(active,null,2)+"\n"],{type:"application/json"}));
    const a = document.createElement("a");a.href = url;a.download = "rule-delta-nominal.json";a.click();
    setTimeout(() => URL.revokeObjectURL(url),30000);
  };
  window.addEventListener("pagehide",() => {
    if (pending) {revision++;pending = false;note("The nominal comparison was interrupted.");controls();}
  });
  sweepTarget.watch(controls);
  sweepRequest("/api/breakpoint/status").then(info => {connected = info.live_configured===true;controls();}).catch(controls);
  clear();
  return {show,clear};
}
