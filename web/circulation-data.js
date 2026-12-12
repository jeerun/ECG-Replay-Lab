import {brainPair, checkBrainPair, referencesFor} from "./brain-pair.js";
import {assertDistinct, checkCapturedRun, requireEvidence, sameKeys} from "./native-pair.js";

const schema = "ecg-circulation-study/v1";
export const defaultPosition = Object.freeze({beat:8, time_ms:320, compliance_milli:80});
export const arms = ["heart", "low", "high"];

export function circulationStudy(heart, low, high, position) {
  return {schema, heart, low, high, position};
}

export function recordedStudy(archives, step, position=defaultPosition) {
  const heart = archives.heart.cases.find(run => run.step_pct === step);
  const {low, high} = referencesFor(archives.brain, step);
  requireEvidence(heart && heart.mode === "recorded" && low.mode === "recorded" && high.mode === "recorded",
    "The bundled study requires the recorded cardiac run and both recorded cerebral runs.");
  return circulationStudy(heart, low, high, position);
}

export function checkPressureLink(heart, brain) {
  requireEvidence(heart.step_pct === brain.step_pct && heart.receipt.waveform_sha256 === brain.source_waveform_sha256,
    "The cerebral run identifies a different upstream cardiac experiment.");
  requireEvidence(heart.period_ms === brain.period_ms && heart.beats.length === brain.beats.length,
    "The cardiac and cerebral protocols have different durations.");
  for (let i=0; i<heart.beats.length; i++) {
    const a=heart.beats[i], b=brain.beats[i];
    requireEvidence(a.index === b.index && a.phase === b.phase && a.resistance_pct === b.resistance_pct &&
      a.samples.length === b.samples.length && a.samples.every((row,index) =>
        row.time_ms === b.samples[index].time_ms && row.ao_mmhg === b.samples[index].ao_mmhg),
      "The native aortic pressure, sample clock or resistance schedule differs on beat "+(i+1)+".");
  }
}

function rejectReused(receipt, reference) {
  assertDistinct(receipt, reference);
  requireEvidence(receipt.caller_pid !== reference.caller_pid || receipt.send_ns !== reference.send_ns,
    "This QNX transaction was already recorded.");
}

function receiptKey(r) { return r.caller_pid+"/"+r.send_ns; }
function clockKey(r) { return [r.send_ns,r.receive_ns,r.done_ns,r.reply_ns].join("/"); }

export function rememberCirculation(study, seen) {
  if (study.heart.mode !== "live") return;
  for (const arm of arms) {
    seen.add(receiptKey(study[arm].receipt));
    seen.add(clockKey(study[arm].receipt));
  }
}

export function checkCirculationStudy(study, archives) {
  requireEvidence(sameKeys(study, {schema:"", heart:0, low:0, high:0, position:0}) && study.schema === schema,
    "Choose an ECG Replay Lab heart–brain study.");
  const {heart, low, high, position}=study;
  const reference=recordedStudy(archives, heart?.step_pct);
  checkCapturedRun(heart, reference.heart);
  checkBrainPair(brainPair(low, high, position), archives.brain);
  requireEvidence(heart.mode === low.mode, "The three runs must share one acquisition mode.");
  checkPressureLink(heart, low);
  checkPressureLink(heart, high);
  if (heart.mode === "live") {
    requireEvidence(BigInt(heart.receipt.reply_ns) <= BigInt(low.receipt.send_ns),
      "The cerebral acquisition precedes the cardiac reply.");
    const references = [...archives.heart.cases, ...archives.brain.cases];
    for (const run of [heart,low,high]) {
      for (const ref of references) rejectReused(run.receipt, ref.receipt);
    }
    rejectReused(low.receipt, heart.receipt);
    rejectReused(high.receipt, heart.receipt);
    rejectReused(high.receipt, low.receipt);
  }
  return study;
}

// Acquire one guest transaction at a time. Publish only after all three verify.
// Retain identities from successful replies even when a subsequent request fails.
export async function acquireCirculation(archives, step, request, seen, position) {
  const ref=recordedStudy(archives,step);
  const runs={};
  for (const arm of arms) {
    const expected=ref[arm];
    const response=await request(arm, expected);
    requireEvidence(response?.mode === "live", "QNX did not return a fresh "+arm+" acquisition.");
    checkCapturedRun(response, expected);
    const {receipt}=response;
    requireEvidence(!seen.has(receiptKey(receipt)) && !seen.has(clockKey(receipt)),
      "A previous request already returned this guest transaction.");
    seen.add(receiptKey(receipt));
    seen.add(clockKey(receipt));
    runs[arm]=response;
  }
  return checkCirculationStudy(circulationStudy(runs.heart, runs.low, runs.high, position()), archives);
}

// Native event times use the cardiac integration grid. Cursor times use the published samples.
export function circulationLandmarks(heartBeat, brainBeat) {
  const opening=heartBeat.events.find(event=>event.kind==="aortic_open");
  const closing=heartBeat.events.find(event=>event.kind==="aortic_close");
  requireEvidence(opening && closing && heartBeat.index === brainBeat.index &&
    heartBeat.samples.length && brainBeat.samples.length, "This beat lacks paired pressure or valve data.");
  const openSample=heartBeat.samples.find(row=>row.time_ms>=opening.time_ms);
  const aortic=heartBeat.samples.reduce((best,row)=>row.ao_mmhg>best.ao_mmhg ? row : best);
  const bed=brainBeat.samples.reduce((best,row)=>row.bed_mmhg>best.bed_mmhg ? row : best);
  return {openMs:opening.time_ms,closeMs:closing.time_ms,openSampleMs:openSample.time_ms,
    aoPeakMs:aortic.time_ms,bedPeakMs:bed.time_ms,peakLagMs:bed.time_ms-aortic.time_ms};
}
