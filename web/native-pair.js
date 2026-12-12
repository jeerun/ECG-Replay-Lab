const clocks = ["send_ns", "receive_ns", "done_ns", "reply_ns"];
const variableReceiptFields = new Set([...clocks, "caller_pid", "worker_pid", "compute_ns", "roundtrip_ns"]);

export function requireEvidence(condition, message) {
  if (!condition) throw new Error(message);
}

export function sameKeys(actual, expected) {
  return actual !== null && typeof actual === "object" && !Array.isArray(actual) &&
    Object.keys(actual).length === Object.keys(expected).length &&
    Object.keys(expected).every(key => Object.hasOwn(actual,key));
}

// Only descend through the known reference shape. Key ordering can change when
// someone saves a session using a different JSON serializer.
export function matchesValue(actual, expected) {
  if (actual === expected) return true;
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && actual.length === expected.length &&
      expected.every((item,i) => matchesValue(actual[i],item));
  }
  if (expected !== null && typeof expected === "object") {
    return sameKeys(actual,expected) && Object.keys(expected).every(key => matchesValue(actual[key],expected[key]));
  }
  return false;
}

export function assertDistinct(current, previous) {
  const sameIdentity = current.caller_pid===previous.caller_pid && current.worker_pid===previous.worker_pid &&
    current.send_ns===previous.send_ns;
  requireEvidence(!sameIdentity && !clocks.every(key => current[key]===previous[key]),
    "An earlier guest transaction was returned for this acquisition.");
}

export function checkCapturedRun(run, reference, previousLive) {
  requireEvidence(reference && sameKeys(run,reference) && run.backend==="qnx" &&
    (run.mode==="recorded" || run.mode==="live") && run.step_pct===reference.step_pct,
    "The QNX experiment has the wrong setting or record format.");
  const sameRun = Object.keys(reference).every(key => key==="receipt" || key==="mode" || matchesValue(run[key],reference[key]));
  requireEvidence(sameRun, "Native samples or model parameters differ from the reference.");
  const r=run.receipt, ref=reference.receipt;
  requireEvidence(sameKeys(r,ref) && Object.keys(ref).every(key =>
    variableReceiptFields.has(key) || matchesValue(r[key],ref[key])), "The native binary or waveform receipt differs.");
  requireEvidence([r.caller_pid,r.worker_pid].every(pid => Number.isSafeInteger(pid) && pid>0) &&
    r.caller_pid!==r.worker_pid, "The QNX caller and worker must have separate process IDs.");
  requireEvidence(clocks.every(key => typeof r[key]==="string" && /^[1-9][0-9]{0,19}$/.test(r[key])),
    "The QNX timing receipt contains an invalid clock.");
  const [sent,received,done,replied] = clocks.map(key => BigInt(r[key]));
  requireEvidence(sent<=received && received<=done && done<=replied &&
    Number.isSafeInteger(r.compute_ns) && BigInt(r.compute_ns)===done-received &&
    Number.isSafeInteger(r.roundtrip_ns) && BigInt(r.roundtrip_ns)===replied-sent,
    "The QNX timestamps and elapsed intervals disagree.");
  if (run.mode==="recorded") {
    requireEvidence(matchesValue(r,ref),"Recorded process IDs or timestamps differ from the bundled case.");
  } else {
    assertDistinct(r,ref);
    if (previousLive) assertDistinct(r,previousLive.receipt);
  }
}

