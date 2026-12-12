import {verifyReacquisition} from "/doppler-blind-core.js";

// Each POST requests a new native transaction. A round change retires both the
// acquisition and its download, even if an outstanding guest reply arrives later.
const host = document.getElementById("blind-repeat");

if (host) {
  host.classList.add("blind-repeat");
  host.innerHTML = `<div class="br-head"><div><h3>Repeat on QNX</h3><p>Acquire A and B again on the guest and compare each pulse train with its recording.</p></div>
    <div class="br-actions"><button type="button" id="blind-run-pair" disabled>Reacquire pair</button>
    <button type="button" id="blind-save-pair" disabled>Save pair JSON</button>
    <button type="button" id="blind-inspect-pulses" hidden>Inspect these pulses</button></div></div>
    <p id="blind-pair-status" role="status"></p><table id="blind-pair-table" hidden><thead><tr>
      <th scope="col">Study</th><th scope="col">Guest PIDs</th><th scope="col">Send to reply</th><th scope="col">I/Q pairs matched</th>
    </tr></thead><tbody></tbody></table>`;
  const run = host.querySelector("#blind-run-pair"), save = host.querySelector("#blind-save-pair");
  const status = host.querySelector("#blind-pair-status"), table = host.querySelector("#blind-pair-table");
  const body = table.tBodies[0], inspect = host.querySelector("#blind-inspect-pulses");
  let version = 0, round, evidence, busy = false, configured;
  const availability = () => fetch("/api/sections/status", {cache:"no-store"}).then(async response =>
    response.ok && (await response.json()).live_configured === true).catch(() => false);
  function feedback(message, state) {
    status.textContent = message;
    host.dataset.status = state;
  }
  function clear() {
    version++; round = evidence = undefined;
    host.hidden = true; inspect.hidden = true; body.replaceChildren(); table.hidden = true;
    run.disabled = save.disabled = true; status.textContent = "";
  }
  function enabled() {run.disabled = !round || !configured || busy;}
  function addRow(label, capture) {
    const row = body.insertRow();
    const title = document.createElement("th"); title.scope = "row"; title.textContent = label; row.append(title);
    const r = capture.receipt;
    for (const value of [r.caller_pid+" → "+r.worker_pid, (r.roundtrip_ns/1e6).toFixed(3)+" ms", capture.iq_count.toLocaleString("en-US")]) {
      row.insertCell().textContent = value;
    }
    table.hidden = false;
  }
  document.addEventListener("blind:clear", clear);
  document.addEventListener("blind:reveal", async e => {
    clear();
    const revision = version;
    round = e.detail; host.hidden = false;
    feedback("Checking the target connection…", "checking");
    configured = await availability();
    if (version !== revision) return;
    enabled();
    feedback(configured ? "Ready to repeat both acquisitions." : "Connect a QNX target to repeat these acquisitions.", configured ? "ready" : "offline");
  });
  run.addEventListener("click", async () => {
    if (!round || !configured || busy) return;
    const revision = version, reference = [round.a, round.b], acquired = [];
    const {kind, known} = round;
    evidence = undefined; busy = true; enabled(); save.disabled = true;
    inspect.hidden = true; body.replaceChildren(); table.hidden = true;
    let side = "A";
    try {
      for (const [i, original] of reference.entries()) {
        side = i === 0 ? "A" : "B";
        feedback("Acquiring "+side+" on QNX…", "running");
        const response = await fetch("/api/doppler/run", {method:"POST", cache:"no-store",
          headers:{"Content-Type":"application/json"},
          body:JSON.stringify({angle_deg:original.angle_deg, prf_hz:original.prf_hz})});
        const capture = await response.json();
        if (version !== revision) return;
        if (!response.ok) throw Error(capture.error || "The guest could not complete the request.");
        await verifyReacquisition(capture, original, [...known,...acquired]);
        if (version !== revision) return;
        if (i && BigInt(capture.receipt.send_ns) < BigInt(acquired[0].receipt.reply_ns))
          throw Error("The guest clock does not place B after A.");
        acquired.push(capture); addRow(side,capture);
      }
      evidence = {schema:"ecg-doppler-pair/v1", kind, reference, acquired};
      save.disabled = false; inspect.hidden = kind !== "rate";
      feedback("Both waveforms reproduced. Each row is a fresh guest exchange.", "matched");
    } catch (err) {
      if (version === revision)
        feedback("Acquisition "+side+" could not be verified. "+err.message+" Reacquire the pair to retry.", "error");
    } finally {
      busy = false; enabled();
    }
  });
  inspect.addEventListener("click", () => {
    if (evidence?.kind !== "rate") return;
    try {
      sessionStorage.setItem("ecg-doppler-rate-pair", JSON.stringify(evidence));
      location.assign("/doppler/pulses#from-pair");
    } catch {
      feedback("Save pair JSON and choose Open pair JSON in Pulse microscope to inspect this run.", "matched");
    }
  });
  save.addEventListener("click", () => {
    if (!evidence) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(evidence,null,2)], {type:"application/json"}));
    const link = document.createElement("a");
    link.href = url; link.download = "qnx-doppler-pair-"+evidence.kind+".json"; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  });
}
