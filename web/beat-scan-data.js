import {requireEvidence} from "./native-pair.js";
import {createRaceLineage} from "./race-lineage-data.js";

const loads = [75,145];

// A queue schedule is shared by all recorded beats. A held pair changes only
// at a paint completion; completions exactly at the end have zero exposure.
export function pairedSpans(clock, report) {
  requireEvidence(clock.beats.length === 13 && clock.cardiacSha256.length === 2 &&
    report.cardiacSha256?.length === 2 && clock.cardiacSha256.every((hash,i) => hash === report.cardiacSha256[i]) &&
    clock.stepMs === report.stepMs, "Choose the complete pair of verified 13-beat cardiac recordings.");
  const lineage = createRaceLineage(clock,report);
  const frames = [...report.baseline.frames,...report.candidate.frames];
  const times = [...new Set([...frames.map(frame => frame.finishNs),report.beatEndNs])].sort((a,b) => a-b);
  const spans = [];
  for (let i = 0; i+1 < times.length; i++) {
    const {original,adjusted} = lineage.at(times[i]);
    if (original.held && adjusted.held) {
      spans.push({startNs:times[i],endNs:times[i+1],original:original.held,adjusted:adjusted.held});
    }
  }
  requireEvidence(spans.length > 0, "Both displays must hold a frame for a positive interval inside the beat.");
  return spans;
}

function scanCell(source, load, spans, stepMs) {
  const intervals = [];
  let witness = null, totalNs = 0, longestNs = 0;
  for (const {startNs,endNs,original,adjusted} of spans) {
    const originalOpen = source.samples[original.sourceMs / stepMs]["open"+load];
    const adjustedOpen = source.samples[adjusted.sourceMs / stepMs]["open"+load];
    if (originalOpen === adjustedOpen) continue;
    totalNs += endNs - startNs;
    const last = intervals.at(-1);
    if (last?.endNs === startNs && last.originalOpen === originalOpen) last.endNs = endNs;
    else intervals.push({startNs,endNs,originalOpen,adjustedOpen});
    longestNs = Math.max(longestNs,endNs-intervals.at(-1).startNs);
    witness ??= {cursorNs:startNs,originalSlot:original.slot,adjustedSlot:adjusted.slot,originalOpen,adjustedOpen};
  }
  return {beat:source.beat,load,totalNs,longestNs,intervals,witness};
}

// Native job outcomes belong to trial inputs. The signed intervals are computed
// on the host from the two held source samples in each recorded protocol arm.
function trialIdentity(proof, readNs) {
  const trial = proof.at(readNs,0);
  requireEvidence(trial, "The native receipt does not cover both selected trial inputs.");
  const {atNs,inputSha256,callerPid,workerPid} = trial;
  return {atNs,inputSha256,callerPid,workerPid};
}

export function verifiedTrials(report, proof) {
  requireEvidence(proof.matches(report), "The native receipt belongs to another clock or renderer.");
  return {stdoutSha256:proof.stdoutSha256,original:trialIdentity(proof,report.challenger.readNs),
    adjusted:trialIdentity(proof,report.atNs)};
}

export function scanBeats(clock, report, proof = null) {
  const spans = pairedSpans(clock,report);
  const cells = clock.beats.flatMap(source => loads.map(load => scanCell(source,load,spans,clock.stepMs)));
  let peak = null, first = null, peakNs = 0, longestNs = 0, affectedCells = 0;
  for (const cell of cells) {
    if (!cell.witness) continue;
    affectedCells++;
    const {beat,load,witness} = cell;
    if (!first || (beat === first.beat && witness.cursorNs < first.cursorNs)) first = {beat,load,...witness};
    if (cell.totalNs > peakNs) {
      peak = {beat,load,...witness};
      peakNs = cell.totalNs;
    }
    longestNs = Math.max(longestNs,cell.longestNs);
  }
  const firstComparedNs = spans[0].startNs;
  const result = {schema:"ecg-beat-scan/v1",runId:report.runId,receiverPid:report.runPid,policy:report.policy,
    costUs:report.costUs,observedNs:report.challenger.readNs,atNs:report.atNs,clockSha256:report.clockSha256,
    auditSha256:report.auditSha256,cardiacSha256:report.cardiacSha256,beatEndNs:report.beatEndNs,
    firstComparedNs,comparedNs:report.beatEndNs-firstComparedNs,beatCount:clock.beats.length,cellCount:cells.length,
    affectedCells,peakNs,longestNs,first,peak,cells};
  if (proof) result.native = verifiedTrials(report,proof);
  return result;
}

function escapeXml(value) {
  const entities = {"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&apos;"};
  return String(value).replace(/[&<>"']/g,char => entities[char]);
}

// Disagreement is simulated display exposure. JUnit's time attribute is reserved
// for elapsed test execution time, so the exposure is reported explicitly in ns.
export function beatScanJUnit(scan, limitNs) {
  requireEvidence(Number.isSafeInteger(limitNs) && limitNs >= 0, "Choose a nonnegative disagreement allowance in whole nanoseconds.");
  const failures = scan.cells.filter(cell => cell.totalNs > limitNs).length;
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuite name="Aortic valve display disagreement" tests="${scan.cellCount}" failures="${failures}" errors="0">`,
    "  <properties>"];
  const properties = {receiver:scan.runId, policy:scan.policy, paint_us:scan.costUs, retimed_read_ns:scan.atNs,
    clock_sha256:scan.clockSha256, audit_sha256:scan.auditSha256, cardiac_75_sha256:scan.cardiacSha256[0],
    cardiac_145_sha256:scan.cardiacSha256[1], compared_ns:scan.comparedNs, max_disagreement_ns:limitNs};
  if (scan.native) properties.native_proof_sha256 = scan.native.stdoutSha256;
  for (const [name,value] of Object.entries(properties))
    lines.push(`    <property name="${name}" value="${escapeXml(value)}"/>`);
  lines.push("  </properties>");
  for (const cell of scan.cells) {
    const title = `  <testcase classname="ecg.valve.protocol_${cell.load}" name="Beat ${cell.beat}"`;
    if (cell.totalNs <= limitNs) {
      lines.push(title + "/>");
      continue;
    }
    const {cursorNs,originalSlot,adjustedSlot} = cell.witness;
    const first = cell.intervals[0];
    const valve = open => open ? "open" : "closed";
    const message = `${cell.totalNs} ns disagreement exceeds the ${limitNs} ns allowance`;
    const detail = `First interval [${first.startNs}, ${first.endNs}) ns. At ${cursorNs} ns the original shows tag #${originalSlot} (${valve(first.originalOpen)}) and the retimed display shows tag #${adjustedSlot} (${valve(first.adjustedOpen)}).`;
    lines.push(title+">",`    <failure type="DisplayDisagreement" message="${escapeXml(message)}">${escapeXml(detail)}</failure>`,"  </testcase>");
  }
  lines.push("</testsuite>");
  return lines.join("\n")+"\n";
}

