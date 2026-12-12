// The exported report stays offline. Only the workbench can opt a report into API access.
(() => {
  "use strict";
  function failure(message, status = 0) {
    return Object.assign(new Error(message), {status});
  }

  // The inspector uses an opaque, sandboxed blob. Its parent retains both source cases.
  function requestFromParent(action, payload, apiKey, signal) {
    return new Promise((resolve, reject) => {
      const {port1, port2} = new MessageChannel();
      const cancel = () => {
        port1.postMessage("cancel");
        port1.close();
        reject(new DOMException("Question cancelled", "AbortError"));
      };
      signal?.addEventListener("abort", cancel, {once:true});
      port1.onmessage = ({data}) => {
        signal?.removeEventListener("abort", cancel);
        port1.close();
        if (data.error) reject(failure(data.error, data.status));
        else resolve(data.result);
      };
      const message = {type:"replay-ai-request", action, payload, apiKey};
      window.parent.postMessage(message, document.documentElement.dataset.replayOrigin, [port2]);
    });
  }

  async function replayAIRequest(action, payload, apiKey, signal, studyInput) {
    if (signal?.aborted) throw new DOMException("Question cancelled", "AbortError");
    if (action !== "status" && action !== "ask") throw failure("Unknown request.");
    const study = studyInput ? "custom" : document.documentElement.dataset.replayStudy;
    if (study === "custom" && !studyInput && window.parent !== window) {
      return requestFromParent(action, payload, apiKey, signal);
    }
    if ((!studyInput && !["regression","control"].includes(study)) ||
        !["http:","https:"].includes(location.protocol)) {
      throw failure("Open this replay in ECG Replay Lab to use API AI.");
    }
    const options = {mode:"same-origin", redirect:"error", cache:"no-store", signal};
    if (action === "ask") {
      options.method = "POST";
      options.headers = {"Content-Type":"application/json"};
      if (apiKey) {
        if (!/^[!-~]{1,512}$/.test(apiKey)) throw failure("Check the format of your API key.", 400);
        options.headers.Authorization = "Bearer " + apiKey;
      }
      const {question, ms, history} = payload;
      options.body = JSON.stringify({study, question, ms, history, ...studyInput});
    }
    let response, result;
    try {
      response = await fetch("/api/replay-ai/" + action, options);
      result = await response.json();
    } catch (error) {
      if (error.name === "AbortError") throw error;
      throw failure("Could not reach ECG Replay Lab. Retry or use Local AI.");
    }
    if (!response.ok) {
      throw failure(result?.error || "API AI is unavailable. Try Local AI.", response.status);
    }
    if (action === "status") {
      if (typeof result?.configured !== "boolean" || typeof result.model !== "string") {
        throw failure("The API configuration could not be read.");
      }
    } else if (typeof result?.answer !== "string" || !result.answer.trim() ||
               !Array.isArray(result.citations) || !result.citations.every(Number.isInteger)) {
      throw failure("The API reply was incomplete. Retry or use Local AI.");
    }
    return result;
  }

  globalThis.replayAIRequest = replayAIRequest;
})();
