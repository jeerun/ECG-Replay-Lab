import {arms} from "./circulation-data.js";
import {assertDistinct, requireEvidence} from "./native-pair.js";

const clocks = ["send_ns", "receive_ns", "done_ns", "reply_ns"];
const clockFields = ["sendNs", "receiveNs", "doneNs", "replyNs"];
const stageNames = ["send → receive", "receive → done", "done → reply"];
const trackTitles = ["Cardiac afterload", "Cerebral C 0.08", "Cerebral C 0.32"];
const maxClock = (1n << 64n) - 1n;
const maxInterval = BigInt(Number.MAX_SAFE_INTEGER);
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function readClock(value) {
  requireEvidence(typeof value === "string" && /^[1-9][0-9]{0,19}$/.test(value),
    "QNX clocks must be positive decimal nanosecond strings.");
  const time = BigInt(value);
  requireEvidence(time <= maxClock, "A QNX clock exceeds the native 64-bit range.");
  return time;
}

function elapsed(start, end) {
  const ns = end - start;
  requireEvidence(ns >= 0n && ns <= maxInterval, "Invalid or unsafe QNX elapsed interval.");
  return Number(ns);
}

function callRow(run, key, origin) {
  const r = run.receipt;
  requireEvidence(r && r.ipc_messages === 1 && digest(r.guest_elf_sha256) && digest(r.waveform_sha256),
    "Each timing track needs one native message and valid binary and waveform fingerprints.");
  requireEvidence([r.caller_pid, r.worker_pid].every(pid => Number.isInteger(pid) && pid > 0 && pid <= 0x7fffffff) &&
    r.caller_pid !== r.worker_pid, "Invalid QNX caller or worker process ID.");
  const [send, receive, done, reply] = clocks.map(field => readClock(r[field]));
  const dispatchNs = elapsed(send, receive), computeNs = elapsed(receive, done);
  const returnNs = elapsed(done, reply), totalNs = elapsed(send, reply);
  requireEvidence(computeNs === r.compute_ns && totalNs === r.roundtrip_ns,
    "QNX compute or round-trip receipt differs from the clock samples.");
  return {key, callerPid:r.caller_pid, workerPid:r.worker_pid,
    elfSha256:r.guest_elf_sha256, waveformSha256:r.waveform_sha256,
    sendNs:r.send_ns, receiveNs:r.receive_ns, doneNs:r.done_ns, replyNs:r.reply_ns,
    offsetNs:elapsed(origin ?? send, send), dispatchNs, computeNs, returnNs, totalNs};
}

// The acquisition layer verifies raw samples and executable fingerprints against the
// bundled studies before publishing. Study files and restored tabs use the same path.
export function deriveTiming(study) {
  const mode = study?.heart?.mode, sharedClock = mode === "live";
  requireEvidence(sharedClock || mode === "recorded", "Unknown QNX acquisition mode.");
  const step = study.heart.step_pct;
  requireEvidence([75, 145].includes(step) && arms.every(key =>
    study[key]?.mode === mode && study[key].backend === "qnx" && study[key].step_pct === step),
    "Timing needs three QNX calls from one acquisition mode and resistance setting.");
  requireEvidence(study.heart.schema === "ecg-loadstep/v1" &&
    [study.low, study.high].every(run => run.schema === "ecg-cerebral/v1" &&
      run.source_waveform_sha256 === study.heart.receipt?.waveform_sha256) &&
    study.low.compliance_milli === 80 && study.high.compliance_milli === 320,
    "The timing tracks do not identify the matched cardiac and cerebral experiments.");
  const origin = sharedClock ? readClock(study.heart.receipt?.send_ns) : null;
  const rows = arms.map(key => callRow(study[key], key, origin));
  requireEvidence(rows[1].elfSha256 === rows[2].elfSha256 && rows[0].elfSha256 !== rows[1].elfSha256,
    "The cardiac and cerebral executable identities disagree.");
  if (sharedClock) {
    for (let i = 1; i < rows.length; i++) {
      requireEvidence(BigInt(rows[i - 1].replyNs) <= BigInt(rows[i].sendNs),
        "Live QNX transactions overlap or are out of acquisition order.");
      for (let j = 0; j < i; j++) assertDistinct(study[arms[i]].receipt, study[arms[j]].receipt);
    }
  }
  const spanNs = sharedClock ? elapsed(origin, BigInt(rows[2].replyNs)) : Math.max(...rows.map(row => row.totalNs));
  return {mode, sharedClock, originNs:origin?.toString() ?? null, spanNs, rows};
}

// Chrome trace JSON timestamps use microseconds. Convert only a subtracted interval
// and refuse a span whose serialized coordinates would change its nanosecond value.
function traceUs(ns) {
  const us = Number(ns) / 1000;
  const exact = (ns / 1000n) + "." + String(ns % 1000n).padStart(3, "0");
  requireEvidence(us.toFixed(3) === exact, "The trace span exceeds nanosecond coordinate precision.");
  return us;
}

export function perfettoTrace(study) {
  const timing = deriveTiming(study);
  const scope = timing.sharedClock ? "shared-monotonic" : "per-call-relative";
  const title = timing.sharedClock ? "QNX sequential acquisition" : "QNX archived calls · independent time origins";
  // PID/TID below group measurements by experiment, even if a guest later reuses a
  // process ID. Each slice carries the genuine caller and worker in its arguments.
  const traceEvents = [{ph:"M", name:"process_name", pid:1, tid:0, args:{name:title}}];
  for (const [i, row] of timing.rows.entries()) {
    const tid = i + 1, name = trackTitles[i] + " · QNX worker " + row.workerPid;
    const origin = BigInt(timing.originNs ?? row.sendNs);
    traceEvents.push({ph:"M", name:"thread_name", pid:1, tid, args:{name}});
    for (let stage = 0; stage < stageNames.length; stage++) {
      const start = row[clockFields[stage]], end = row[clockFields[stage + 1]];
      traceEvents.push({ph:"X", cat:"qnx.ipc", name:stageNames[stage], pid:1, tid,
        ts:traceUs(BigInt(start) - origin), dur:traceUs(BigInt(end) - BigInt(start)),
        args:{arm:row.key, mode:timing.mode, scope, origin_ns:origin.toString(),
          caller_pid:row.callerPid, worker_pid:row.workerPid, start_ns:start, end_ns:end,
          guest_elf_sha256:row.elfSha256, waveform_sha256:row.waveformSha256,
          compute_ns:row.computeNs, roundtrip_ns:row.totalNs}});
    }
  }
  return {traceEvents, displayTimeUnit:"ns", otherData:{source:"ECG Replay Lab", clock:"CLOCK_MONOTONIC",
    mode:timing.mode, scope, shared_origin_ns:timing.originNs, step_pct:study.heart.step_pct}};
}
