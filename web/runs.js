"use strict";

const byId = id => document.getElementById(id);
const dateFormat = new Intl.DateTimeFormat(undefined, {dateStyle: "medium", timeStyle: "short"});
let records = [];
let selected = "";
let reading = 0;

function element(tag, text, cls) {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}

function message(text, error = false) {
  const box = byId("feedback");
  box.textContent = text;
  box.classList.toggle("error", error);
  box.hidden = !text;
}

async function request(url, post = false) {
  const options = post ? {method: "POST", headers: {"Content-Type": "application/json"}, body: "{}"} : {};
  const response = await fetch(url, {...options, cache: "no-store"});
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not complete the request.");
  return data;
}

function describe(modes) {
  if (!modes.length) return "Manual acquisition";
  const labels = {LIVE: "Live", REPLAY: "Replay", DISCONNECT: "Disconnect"};
  const faults = [...new Set(modes.filter(s => s !== "LIVE"))];
  if (faults.length) return faults.map(s => labels[s] || s).join(" + ");
  return "Live acquisition";
}

function tag(verdict) {
  const n = element("span", verdict, "tag");
  n.dataset.tone = verdict;
  return n;
}

function date(value) {
  const when = new Date(value);
  return Number.isNaN(when.getTime()) ? "Time unavailable" : dateFormat.format(when);
}

function duration(ms) {
  return Number.isFinite(ms) ? (ms / 1000).toLocaleString(undefined, {maximumFractionDigits: 2}) + " s" : "—";
}

function latency(ms, resolutionNs) {
  if (!Number.isFinite(ms)) return "No observation";
  const resolution = resolutionNs / 1e6;
  if (resolution > 0 && ms < resolution) return "< " + resolution.toLocaleString(undefined, {maximumFractionDigits: 6}) + " ms";
  return ms.toLocaleString(undefined, {maximumFractionDigits: 4}) + " ms";
}

function field(name, value) {
  const n = element("div");
  n.append(element("dt", name), element("dd", value ?? "—"));
  return n;
}

function populateList() {
  byId("count").textContent = records.length;
  const container = byId("records");
  container.replaceChildren();
  for (const r of records) {
    const btn = element("button", undefined, "run-entry");
    btn.type = "button";
    btn.setAttribute("aria-pressed", String(r.run_id === selected));
    const heading = element("span", undefined, "row-top");
    heading.append(element("strong", describe(r.modes || [])), tag(r.verdict));
    btn.append(heading, element("span", r.backend + " · " + r.packet_count + " packets", "secondary"),
      element("span", date(r.saved_at) + " · " + r.run_id.slice(0, 8), "secondary"));
    btn.onclick = () => select(r.run_id);
    container.append(btn);
  }
}

function appendTransitions(parent, transitions) {
  const section = element("section", undefined, "record-section");
  section.append(element("h3", "Receiver transitions"));
  if (!transitions?.length) {
    section.append(element("p", "No transitions in this record.", "secondary"));
    parent.append(section);
    return;
  }
  const table = element("table", undefined, "events");
  const header = table.createTHead().insertRow();
  for (const name of ["Elapsed", "State", "Trigger sequence"]) {
    const th = element("th", name);
    th.scope = "col";
    header.append(th);
  }
  const tbody = table.createTBody();
  for (const t of transitions.slice(-12)) {
    const row = tbody.insertRow();
    for (const value of [duration(t.at_ms), t.state, t.trigger_seq ?? "—"]) row.insertCell().textContent = value;
  }
  section.append(table);
  if (transitions.length > 12) section.append(element("p", "Latest 12 transitions. Export JSON for the full record.", "secondary"));
  parent.append(section);
}

function disclosure(name, contents, ordered = false) {
  const box = element("details");
  box.append(element("summary", name));
  const list = element(ordered ? "ol" : "ul");
  contents.forEach(value => list.append(element("li", value)));
  box.append(list);
  return box;
}

function renderRecord(r) {
  const detail = byId("detail");
  const steps = r.plan?.steps || [];
  const top = element("div", undefined, "record-top");
  const title = element("div");
  title.append(element("h2", describe(steps.map(s => s.mode))),
    element("div", "Saved " + date(r.saved_at) + " · " + r.run_id.slice(0, 8), "secondary"));
  top.append(title, tag(r.verdict));
  const metadata = element("dl", undefined, "metadata");
  metadata.append(field("Backend", r.backend), field("Plan origin", r.origin),
    field("Packets saved", r.ledger.length), field("Recorded duration", duration(r.elapsed_ms)),
    field("Silence timeout", r.timeout_ms + " ms"), field("Monitor PID", r.monitor_pid));
  const timing = element("section", undefined, "record-section");
  const metrics = element("dl", undefined, "metrics");
  for (const [name, key] of [["Replay detection", "replay_ms"], ["Signal loss", "loss_ms"], ["Recovery", "recovery_ms"]]) {
    metrics.append(field(name, latency(r.metrics?.[key], r.clock_resolution_ns)));
  }
  timing.append(element("h3", "Receiver timing"), metrics,
    element("p", "Latest observed interval for each event, measured on the receiver’s monotonic clock.", "metric-caption"));
  detail.replaceChildren(top, metadata, timing);
  appendTransitions(detail, r.transitions);
  if (steps.length) detail.append(disclosure("Scenario · " + steps.length + (steps.length === 1 ? " stage" : " stages"), steps.map(s =>
    s.mode + " for " + duration(s.duration_ms) + (s.replay_window_ms ? " · previous " + duration(s.replay_window_ms) : "")), true));
  if (r.checks?.length) detail.append(disclosure("Verification · " + r.checks.filter(c => c.passed).length + "/" + r.checks.length +
    " checks passed", r.checks.map(c => (c.passed ? "Pass — " : "Fail — ") + c.check)));
  if (r.error) detail.append(element("p", r.error, "feedback error"));
  const actions = element("div", undefined, "actions-row");
  const base = "/api/library/" + encodeURIComponent(r.run_id);
  const download = element("a", "Export JSON", "library-action");
  download.href = base + "/export";
  download.download = "ecg-" + r.run_id + ".json";
  if (steps.length) {
    const rerun = element("button", "Rerun saved plan", "library-action primary");
    rerun.type = "button";
    rerun.onclick = async () => {
      rerun.disabled = true;
      try {
        await request(base + "/rerun", true);
        location.assign("/");
      } catch (error) {
        message(error.message, true);
        rerun.disabled = false;
      }
    };
    actions.append(rerun);
  }
  const inspect = element("a", "Open in flight recorder", "library-action");
  inspect.href = "/recorder?run=" + encodeURIComponent(r.run_id);
  actions.append(inspect);
  if (steps.length) {
    const compare = element("a", "Compare cadence", "library-action");
    compare.href = inspect.href + "&view=compare";
    actions.append(compare);
  }
  actions.append(download);
  if (!steps.length) actions.append(element("span", "Saved manual runs can be inspected and exported.", "secondary"));
  detail.append(actions);
}

async function select(id) {
  selected = id;
  const token = ++reading;
  populateList();
  const detail = byId("detail");
  detail.setAttribute("aria-busy", "true");
  detail.inert = true;
  try {
    const record = await request("/api/library/" + encodeURIComponent(id));
    if (token === reading) renderRecord(record);
  } catch (error) {
    if (token === reading) {
      detail.replaceChildren(element("h2", "Record unavailable"), element("p", error.message, "secondary"));
      message(error.message, true);
    }
  } finally {
    if (token === reading) {
      detail.inert = false;
      detail.removeAttribute("aria-busy");
    }
  }
}

async function load(preferred) {
  const result = await request("/api/library");
  records = result.runs;
  byId("empty").hidden = records.length > 0;
  byId("records-view").hidden = records.length === 0;
  if (records.length) await select(records.some(r => r.run_id === preferred) ? preferred : records[0].run_id);
}

byId("save").onclick = async () => {
  const button = byId("save");
  button.disabled = true;
  message("");
  try {
    const result = await request("/api/library/save", true);
    await load(result.run.run_id);
    message("Run saved to this device.");
  } catch (error) {
    message(error.message, true);
  } finally {
    button.disabled = false;
  }
};

load().catch(error => message(error.message, true));
