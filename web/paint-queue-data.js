import {requireEvidence, sameKeys} from "./native-pair.js";

export const PAINT_COSTS = Object.freeze([4,8,12,16]);
export const PAINT_POLICIES = Object.freeze(["fifo","latest"]);
const nsPerMs = 1_000_000;
const auditorSha256 = "e45eebc2ce3d863c05de507d5d57ec4befab727aaff370acdad368609284a7c2";

// Input order is the order in which the QNX worker actually read the tagged pulses.
// The tag identifies the payload at the deadline, even when an older tag arrives late.
function schedule(run, costMs, policy) {
  requireEvidence(PAINT_COSTS.includes(costMs) && PAINT_POLICIES.includes(policy), "Choose a supported paint cost and queue policy.");
  return schedulePaintUs(run, costMs * 1000, policy);
}

export function schedulePaintUs(run, costUs, policy) {
  requireEvidence(Number.isSafeInteger(costUs) && costUs > 0 && PAINT_POLICIES.includes(policy),
    "Choose a positive integer paint cost in microseconds and a supported queue policy.");
  const origin = BigInt(run.originNs), costNs = costUs * 1000;
  const waiting = [], completed = [], jobs = [];
  let painting = null;

  function start(job, time) {
    job.startNs = time;
    job.finishNs = time + costNs;
    requireEvidence(Number.isSafeInteger(job.finishNs), "Paint completion exceeds the exact clock range.");
    painting = job;
  }

  // At an equality the completion publishes first and starts the oldest waiter.
  // New arrivals at that same timestamp therefore cannot displace the new in-service job.
  function advance(limit) {
    while (painting && painting.finishNs <= limit) {
      const available = painting.finishNs;
      completed.push(painting);
      painting = null;
      if (waiting.length) start(waiting.shift(), available);
    }
  }

  for (const receipt of run.receipts) {
    const receiveNs = Number(BigInt(receipt.receiveNs) - origin);
    requireEvidence(Number.isSafeInteger(receiveNs) && receiveNs >= 0, "A relative receive time exceeds the exact clock range.");
    const job = {order:receipt.index,slot:receipt.slot,sourceMs:receipt.deadlineMs,receiveNs,
      startNs:null,finishNs:null,replacedNs:null,bySlot:null};
    advance(receiveNs);
    if (!painting) {
      start(job, receiveNs);
    } else {
      if (policy === "latest" && waiting.length) {
        const displaced = waiting.pop();
        displaced.replacedNs = receiveNs;
        displaced.bySlot = job.slot;
      }
      waiting.push(job);
    }
    job.pendingAfterArrival = waiting.length;
    jobs.push(job);
  }
  advance(Infinity);
  for (const job of jobs) {
    job.receiveMs = job.receiveNs / nsPerMs;
    job.startMs = job.startNs === null ? null : job.startNs / nsPerMs;
    job.finishMs = job.finishNs === null ? null : job.finishNs / nsPerMs;
    job.replacedMs = job.replacedNs === null ? null : job.replacedNs / nsPerMs;
  }
  return {jobs,completed};
}

export function paintJobState(job, timeMs) {
  if (timeMs < job.receiveMs) return "upcoming";
  if (job.replacedMs !== null && timeMs >= job.replacedMs) return "replaced";
  if (job.finishMs !== null && timeMs >= job.finishMs) return "presented";
  if (job.startMs !== null && timeMs >= job.startMs) return "painting";
  return "waiting";
}

function lastPresented(completed, timeMs) {
  return completed.findLast(job => job.finishMs <= timeMs) ?? null;
}

// A valve may disagree when either the native specimen advances or a frame is presented.
// Evaluate both boundaries together, including the final sample at the beat endpoint.
function mismatchWindows(source, completed, stepMs, beatMs) {
  const times = new Set(source.samples.map(row => row.timeMs));
  for (const job of completed) if (job.finishMs <= beatMs) times.add(job.finishMs);
  const spans = {75:[],145:[]};
  for (const ms of [...times].sort((a,b) => a-b)) {
    const shown = lastPresented(completed, ms);
    if (!shown) continue;
    const native = source.samples[Math.floor(ms / stepMs)], held = source.samples[shown.sourceMs / stepMs];
    for (const load of [75,145]) {
      const list = spans[load], active = list.at(-1);
      const differs = native["open" + load] !== held["open" + load];
      if (active && active.endMs === null) {
        if (!differs) active.endMs = ms;
      } else if (differs) list.push({startMs:ms,endMs:null});
    }
  }
  return spans;
}

export function projectPaintQueue(clock, runId, beat, costMs, policy) {
  const run = clock.runs.find(item => item.id === runId);
  requireEvidence(run && Number.isInteger(beat) && beat >= 1 && beat <= clock.beats.length, "Select a receiver run and a recorded beat.");
  const {jobs, completed} = schedule(run,costMs,policy);
  const {beatMs,stepMs} = clock, source = clock.beats[beat-1];
  const shown = completed.filter(j => j.finishMs <= beatMs);
  const received = jobs.filter(j => j.receiveMs <= beatMs);
  const gaps = shown.filter(j => source.gapTimes.includes(j.sourceMs)), first = gaps[0];
  const coverage = {sourceTimes:source.gapTimes, visibleTimes:[...new Set(gaps.map(j => j.sourceMs))].sort((a,b) => a-b),
    status:!source.gapTimes.length ? "no-source-gap" : first ? "observed" : "missed",
    first:first ? {sourceMs:first.sourceMs,shownMs:first.finishMs,
      lagMs:(first.finishNs-first.sourceMs*nsPerMs)/nsPerMs,slot:first.slot} : null};
  const summary = {received:received.length,presented:shown.length,
    replaced:received.filter(j => j.replacedMs !== null && j.replacedMs <= beatMs).length,
    peakPending:received.reduce((m,j) => Math.max(m,j.pendingAfterArrival),0)};
  return {run,beat,costMs,policy,source,jobs,completed,coverage,summary,beatMs,stepMs,
    mismatch:mismatchWindows(source,shown,stepMs,beatMs)};
}

export function inspectPaintQueue(projection, timeMs) {
  const {beatMs,stepMs,source,jobs,completed,mismatch} = projection;
  requireEvidence(Number.isFinite(timeMs) && timeMs >= 0 && timeMs <= beatMs, "Choose a cursor inside the modeled beat.");
  const job = lastPresented(completed, timeMs), heldMs = job?.sourceMs ?? null;
  const actual = source.samples[Math.floor(timeMs / stepMs)];
  const held = heldMs === null ? null : source.samples[heldMs / stepMs];
  const pending = jobs.filter(j => paintJobState(j,timeMs) === "waiting");
  const painting = jobs.find(j => paintJobState(j,timeMs) === "painting") ?? null;
  const recovery = {};
  for (const load of [75,145]) {
    const current = mismatch[load].find(span => timeMs >= span.startMs && (span.endMs === null || timeMs < span.endMs));
    recovery[load] = current ? {sinceMs:current.startMs,atMs:current.endMs} : null;
  }
  return {timeMs, actual, held, heldMs, job, painting, pending, ageMs:heldMs === null ? null : timeMs-heldMs,recovery};
}

export function paintQueueCsv(projection) {
  const {run,beat,costMs,policy,jobs,beatMs,stepMs,source} = projection;
  const lines = ["run,beat,cost_ms,policy,receive_order,slot,payload_ms,receive_ns,start_ns,present_ns,replace_ns,replaced_by_slot,presented_in_beat,aortic_open_75,aortic_open_145"];
  for (const j of jobs) {
    const row = source.samples[j.sourceMs/stepMs];
    lines.push([run.id,beat,costMs,policy,j.order,j.slot,j.sourceMs,j.receiveNs,j.startNs,j.finishNs,j.replacedNs,j.bySlot,
      Number(j.finishMs !== null && j.finishMs <= beatMs),row ? Number(row.open75) : "",row ? Number(row.open145) : ""].join(","));
  }
  return lines.join("\n") + "\n";
}

export async function verifyPaintTarget(clock, proof) {
  const shape = {schema:0,guest_system:0,auditor_sha256:0,clock_sha256:0,pid:0,stdout:0,stdout_sha256:0};
  requireEvidence(sameKeys(proof,shape) && proof.schema === "ecg-paint-queue-target/v1" &&
    proof.guest_system === clock.guestSystem && proof.auditor_sha256 === auditorSha256 &&
    proof.clock_sha256 === clock.stdoutSha256 && Number.isInteger(proof.pid) && proof.pid > 0 && proof.pid <= 2147483647,
    "The renderer queue audit is not bound to this receiver capture and auditor.");
  const lines = ["PAINTQUEUE1","SYSTEM " + clock.guestSystem,"AUDITOR " + auditorSha256,
    "CLOCK " + clock.stdoutSha256,"PID " + proof.pid];
  let schedules = 0, jobs = 0;
  for (const run of clock.runs) {
    lines.push(`RUN ${run.id} ${run.pid} ${run.originNs}`);
    for (const cost of PAINT_COSTS) for (const policy of PAINT_POLICIES) {
      lines.push(`POLICY ${policy} ${cost}`);
      for (const job of schedule(run,cost,policy).jobs) {
        lines.push(["J",job.slot,job.startNs,job.finishNs,job.replacedNs,job.bySlot].map(value => value ?? "-").join(" "));
        jobs++;
      }
      schedules++;lines.push("ENDPOLICY");
    }
    lines.push("ENDRUN");
  }
  lines.push("END");
  const expected = lines.join("\n") + "\n";
  requireEvidence(expected === proof.stdout, "The guest render ledger differs from the modeled jobs or schedule.");
  const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(expected));
  const digest = Array.from(new Uint8Array(bytes), value => value.toString(16).padStart(2,"0")).join("");
  requireEvidence(proof.stdout_sha256 === digest, "The renderer queue audit stdout hash differs.");
  return {pid:proof.pid,stdoutSha256:digest,auditorSha256,clockSha256:clock.stdoutSha256,schedules,jobs,guestSystem:clock.guestSystem};
}
