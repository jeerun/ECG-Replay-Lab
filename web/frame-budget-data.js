import {requireEvidence, sameKeys} from "./native-pair.js";
import {PAINT_POLICIES, schedulePaintUs} from "./paint-queue-data.js";

export const FRAME_COSTS_US = Object.freeze(Array.from({length:160}, (_, index) => (index + 1) * 250));
const nsPerMs = 1_000_000, targetSlot = 30;
const auditorSha256 = "a2621ff6c5a98924e1102067369b41c180c3921bf7684ab7ceb2c497e8b5970d";

function summarize(run, policy, costUs, endNs) {
  const {jobs, completed} = schedulePaintUs(run, costUs, policy);
  const tag = jobs.find(job => job.slot === targetSlot);
  return {costUs, slot:tag?.slot ?? null, sourceMs:tag?.sourceMs ?? null,
    finishNs:tag?.finishNs ?? null, replacedNs:tag?.replacedNs ?? null, bySlot:tag?.bySlot ?? null,
    presented:completed.filter(job => job.finishNs <= endNs).length,
    replaced:jobs.filter(job => job.replacedNs !== null && job.replacedNs <= endNs).length};
}

// Queue behavior belongs to the receiver run. Changing the source beat only
// changes which recorded tissue samples the tagged payloads describe.
export function createFrameBudget(clock) {
  const endNs = clock.beatMs * nsPerMs;
  const runs = clock.runs.map(run => {
    const policies = Object.fromEntries(PAINT_POLICIES.map(policy =>
      [policy, FRAME_COSTS_US.map(costUs => summarize(run, policy, costUs, endNs))]));
    return {id:run.id, policies};
  });
  return {clock, endNs, runs};
}

function selectSource(sweep, runId, beat, policy) {
  const run = sweep.clock.runs.find(item => item.id === runId);
  requireEvidence(run && Number.isInteger(beat) && beat >= 1 && beat <= sweep.clock.beats.length &&
    PAINT_POLICIES.includes(policy), "Choose a recorded receiver run, beat and queue policy.");
  return {run, source:sweep.clock.beats[beat - 1]};
}

function disposition(cell, gapTimes, endNs) {
  if (!gapTimes.length) return "no-gap";
  if (cell.slot === null || !gapTimes.includes(cell.sourceMs)) return "missing";
  if (cell.replacedNs !== null && cell.replacedNs <= endNs) return "replaced";
  if (cell.finishNs !== null && cell.finishNs <= endNs) return "visible";
  return "late";
}

export function selectFrameBudget(sweep, {runId, beat, policy, minUs = 250, maxUs = 40000}) {
  const {source} = selectSource(sweep, runId, beat, policy);
  requireEvidence(FRAME_COSTS_US.includes(minUs) && FRAME_COSTS_US.includes(maxUs) && minUs <= maxUs,
    "Choose an inclusive paint cost range on the 250 to 40000 microsecond grid in steps of 250.");
  const rows = sweep.runs.find(run => run.id === runId).policies[policy];
  const cells = rows.filter(row => row.costUs >= minUs && row.costUs <= maxUs)
    .map(row => ({...row, status:disposition(row, source.gapTimes, sweep.endNs)}));
  const bands = [], flips = [];
  let visible = 0;
  for (const cell of cells) {
    const {status, costUs} = cell, band = bands.at(-1);
    if (status === "visible") visible++;
    if (band?.status === status) {
      band.count++;
      band.maxUs = costUs;
    } else {
      if (band && (status === "visible" || band.status === "visible"))
        flips.push({lowerUs:band.maxUs, upperUs:costUs});
      bands.push({status, minUs:costUs, maxUs:costUs, count:1});
    }
  }
  return {runId, beat, policy, minUs, maxUs, visible, gapTimes:source.gapTimes, cells, bands, flips};
}

export function inspectBudgetPair(sweep, {runId, beat, policy, lowerUs, upperUs}) {
  const {run, source} = selectSource(sweep, runId, beat, policy);
  requireEvidence(FRAME_COSTS_US.includes(lowerUs) && FRAME_COSTS_US.includes(upperUs) &&
    (upperUs === lowerUs + 250 || upperUs === lowerUs), "Choose adjacent paint costs or one grid cell.");
  const lower = schedulePaintUs(run, lowerUs, policy).completed;
  const upper = upperUs === lowerUs ? lower : schedulePaintUs(run, upperUs, policy).completed;
  function shown(jobs, timeNs) {
    const job = jobs.findLast(job => job.finishNs <= timeNs);
    return job ? {slot:job.slot, sourceMs:job.sourceMs, finishNs:job.finishNs,
      sample:source.samples[job.sourceMs / sweep.clock.stepMs]} : null;
  }
  function at(timeNs) {
    requireEvidence(Number.isSafeInteger(timeNs) && timeNs >= 0 && timeNs <= sweep.endNs,
      "Choose a whole nanosecond inside the beat.");
    return {native:source.samples[Math.floor(timeNs / (sweep.clock.stepMs * nsPerMs))],
      lower:shown(lower, timeNs), upper:shown(upper, timeNs)};
  }
  // Only a presentation can change the difference between the two held frames.
  // Prefer the instant the recorded gap is actually held by one renderer.
  const boundaries = new Set([0, sweep.endNs]);
  for (const job of [...lower, ...upper]) if (job.finishNs <= sweep.endNs) boundaries.add(job.finishNs);
  const targetMs = run.receipts.find(receipt => receipt.slot === targetSlot)?.deadlineMs;
  let cursorNs = Math.min((source.gapTimes[0] ?? targetMs ?? 0) * nsPerMs, sweep.endNs);
  let best = 0, distinct = false;
  for (const t of [...boundaries].sort((a,b) => a - b)) {
    const {lower:a, upper:b} = at(t);
    const holdsGap = [a,b].some(frame => frame?.slot === targetSlot && source.gapTimes.includes(frame.sourceMs));
    const differs = Boolean(a && b && (a.sample.open75 !== b.sample.open75 || a.sample.open145 !== b.sample.open145));
    const score = (differs ? 2 : 0) + (holdsGap ? 1 : 0);
    if (score > best) {best = score; cursorNs = t; distinct = differs;}
    if (score === 3) break;
  }
  return {lowerUs, upperUs, cursorNs, distinct, at};
}

export function frameBudgetCsv(selection) {
  const {runId, beat, policy, gapTimes, cells} = selection;
  const lines = ["run,beat,policy,cost_us,native_gap_ms,slot,payload_ms,status,present_ns,replace_ns,replaced_by_slot,presented_in_beat,replaced_in_beat"];
  for (const cell of cells) lines.push([runId, beat, policy, cell.costUs, gapTimes.join(" "), cell.slot,
    cell.sourceMs, cell.status, cell.finishNs, cell.replacedNs, cell.bySlot, cell.presented, cell.replaced].join(","));
  return lines.join("\n") + "\n";
}

export async function verifyFrameBudgetTarget(sweep, proof) {
  const {clock} = sweep;
  const shape = {schema:0,guest_system:0,auditor_sha256:0,clock_sha256:0,pid:0,stdout:0,stdout_sha256:0};
  requireEvidence(sameKeys(proof, shape) && proof.schema === "ecg-frame-budget-target/v1" &&
    proof.guest_system === clock.guestSystem && proof.auditor_sha256 === auditorSha256 &&
    proof.clock_sha256 === clock.stdoutSha256 && Number.isInteger(proof.pid) && proof.pid > 0 && proof.pid <= 2147483647,
    "The frame budget audit is not bound to this receiver capture and auditor.");
  const lines = ["FRAMEBUDGET1", "SYSTEM " + clock.guestSystem, "AUDITOR " + auditorSha256,
    "CLOCK " + clock.stdoutSha256, "PID " + proof.pid];
  let cells = 0;
  for (const [index, run] of clock.runs.entries()) {
    lines.push(`RUN ${run.id} ${run.pid} ${run.originNs}`);
    for (const [i, costUs] of FRAME_COSTS_US.entries()) for (const policy of PAINT_POLICIES) {
      const cell = sweep.runs[index].policies[policy][i];
      lines.push(["C", costUs, policy, cell.finishNs, cell.replacedNs, cell.bySlot,
        cell.presented, cell.replaced].map(value => value ?? "-").join(" "));
      cells++;
    }
    lines.push("ENDRUN");
  }
  lines.push("END");
  const expected = lines.join("\n") + "\n";
  requireEvidence(proof.stdout === expected, "The guest frame budget ledger differs from the host sweep.");
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(expected));
  const digest = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2, "0")).join("");
  requireEvidence(proof.stdout_sha256 === digest, "The frame budget audit stdout hash differs.");
  return {pid:proof.pid, guestSystem:clock.guestSystem, auditorSha256, stdoutSha256:digest,
    clockSha256:clock.stdoutSha256, cells};
}
