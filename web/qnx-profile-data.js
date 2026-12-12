import {arms, checkCirculationStudy, defaultPosition, recordedStudy} from "./circulation-data.js";
import {requireEvidence, sameKeys} from "./native-pair.js";
import {deriveTiming} from "./qnx-timing-data.js";

const schema = "ecg-qnx-timing-profile/v1";
const reportSchema = "ecg-qnx-timing-profile-report/v1";
const targetRuns = 12;

export function compactProfileRun(study) {
  requireEvidence(deriveTiming(study).mode === "live", "Each profile run needs three live QNX transactions.");
  return Object.fromEntries(arms.map(arm => [arm, structuredClone(study[arm].receipt)]));
}

function reconstructed(receipts, refs, archives, position) {
  requireEvidence(sameKeys(receipts, {heart:0, low:0, high:0}), "Each profile run needs exactly three receipts.");
  const calls = Object.fromEntries(arms.map(arm => [arm, {...refs[arm], mode:"live", receipt:receipts[arm]}]));
  return checkCirculationStudy({...refs, ...calls, position}, archives);
}

function medianTwice(values) {
  const sorted = [...values].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] * 2n : sorted[i-1] + sorted[i];
}

function halfNs(twice) {
  if (twice % 2n === 0n) return Number(twice / 2n);
  // A numeric JS value cannot represent a half-nanosecond beyond 2^52 ns.
  if (twice > BigInt(Number.MAX_SAFE_INTEGER)) return (twice / 2n).toString() + ".5";
  return Number(twice) / 2;
}

function summarize(values) {
  const raw = values.map(obs => BigInt(obs.roundtrip_ns));
  const middle = medianTwice(raw);
  const deviations = raw.map(ns => ns * 2n >= middle ? ns * 2n - middle : middle - ns * 2n);
  // All doubled deviations have the same parity, including even-sized samples.
  const mad = medianTwice(deviations) / 2n;
  const max = values.reduce((best, current) => current.roundtrip_ns > best.roundtrip_ns ? current : best);
  const min = Math.min(...values.map(obs => obs.roundtrip_ns));
  return {min_ns:min, median_ns:halfNs(middle), mad_ns:halfNs(mad), max_ns:max.roundtrip_ns,
    range_ns:max.roundtrip_ns-min, max_run:max.run, values};
}

export function applyProfileLimit(analysis, maxRoundtripUs = null) {
  requireEvidence(maxRoundtripUs === null || (Number.isSafeInteger(maxRoundtripUs) && maxRoundtripUs >= 0),
    "Enter a nonnegative whole-microsecond limit or leave the limit empty.");
  const limit = maxRoundtripUs === null ? null : BigInt(maxRoundtripUs) * 1000n;
  let count = 0;
  if (limit !== null) {
    for (const arm of arms) for (const obs of analysis.arms[arm].values) {
      if (BigInt(obs.roundtrip_ns) > limit) count++;
    }
  }
  return {...analysis, max_roundtrip_us:maxRoundtripUs, over_count:count,
    verdict:limit === null ? "VERIFIED" : count ? "OVER" : "WITHIN"};
}

export function analyzeProfile(profile, archives, maxRoundtripUs = null) {
  requireEvidence(sameKeys(profile, {schema:0, step_pct:0, target_runs:0, runs:0}) && profile.schema === schema &&
    [75, 145].includes(profile.step_pct) && profile.target_runs === targetRuns && Array.isArray(profile.runs) &&
    profile.runs.length >= 1 && profile.runs.length <= targetRuns,
    "Choose a QNX timing profile with 1–12 complete runs at one resistance setting.");
  const refs = recordedStudy(archives, profile.step_pct);
  const observations = {heart:[], low:[], high:[]}, identities = new Set(), clocks = new Set();
  let previous = null, max = null;
  for (const [index, receipts] of profile.runs.entries()) {
    const timing = deriveTiming(reconstructed(receipts, refs, archives, defaultPosition));
    for (const row of timing.rows) {
      const identity = row.callerPid + "/" + row.sendNs;
      const timestamps = [row.sendNs, row.receiveNs, row.doneNs, row.replyNs].join("/");
      requireEvidence(!identities.has(identity) && !clocks.has(timestamps), "The profile reuses a QNX transaction.");
      requireEvidence(previous === null || previous <= BigInt(row.sendNs),
        "Profile transactions overlap or are out of chronological order.");
      identities.add(identity); clocks.add(timestamps); previous = BigInt(row.replyNs);
      const run = index + 1;
      observations[row.key].push({run, caller_pid:row.callerPid, worker_pid:row.workerPid,
        dispatch_ns:row.dispatchNs, compute_ns:row.computeNs, return_ns:row.returnNs, roundtrip_ns:row.totalNs});
      if (!max || row.totalNs > max.roundtrip_ns) max = {arm:row.key, run, roundtrip_ns:row.totalNs};
    }
  }
  const summary = Object.fromEntries(arms.map(arm => [arm, summarize(observations[arm])]));
  return applyProfileLimit({schema:reportSchema, profile:structuredClone(profile), run_count:profile.runs.length,
    call_count:profile.runs.length*arms.length, max, arms:summary}, maxRoundtripUs);
}

export function restoreProfileRun(profile, runNumber, archives, position = defaultPosition) {
  analyzeProfile(profile, archives);
  requireEvidence(Number.isInteger(runNumber) && runNumber >= 1 && runNumber <= profile.runs.length,
    "Choose a measured run from this profile.");
  return reconstructed(structuredClone(profile.runs[runNumber-1]), recordedStudy(archives, profile.step_pct), archives, position);
}
