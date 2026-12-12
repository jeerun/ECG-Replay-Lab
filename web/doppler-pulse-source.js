import {analyzePair, verifyPulsePair} from "./doppler-pulse-core.js";
import {verifyReacquisition} from "./doppler-blind-core.js";

const host = document.getElementById("pulse-source");
const maxBytes = 4 * 1024 * 1024;

function pulseMeasurement(row) {
  return {
    schema:"ecg-doppler-pulse/v1", interval_index:row.index,
    start_us:Math.round(row.startMs*1000), end_us:Math.round(row.endMs*1000),
    low_iq:row.lowSamples, high_iq:row.highSamples, turns:row.turns,
    low_shift_millihz:Math.round(row.lowHz*1000), high_shift_millihz:Math.round(row.highHz*1000)
  };
}

function readBookmark(proof, analysis) {
  if (!Object.hasOwn(proof,"microscope")) return undefined;
  const saved = proof.microscope, index = saved?.interval_index;
  if (!Number.isInteger(index) || !analysis.rows[index]) throw Error("The saved interval is outside the pulse train.");
  const recovered = pulseMeasurement(analysis.rows[index]);
  if (Object.keys(saved).length !== Object.keys(recovered).length)
    throw Error("Unexpected fields in the saved pulse measurement.");
  for (const key of Object.keys(recovered)) {
    if (JSON.stringify(saved[key]) !== JSON.stringify(recovered[key]))
      throw Error("The marked interval differs from the stored I/Q samples.");
  }
  return index;
}

async function readJson(path, options={}) {
  const res = await fetch(path,{cache:"no-store",...options});
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw Error(data?.error || "The acquisition service returned HTTP "+res.status+".");
  return data;
}

if (host) {
  host.innerHTML = `<div class="ps-toolbar"><b id="pulse-origin">Opening acquisition</b><div class="ps-actions">
    <button type="button" id="pulse-recorded">Open recording</button>
    <button type="button" id="pulse-import">Open pair JSON</button><input hidden type="file" id="pulse-file" accept=".json,application/json">
    <button type="button" id="pulse-live" disabled>Acquire on QNX</button>
    <button type="button" id="pulse-save" disabled>Save pulse evidence</button></div></div>
    <p id="pulse-source-status" role="status" aria-live="polite"></p>`;
  const find = id => host.querySelector("#pulse-"+id);
  const live = find("live"), save = find("save"), file = find("file");
  let revision = 0, pending = false, acquiring = false, configured = false;
  let referenceLoad, current, selected = 0;
  const refs = () => {
    if (!referenceLoad) referenceLoad = Promise.all([readJson("/api/doppler/archive"), readJson("/api/doppler/control")])
      .catch(err => {referenceLoad=undefined; throw err;});
    return referenceLoad;
  };
  function buttons() {
    save.disabled = pending || !current;
    live.disabled = acquiring || !configured;
    live.title = configured ? "Run 8 kHz, then 2 kHz on the connected guest." : "Connect a QNX target to request a new pair.";
  }
  function status(state, message) {
    host.dataset.status = state; find("source-status").textContent = message;
  }
  async function open(source, title, load) {
    const id = ++revision;
    pending = true; buttons(); status("loading", "Checking the pair and its native receipts…");
    try {
      const [[archive,control], proof] = await Promise.all([refs(),load(id)]);
      if (id !== revision) return;
      const {low,high} = await verifyPulsePair(proof,archive,control);
      const analysis = analyzePair(low,high);
      const index = readBookmark(proof,analysis);
      if (id !== revision) return;
      current = {proof,analysis}; host.dataset.source = source;
      find("origin").textContent = title;
      if (location.hash === "#from-pair" && title !== "From blind comparison") {
        const url = new URL(location.href); url.hash = ""; history.replaceState(null,"",url);
      }
      document.dispatchEvent(new CustomEvent("pulse:case",{detail:{low,high,source,analysis,index}}));
      status("ready","1,681 shared sample positions verified across two sequential QNX acquisitions.");
    } catch(err) {
      if (id === revision) {
        if (!current) find("origin").textContent = "No verified acquisition";
        status("error",err.message+(current ? " The previous verified pair is still displayed." : ""));
      }
    } finally {
      if (id === revision) {pending=false;buttons();}
    }
  }
  async function acquire(id) {
    const [archive,control] = await refs();
    const reference = [8000,2000].map(rate => archive.cases.find(c => c.angle_deg===0 && c.prf_hz===rate));
    const prior = [...archive.cases,control,...(current?.proof.acquired || [])], acquired=[];
    for (const c of reference) {
      if (id !== revision) throw Error("Acquisition superseded.");
      status("loading","Acquiring "+c.prf_hz/1000+" kHz on the QNX guest…");
      const fresh = await readJson("/api/doppler/run",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({angle_deg:c.angle_deg,prf_hz:c.prf_hz})});
      await verifyReacquisition(fresh,c,[...prior,...acquired]);
      acquired.push(fresh);
    }
    return {schema:"ecg-doppler-pair/v1",kind:"rate",reference,acquired};
  }
  function recording() {return open("recorded","Recorded QNX pair",() => readJson("/api/doppler/paired-example"));}
  find("recorded").addEventListener("click",recording);
  find("import").addEventListener("click",() => file.click());
  file.addEventListener("change",() => {
    const entry = file.files[0]; file.value = "";
    if (!entry) return;
    open("file","Opened file · "+entry.name,async () => {
      if (entry.size>maxBytes) throw Error("Choose a pair JSON file up to 4 MiB.");
      try {return JSON.parse(await entry.text());} catch {throw Error("The file could not be read as JSON.");}
    });
  });
  live.addEventListener("click",async () => {
    if (!configured || acquiring) return;
    acquiring=true;
    try {await open("live","Fresh QNX pair",acquire);} finally {acquiring=false;buttons();}
  });
  document.addEventListener("pulse:cursor",ev => {selected=ev.detail.index;});
  save.addEventListener("click",() => {
    if (!current || pending || !current.analysis.rows[selected]) return;
    const microscope = pulseMeasurement(current.analysis.rows[selected]);
    const payload = {...current.proof,microscope};
    const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:"application/json"}));
    const a=document.createElement("a"); a.href=url; a.download="doppler-pulse-"+selected+".json"; a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  });
  readJson("/api/sections/status").then(info=>{configured=info.live_configured===true;buttons();}).catch(buttons);
  if (location.hash==="#from-pair") {
    open("file","From blind comparison",async () => {
      const transfer=sessionStorage.getItem("ecg-doppler-rate-pair");
      if (!transfer) throw Error("The selected pair is unavailable in this tab. Open its saved JSON or the bundled recording.");
      return JSON.parse(transfer);
    });
  } else {recording();}
}
