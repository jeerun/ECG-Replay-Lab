import "./replay-api-transport.js";

// Send only this inspector's verified case pair to the local server. The frame cannot
// choose an endpoint or read the parent and receives the answer on a one-use port.
function connectReplayFrame(frame, studyInput) {
  const active = new Set();
  async function receive(event) {
    if (event.source !== frame.contentWindow || event.origin !== "null" ||
        event.data?.type !== "replay-ai-request" || event.ports.length !== 1) return;
    const port = event.ports[0];
    const {action, payload, apiKey} = event.data;
    const controller = new AbortController();
    active.add(controller);
    port.onmessage = () => controller.abort();
    try {
      const result = await globalThis.replayAIRequest(action, payload, apiKey, controller.signal, studyInput);
      port.postMessage({result});
    } catch (error) {
      port.postMessage({error:error.message, status:error.status || 0});
    } finally {
      active.delete(controller);
      port.close();
    }
  }
  window.addEventListener("message", receive);
  return () => {
    window.removeEventListener("message", receive);
    for (const controller of active) controller.abort();
  };
}

// Render the verified report returned for the active study in an isolated frame.
export async function openReplayQuestions(report, readoutMs, inBand, studyInput) {
  const doc = new DOMParser().parseFromString(await report.text(), "text/html");
  const link = doc.getElementById("download-replay");
  const prefix = "data:application/zip;base64,";
  const archive = link?.getAttribute("href");
  if (!doc.getElementById("ask-replay") || !archive?.startsWith(prefix)) {
    throw Error("The current host could not prepare this study's question view.");
  }
  const bytes = Uint8Array.from(atob(archive.slice(prefix.length)), c => c.charCodeAt(0));
  link.remove();
  doc.documentElement.dataset.replayDialog = "open";
  doc.documentElement.dataset.replayStudy = "custom";
  doc.documentElement.dataset.replayOrigin = location.origin;
  if (inBand) doc.documentElement.dataset.inspectMs = String(readoutMs);

  const dialog = document.createElement("dialog");
  dialog.id = "pair-question-dialog";
  dialog.setAttribute("aria-label", "Questions about the current replay");
  dialog.innerHTML = `<header><button id="pair-question-back" type="button" autofocus>← Back to inspector</button>
    <span id="pair-question-context"></span><a id="pair-question-save" download="selected.replay.zip">Save pinned replay</a></header>
    <iframe id="pair-question-frame" title="QNX replay report and local question tool" sandbox="allow-scripts allow-forms"></iframe>`;
  dialog.querySelector("#pair-question-context").textContent = inBand
    ? "Inspector sample · " + readoutMs + " ms"
    : readoutMs + " ms is outside the checked band. Showing the pinned check.";
  const frame = dialog.querySelector("iframe");
  const zipUrl = URL.createObjectURL(new Blob([bytes], {type:"application/zip"}));
  const reportUrl = URL.createObjectURL(new Blob(["<!doctype html>\n", doc.documentElement.outerHTML], {type:"text/html;charset=utf-8"}));
  dialog.querySelector("a").href = zipUrl;
  const opener = document.getElementById("pair-ci-ask");
  const closeFromFrame = event => {
    if (event.source === frame.contentWindow && event.data === "ecg-close-replay-questions") dialog.close();
  };
  window.addEventListener("message", closeFromFrame);
  const disconnect = connectReplayFrame(frame, studyInput);
  const dispose = () => {
    disconnect();
    window.removeEventListener("message", closeFromFrame);
    dialog.remove();
    URL.revokeObjectURL(reportUrl);
    URL.revokeObjectURL(zipUrl);
    opener?.focus({preventScroll:true});
  };
  dialog.addEventListener("close", dispose, {once:true});
  dialog.querySelector("button").onclick = () => dialog.close();
  frame.src = reportUrl + "#ask-replay";
  document.body.append(dialog);
  try {
    dialog.showModal();
  } catch (error) {
    dispose();
    throw error;
  }
}
