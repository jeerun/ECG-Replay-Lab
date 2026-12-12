import {createRefreshAudit, verifyRefreshTarget} from "./refresh-data.js";
import {requireEvidence, sameKeys} from "./native-pair.js";

const beatMs = 840, stepMs = 4, phaseMs = 4, periodMs = 16, slots = 64;
const nsPerMs = 1_000_000n;
const runIds = ["reference", "stall"];
const modes = ["normal", "stalled"];
const expectedSource = "10c7cc66fe23aee5705a74d731a9da50f25027069cdd46069939666df44e40f4";
const expectedBinary = "f8c054a89ccf8aec0f711d6fb6342a7f4dd85728e82fcffb129a53d2f3b795ae";
const shape = {schema:0, guest_system:0, guest_elf_sha256:0, source_sha256:0, stdout:0, stdout_sha256:0,
  period_ms:0, phase_ms:0, slots:0, runs:0};

async function sha256(text) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}

function timestamp(value) {
  requireEvidence(typeof value === "string" && /^[1-9]\d{0,19}$/.test(value), "Expected an unsigned decimal QNX timestamp.");
  const stamp = BigInt(value);
  requireEvidence(stamp < 1n << 64n, "QNX timestamp exceeds 64 bits.");
  return stamp;
}

function relativeMs(stamp, origin) {
  const elapsed = stamp - origin;
  requireEvidence(elapsed >= 0n && elapsed <= BigInt(Number.MAX_SAFE_INTEGER), "Invalid elapsed receive time.");
  return Number(elapsed) / Number(nsPerMs);
}

function longestGap(receipts) {
  let largest = null;
  for (let i = 1; i < receipts.length; i++) {
    const current = receipts[i], previous = receipts[i-1];
    if (!largest || current.gapMs > largest.gapMs) {
      largest = {startMs:previous.modelMs, endMs:current.modelMs, gapMs:current.gapMs,
        startSlot:previous.slot, endSlot:current.slot};
    }
  }
  return largest;
}

async function readRun(raw, index) {
  const mode = modes[index];
  requireEvidence(sameKeys(raw, {mode:0, pid:0, origin_ns:0, stall_start_ns:0, stall_end_ns:0, frames:0}) &&
    raw.mode === mode && Number.isSafeInteger(raw.pid) && raw.pid > 0 && raw.pid <= 0x7fffffff &&
    Array.isArray(raw.frames) && raw.frames.length === slots, "Invalid QNX " + mode + " timer run.");
  const origin = timestamp(raw.origin_ns), seen = new Set();
  const lines = [`RUN ${mode} ${raw.pid} ${raw.origin_ns}`];
  let last = null;
  const receipts = raw.frames.map((frame, i) => {
    requireEvidence(sameKeys(frame, {slot:0, deadline_ns:0, receive_ns:0}) && Number.isInteger(frame.slot) &&
      frame.slot >= 0 && frame.slot < slots && !seen.has(frame.slot), "Invalid or repeated tagged timer slot.");
    seen.add(frame.slot);
    const deadline = timestamp(frame.deadline_ns), receive = timestamp(frame.receive_ns);
    const deadlineMs = phaseMs + periodMs * frame.slot;
    requireEvidence(deadline === origin + BigInt(deadlineMs) * nsPerMs, "Tagged deadline differs from its absolute timer schedule.");
    requireEvidence(receive >= deadline && (last === null || receive >= last), "Receipt precedes its deadline or prior receive.");
    const gapMs = last === null ? null : relativeMs(receive, last);
    last = receive;
    const modelMs = relativeMs(receive, origin);
    const sourceMs = modelMs <= beatMs ? Number((receive-origin) / (BigInt(stepMs)*nsPerMs)) * stepMs : null;
    lines.push(`FRAME ${frame.slot} ${frame.deadline_ns} ${frame.receive_ns}`);
    return {index:i+1, slot:frame.slot, deadlineNs:frame.deadline_ns, deadlineMs, receiveNs:frame.receive_ns,
      modelMs, sourceMs, gapMs, latenessMs:relativeMs(receive, deadline)};
  });
  let stall = null, stallMs = 0;
  if (mode === "stalled") {
    const start = timestamp(raw.stall_start_ns), end = timestamp(raw.stall_end_ns);
    const trigger = receipts.findIndex(frame => frame.slot === 28);
    requireEvidence(start >= BigInt(receipts[trigger].receiveNs) && end >= start + 48n * nsPerMs &&
      (trigger === receipts.length-1 || end <= BigInt(receipts[trigger+1].receiveNs)),
      "The 48 ms receiver stall must start after the slot 28 receipt and finish before the next read.");
    stall = {startMs:relativeMs(start, origin), endMs:relativeMs(end, origin), startNs:raw.stall_start_ns, endNs:raw.stall_end_ns};
    stallMs = relativeMs(end, start);
    lines.push(`STALL ${raw.stall_start_ns} ${raw.stall_end_ns}`);
  } else {
    requireEvidence(raw.stall_start_ns === null && raw.stall_end_ns === null, "The reference run must have no injected stall.");
    lines.push("STALL 0 0");
  }
  lines.push("END");
  const block = lines.join("\n") + "\n", maxGap = longestGap(receipts);
  return {block, run:{id:runIds[index], mode, pid:raw.pid, originNs:raw.origin_ns, periodMs, stall, stallMs,
    receipts, maxGap, maxGapMs:maxGap.gapMs, stdoutSha256:await sha256(block)}};
}

async function readClock(raw) {
  requireEvidence(sameKeys(raw, shape) && raw.schema === "ecg-display-clock/v1" &&
    raw.guest_system === "QNX 8.0.0 x86pc" && raw.source_sha256 === expectedSource && raw.guest_elf_sha256 === expectedBinary &&
    raw.period_ms === periodMs && raw.phase_ms === phaseMs && raw.slots === slots &&
    Array.isArray(raw.runs) && raw.runs.length === 2, "Unexpected timer probe, QNX system or display-clock capture format.");
  const blocks = await Promise.all(raw.runs.map(readRun));
  const runs = blocks.map(item => item.run);
  requireEvidence(runs[0].pid !== runs[1].pid && BigInt(runs[1].originNs) > BigInt(runs[0].receipts.at(-1).receiveNs),
    "The receiver runs must be separate sequential QNX processes.");
  const prefix = ["DISPLAYCLOCK1", "SYSTEM " + raw.guest_system, "ELF " + raw.guest_elf_sha256, "SOURCE " + raw.source_sha256].join("\n") + "\n";
  const reconstructed = prefix + blocks.map(item => item.block).join("");
  requireEvidence(raw.stdout === reconstructed && raw.stdout_sha256 === await sha256(reconstructed),
    "Display-clock stdout or SHA-256 differs from the decoded timer receipts.");
  return {runs, guestSystem:raw.guest_system, sourceSha256:raw.source_sha256, binarySha256:raw.guest_elf_sha256,
    stdoutSha256:raw.stdout_sha256};
}

export async function createReceiverClock(cardiac, refreshEvidence, clockEvidence) {
  requireEvidence(Array.isArray(cardiac?.cases), "Missing native cardiac capture.");
  const sources = [75,145].map(load => {
    const matching = cardiac.cases.filter(item => item.step_pct === load);
    requireEvidence(matching.length === 1, "Expected one cardiac source for " + load + "% load.");
    return matching[0];
  });
  const audit = createRefreshAudit(...sources);
  const [clock, source] = await Promise.all([readClock(clockEvidence), verifyRefreshTarget(audit, refreshEvidence)]);
  return {...clock, beatMs, stepMs, beats:audit.beats, cardiacSha256:source.runs.map(run => run.waveformSha256)};
}

export function inspectReceiverClock(projection, timeMs) {
  requireEvidence(Number.isFinite(timeMs) && timeMs >= 0 && timeMs <= beatMs, "Select a beat time from 0 through 840 ms.");
  // Equality displays the newest read. Multiple queued slots can be observed on a single clock tick.
  const {receipts, source} = projection;
  let lo = 0, hi = receipts.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (receipts[mid].modelMs <= timeMs) lo = mid + 1;
    else hi = mid;
  }
  const receipt = lo ? receipts[lo-1] : null, nextReceipt = receipts[lo] ?? null;
  return {timeMs, actual:source.samples[Math.floor(timeMs/stepMs)], held:receipt ? source.samples[receipt.sourceMs/stepMs] : null,
    receipt, nextReceipt, ageMs:receipt ? timeMs-receipt.sourceMs : null};
}

export function projectReceiverBeat(clock, runId, beat) {
  const run = clock.runs.find(candidate => candidate.id === runId);
  requireEvidence(run, "Choose the reference or stall receiver run.");
  requireEvidence(Number.isInteger(beat) && beat >= 1 && beat <= clock.beats.length, "Choose a recorded beat from 1 through 13.");
  const source = clock.beats[beat-1], receipts = run.receipts.filter(frame => frame.sourceMs !== null);
  const observed = new Set(receipts.map(frame => frame.sourceMs));
  const visibleTimes = source.gapTimes.filter(time => observed.has(time)), missedTimes = source.gapTimes.filter(time => !observed.has(time));
  const maxGap = longestGap(receipts);
  const projection = {beat, run, source, receipts, visibleTimes, missedTimes, maxGap, maxGapMs:maxGap?.gapMs ?? null};
  projection.points = source.samples.map(sample => inspectReceiverClock(projection, sample.timeMs));
  return projection;
}

export function receiverClockCsv(projection) {
  const {beat, run, source, receipts} = projection;
  const lines = ["run,beat,receive_ordinal,slot,deadline_ns,receive_ns,deadline_ms,receive_model_ms,receive_gap_ms,deadline_lateness_ms,source_ms,ao_75_mmhg,ao_145_mmhg,aortic_open_75,aortic_open_145,closing_gap_sample"];
  for (const r of receipts) {
    const s = source.samples[r.sourceMs / stepMs];
    lines.push([run.id, beat, r.index, r.slot, r.deadlineNs, r.receiveNs, r.deadlineMs, r.modelMs, r.gapMs ?? "",
      r.latenessMs, r.sourceMs, s.pressure75, s.pressure145, Number(s.open75), Number(s.open145), Number(source.gapTimes.includes(r.sourceMs))].join(","));
  }
  return lines.join("\n") + "\n";
}


// The two processes share the guest monotonic clock. Subtract its first origin in integer
// nanoseconds before converting each event to the trace format's microseconds.
export function traceUs(ns) {
  const us = Number(ns) / 1000;
  const exact = (ns / 1000n) + "." + String(ns % 1000n).padStart(3,"0");
  requireEvidence(us.toFixed(3) === exact, "The capture exceeds the trace format's nanosecond precision.");
  return us;
}

export function receiverClockTrace(clock) {
  const origin = BigInt(clock.runs[0].originNs), traceEvents = [], timed = [];
  const usFromOrigin = stamp => traceUs(BigInt(stamp) - origin);
  for (const run of clock.runs) {
    const pid = run.pid;
    traceEvents.push({ph:"M",name:"process_name",pid,tid:0,args:{name:`QNX receiver · ${run.id} · PID ${pid}`}},
      {ph:"M",name:"thread_name",pid,tid:1,args:{name:"Tagged absolute deadlines"}},
      {ph:"M",name:"thread_name",pid,tid:2,args:{name:"Measured receiver clock"}});
    for (const r of run.receipts) {
      const args = {run:run.id,slot:r.slot,deadline_ns:r.deadlineNs};
      timed.push({ph:"i",s:"t",cat:"qnx.timer.deadline",name:`Deadline · slot ${r.slot}`,pid,tid:1,ts:usFromOrigin(r.deadlineNs),args},
        {ph:"i",s:"t",cat:"qnx.timer.receive",name:`Receive · slot ${r.slot}`,pid,tid:2,ts:usFromOrigin(r.receiveNs),
          args:{...args,receive_ordinal:r.index,receive_ns:r.receiveNs}});
    }
    if (run.stall) {
      const {startNs,endNs} = run.stall;
      timed.push({ph:"X",cat:"qnx.receiver.sleep",name:"Controlled receiver sleep",pid,tid:2,ts:usFromOrigin(startNs),
        dur:traceUs(BigInt(endNs)-BigInt(startNs)),args:{run:run.id,after_slot:28,start_ns:startNs,end_ns:endNs,requested_ms:48}});
    }
  }
  timed.sort((a,b) => a.ts - b.ts);
  return {displayTimeUnit:"ns",traceEvents:[...traceEvents,...timed],otherData:{source:"ECG Replay Lab",clock:"CLOCK_MONOTONIC",
    origin_ns:origin.toString(),guest_system:clock.guestSystem,stdout_sha256:clock.stdoutSha256,guest_elf_sha256:clock.binarySha256,
    source_sha256:clock.sourceSha256,runs:clock.runs.map(run => ({mode:run.mode,pid:run.pid,origin_ns:run.originNs,stdout_sha256:run.stdoutSha256})),
    lanes:"TID 1 is the programmed schedule. TID 2 contains user-space receive timestamps and the measured sleep interval."}};
}
