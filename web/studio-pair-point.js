import {arms, checkCirculationStudy, recordedStudy} from "./circulation-data.js";
import {requireEvidence, sameKeys} from "./native-pair.js";
import {deriveTiming} from "./qnx-timing-data.js";
import {archiveLoad, selectLiveStudio, selectStudio} from "./studio-data.js";
import {compareStudioPair} from "./studio-pair-data.js";

const schema = "ecg-studio-pair-point/v1";
const pointKeys = {schema:0, provenance:0, run:0, step_pct:0, position:0, camera:0, plane_mm:0,
  source_waveform_sha256:0, receipts:0, sample:0, crc32:0};

function sameFields(actual, expected) {
  return sameKeys(actual, expected) && Object.keys(expected).every(key => actual[key] === expected[key]);
}

// CRC-32/ISO-HDLC detects file edits. Known profile receipts are also compared
// field by field. Independent captures carry unsigned, internally checked clocks.
function checksum(body) {
  const json = JSON.stringify(body, (_key, value) => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
  let crc = 0xffffffff;
  for (const byte of new TextEncoder().encode(json)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return ((~crc) >>> 0).toString(16).padStart(8, "0");
}

function validateCamera(camera, plane) {
  requireEvidence(["both", "heart", "brain", "section"].includes(camera) &&
    Number.isInteger(plane) && plane >= -30 && plane <= 30, "The saved camera or coronal plane is invalid.");
}

function provenance(run) {
  return archiveLoad(run) ? "recording" : run === null ? "capture" : "profile";
}
function restoreSource(data, run, step, position, receipts) {
  requireEvidence(sameKeys(receipts, {heart:0, low:0, high:0}), "The point needs exactly three QNX receipts.");
  const arm = position.compliance_milli, beat = position.beat;
  requireEvidence((run === null || Number.isInteger(run) || archiveLoad(run)) && Number.isInteger(beat) && [80, 320].includes(arm),
    "Choose a captured run, native beat and measured cerebral compliance.");
  if (run !== null) {
    const view = selectStudio(data, run, arm, beat);
    requireEvidence(view.study.heart.step_pct === step &&
      arms.every(key => sameFields(receipts[key], view.receipts[key])),
      "The receipts do not belong to the selected source or load.");
    return view;
  }
  const reference = recordedStudy(data.archives, step, position);
  const calls = Object.fromEntries(arms.map(key =>
    [key, {...reference[key], mode:"live", receipt:{...receipts[key]}}]));
  const view = selectLiveStudio(data, {...reference, ...calls}, arm, beat);
  deriveTiming(view.study);
  return view;
}

function makePoint(view, timeMs, camera, plane) {
  validateCamera(camera, plane);
  const index = timeMs / view.sampleMs;
  requireEvidence(Number.isSafeInteger(timeMs) && timeMs >= 0 && timeMs <= view.periodMs &&
    Number.isInteger(index), "Choose an exact sample on the native beat clock.");
  const row = compareStudioPair(view.study).beats[view.beat - 1].samples[index];
  requireEvidence(row && row.timeMs === timeMs, "The point time differs from the native sample clock.");
  const body = {schema, provenance:provenance(view.run), run:view.run,
    step_pct:view.study.heart.step_pct, position:{beat:view.beat, time_ms:row.timeMs, compliance_milli:view.complianceMilli},
    camera, plane_mm:plane === 0 ? 0 : plane, source_waveform_sha256:view.study.heart.receipt.waveform_sha256,
    receipts:structuredClone(view.receipts), sample:{index:row.index, time_ms:row.timeMs, inlet_mmhg:row.inletMmhg,
      low_mmhg:row.lowMmhg, high_mmhg:row.highMmhg, high_minus_low_mmhg:row.deltaMmhg}};
  return {...body, crc32:checksum(body)};
}

export function savePairPoint(data, view, {timeMs, camera, plane}) {
  checkCirculationStudy(view.study, data.archives);
  requireEvidence(arms.every(key => sameFields(view.receipts[key], view.study[key].receipt)),
    "The displayed receipts differ from the selected study.");
  const position = {beat:view.beat, time_ms:timeMs, compliance_milli:view.complianceMilli};
  const source = restoreSource(data, view.run, view.study.heart.step_pct, position, view.receipts);
  return makePoint(source, timeMs, camera, plane);
}

export function openPairPoint(data, point) {
  requireEvidence(sameKeys(point, pointKeys) && point.schema === schema &&
    point.provenance === provenance(point.run) &&
    sameKeys(point.position, {beat:0, time_ms:0, compliance_milli:0}),
    "Choose a saved ECG Replay Lab paired-response point.");
  const {run, position, camera, plane_mm:plane} = point;
  validateCamera(camera, plane);
  const view = restoreSource(data, run, point.step_pct, position, point.receipts);
  const expected = makePoint(view, position.time_ms, camera, plane);
  requireEvidence(point.source_waveform_sha256 === expected.source_waveform_sha256 &&
    sameFields(point.sample, expected.sample), "The saved point differs from the published native pressure sample.");
  requireEvidence(point.crc32 === expected.crc32, "The saved point checksum differs from its contents.");
  const study = {...view.study, position:expected.position};
  return {view:{...view, study}, study, run, beat:view.beat, complianceMilli:view.complianceMilli,
    timeMs:expected.position.time_ms, camera, plane:expected.plane_mm};
}


export {checksum as evidenceChecksum};
