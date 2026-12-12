// The report always starts offline. Only an explicit API-mode submission can send a question.
function mountReplayApiChat({points, cursor, citation}) {
  const byId = id => document.getElementById(id);
  const local = byId("ask-local");
  const api = byId("ask-api");
  const input = byId("replay-question");
  const key = byId("ask-api-key");
  const status = byId("ask-api-status");
  const history = byId("ask-api-history");
  const stop = byId("ask-api-stop");
  const reset = byId("ask-api-new");
  const retry = byId("ask-api-retry");
  const access = byId("ask-api-access");
  const localOutput = byId("ask-response");
  const engine = byId("ask-engine");
  const offlineLabel = engine.textContent;
  const hosted = ["control","regression","custom"].includes(document.documentElement.dataset.replayStudy);
  const turns = [];
  let active = false;
  let connection = null;
  let pending = null;

  // A reply can identify a particular model snapshot behind the configured alias.
  function modelLabel(id) {
    if (!id) return "OpenAI";
    if (!/^gpt-/i.test(id)) return id;
    const snapshot = id.match(/-(\d{4}-\d{2}-\d{2})$/);
    const name = id.slice(4, snapshot?.index).replaceAll("-", " ");
    return "GPT-" + name + (snapshot ? " (" + snapshot[1] + ")" : "");
  }

  function showEngine(id = "") {
    engine.textContent = !active ? offlineLabel : id ? "OpenAI · " + modelLabel(id) : "OpenAI";
    engine.title = id;
    if (id) engine.dataset.model = id;
    else delete engine.dataset.model;
  }

  function message(text, state = "ready") {
    status.dataset.state = state;
    status.textContent = text;
  }

  function refresh() {
    const busy = pending !== null;
    const sending = busy && Boolean(connection);
    stop.hidden = !sending;
    retry.hidden = !active || !hosted || busy || Boolean(connection);
    reset.hidden = !turns.length;
    history.hidden = !turns.length;
    access.hidden = !connection || connection.configured;
    key.disabled = sending;
    byId("ask-api-clear-key").disabled = !key.value;
    byId("ask-submit").disabled = active && (busy || !connection);
    input.readOnly = sending;
    for (const button of document.querySelectorAll("[data-question-intent]")) button.disabled = sending;
  }

  function startRequest(timeout) {
    const request = {controller:new AbortController()};
    pending = request;
    request.timer = setTimeout(() => {
      if (pending !== request) return;
      cancel();
      message("The request timed out. Retry or choose Local AI.","error");
      refresh();
    },timeout);
    return request;
  }

  function finish(request) {
    clearTimeout(request.timer);
    if (pending === request) {
      pending = null;
      refresh();
    }
  }

  function cancel() {
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.controller.abort();
    pending = null;
  }

  function clearHistory() {
    turns.length = 0;
    history.replaceChildren();
  }

  async function connect() {
    cancel();
    connection = null;
    const request = startRequest(8000);
    message("Checking the replay host…","loading");
    refresh();
    try {
      const result = await globalThis.replayAIRequest("status",null,null,request.controller.signal);
      if (request.controller.signal.aborted) return;
      connection = result;
      showEngine(result.model.trim());
      message(result.configured ? "Host key configured. The host pays for API requests." :
        "Enter your key for this page. Your OpenAI API account will be billed.");
    } catch (error) {
      if (!request.controller.signal.aborted) message("Cannot reach the replay host. Retry or choose Local AI.","error");
    } finally {
      finish(request);
    }
  }

  function selectApi(enabled) {
    cancel();
    if (!enabled) clearHistory();
    active = enabled;
    connection = null;
    key.value = "";
    local.setAttribute("aria-pressed",String(!enabled));
    api.setAttribute("aria-pressed",String(enabled));
    showEngine();
    byId("ask-api-panel").hidden = !enabled;
    byId("ask-api-disclosure").hidden = !hosted;
    byId("ask-form").hidden = enabled && !hosted;
    localOutput.hidden = enabled || !byId("ask-answer").textContent;
    input.placeholder = enabled ? "Ask about the replay or follow up…" : "Why did this sample fail?";
    if (enabled && hosted) return connect();
    if (enabled) message("Open Ask this replay in the ECG Replay Lab app to use API AI. Choose Local AI to keep working offline.");
    refresh();
  }

  function addTurn(question, ms, result) {
    const turn = document.createElement("article");
    turn.dataset.ms = ms;
    const prompt = document.createElement("p");
    prompt.className = "api-question";
    prompt.lang = "en";
    prompt.textContent = question;
    const byline = document.createElement("strong");
    byline.className = "ask-byline";
    const model = (typeof result.model === "string" && result.model.trim()) || connection.model.trim();
    const modeLabel = byId("ask-replay").querySelector('.ask-modes [aria-pressed="true"]').textContent;
    byline.title = model;
    byline.dataset.model = model;
    byline.textContent = modeLabel + " · " + modelLabel(model) + " · " + ms + " ms";
    const answer = document.createElement("p");
    answer.className = "api-answer";
    answer.lang = prompt.lang;
    answer.textContent = result.answer;
    const sources = document.createElement("div");
    sources.className = "ask-citations";
    for (const time of new Set(result.citations)) {
      const index = points.findIndex(point => point.ms === time);
      if (index === -1) continue;
      sources.append(citation("sample", "Graph · " + time + " ms","review-track",index));
      if (byId("replay-theatre")) {
        sources.append(citation("anatomy", "Anatomy · " + time + " ms","replay-theatre",index));
      }
      sources.append(citation("source", "QNX stdout · " + time + " ms","native-heading",index));
    }
    turn.append(prompt,byline,answer,sources);
    history.append(turn);
    turns.push({question,answer:result.answer});
    if (turns.length > 4) {
      turns.shift();
      history.firstElementChild.remove();
    }
    history.hidden = false;
    history.scrollTop = turn.offsetTop - history.firstElementChild.offsetTop;
  }

  async function send(question) {
    if (!active || !connection || pending) return;
    const secret = connection.configured ? null : key.value.trim();
    if (!connection.configured && !secret) {
      message("Enter an OpenAI API key or choose Local AI.","error");
      key.focus();
      return;
    }
    const ms = points[cursor()].ms;
    const request = startRequest(40000);
    message("Waiting for " + modelLabel(connection.model.trim()) + " · " + ms + " ms…","loading");
    refresh();
    try {
      const result = await globalThis.replayAIRequest("ask",{question,ms,history:turns.slice()},secret,request.controller.signal);
      if (request.controller.signal.aborted) return;
      addTurn(question,ms,result);
      input.value = "";
      message(result.citations.length ? "Follow a citation to verify the measurement." :
        "No sample cited. Check the answer against the recorded QNX output.");
    } catch (error) {
      if (!request.controller.signal.aborted) message(error.message || "Unable to answer. Retry or use Local AI.","error");
    } finally {
      finish(request);
    }
  }

  local.addEventListener("click", () => { if (active) selectApi(false); });
  api.addEventListener("click", () => { if (!active) selectApi(true); });
  retry.addEventListener("click", connect);
  stop.addEventListener("click", () => {
    cancel();
    message("Stopped waiting for the reply.");
    refresh();
    input.focus();
  });
  reset.addEventListener("click", () => {
    cancel();
    clearHistory();
    input.value = "";
    message("Chat cleared.");
    refresh();
    input.focus();
  });
  key.addEventListener("input",() => {
    if (turns.length) clearHistory();
    message(key.value.trim() ? "Key ready for this page only." : "Enter an OpenAI API key or choose Local AI.");
    refresh();
  });
  byId("ask-api-clear-key").addEventListener("click", () => {
    cancel();
    key.value = "";
    clearHistory();
    message("Key and chat cleared.");
    refresh();
    key.focus();
  });
  window.addEventListener("pagehide", () => {
    selectApi(false);
    input.value = "";
  });
  return {active:() => active,send};
}
