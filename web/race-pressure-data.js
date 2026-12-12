import {requireEvidence} from "./native-pair.js";
import {heldRaceFrame} from "./receipt-race-data.js";

export function pressureBounds(report, mode) {
  requireEvidence(mode==="event" || mode==="beat","Choose the event window or the full beat.");
  const endNs=report.beatEndNs, focusNs=Math.min(endNs,report.witness?.cursorNs ?? report.promotionNs);
  if (mode==="beat") return {startNs:0,endNs,focusNs};
  const startNs=Math.max(0,Math.min(endNs-100e6,focusNs-45e6));
  return {startNs,endNs:Math.min(endNs,startNs+100e6),focusNs};
}

export function racePressureWindow(report, study, startNs, endNs) {
  const {stepMs,beat,beatEndNs} = report;
  requireEvidence(report.candidate && report.cardiacSha256.includes(study.heart.receipt.waveform_sha256) &&
    Number.isSafeInteger(startNs) && Number.isSafeInteger(endNs) && startNs >= 0 && endNs <= beatEndNs && startNs < endNs,
    "Choose a valid time window and the matching recorded pressure study.");
  const heart = study.heart.beats[beat-1].samples, brain = study.high.beats[beat-1].samples;
  const measured = report.baseline.frames, candidate = report.candidate.frames, stepNs = stepMs*1e6;
  const ticks = new Set([startNs,endNs]);
  for (let t=Math.ceil(startNs/stepNs)*stepNs;t<endNs;t+=stepNs) ticks.add(t);
  for (const frame of [...measured,...candidate]) if (startNs<frame.finishNs && frame.finishNs<endNs) ticks.add(frame.finishNs);
  const sample = ms => ({ms, aorta:heart[ms/stepMs].ao_mmhg, brain:brain[ms/stepMs].bed_mmhg});
  function held(frames,ns) {
    const frame=heldRaceFrame(frames,ns);
    return frame ? {slot:frame.slot,...sample(frame.sourceMs)} : null;
  }
  const at = ns => ({ns,source:sample(Math.floor(ns/stepNs)*stepMs),original:held(measured,ns),adjusted:held(candidate,ns)});
  return {startNs,endNs,at,rows:[...ticks].sort((a,b)=>a-b).map(at),load:study.heart.step_pct,
    cerebralHash:study.high.receipt.waveform_sha256};
}

export function pressureWindowCsv(report, window) {
  const columns=["run","policy","beat","paint_us","adjusted_read_ns","resistance_pct","cursor_ns","source_ms","original_tag","original_ms","candidate_tag","candidate_ms",
    "source_aorta_mmhg","original_aorta_mmhg","candidate_aorta_mmhg","source_brain_mmhg","original_brain_mmhg","candidate_brain_mmhg","clock_sha256","cerebral_waveform_sha256"];
  const rows=window.rows.map(({ns,source,original,adjusted})=>[
    report.runId,report.policy,report.beat,report.costUs,report.atNs,window.load,ns,source.ms,original?.slot,original?.ms,adjusted?.slot,adjusted?.ms,
    source.aorta,original?.aorta,adjusted?.aorta,source.brain,original?.brain,adjusted?.brain,report.clockSha256,window.cerebralHash
  ].join(","));
  return [columns.join(","),...rows].join("\n")+"\n";
}
