import {requireEvidence} from "./native-pair.js";
import {checkPressureLink} from "./circulation-data.js";
import {pairedSpans,verifiedTrials} from "./beat-scan-data.js";

const loads = [75,145];
const channels = ["aorta","brain"];
const unitsPerMmHg = 100_000_000;

// Preserve the decimal precision of the native transcripts before subtracting.
export function pressureUnits(text) {
  requireEvidence(typeof text === "string" && /^\d+(?:\.\d{1,8})?$/.test(text),
    "Enter a nonnegative pressure allowance with at most eight decimal places.");
  const [whole,fraction = ""] = text.split(".");
  const units = Number(whole + fraction.padEnd(8,"0"));
  requireEvidence(Number.isSafeInteger(units), "The pressure allowance is outside the supported range.");
  return units;
}

export function formatPressure(units) {
  requireEvidence(Number.isSafeInteger(units),"Pressure units must be an exact integer.");
  const digits = String(Math.abs(units)).padStart(9,"0");
  const fraction = digits.slice(-8).replace(/0+$/,"");
  return (units < 0 ? "-" : "") + digits.slice(0,-8) + (fraction ? "." + fraction : "");
}

export function sampleUnits(value) {
  requireEvidence(Number.isFinite(value), "The linked study has a missing pressure sample.");
  const decimal = Math.abs(value).toFixed(8);
  requireEvidence(Number(decimal) === Math.abs(value), "The pressure exceeds the native decimal precision.");
  return Math.sign(value) * pressureUnits(decimal);
}

// These reference waveform digests come from the two bundled CEREBRAL1
// transcripts. A new timer acquisition can reuse them with any receiver PID.
const cerebralHashes = {75:"b97f90ce9f3a2e4a0a4bc81cc1b279dfdc8dc3e10abb5fd45080befe6d65cf5b",
  145:"b9a98f94744521c1b3da3fdf9a24b7b066b1c6223ff05de2a3ffa2bd9e117ced"};
const summaryFields = ["mean_ao_mmhg","mean_bed_mmhg","pulse_ao_mmhg","pulse_bed_mmhg",
  "mean_inflow_ml_s","mean_runoff_ml_s","pulse_inflow_ml_s","pulse_runoff_ml_s"];

export async function verifyPressureStudies(studies) {
  await Promise.all(loads.map(async load => {
    const high = studies?.[load]?.high;
    requireEvidence(high?.receipt?.waveform_sha256 === cerebralHashes[load],
      "The cerebral receipt differs from the recorded high-compliance waveform.");
    const rows = [];
    for (const beat of high.beats) {
      rows.push("B "+beat.index+" "+beat.resistance_pct, "S "+summaryFields.map(k => beat.summary[k].toFixed(8)).join(" "));
      for (const s of beat.samples) rows.push([s.time_ms,s.ao_mmhg.toFixed(6),s.bed_mmhg.toFixed(8),
        s.inflow_ml_s.toFixed(8),s.runoff_ml_s.toFixed(8)].join(" "));
    }
    const digest = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(rows.join("\n")+"\n"));
    const hex = Array.from(new Uint8Array(digest),b => b.toString(16).padStart(2,"0")).join("");
    requireEvidence(hex === high.receipt.waveform_sha256, "The cerebral samples differ from the native waveform digest.");
  }));
  return studies;
}

function checkArm(clock, study, load, i) {
  const {heart,high} = study ?? {};
  requireEvidence(heart?.step_pct === load && high?.step_pct === load && high.compliance_milli === 320 &&
    heart.receipt?.waveform_sha256 === clock.cardiacSha256[i] && high.receipt?.waveform_sha256 === cerebralHashes[load] &&
    heart.period_ms === clock.beatMs && heart.beats.length === 13,
    "Choose the matching cardiac run and 0.32 mL/mmHg cerebral study for each protocol.");
  checkPressureLink(heart,high);
  for (const [index,beat] of heart.beats.entries()) {
    const source = clock.beats[index];
    requireEvidence(beat.index === index && source.beat === index+1 && source.samples.length === beat.samples.length &&
      beat.samples.every((s,j) => s.time_ms === source.samples[j].timeMs && s.aortic_open === source.samples[j]["open"+load] &&
        s.ao_mmhg === source.samples[j]["pressure"+load]),
      "Cardiac pressure, valve states or sample times differ from the selected receiver study.");
  }
}

function scanCell(beat, load, study, spans, stepMs) {
  const heart = study.heart.beats[beat-1].samples, brain = study.high.beats[beat-1].samples;
  const results = {aorta:{nonzeroNs:0,peak:null},brain:{nonzeroNs:0,peak:null}};
  let matchedNs = 0;
  for (const {startNs,endNs,original,adjusted} of spans) {
    const a = original.sourceMs / stepMs, b = adjusted.sourceMs / stepMs;
    const open = heart[a].aortic_open;
    if (open !== heart[b].aortic_open) continue;
    matchedNs += endNs-startNs;
    for (const channel of channels) {
      const values = channel === "aorta" ? heart : brain;
      const field = channel === "aorta" ? "ao_mmhg" : "bed_mmhg";
      const originalUnits = sampleUnits(values[a][field]), adjustedUnits = sampleUnits(values[b][field]);
      const deltaUnits = adjustedUnits-originalUnits, absUnits = Math.abs(deltaUnits);
      requireEvidence(Number.isSafeInteger(deltaUnits),"The pressure difference exceeds the supported precision.");
      const result = results[channel];
      if (deltaUnits !== 0) result.nonzeroNs += endNs-startNs;
      if (!result.peak || absUnits > result.peak.absUnits) {
        result.peak = {beat,load,startNs,endNs,open,originalSlot:original.slot,adjustedSlot:adjusted.slot,
          originalMs:original.sourceMs,adjustedMs:adjusted.sourceMs,originalUnits,adjustedUnits,deltaUnits,absUnits};
      }
    }
  }
  return {beat,load,matchedNs,channels:results};
}

function summarize(cells, channel) {
  let peak = null, affectedCells = 0, scoredCells = 0, nonzeroNs = 0;
  for (const cell of cells) {
    const result = cell.channels[channel], next = result.peak;
    if (!next) continue;
    scoredCells++;
    if (result.nonzeroNs) affectedCells++;
    nonzeroNs += result.nonzeroNs;
    // Cells are ordered by beat then protocol arm. Keep their order for equal timestamps.
    if (!peak || next.absUnits > peak.absUnits || (next.absUnits === peak.absUnits && next.startNs < peak.startNs)) peak = next;
  }
  return {peak,affectedCells,scoredCells,nonzeroNs};
}

export function pressureResidual(clock, report, studies, proof = null) {
  const spans = pairedSpans(clock,report);
  for (const [i,load] of loads.entries()) checkArm(clock,studies?.[load],load,i);
  const cells = clock.beats.flatMap(({beat}) => loads.map(load => scanCell(beat,load,studies[load],spans,clock.stepMs)));
  const firstComparedNs = spans[0].startNs;
  const result = {schema:"ecg-pressure-residual/v1",unitsPerMmHg,runId:report.runId,receiverPid:report.runPid,
    policy:report.policy,costUs:report.costUs,observedNs:report.challenger.readNs,atNs:report.atNs,
    clockSha256:report.clockSha256,auditSha256:report.auditSha256,cardiacSha256:report.cardiacSha256,
    cerebralSha256:loads.map(load => studies[load].high.receipt.waveform_sha256),cerebralComplianceMilli:320,
    beatEndNs:report.beatEndNs,firstComparedNs,comparedNs:report.beatEndNs-firstComparedNs,cellCount:cells.length,
    channels:Object.fromEntries(channels.map(name => [name,summarize(cells,name)])),cells};
  if (proof) result.native = verifiedTrials(report,proof);
  return result;
}

export function residualGate(scan, channel, limit) {
  requireEvidence(channels.includes(channel) && Number.isSafeInteger(limit) && limit >= 0,
    "Choose a pressure channel and a valid nonnegative allowance.");
  const result = scan.channels[channel];
  if (result.peak && result.peak.absUnits > limit) return 1;
  return result.scoredCells === scan.cellCount ? 0 : 2;
}
