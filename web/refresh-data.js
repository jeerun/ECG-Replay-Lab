import {assertDistinct, requireEvidence, sameKeys} from "./native-pair.js";

const stepMs = 4, beatMs = 840, beatCount = 13;
export const REFRESH_PERIODS = Object.freeze([4,8,12,16,20,24,32,40]);
const loads = [75,145];
const hex256 = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function closingTime(beat) {
  const edges = beat.events.filter(e => e.kind === "aortic_close");
  const value = edges[0]?.time_ms;
  requireEvidence(edges.length === 1 && Number.isFinite(value) && Number.isInteger(value*4) && value >= 0 && value <= beatMs,
    "Each native beat requires a single aortic closing event on its quarter-millisecond clock.");
  return value;
}

function validateSource(run, load) {
  requireEvidence(run?.schema === "ecg-loadstep/v1" && run.backend === "qnx" && run.step_pct === load &&
    run.period_ms === beatMs && run.beats?.length === beatCount && run.receipt?.step_ms === .25 &&
    run.receipt.sample_count === beatCount*(beatMs/stepMs+1) && hex256(run.receipt.waveform_sha256),
    "Expected the full 75% and 145% QNX load-step recordings in protocol order.");
  for (const [i,beat] of run.beats.entries()) {
    const phase = i < 3 ? "baseline" : i < 8 ? "step" : "recovery";
    requireEvidence(beat.index === i && beat.period_ms === beatMs && beat.phase === phase &&
      beat.resistance_pct === (phase === "step" ? load : 100) && Array.isArray(beat.events) &&
      beat.samples?.length === beatMs/stepMs+1 && beat.samples.every((sample,j) =>
        sample.time_ms === j*stepMs && typeof sample.aortic_open === "boolean" && Number.isFinite(sample.ao_mmhg)),
      "Invalid native beat or sample grid at "+load+"%, beat "+(i+1)+".");
  }
}

function phaseResults(gapTimes, periodMs) {
  const phases = [];
  let mask = 0;
  for (let phaseMs = 0; phaseMs < periodMs; phaseMs += stepMs) {
    const visibleTimes = gapTimes.filter(t => t % periodMs === phaseMs);
    if (visibleTimes.length) mask |= 1 << (phaseMs/stepMs);
    const status = visibleTimes.length ? "observed" : gapTimes.length ? "missed" : "no-gap";
    phases.push({phaseMs,status,visibleTimes});
  }
  return {periodMs,phases,mask,observed:phases.filter(p => p.status === "observed").length};
}

export function createRefreshAudit(heart75,heart145) {
  const sources = [heart75,heart145];
  sources.forEach((source,i) => validateSource(source,loads[i]));
  requireEvidence(hex256(heart75.receipt.guest_elf_sha256) &&
    heart75.receipt.guest_elf_sha256 === heart145.receipt.guest_elf_sha256,
    "The two cardiac recordings must use the same QNX executable.");
  const beats = heart75.beats.map((low,i) => {
    const high = heart145.beats[i], close75 = closingTime(low), close145 = closingTime(high);
    const start = Math.min(close75,close145), end = Math.max(close75,close145);
    const gapTimes = [];
    const samples = low.samples.map((a,j) => {
      const b = high.samples[j], timeMs = a.time_ms;
      if (timeMs >= start && timeMs <= end && a.aortic_open !== b.aortic_open) gapTimes.push(timeMs);
      return {timeMs,open75:a.aortic_open,open145:b.aortic_open,pressure75:a.ao_mmhg,pressure145:b.ao_mmhg};
    });
    return {beat:i+1,close75,close145,gapTimes,samples,periods:REFRESH_PERIODS.map(period => phaseResults(gapTimes,period))};
  });
  return {stepMs,beatMs,periods:REFRESH_PERIODS,beats,sources};
}

export function inspectRefresh(audit,beat,periodMs,phaseMs,timeMs) {
  requireEvidence(Number.isInteger(beat) && beat >= 1 && beat <= audit.beats.length, "Choose a recorded beat from 1 to 13.");
  const row = audit.beats[beat-1], period = row.periods.find(p => p.periodMs === periodMs);
  requireEvidence(period, "Choose a measured frame period from "+REFRESH_PERIODS.join(", ")+" ms.");
  const phase = period.phases.find(p => p.phaseMs === phaseMs);
  requireEvidence(phase, "Choose a 4 ms phase from 0 up to, but excluding, the frame period.");
  requireEvidence(Number.isInteger(timeMs) && timeMs >= 0 && timeMs <= audit.beatMs && timeMs % stepMs === 0,
    "Choose a native sample time between 0 and 840 ms in 4 ms steps.");
  // Each beat has a closed endpoint. Before its first selected sample, the display has no frame in this beat.
  const frameMs = timeMs < phaseMs ? null : timeMs - ((timeMs-phaseMs)%periodMs);
  const next = frameMs === null ? phaseMs : frameMs + periodMs;
  return {beat,periodMs,phaseMs,timeMs,frameMs,nextFrameMs:next <= audit.beatMs ? next : null,
    ageMs:frameMs === null ? null : timeMs-frameMs,status:phase.status,gapTimes:row.gapTimes,visibleTimes:phase.visibleTimes,
    actual:row.samples[timeMs/stepMs],held:frameMs === null ? null : row.samples[frameMs/stepMs]};
}

export function refreshCsv(audit) {
  const lines = ["beat,close_75_ms,close_145_ms,period_ms,phase_ms,status,native_gap_samples,observed_gap_samples,native_gap_times_ms,observed_gap_times_ms"];
  for (const beat of audit.beats) for (const period of beat.periods) for (const phase of period.phases) {
    lines.push([beat.beat,beat.close75,beat.close145,period.periodMs,phase.phaseMs,phase.status,beat.gapTimes.length,
      phase.visibleTimes.length,beat.gapTimes.join(" "),phase.visibleTimes.join(" ")].join(","));
  }
  return lines.join("\n")+"\n";
}

// Reproduce the published LOADSTEP1 waveform bytes. The metadata-only native reply header changes per acquisition.
const summaryFields = ["edv_ml","esv_ml","ao_dia_mmhg","ao_sys_mmhg","cycle_inflow_ml","cycle_outflow_ml",
  "cycle_systemic_ml","lv_cycle_change_ml","arterial_cycle_change_ml"];
const sampleFields = ["lv_ml","lv_mmhg","la_mmhg","ao_mmhg","mitral_ml_s","aortic_ml_s"];
const eventKinds = ["mitral_close","aortic_open","aortic_close","mitral_open"];
function fixed(value,digits) {
  requireEvidence(Number.isFinite(value), "The native waveform contains a non-finite measurement.");
  return (Object.is(value,-0) ? "-" : "")+value.toFixed(digits);
}
function nativeWaveform(run) {
  const rows = [];
  for (const beat of run.beats) {
    rows.push("B "+beat.index+" "+beat.resistance_pct);
    rows.push("S "+summaryFields.map(key => fixed(beat.summary[key],7)).join(" "));
    requireEvidence(beat.events.length === eventKinds.length && beat.events.every((e,i) =>
      e.kind === eventKinds[i] && Number.isFinite(e.time_ms) && Number.isInteger(e.time_ms*4)), "The native event sequence is malformed.");
    rows.push("E "+beat.events.map(e => e.time_ms*4).join(" "));
    for (const sample of beat.samples) {
      requireEvidence(typeof sample.mitral_open === "boolean", "The native mitral flag is malformed.");
      rows.push([sample.time_ms,...sampleFields.map(k => fixed(sample[k],6)),Number(sample.mitral_open),Number(sample.aortic_open)].join(" "));
    }
  }
  return rows.join("\n")+"\n";
}
async function digest(text) {
  const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),b => b.toString(16).padStart(2,"0")).join("");
}

export function nativeWaveformDigest(run) {
  return digest(nativeWaveform(run));
}

function readHeader(header,load) {
  requireEvidence(typeof header === "string" && header.length < 180, "Invalid source transaction header.");
  const fields = header.split(" ");
  requireEvidence(fields.length === 9 && fields[0] === "LOADSTEP1" && fields[1] === "qnx" && fields[8] === String(load) &&
    fields.slice(2,8).every(value => /^[1-9]\d{0,19}$/.test(value)), "Invalid QNX solver header for "+load+"%.");
  const [caller_pid,worker_pid] = fields.slice(2,4).map(Number);
  requireEvidence(caller_pid !== worker_pid && [caller_pid,worker_pid].every(pid => Number.isSafeInteger(pid) && pid <= 0x7fffffff),
    "Expected separate solver caller and worker PIDs.");
  const [sent,received,done,replied] = fields.slice(4,8).map(BigInt);
  requireEvidence(sent <= received && received <= done && done <= replied && replied < (1n<<64n),
    "Invalid native monotonic clock order.");
  const [send_ns,receive_ns,done_ns,reply_ns] = fields.slice(4,8);
  return {caller_pid,worker_pid,send_ns,receive_ns,done_ns,reply_ns};
}

const sameList = (a,b) => Array.isArray(a) && a.length === b.length && a.every((v,i) => v === b[i]);
export async function verifyRefreshTarget(audit,evidence) {
  const shape = {schema:0,guest_system:0,auditor_sha256:0,guest_elf_sha256:0,runs:0,periods_ms:0,beats:0,stdout:0,stdout_sha256:0};
  requireEvidence(sameKeys(evidence,shape) && evidence.schema === "ecg-refresh-target/v1" &&
    evidence.guest_system === "QNX 8.0.0 x86pc" &&
    evidence.auditor_sha256 === "8067838a0a77a437bf942581d2f762bd1d4c612ffb23589964f36b434c26172a" &&
    evidence.guest_elf_sha256 === audit.sources[0].receipt.guest_elf_sha256 &&
    sameList(evidence.periods_ms,REFRESH_PERIODS) && Array.isArray(evidence.runs) && evidence.runs.length === 2 &&
    Array.isArray(evidence.beats) && evidence.beats.length === beatCount, "Invalid refresh audit target or policy grid.");
  const lines = ["REFRESH1","SYSTEM "+evidence.guest_system,"AUDITOR "+evidence.auditor_sha256,"SOLVER "+evidence.guest_elf_sha256];
  const runs = [], receipts = [];
  for (const [i,load] of loads.entries()) {
    const run = evidence.runs[i], source = audit.sources[i];
    requireEvidence(sameKeys(run,{step_pct:0,header:0,waveform_sha256:0,stdout_sha256:0}) && run.step_pct === load &&
      run.waveform_sha256 === source.receipt.waveform_sha256 && hex256(run.stdout_sha256), "Wrong cardiac source hash or load.");
    const receipt = readHeader(run.header,load);
    for (const basis of audit.sources) assertDistinct(receipt,basis.receipt);
    if (receipts.length) {
      assertDistinct(receipt,receipts[0]);
      requireEvidence(BigInt(receipts[0].reply_ns) <= BigInt(receipt.send_ns), "The fresh solver transactions overlap.");
    }
    const waveform = nativeWaveform(source);
    const [waveHash,stdoutHash] = await Promise.all([digest(waveform),digest(run.header+"\n"+waveform)]);
    requireEvidence(waveHash === run.waveform_sha256 && stdoutHash === run.stdout_sha256,
      "The native solver bytes for "+load+"% differ from the supplied recordings or header.");
    lines.push(["SOURCE",load,stdoutHash,waveHash,run.header].join(" "));
    receipts.push(receipt);
    runs.push({load,callerPid:receipt.caller_pid,workerPid:receipt.worker_pid,sendNs:receipt.send_ns,
      receiveNs:receipt.receive_ns,doneNs:receipt.done_ns,replyNs:receipt.reply_ns,waveformSha256:waveHash,stdoutSha256:stdoutHash});
  }
  let policies = 0;
  for (const [i,beat] of audit.beats.entries()) {
    const target = evidence.beats[i];
    requireEvidence(sameKeys(target,{beat:0,close75Ms:0,close145Ms:0,closingSamplesMs:0,phases:0}) && target.beat === beat.beat &&
      target.close75Ms === beat.close75 && target.close145Ms === beat.close145 && sameList(target.closingSamplesMs,beat.gapTimes) &&
      Array.isArray(target.phases) && target.phases.length === beat.periods.length, "QNX closing sample list differs at beat "+beat.beat+".");
    lines.push(["BEAT",beat.beat,beat.close75*4,beat.close145*4,beat.gapTimes.length,...beat.gapTimes].join(" "));
    for (const [j,period] of beat.periods.entries()) {
      const p = target.phases[j];
      requireEvidence(sameKeys(p,{periodMs:0,mask:0}) && p.periodMs === period.periodMs && p.mask === period.mask,
        "QNX refresh phase mask differs at beat "+beat.beat+", period "+period.periodMs+" ms.");
      lines.push(["PHASE",beat.beat,period.periodMs,period.mask].join(" "));
      policies += period.phases.length;
    }
  }
  const stdout = lines.join("\n")+"\n";
  requireEvidence(stdout === evidence.stdout && await digest(stdout) === evidence.stdout_sha256,
    "The QNX refresh stdout or its SHA-256 differs from the reconstructed policy table.");
  return {verified:true,guestSystem:evidence.guest_system,solverSha256:evidence.guest_elf_sha256,auditorSha256:evidence.auditor_sha256,
    stdoutSha256:evidence.stdout_sha256,runs,beats:beatCount,periods:REFRESH_PERIODS.length,policies};
}
