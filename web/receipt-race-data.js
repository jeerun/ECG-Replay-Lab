import {requireEvidence} from "./native-pair.js";
import {FRAME_COSTS_US, selectFrameBudget} from "./frame-budget-data.js";
import {schedulePaintUs} from "./paint-queue-data.js";
import {raceExposure} from "./race-exposure.js";

const tagSlot = 30;
const safeHorizon = Number.MAX_SAFE_INTEGER - 64 * FRAME_COSTS_US.at(-1) * 1000;
const maxStamp = (1n << 64n) - 1n;

function boundsFor(clock, run, index) {
  const origin = BigInt(run.originNs);
  const elapsed = stamp => Number(BigInt(stamp) - origin);
  const receipt = run.receipts[index];
  const following = run.receipts[index + 1];
  const ceilings = [BigInt(safeHorizon), maxStamp - origin];
  if (following) ceilings.push(BigInt(following.receiveNs) - origin);
  else {
    const nextRun = clock.runs[clock.runs.indexOf(run) + 1];
    if (nextRun) ceilings.push(BigInt(nextRun.originNs) - origin - 1n);
  }
  let maxNs = Number(ceilings.reduce((a,b) => a < b ? a : b));
  let minNs = Math.max(receipt.deadlineMs * 1_000_000, elapsed(run.receipts[index - 1].receiveNs));
  if (run.stall) {
    const triggerIndex = run.receipts.findIndex(row => row.slot === 28);
    if (index === triggerIndex) maxNs = Math.min(maxNs, elapsed(run.stall.startNs));
    if (index === triggerIndex + 1) minNs = Math.max(minNs, elapsed(run.stall.endNs));
  }
  requireEvidence(minNs <= elapsed(receipt.receiveNs) && elapsed(receipt.receiveNs) <= maxNs,
    "The recorded read exceeds the replay interval.");
  return {minNs,maxNs};
}

function read(job) {
  return {slot:job.slot,readNs:job.receiveNs,sourceMs:job.sourceMs,order:job.order};
}

function outcome(tag, readNs, endNs, gapTimes) {
  const status = tag.replacedNs !== null ? "replaced" : tag.finishNs <= endNs ? "presented" : "late";
  return {readNs,status,startNs:tag.startNs,finishNs:tag.finishNs,replacedNs:tag.replacedNs,bySlot:tag.bySlot,
    visible:gapTimes.includes(tag.sourceMs) ? status === "presented" : null};
}

function framesWithin(completed, endNs) {
  return completed.filter(job => job.finishNs <= endNs).map(({slot,sourceMs,finishNs}) => ({slot,sourceMs,finishNs}));
}

export function heldRaceFrame(frames, cursorNs) {
  return frames.findLast(frame => frame.finishNs <= cursorNs) ?? null;
}

function valveWitness(baseline, candidate, source, stepMs) {
  const ticks = new Set([...baseline, ...candidate].map(frame => frame.finishNs));
  let first = null;
  for (const cursorNs of [...ticks].sort((a,b) => a-b)) {
    const before = heldRaceFrame(baseline,cursorNs), after = heldRaceFrame(candidate,cursorNs);
    if (!before || !after || before.slot === after.slot) continue;
    const a = source.samples[before.sourceMs / stepMs], b = source.samples[after.sourceMs / stepMs];
    const load = [145,75].find(value => a["open"+value] !== b["open"+value]);
    if (load === undefined) continue;
    const witness = {cursorNs,load,baseline:before,candidate:after};
    if (before.slot === tagSlot || after.slot === tagSlot) return witness;
    first ??= witness;
  }
  return first;
}

// Only the challenger's receive timestamp changes. Its tag and source payload come
// from the original deadline, and equal timestamps retain the guest's receipt order.
export function inspectReceiptRace(sweep, {runId,beat,policy,costUs,atNs}, budgetAudit) {
  const {clock,endNs} = sweep;
  requireEvidence(budgetAudit?.clockSha256 === clock.stdoutSha256 && budgetAudit.cells === 640 &&
    /^[a-f0-9]{64}$/.test(budgetAudit.stdoutSha256), "Verify the frame budget audit for this clock first.");
  const choice = selectFrameBudget(sweep,{runId,beat,policy,minUs:costUs,maxUs:costUs});
  const run = clock.runs.find(item => item.id === runId);
  const source = clock.beats[beat-1];
  const original = schedulePaintUs(run,costUs,policy);
  const index = original.jobs.findIndex(job => job.slot === tagSlot);
  requireEvidence(index >= 0, "The recorded pulse for slot 30 is missing.");
  const target = original.jobs[index], challenger = original.jobs[index+1];
  const cell = choice.cells[0];
  requireEvidence(cell.finishNs === target.finishNs && cell.replacedNs === target.replacedNs && cell.bySlot === target.bySlot,
    "The observed tag fate differs from the verified budget row.");

  // Draining the measured prefix leaves slot 30's earliest possible service
  // start, including any older FIFO waiters. Later reads cannot alter this prefix.
  const prefix = {...run,receipts:run.receipts.slice(0,index+1)};
  const promotionNs = schedulePaintUs(prefix,costUs,policy).jobs.at(-1).startNs;
  const observedNs = challenger?.receiveNs ?? null;
  const baseline = {...outcome(target,observedNs,endNs,source.gapTimes),frames:framesWithin(original.completed,endNs)};
  const report = {schema:"ecg-receipt-race/v1",runId,beat,policy,costUs,clockSha256:clock.stdoutSha256,
    auditSha256:budgetAudit.stdoutSha256,cardiacSha256:clock.cardiacSha256,runPid:run.pid,beatEndNs:endNs,
    stepMs:clock.stepMs,gapTimes:source.gapTimes,tag:read(target),challenger:challenger ? read(challenger) : null,
    promotionNs,bounds:null,atNs:null,deltaNs:null,baseline,candidate:null,probes:[],flip:null,minimumFlip:null,
    witness:null,exposure:null};
  if (!challenger) {
    requireEvidence(atNs === undefined || atNs === null, "Slot 30 is the last receiver read.");
    return report;
  }
  const bounds = boundsFor(clock,run,index+1);
  const chosen = atNs === undefined || atNs === null ? Math.max(bounds.minNs, Math.min(bounds.maxNs,promotionNs)) : atNs;
  const feasible = ns => Number.isSafeInteger(ns) && ns >= bounds.minNs && ns <= bounds.maxNs;
  requireEvidence(feasible(chosen), "Choose an integer read time from "+bounds.minNs+" through "+bounds.maxNs+" ns.");
  const schedules = new Map([[observedNs, original]]);
  function replay(ns) {
    if (!schedules.has(ns)) {
      const receipts = run.receipts.slice();
      receipts[index+1] = {...receipts[index+1],receiveNs:String(BigInt(run.originNs)+BigInt(ns))};
      schedules.set(ns,schedulePaintUs({...run,receipts},costUs,policy));
    }
    return schedules.get(ns);
  }
  const changed = replay(chosen);
  const candidate = {...outcome(changed.jobs[index],chosen,endNs,source.gapTimes),frames:framesWithin(changed.completed,endNs)};
  const probes = ["before","tie","after"].map((name,i) => {
    const ns = promotionNs + (i-1), allowed = feasible(ns);
    return {name,readNs:ns,feasible:allowed,outcome:allowed ? outcome(replay(ns).jobs[index],ns,endNs,source.gapTimes) : null};
  });
  const nearest = probes.filter(probe => probe.feasible && baseline.visible !== null && probe.outcome.visible !== baseline.visible)
    .sort((a,b) => Math.abs(a.readNs-observedNs) - Math.abs(b.readNs-observedNs))[0];
  return {...report,bounds,atNs:chosen,deltaNs:chosen-observedNs,candidate,probes,
    flip:baseline.visible === null ? null : baseline.visible !== candidate.visible,
    minimumFlip:nearest ? {readNs:nearest.readNs,deltaNs:nearest.readNs-observedNs} : null,
    witness:valveWitness(baseline.frames,candidate.frames,source,clock.stepMs),
    exposure:raceExposure(original.completed,changed.completed,source,clock.stepMs,endNs)};
}
