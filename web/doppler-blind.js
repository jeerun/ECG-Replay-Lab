import {buildDeck, verifyIqDigests} from "/doppler-blind-core.js";
import {createSpectrumView, decodeIQ, signedSpectrum} from "/doppler-spectrum.js";

const el = name => document.getElementById("blind-" + name);
const study = el("study");
const labels = {angle:"Beam angle only", rate:"Pulse rate only", both:"Angle and pulse rate", repeat:"Same settings"};
const explanations = {
  angle:"Only the beam angle changed. The same modeled outflow has a different projection along the beam.",
  rate:"Only the pulse rate changed. The velocity axes show the sampling limits at each rate.",
  both:"Both the beam angle and pulse rate changed. Compare the projected velocity and the sampling limit in the two receipts.",
  repeat:"Two separate QNX executions sampled the same beat with the same settings. Compare the sample fingerprints and process IDs below."
};
const sides = ["a","b"];
const views = sides.map(side => createSpectrumView(el("canvas-" + side), time => {stopPlayback(); seek(time);}));
const spectra = new WeakMap();
let archive, control, deck = [], attempts = [], round = 0, cursor = 298;
let playStart = null, animation = 0;

function emit(name, detail) {
  document.dispatchEvent(new CustomEvent("blind:" + name, {detail}));
}
function spectrum(capture) {
  if (!spectra.has(capture)) {
    spectra.set(capture, signedSpectrum(decodeIQ(capture.iq_b64, capture.iq_count), capture.prf_hz));
  }
  return spectra.get(capture);
}
function seek(time) {
  const pair = deck[round];
  if (!pair || !Number.isFinite(time)) return;
  cursor = Math.max(0, Math.min(pair.a.period_ms, Math.round(time)));
  el("scrub").value = cursor;
  el("time").textContent = cursor + " ms";
  sides.forEach((side, index) => {
    const capture = pair[side];
    const frame = capture.frames[Math.min(capture.frames.length - 1,Math.floor(cursor / capture.frame_ms))];
    const velocity = (frame.measured_cm_s / 100).toFixed(2) + " m/s";
    el("velocity-" + side).textContent = velocity;
    el("shift-" + side).textContent = Math.round(frame.measured_hz) + " Hz";
    el("canvas-" + side).setAttribute("aria-valuenow", cursor);
    el("canvas-" + side).setAttribute("aria-valuetext", cursor + " milliseconds, measured velocity " + velocity);
    views[index].seek(cursor);
  });
}
function stopPlayback() {
  cancelAnimationFrame(animation);
  playStart = null;
  el("play").setAttribute("aria-pressed","false");
  el("play").textContent = "Play ¼×";
}
function play(now) {
  if (!playStart) return;
  const elapsed = playStart.cursor + (now - playStart.now) / 4;
  seek(elapsed);
  if (elapsed < deck[round].a.period_ms) animation = requestAnimationFrame(play);
  else stopPlayback();
}

function clearEvidence() {
  stopPlayback();
  emit("clear");
  const reveal = el("reveal");
  reveal.hidden = true;
  delete reveal.dataset.kind;
  delete reveal.dataset.correct;
  el("evidence").tBodies[0].replaceChildren();
  el("hashes").replaceChildren();
  for (const id of ["verdict","outcome","explanation","source-result","iq-result"]) el(id).textContent = "";
  el("provenance").querySelector("details").open = false;
}
function setRound(moveFocus) {
  clearEvidence();
  const pair = deck[round];
  study.dataset.phase = "blind";
  study.dataset.round = round + 1;
  el("round").textContent = "Round " + (round + 1) + " of " + deck.length;
  el("progress-bar").value = round;
  el("reader").hidden = false;
  el("form").hidden = false;
  el("choices").disabled = false;
  el("form").reset();
  el("lock").disabled = true;
  sides.forEach((side, index) => views[index].setCase(pair[side], spectrum(pair[side])));
  seek(298);
  if (moveFocus) {
    el("canvas-a").focus({preventScroll:true});
    study.scrollIntoView({block:"start"});
  }
}
function startSession(moveFocus) {
  deck = buildDeck(archive, control);
  attempts = [];
  round = 0;
  el("results").tBodies[0].replaceChildren();
  el("score").textContent = "";
  el("summary").hidden = true;
  el("notice").hidden = true;
  el("progress").hidden = false;
  el("progress-bar").max = deck.length;
  setRound(moveFocus);
}
function tableRow(table, first, ...cells) {
  const row = table.tBodies[0].insertRow();
  const head = document.createElement("th");
  head.scope = "row";
  head.textContent = first;
  row.append(head);
  for (const value of cells) row.insertCell().textContent = value;
}
function reveal(guess) {
  if (study.dataset.phase !== "blind" || !Object.hasOwn(labels,guess)) return;
  const pair = deck[round];
  const {a, b, kind} = pair;
  const correct = guess === kind;
  attempts.push({guess,kind,correct});
  stopPlayback();
  study.dataset.phase = "revealed";
  el("choices").disabled = true;
  el("lock").disabled = true;
  el("form").hidden = true;
  const panel = el("reveal");
  panel.hidden = false;
  panel.dataset.kind = kind;
  panel.dataset.correct = String(correct);
  el("outcome").textContent = (correct ? "Correct" : "Incorrect") + " · Your answer was “" + labels[guess] + "”.";
  el("verdict").textContent = labels[kind];
  el("explanation").textContent = explanations[kind];
  const measurements = [
    ["Beam angle", c => c.angle_deg + "°"],
    ["Pulse rate", c => c.prf_hz / 1000 + " kHz"],
    ["Signed VTI from I/Q", c => c.summary.measured_vti_cm.toFixed(2) + " cm"],
    ["Modeled folded intervals", c => String(c.summary.aliased_pulses)],
    ["Nyquist velocity limit", c => "±" + (c.summary.nyquist_cm_s / 100).toFixed(3) + " m/s"],
    ["Source stroke volume", c => c.summary.source_sv_ml.toFixed(2) + " mL"],
    ["Complex samples", c => c.iq_count.toLocaleString("en-US")],
    ["Caller → worker PID", c => c.receipt.caller_pid + " → " + c.receipt.worker_pid],
    ["Send to reply", c => (c.receipt.roundtrip_ns / 1e6).toFixed(3) + " ms"]
  ];
  for (const [label, value] of measurements) tableRow(el("evidence"), label, value(a), value(b));
  el("source-result").textContent = "Both receipts identify the same source beat and guest executable.";
  el("iq-result").textContent = a.receipt.iq_sha256 === b.receipt.iq_sha256
    ? "The two raw I/Q sample buffers have identical SHA-256 fingerprints."
    : "The two raw I/Q sample buffers have different SHA-256 fingerprints.";
  for (const [name,digest] of [["Source beat",a.source_waveform_sha256],["QNX executable",a.receipt.guest_elf_sha256],
                               ["A · I/Q",a.receipt.iq_sha256],["B · I/Q",b.receipt.iq_sha256]]) {
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = name; dd.textContent = digest;
    el("hashes").append(dt,dd);
  }
  el("next").textContent = round + 1 === deck.length ? "View session results" : "Next comparison";
  el("progress-bar").value = attempts.length;
  emit("reveal", {...pair, known:[...archive.cases,control]});
  el("verdict").focus({preventScroll:true});
  panel.scrollIntoView({block:"nearest"});
}
function finish() {
  clearEvidence();
  study.dataset.phase = "complete";
  el("reader").hidden = true;
  el("progress").hidden = true;
  el("summary").hidden = false;
  el("score").textContent = attempts.filter(item => item.correct).length + " / " + deck.length + " correct";
  attempts.forEach((attempt, i) => tableRow(el("results"), String(i+1), labels[attempt.guess], labels[attempt.kind],
    attempt.correct ? "Correct" : "Incorrect"));
  el("summary-title").focus();
}

function fail(error) {
  clearEvidence();
  study.dataset.phase = "error";
  delete study.dataset.round;
  for (const id of ["progress","reader","summary"]) el(id).hidden = true;
  el("notice").hidden = false;
  el("notice-text").textContent = "Comparison unavailable. " + error.message;
  el("retry").hidden = false;
}
async function getCapture(url) {
  const response = await fetch(url,{cache:"no-store"});
  if (!response.ok) throw Error("The recording service returned HTTP " + response.status + ".");
  return response.json();
}
async function load() {
  study.dataset.phase = "loading";
  el("retry").hidden = true;
  el("notice-text").textContent = "Opening recorded QNX acquisitions…";
  try {
    [archive,control] = await Promise.all([getCapture("/api/doppler/archive"),getCapture("/api/doppler/control")]);
    await verifyIqDigests(archive,control);
    startSession(false);
  } catch (error) {fail(error);}
}

el("scrub").addEventListener("input", e => {stopPlayback(); seek(e.target.valueAsNumber);});
el("ejection").addEventListener("click", () => {
  stopPlayback();
  const c = deck[round].a;
  seek((c.ejection_open_ms + c.ejection_close_ms) / 2);
});
el("play").addEventListener("click", () => {
  if (playStart) {stopPlayback(); return;}
  if (cursor === deck[round].a.period_ms) seek(0);
  playStart = {cursor, now:performance.now()};
  el("play").setAttribute("aria-pressed","true");
  el("play").textContent = "Pause";
  animation = requestAnimationFrame(play);
});
document.addEventListener("visibilitychange", () => {if (document.hidden) stopPlayback();});
el("form").addEventListener("input", () => {
  el("lock").disabled = !el("form").querySelector("input:checked");
});
el("form").addEventListener("submit", e => {
  e.preventDefault();
  reveal(new FormData(e.currentTarget).get("blind-answer"));
});
el("next").addEventListener("click", () => {
  if (study.dataset.phase !== "revealed") return;
  if (round + 1 >= deck.length) finish();
  else {round += 1; setRound(true);}
});
el("restart").addEventListener("click", () => {
  try {startSession(true);} catch (error) {fail(error);}
});
el("retry").addEventListener("click", load);
load();
