// Each request chooses exactly one billing source. Check the current Worker
// secret on every public ask so removing it disables new demo requests.
export function selectAccess(headers, env, status) {
  const mode = headers.get("X-Replay-Mode");
  const deny = (status, message) => ({failure:{status,message}});
  if (headers.has("X-Replay-Invite")) return deny(403, "Reload the replay and choose a mode.");
  if (mode === "personal") {
    if (status) return {mode};
    const match = /^Bearer ([!-~]{1,512})$/.exec(headers.get("Authorization") || "");
    if (!match) return deny(401, "Enter your own API key or choose Local AI.");
    return {mode, key:match[1]};
  }
  if (mode !== "demo" || headers.has("Authorization")) return deny(403, "Choose one AI mode for this question.");
  const key = env.OPENAI_API_KEY?.trim();
  if (!key) return deny(503, "Demo AI is unavailable. Choose Local AI or My API key.");
  return status ? {mode} : {mode, key};
}

function shortText(value, max) {
  return typeof value === "string" && value.length <= max && Boolean(value.trim());
}

function fields(value, names) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === names.length && names.every(k => Object.hasOwn(value, k));
}

// The browser can select a recorded time. It cannot send a model, tools or a replacement study.
export function prepare(studies, payload) {
  if (!fields(payload, ["study","question","ms","history"])) return null;
  const {study, question, ms, history} = payload;
  if (!["regression","control"].includes(study) || !shortText(question,300) ||
      !Array.isArray(history) || history.length > 4 ||
      history.some(t => !fields(t,["question","answer"]) || !shortText(t.question,300) || !shortText(t.answer,2000))) return null;
  const {template, evidence} = studies[study];
  const times = evidence.rows.map(row => row[0]);
  const index = times.indexOf(ms);
  if (index < 0) return null;
  const [, previous, current, , budgetPass, relativePass] = evidence.rows[index];
  const assertion = (name, bound, pass) =>
    name + (pass ? " PASS (" : " FAIL (") + current + (pass ? " <= " : " > ") + bound + " U)";
  const cursor_checks = [
    assertion("Budget", evidence.settings.budget_u, budgetPass),
    assertion("No worse", previous, relativePass)
  ];
  const input = JSON.stringify({evidence, cursor_ms:ms, cursor_checks, history, question});
  return {body:{...template, input}, times};
}

export function answer(data, times, model, panels) {
  if (data?.status !== "completed" || !Array.isArray(data.output)) return null;
  const parts = data.output.filter(item => item?.type === "message").flatMap(item => item.content);
  if (parts.length !== 1 || parts[0]?.type !== "output_text") return null;
  let parsed;
  try { parsed = JSON.parse(parts[0].text); } catch { return null; }
  if (!fields(parsed, ["answer","citations","panels"]) || !shortText(parsed.answer,2000)) return null;
  const {citations} = parsed;
  if (!Array.isArray(citations) || citations.length > 3 || new Set(citations).size !== citations.length ||
      citations.some(ms => !times.includes(ms))) return null;
  // The model chooses references. Only the server export supplies numbers and verdicts.
  const selected = parsed.panels;
  if (!Array.isArray(selected) || selected.length > 3 || new Set(selected).size !== selected.length) return null;
  const partsToShow = [];
  const prose = parsed.answer.trim();
  if (!/[\p{Nd}\u0e00-\u0e7f]/u.test(prose) && prose.length <= 450) partsToShow.push(prose);
  for (const key of selected) {
    if (typeof key !== "string" || !Object.hasOwn(panels,key)) return null;
    const panel = panels[key];
    if (typeof panel === "string") partsToShow.push(panel);
    else {
      if (!citations.length) return null;
      for (const ms of citations) {
        if (!Object.hasOwn(panel,ms)) return null;
        partsToShow.push(panel[ms]);
      }
    }
  }
  const answer = partsToShow.join("\n\n");
  return shortText(answer,2000) ? {answer, citations, model} : null;
}
