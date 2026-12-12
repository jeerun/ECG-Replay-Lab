import {arms} from "./circulation-data.js";
import {requireEvidence, sameKeys} from "./native-pair.js";
import {deriveTiming} from "./qnx-timing-data.js";

export const defaultBudgetUs = 250;
const durations = ["dispatch_ns", "compute_ns", "return_ns", "roundtrip_ns"];
const clockNames = ["send_ns", "receive_ns", "done_ns", "reply_ns"];
const changingReceipt = new Set([...clockNames, "caller_pid", "worker_pid", "compute_ns", "roundtrip_ns"]);

// Serializers can reorder object members when a study is saved or reopened.
function sameData(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => sameData(v, b[i]));
  return a !== null && typeof a === "object" && sameKeys(b, a) &&
    Object.keys(a).every(key => sameData(a[key], b[key]));
}

function matchingWorkload(a, b) {
  return sameKeys(a, b) && Object.keys(a).every(key => key === "receipt" || key === "mode" || sameData(a[key], b[key])) &&
    sameKeys(a.receipt, b.receipt) && Object.keys(a.receipt).every(key =>
      changingReceipt.has(key) || sameData(a.receipt[key], b.receipt[key]));
}

function snapshot(row) {
  return {caller_pid:row.callerPid, worker_pid:row.workerPid, send_ns:row.sendNs, receive_ns:row.receiveNs,
    done_ns:row.doneNs, reply_ns:row.replyNs, dispatch_ns:row.dispatchNs, compute_ns:row.computeNs,
    return_ns:row.returnNs, roundtrip_ns:row.totalNs, guest_elf_sha256:row.elfSha256,
    waveform_sha256:row.waveformSha256};
}

function reused(a, b) {
  return (a.caller_pid === b.caller_pid && a.send_ns === b.send_ns) || clockNames.every(key => a[key] === b[key]);
}

export function compareTiming(reference, candidate, budgetUs = defaultBudgetUs) {
  requireEvidence(Number.isInteger(budgetUs) && budgetUs >= 0 && budgetUs <= 1000000,
    "Enter a whole-microsecond budget from 0 to 1,000,000.");
  const first = deriveTiming(reference), second = deriveTiming(candidate);
  requireEvidence(reference.heart.step_pct === candidate.heart.step_pct,
    "Choose two studies with the same resistance setting.");
  for (const arm of arms) {
    requireEvidence(matchingWorkload(reference[arm], candidate[arm]),
      "The " + arm + " waveform, binary or native experiment settings differ.");
    requireEvidence(!arms.some(other => reused(reference[other].receipt, candidate[arm].receipt)),
      "The " + arm + " acquisition reuses a reference transaction. Choose a distinct capture.");
  }
  const budgetNs = budgetUs * 1000;
  const rows = arms.map((arm, i) => {
    const a = snapshot(first.rows[i]), b = snapshot(second.rows[i]);
    const delta = Object.fromEntries(durations.map(key => [key, b[key] - a[key]]));
    return {arm, reference:a, candidate:b, delta, verdict:delta.roundtrip_ns > budgetNs ? "OVER" : "WITHIN"};
  });
  const over = rows.filter(row => row.verdict === "OVER").length;
  return {schema:"ecg-qnx-timing-compare/v1", step_pct:reference.heart.step_pct, budget_us:budgetUs,
    reference_mode:first.mode, candidate_mode:second.mode, verdict:over ? "OVER" : "WITHIN", over_count:over, rows};
}
