import { DurableObject } from "cloudflare:workers";
import { selectAccess, prepare, answer, prepareDebug, answerDebug } from "./policy.mjs";
import studies from "./studies.json";

// Keep the v1 binding compatible with existing deployments. No new calls read
// or write the old counters, and updating this Worker does not delete storage.
export class ReviewBudget extends DurableObject {}

const personalModel = studies.regression.template.model;
const json = (data, status = 200) => Response.json(data, {status,
  headers:{"Cache-Control":"no-store", "X-Content-Type-Options":"nosniff", "Cross-Origin-Resource-Policy":"same-origin"}});
const error = (status, message) => json({error:message}, status);

async function readJSON(message, max) {
  if (!message.body || Number(message.headers.get("content-length")) > max) return null;
  const reader = message.body.getReader();
  const decoder = new TextDecoder("utf-8", {fatal:true});
  let text = "", bytes = 0;
  try {
    for (;;) {
      const {done, value} = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      bytes += value.byteLength;
      if (bytes > max) { await reader.cancel(); return null; }
      text += decoder.decode(value, {stream:true});
    }
  } catch { return null; }
}

async function replay(request, env, url) {
  const status = url.pathname === "/api/replay-ai/status" && request.method === "GET";
  const ask = url.pathname === "/api/replay-ai/ask" && request.method === "POST";
  const debug = url.pathname === "/api/replay-ai/debug" && request.method === "POST";
  if (!status && !ask && !debug) return error(404, "Unknown replay request.");
  if (url.search || (url.protocol !== "https:" && !["127.0.0.1","localhost"].includes(url.hostname)) ||
      ((ask || debug) && request.headers.get("Origin") !== url.origin) ||
      (request.headers.has("Sec-Fetch-Site") && request.headers.get("Sec-Fetch-Site") !== "same-origin")) {
    return error(403, "Open the replay directly to use this feature.");
  }

  const {mode, key, failure} = selectAccess(request.headers, env, status);
  if (failure) return error(failure.status, failure.message);
  const model = mode === "demo" ? studies.regression.demo_model : personalModel;
  if (status) return json({configured:mode === "demo",model});

  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return error(415, "Expected JSON.");
  }
  const question = await readJSON(request, 32768);
  const prepared = debug ? prepareDebug(question) : prepare(studies, question);
  if (!prepared) return error(400, "Choose a recorded sample and a short question.");
  const send = choice => fetch("https://api.openai.com/v1/responses", {
    method:"POST", redirect:"manual", signal:AbortSignal.timeout(25000),
    headers:{"Content-Type":"application/json", "Authorization":"Bearer " + key},
    body:JSON.stringify({...prepared.body,model:choice})
  });
  let selected = model;
  let upstream = await send(selected);
  // Retry only a rejected model selection. Never duplicate a billed question or switch keys.
  if (mode === "demo" && model !== personalModel && [400,403,404].includes(upstream.status)) {
    const reason = (await readJSON(upstream, 16384))?.error;
    if (reason?.code === "model_not_found" || reason?.param === "model") {
      selected = personalModel;
      upstream = await send(selected);
    } else {
      return error(502, "OpenAI is unavailable. Try later or use Local AI.");
    }
  }
  if (!upstream.ok) {
    await upstream.body?.cancel();
    if (mode === "personal" && [401,403].includes(upstream.status)) {
      return error(401, "Check your API key and model permissions or use Local AI.");
    }
    return error(502, "OpenAI is unavailable. Try later or use Local AI.");
  }
  const data = await readJSON(upstream, 131072);
  if (debug) {
    const topics = answerDebug(data, selected, question.tool);
    return topics ? json(topics) : error(502, "The selected evidence could not be verified. Try Local AI.");
  }
  const result = answer(data, prepared.times, selected, studies[question.study].panels);
  if (!result || result.answer.includes(key)) return error(502, "The reply could not be verified. Try Local AI.");
  return json(result);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try { return await replay(request, env, url); }
    catch { return error(503, "The service is unavailable. Please try Local AI."); }
  }
};
