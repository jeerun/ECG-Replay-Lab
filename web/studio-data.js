import {arms, checkCirculationStudy, circulationLandmarks, recordedStudy} from "./circulation-data.js";
import {requireEvidence} from "./native-pair.js";
import {analyzeProfile, restoreProfileRun} from "./qnx-profile-data.js";

const chapterMs = 4500;
export const TOUR_CHAPTERS = Object.freeze(["overview","cardiac","cerebral","section"].map((key, i) =>
  Object.freeze({key, startMs:i*chapterMs, endMs:(i+1)*chapterMs, durationMs:chapterMs})));
export const TOUR_DURATION_MS = TOUR_CHAPTERS.at(-1).endMs;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

export function prepareStudio(profile, archives) {
  const analysis = analyzeProfile(profile, archives);
  return {analysis, archives, defaultRun:analysis.max.run,
    defaultComplianceMilli:analysis.max.arm === "low" ? 80 : 320};
}

export async function loadStudio(fetcher = globalThis.fetch) {
  async function read(route) {
    const response = await fetcher(route, {cache:"no-store"});
    requireEvidence(response.ok, "Could not open " + route + " (" + response.status + ").");
    return response.json();
  }
  const [profile, heart, brain] = await Promise.all([
    read("/api/timing/profile"), read("/api/loadstep/archive"), read("/api/brain/archive")
  ]);
  return prepareStudio(profile, {heart, brain});
}

function positionFor(complianceMilli, beat) {
  requireEvidence([80, 320].includes(complianceMilli), "Choose a measured cerebral compliance.");
  requireEvidence(Number.isInteger(beat) && beat >= 1 && beat <= 13, "Choose a native beat from 1 to 13.");
  return {beat, time_ms:0, compliance_milli:complianceMilli};
}

export function archiveLoad(run) {
  if(run==="archive-75")return 75;
  if(run==="archive-145")return 145;
  return null;
}
export function studioSourceName(run) {
  const load=archiveLoad(run);
  return load ? "Recorded "+load+"% QNX study" : run===null ? "Captured QNX study" : "Profile run "+run;
}
export function selectStudio(data, run = data.defaultRun, complianceMilli = data.defaultComplianceMilli, beat = 8) {
  const position=positionFor(complianceMilli, beat);
  const load=archiveLoad(run);
  const study=load ? recordedStudy(data.archives,load,position) : restoreProfileRun(data.analysis.profile,run,data.archives,position);
  if(load)checkCirculationStudy(study,data.archives);
  return studyView(data, run, study);
}

export function selectLiveStudio(data, liveStudy, complianceMilli = 320, beat = 8) {
  const position = positionFor(complianceMilli, beat);
  requireEvidence(liveStudy?.heart?.mode === "live", "A live Studio capture requires fresh native transactions.");
  checkCirculationStudy(liveStudy, data.archives);
  const known = data.analysis.profile.runs.flatMap(run => arms.map(arm => run[arm]));
  for (const arm of arms) {
    const r = liveStudy[arm].receipt;
    const reused = known.some(previous => (r.caller_pid === previous.caller_pid && r.send_ns === previous.send_ns) ||
      ["send_ns","receive_ns","done_ns","reply_ns"].every(key => r[key] === previous[key]));
    requireEvidence(!reused, "A transaction from the saved profile cannot be labeled a fresh Studio capture.");
  }
  return studyView(data, null, {...liveStudy, position});
}

// Moving the cursor between arms or beats does not change this verified acquisition.
export function repositionStudio(data, view, complianceMilli, beat) {
  return studyView(data, view.run, {...view.study, position:positionFor(complianceMilli, beat)});
}

function studyView(data, run, study) {
  const {beat, compliance_milli:complianceMilli} = study.position;
  const arm = complianceMilli === 80 ? "low" : "high";
  const heartBeat = study.heart.beats[beat-1], brainBeat = study[arm].beats[beat-1];
  const marks = circulationLandmarks(heartBeat, brainBeat);
  const closeSample = heartBeat.samples.find(row => row.time_ms >= marks.closeMs);
  requireEvidence(closeSample, "The exported beat ends before the aortic closing event.");
  const slowest = data.analysis.max;
  return {run, runCount:data.analysis.run_count, beat, complianceMilli, arm, study, heartBeat, brainBeat,
    landmarks:{...marks, closeSampleMs:closeSample.time_ms}, periodMs:study.heart.period_ms,
    sampleMs:study[arm].receipt.cerebral_step_ms, receipts:{heart:study.heart.receipt,
      low:study.low.receipt, high:study.high.receipt}, isSlowestRun:run === slowest.run,
    isSlowestCall:run === slowest.run && arm === slowest.arm};
}

// Return the existing rows from both published native signals, including the exact
// 840 ms endpoint. Presentation interpolation changes the cursor, never the data.
export function sampleStudio(view, timeMs) {
  requireEvidence(Number.isFinite(timeMs), "A finite model time is required.");
  const i = Math.round(clamp(timeMs, 0, view.periodMs) / view.sampleMs);
  const heart = view.heartBeat.samples[i], brain = view.brainBeat.samples[i];
  return {index:i, timeMs:heart.time_ms, heart, brain};
}

export function tourFrame(view, elapsedMs, {loop=false} = {}) {
  requireEvidence(Number.isFinite(elapsedMs), "A finite presentation time is required.");
  const clock = Math.max(0, elapsedMs);
  const t = loop ? clock % TOUR_DURATION_MS : Math.min(clock, TOUR_DURATION_MS);
  const chapterIndex = Math.min(Math.floor(t / chapterMs), TOUR_CHAPTERS.length - 1);
  const {key, startMs} = TOUR_CHAPTERS[chapterIndex];
  const local = t - startMs, fraction = local / chapterMs;
  const m = view.landmarks;
  let modelTime = m.bedPeakMs;
  if (key === "overview") modelTime = fraction * view.periodMs;
  if (key === "cardiac") {
    // Pause on the first sample after opening and again at the root pressure peak.
    const progress = clamp((fraction - 0.1) / 0.78, 0, 1);
    modelTime = m.openSampleMs + progress * (m.aoPeakMs - m.openSampleMs);
  }
  if (key === "cerebral") {
    // Some transition beats have their maximum at the first sample. Keep that
    // peak in its own beat, preserving the sign of the measured peak offset.
    const start = m.bedPeakMs < m.aoPeakMs ? 0 : m.aoPeakMs;
    const progress = clamp(fraction / 0.75, 0, 1);
    modelTime = start + progress * (m.bedPeakMs - start);
  }
  return {chapter:key, chapterIndex, elapsedMs:t, chapterMs:local, progress:t/TOUR_DURATION_MS,
    chapterProgress:fraction, finished:!loop && clock >= TOUR_DURATION_MS, ...sampleStudio(view, modelTime)};
}
