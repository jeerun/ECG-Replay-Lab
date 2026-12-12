import {decimalU} from "./origin-window.js";

const clock = (index, sampleMs) => (index * sampleMs / 1000).toFixed(2) + " s";

export function inspectBand(comparison) {
  const {bandStart, bandEnd, nextTicks, previousTicks, budgetTicks} = comparison;
  const samples = [];
  let budgetFailures = 0, worseFailures = 0, first = null, worst = null, largestExcess = 0;
  for (let index = bandStart; index <= bandEnd; index++) {
    const magnitude = Math.abs(nextTicks[index]);
    const overBudget = magnitude - budgetTicks;
    const worse = magnitude - Math.abs(previousTicks[index]);
    const excess = Math.max(overBudget, worse);
    samples.push({budgetPass:overBudget <= 0, noWorsePass:worse <= 0});
    if (overBudget > 0) budgetFailures++;
    if (worse > 0) worseFailures++;
    if (excess > 0 && first === null) first = index;
    if (excess > largestExcess) {
      largestExcess = excess;
      worst = index;
    }
  }
  return {samples, budgetFailures, worseFailures, first, worst};
}

function sourceRow() {
  return `<li><div class="pair-ci-origin"><strong data-field="input"></strong><span data-field="source"></span></div>
    <code data-field="raw"><span></span><mark></mark><span></span></code></li>`;
}

export function createGateInspector(host, {onPreview, onGatePreview, onGateClose, onJunit, onSaveGateCase, onOpenGateCase, onSaveBundle, onSaveJob, onAskJob, repeatActions, initiallyOpen}) {
  const find = id => host.querySelector("#" + id);
  const panel = find("paired-ci");
  const toggle = find("pair-ci-toggle");
  panel.innerHTML = `<header class="pair-ci-head">
    <div><h3 id="pair-ci-heading">Replay CI inspector</h3><span id="pair-ci-summary"></span></div>
    <div class="pair-ci-actions"><button id="pair-ci-repeat-toggle" type="button" aria-controls="pair-repeat" aria-expanded="false" hidden>Compare captures</button><button id="pair-ci-first" type="button">First failure</button><button id="pair-ci-worst" type="button" title="Largest excess over either assertion limit">Worst failure</button><button id="pair-ci-open" type="button">Open case…</button><input id="pair-ci-file" type="file" accept=".json,application/json" hidden><button id="pair-ci-save" type="button">Save case</button><button id="pair-ci-junit" type="button">Export JUnit</button><button id="pair-ci-job" type="button" hidden>Save CI report</button><button id="pair-ci-ask" type="button" aria-haspopup="dialog" hidden>Ask this replay</button></div>
  </header><p id="pair-ci-io-status" role="status" hidden></p>
  <section id="pair-repeat" aria-labelledby="pair-repeat-title" hidden>
    <header class="pair-repeat-head"><div><h4 id="pair-repeat-title">Capture reproducibility</h4><span id="pair-repeat-origin"></span></div>
      <div class="pair-repeat-actions"><button id="pair-repeat-example" type="button">Compare recorded rerun</button><button id="pair-repeat-open" type="button">Open rerun…</button><input id="pair-repeat-file" type="file" accept=".json,.zip,application/json,application/zip" hidden><button id="pair-repeat-export" type="button" hidden>Export comparison</button></div></header>
    <p id="pair-repeat-hint">Compare the current case with another QNX capture of the same experiment.</p>
    <div id="pair-repeat-result" hidden>
      <div class="pair-repeat-metrics"><div><span>Independent repeat</span><strong id="pair-repeat-summary"></strong></div><div><span>Matching values</span><strong id="pair-repeat-count"></strong></div><div><span>Distinct receipts</span><strong id="pair-repeat-receipts"></strong></div></div>
      <table class="pair-repeat-table"><thead><tr><th scope="col">QNX stream</th><th scope="col">Reference PID</th><th scope="col">Rerun PID</th><th scope="col">Matched samples</th><th scope="col">Changed</th></tr></thead><tbody id="pair-repeat-streams"></tbody></table>
      <div class="pair-repeat-foot"><span id="pair-repeat-grid"></span><span id="pair-repeat-baseline" hidden>Original transit baseline shared by both captures.</span></div>
      <div id="pair-repeat-difference" hidden><div><strong>First differing value</strong><code id="pair-repeat-detail"></code></div><button id="pair-repeat-jump" type="button">Inspect sample</button></div>
    </div>
  </section>
  <div id="pair-ci-handoff" hidden>
    <label for="pair-ci-gate">Assertion <select id="pair-ci-gate"><option value="no_worse">No worse</option><option value="budget">Budget</option></select></label>
    <output id="pair-ci-check" for="pair-ci-gate"></output><b id="pair-ci-verdict"></b>
    <span id="pair-ci-verified" hidden>Verified bundle</span>
    <button id="pair-ci-bundle" type="button" title="Save this assertion with the input case and JUnit report">Save replay bundle</button>
  </div>
  <div class="pair-ci-body" id="pair-ci-body"><div class="pair-ci-assertions"><div class="pair-ci-band-head"><h4>Required band</h4><span id="pair-ci-band"></span></div>
    <div class="pair-ci-matrix"><div class="pair-ci-labels"><div><strong>Budget</strong><span id="pair-ci-budget-count"></span></div><div><strong>No worse</strong><span id="pair-ci-worse-count"></span></div></div>
      <div id="pair-ci-track" tabindex="0" role="slider" aria-label="Inspect a required-band sample" aria-describedby="pair-ci-help">
        <div id="pair-ci-budget-track"></div><div id="pair-ci-worse-track"></div><i id="pair-ci-marker" aria-hidden="true"></i>
      </div>
    </div>
    <div class="pair-ci-axis"><span id="pair-ci-start"></span><span id="pair-ci-step"></span><span id="pair-ci-end"></span></div>
    <span class="pair-sr" id="pair-ci-help">Select a readout. Arrow keys step one sample. Home and End select the band endpoints. Each column shows the budget and the no-worse assertions for one readout.</span>
    <div class="pair-ci-current"><h4>At replay cursor</h4><strong id="pair-ci-time"></strong></div>
    <div class="pair-ci-result"><span>New gap vs budget</span><code id="pair-ci-budget-value"></code><b id="pair-ci-budget-result"></b></div>
    <div class="pair-ci-result"><span>New gap vs previous</span><code id="pair-ci-worse-value"></code><b id="pair-ci-worse-result"></b></div>
    <p id="pair-ci-outside" hidden>Outside the required band. This readout is excluded from CI.</p>
  </div><div class="pair-ci-evidence"><div class="pair-ci-band-head"><h4>Native stdout</h4><span>Column 5 · retained cerebral tracer (U)</span></div>
    <ul id="pair-ci-rows">${Array.from({length:4},sourceRow).join("")}</ul>
  </div></div>`;
  const ids = Object.fromEntries(Array.from(panel.querySelectorAll("[id^=pair-ci-]"), el => [el.id.slice(8), el]));
  const rows = [...ids.rows.children].map(row => ({
    input:row.querySelector('[data-field="input"]'), source:row.querySelector('[data-field="source"]'),
    raw:row.querySelector('[data-field="raw"]')
  }));
  const repeat = Object.fromEntries(Array.from(panel.querySelectorAll("[id^=pair-repeat-]"), el => [el.id.slice(12), el]));
  const repeatPanel = find("pair-repeat");
  const repeatToggle = ids["repeat-toggle"];
  let repeatOpen = false, repeatResult, repeatOwner;
  let opened = Boolean(initiallyOpen), state, prior, report, verified;
  if (onSaveBundle) ids.file.accept = ".json,.zip,application/json,application/zip";
  const text = (el, value) => { if (el.textContent !== value) el.textContent = value; };
  function setOpen(value) {
    opened = value;
    panel.hidden = !value;
    host.classList.toggle("pair-ci-open", value);
    toggle.setAttribute("aria-expanded", String(value));
  }
  toggle.hidden = false;
  setOpen(opened);
  let pending = false;
  const status = ids["io-status"];
  function selectedCheck() {
    const c = state?.comparison, index = state?.previewIndex;
    if (!c || index < c.bandStart || index > c.bandEnd) return null;
    const gate = ids.gate.value;
    const limit = gate === "budget" ? c.budgetTicks : Math.abs(c.previousTicks[index]);
    return {name:gate + "@" + index*c.sampleMs + "ms",passed:Math.abs(c.nextTicks[index]) <= limit};
  }
  function refreshActions() {
    const locked = pending || Boolean(state?.busy);
    const check = onSaveBundle && selectedCheck();
    ids.junit.disabled = ids.save.disabled = locked || !state?.comparison;
    ids.open.disabled = locked;
    ids.job.hidden = !onSaveJob || !state?.comparison;
    ids.ask.hidden = !onAskJob || !state?.comparison;
    ids.handoff.hidden = repeatOpen || !onSaveBundle || !state?.comparison;
    if (repeatOwner !== state?.comparison) {
      repeatOwner = state?.comparison;
      repeatResult = null;
      repeat.origin.textContent = "";
    }
    const c = state?.comparison;
    const hasRepeat = Boolean(repeatActions && c);
    if (!hasRepeat) repeatOpen = false;
    ids.ask.disabled = ids.job.disabled = locked || !c || (repeatOpen && !repeatResult);
    ids.job.title = repeatOpen ? "Save the checks and the independent capture comparison" : "Save the current study's CI checks and replay";
    repeatToggle.hidden = !hasRepeat;
    repeatToggle.disabled = Boolean(state?.busy);
    repeatToggle.setAttribute("aria-expanded",String(repeatOpen));
    text(repeatToggle,repeatOpen ? "Back to CI checks" : "Compare captures");
    repeatPanel.hidden = !repeatOpen;
    ids.body.hidden = !c || repeatOpen;
    ids.first.hidden = ids.worst.hidden = !c || repeatOpen;
    const example = c?.target*c?.sampleMs === 5900 && (c.target-c.bandStart)*c.sampleMs === 400 &&
      state.side === "left" && state.preset === "obstructed" && c.budgetTicks === 3000000;
    repeat.example.disabled = locked || !example;
    repeat.example.title = example ? "Compare against the second recorded QNX run" : "Available for the 5.90 s left-lung example";
    repeat.open.disabled = locked || !hasRepeat;
    repeat.file.disabled = locked || !hasRepeat;
    repeat.result.hidden = repeat.export.hidden = !repeatResult;
    repeat.export.disabled = repeat.jump.disabled = locked;
    repeat.hint.hidden = Boolean(repeatResult);
    text(repeat.hint, example ? "Compare the current case with another QNX capture of the same experiment." : "Open a rerun of the current case. The recorded example uses the 5.90 s left-lung study.");
    ids.gate.disabled = ids.bundle.disabled = locked || !check;
    if (verified && (verified.comparison !== state?.comparison || verified.check !== check?.name))
      verified = null;
    ids.verified.hidden = !verified || locked;
    text(ids.check,check ? check.name : "Outside required band");
    text(ids.verdict,check ? (check.passed ? "PASS" : "FAIL") : "");
    ids.verdict.dataset.verdict = check?.passed ? "pass" : "fail";
  }
  async function runAction(action, working, ...args) {
    if (!action || pending || state?.busy) return;
    pending = true;
    status.hidden = false;
    text(status, working);
    refreshActions();
    try {
      await action(...args);
      status.hidden = true;
    } catch (error) {
      text(status, error?.message || "The action could not complete. Please retry.");
    } finally {
      pending = false;
      refreshActions();
    }
  }
  ids.gate.onchange = () => {
    if (state?.comparison && !state.busy) onPreview(state.previewIndex);
    refreshActions();
  };
  ids.bundle.onclick = () => {
    const check = selectedCheck();
    if (check) runAction(onSaveBundle,"Preparing replay bundle…",check.name);
  };
  ids.ask.onclick = () => {
    const {comparison,previewIndex} = state;
    const inBand = previewIndex >= comparison.bandStart && previewIndex <= comparison.bandEnd;
    runAction(onAskJob,"Opening replay questions…",repeatOpen ? repeatResult : null,previewIndex * comparison.sampleMs,inBand);
  };
  ids.job.onclick = () => runAction(onSaveJob, "Preparing CI report…", repeatOpen ? repeatResult : null);
  ids.junit.hidden = !onJunit;
  ids.junit.onclick = () => runAction(onJunit, "Preparing JUnit report…");
  ids.save.hidden = !onSaveGateCase;
  ids.save.onclick = () => runAction(onSaveGateCase, "Saving comparison…");
  ids.open.hidden = !onOpenGateCase;
  ids.open.onclick = () => ids.file.click();
  ids.file.onchange = () => {
    const file = ids.file.files?.[0];
    ids.file.value = "";
    if (file) {
      verified = null;
      runAction(onOpenGateCase, "Verifying case…", file);
    }
  };
  toggle.onclick = () => {
    if (state?.busy || (!state?.comparison && !onSaveBundle)) return;
    setOpen(!opened);
    if (opened) {
      render(state);
      if (state) onGatePreview?.(state.previewIndex);
    } else onGateClose?.();
  };

  function seek(index) {
    if (state?.busy || !state?.comparison || index == null) return;
    onPreview(index);
    onGatePreview?.(index);
  }
  function seekFailure(index, worst) {
    if (index == null || state?.busy) return;
    if (onSaveBundle) {
      const c = state.comparison;
      const actual = Math.abs(c.nextTicks[index]);
      const overBudget = actual - c.budgetTicks;
      const worseThanPrevious = actual - Math.abs(c.previousTicks[index]);
      ids.gate.value = overBudget > 0 && (!worst || overBudget >= worseThanPrevious) ? "budget" : "no_worse";
    }
    seek(index);
  }
  ids.first.onclick = () => seekFailure(report?.first,false);
  ids.worst.onclick = () => seekFailure(report?.worst,true);
  ids.track.addEventListener("pointerdown", event => {
    if (event.button !== 0 || state?.busy || !state?.comparison) return;
    const rect = ids.track.getBoundingClientRect();
    if (!rect.width) return;
    const {bandStart, bandEnd} = state.comparison;
    if (onSaveBundle) {
      const track = event.target.closest("#pair-ci-budget-track, #pair-ci-worse-track");
      if (track) ids.gate.value = track === ids["budget-track"] ? "budget" : "no_worse";
    }
    const offset = Math.floor((event.clientX - rect.left) / rect.width * report.samples.length);
    seek(Math.max(bandStart, Math.min(bandEnd, bandStart + offset)));
  });
  ids.track.addEventListener("keydown", event => {
    if (!state?.comparison || state.busy) return;
    const {bandStart, bandEnd} = state.comparison;
    const i = state.previewIndex;
    const keys = {ArrowLeft:i-1, ArrowRight:i+1, ArrowDown:i-1, ArrowUp:i+1, Home:bandStart, End:bandEnd};
    if (!Object.hasOwn(keys, event.key)) return;
    event.preventDefault();
    seek(Math.max(bandStart, Math.min(bandEnd, keys[event.key])));
  });

  function rebuild(comparison) {
    prior = comparison;
    report = inspectBand(comparison);
    const {sampleMs, bandStart, bandEnd} = comparison;
    const {samples, budgetFailures, worseFailures, first} = report;
    const count = samples.length;
    const failures = budgetFailures + worseFailures;
    text(ids.summary, failures + " failed / " + (2 * count) + " checks");
    ids.summary.dataset.fail = String(failures > 0);
    text(ids.band, count + " samples");
    text(ids.start, clock(bandStart, sampleMs));
    text(ids.end, clock(bandEnd, sampleMs));
    text(ids.step, sampleMs + " ms / sample");
    for (const [key, property, n] of [["budget","budgetPass",budgetFailures],["worse","noWorsePass",worseFailures]]) {
      text(ids[key + "-count"], n ? n + " failed" : "All passed");
      const cells = samples.map((sample, j) => {
        const cell = document.createElement("i");
        cell.dataset.pass = String(sample[property]);
        cell.title = clock(bandStart + j, sampleMs) + " · " + (sample[property] ? "Pass" : "Fail");
        return cell;
      });
      ids[key + "-track"].replaceChildren(...cells);
    }
    ids.track.setAttribute("aria-valuemin", String(bandStart));
    ids.track.setAttribute("aria-valuemax", String(bandEnd));
    ids.first.title = first == null ? "All required assertions pass" : "First failing readout at " + clock(first, sampleMs);
  }
  function result(key, actual, limit, inBand) {
    const pass = actual <= limit;
    text(ids[key + "-value"], decimalU(actual) + (pass ? " ≤ " : " > ") + decimalU(limit) + " U");
    text(ids[key + "-result"], inBand ? (pass ? "PASS" : "FAIL") : "—");
    ids[key + "-result"].dataset.verdict = inBand ? (pass ? "pass" : "fail") : "outside";
  }
  function showSources(s) {
    const sources = s.sourcesAt(s.previewIndex);
    sources.forEach((source, i) => {
      const row = rows[i];
      const input = source.input === "previous" ? "Previous" : "New";
      const airway = source.preset === "obstructed" ? "Obstructed" : "Symmetric";
      text(row.input, input + " · " + airway);
      text(row.source, (source.baseline ? "Baseline · " : "") + "PID " + source.pid + " · line " + source.line);
      row.source.title = source.baseline ? "Original QNX transit transcript (empty omission)" : "Verified QNX omission worker transcript";
      // Preserve the stdout spaces and numeric precision while marking the exact operand.
      const [, before, retained, after] = source.raw.match(/^((?:\S+ ){4})(\S+)(.*)$/);
      text(row.raw.children[0], before);
      text(row.raw.children[1], retained);
      text(row.raw.children[2], after);
    });
  }
  function render(s) {
    state = s;
    toggle.disabled = Boolean(s?.busy || (!s?.comparison && !onSaveBundle));
    ids.body.hidden = !s?.comparison;
    ids.first.hidden = ids.worst.hidden = !s?.comparison;
    ids.save.hidden = !onSaveGateCase || !s?.comparison;
    ids.junit.hidden = !onJunit || !s?.comparison;
    ids.summary.hidden = !s?.comparison;
    refreshActions();
    if (!s?.comparison || !opened || repeatOpen) return;
    const c = s.comparison, index = s.previewIndex;
    if (c !== prior) rebuild(c);
    ids.first.disabled = s.busy || report.first == null;
    ids.worst.disabled = s.busy || report.worst == null;
    ids.track.setAttribute("aria-disabled", String(Boolean(s.busy)));
    const inBand = index >= c.bandStart && index <= c.bandEnd;
    const clamped = Math.min(c.bandEnd, Math.max(c.bandStart, index));
    const at = clock(index, c.sampleMs);
    ids.track.setAttribute("aria-valuenow", String(clamped));
    ids.track.setAttribute("aria-valuetext", at + (inBand ? "" : " outside the required band"));
    ids.marker.hidden = !inBand;
    ids.marker.style.left = ((clamped - c.bandStart + 0.5) * 100 / report.samples.length) + "%";
    ids.outside.hidden = inBand;
    text(ids.time, at);
    const actual = Math.abs(c.nextTicks[index]);
    result("budget", actual, c.budgetTicks, inBand);
    result("worse", actual, Math.abs(c.previousTicks[index]), inBand);
    showSources(s);
  }
  function showBundle(result) {
    ids.gate.value = result.gate;
    const check = selectedCheck();
    if (!check || check.name !== result.check || check.passed !== result.passed)
      throw Error("The selected assertion does not match the restored QNX readout.");
    repeatOpen = false;
    setOpen(true);
    verified = {comparison:state.comparison,check:check.name};
    render(state);
    onGatePreview?.(state.previewIndex);
  }
  function showRepeat(value,label,reveal=true) {
    if (!state?.comparison || !repeatActions || !value) return;
    repeatResult=value;
    repeatOwner=state.comparison;
    text(repeat.origin,label);
    text(repeat.summary,value.passed ? "Reproduced" : value.identical ? "Receipt reuse" : "Output differs");
    repeat.summary.dataset.verdict = value.passed ? "pass" : "fail";
    const number = n => n.toLocaleString("en-US");
    text(repeat.count,number(value.compared_values-value.differing_values)+" / "+number(value.compared_values));
    text(repeat.receipts,value.distinct_count+" / "+value.stream_count);
    const rows = value.streams.map(stream=>{
      const tr=document.createElement("tr");
      const title=document.createElement("th");
      title.scope="row";
      const input=stream.input === "previous" ? "Previous" : "New";
      title.textContent=input+" · "+stream.preset;
      title.title="Omission "+stream.start_ms+"–"+stream.end_ms+" ms";
      tr.append(title);
      const readings=[stream.reference_pid,stream.candidate_pid,number(value.samples_per_stream-stream.differing_samples),number(stream.differing_samples)];
      readings.forEach(v=>{
        const cell=document.createElement("td");
        cell.textContent=String(v);
        tr.append(cell);
      });
      tr.children[1].title="Reference stdout SHA-256 "+stream.reference_sha256;
      tr.children[2].title="Rerun stdout SHA-256 "+stream.candidate_sha256;
      if (stream.reused) {
        const reused=document.createElement("small");
        reused.textContent="reused";
        tr.children[2].append(reused);
      }
      if (stream.differing_samples) tr.lastElementChild.dataset.verdict="fail";
      return tr;
    });
    repeat.streams.replaceChildren(...rows);
    const fields=value.compared_values/(value.samples_per_stream*value.stream_count);
    text(repeat.grid,number(value.samples_per_stream)+" samples per stream · "+value.sample_ms+" ms grid · "+fields+" fields");
    repeat.baseline.hidden=!value.shared_baseline;
    const first=value.first_difference;
    repeat.difference.hidden=!first;
    if (first) {
      text(repeat.detail,first.input+" · "+first.preset+" · "+first.field+" · "+first.reference_value+" → "+first.candidate_value+" U · stdout lines "+first.reference_line+" / "+first.candidate_line);
      text(repeat.jump,"Inspect "+(first.readout_ms/1000).toFixed(2)+" s");
    }
    if (reveal) { setOpen(true); repeatOpen=true; }
    render(state);
  }
  async function requestRepeat(file) {
    if (!repeatActions || !state?.comparison || pending || state.busy) return;
    const owner=state.comparison;
    repeatResult=null;
    text(repeat.origin,"");
    await runAction(async()=>{
      const result=await repeatActions.compare(file);
      if (result && state?.comparison===owner) showRepeat(result,file ? "Imported rerun" : "Recorded rerun",false);
    },"Checking QNX captures…");
  }
  repeatToggle.onclick=()=>{
    if (!state?.comparison || state.busy) return;
    repeatOpen=!repeatOpen;
    render(state);
  };
  repeat.example.onclick=()=>requestRepeat();
  repeat.open.onclick=()=>repeat.file.click();
  repeat.file.onchange=()=>{
    const file=repeat.file.files?.[0];
    repeat.file.value="";
    if (file) requestRepeat(file);
  };
  repeat.export.onclick=()=>{ if (repeatResult && !pending && !state?.busy) repeatActions.download(repeatResult); };
  repeat.jump.onclick=()=>{
    const first=repeatResult?.first_difference;
    if (first && !pending && !state?.busy) {
      repeatOpen=false;
      seek(first.readout_ms/state.sampleMs);
      repeatToggle.focus({preventScroll:true});
    }
  };
  async function startRepeatExample() {
    if (!state?.comparison || !repeatActions || state.busy || pending) return;
    setOpen(true); repeatOpen=true; render(state);
    if (!repeat.example.disabled) await requestRepeat();
  }
  function showError(message) {
    status.hidden = false;
    text(status,message);
  }
  return {render,showBundle,showRepeat,startRepeatExample,showError,open(){setOpen(true); if (state) render(state);}};
}
