const presetNames = ["symmetric", "obstructed"];
const fields = ["time_ms", "left_u", "right_u", "arterial_u", "brain_u", "exhaled_u", "drained_u", "input_u"];
const lungFields = ["time_ms", "airway_cmh2o", "left_ml", "right_ml", "left_ml_s", "right_ml_s"];
const regions = ["left", "right", "arterial", "brain"];
const hex = /^[0-9a-f]{64}$/;
const fail = reason => { throw Error(reason); };

async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, "0")).join("");
}
function indexOfCases(archive, schema) {
  if (archive?.schema !== schema || archive.cases?.length !== 2) fail("Expected both recorded airway protocols.");
  const pairs = new Map(archive.cases.map(run => [run.preset, run]));
  if (!presetNames.every(p => pairs.get(p)?.mode === "recorded")) fail("Missing recorded QNX protocol.");
  return pairs;
}
function receiptOK(r, reference, count) {
  return r && reference && r.guest_system === "QNX 8.0.0 x86pc" && r.sample_count === count &&
    Number.isSafeInteger(r.worker_pid) && r.worker_pid > 0 && r.worker_pid < 2147483648 &&
    Number.isSafeInteger(r.host_elapsed_ns) && r.host_elapsed_ns > 0 && hex.test(r.stdout_sha256) &&
    ["source_sha256","interpreter_sha256","waveform_sha256"].every(k => hex.test(r[k]) && r[k] === reference[k]);
}
async function transcript(text, r, header, samples, names) {
  if (typeof text !== "string" || text.length > 180000 || !text.endsWith("\n") ||
      !Array.isArray(samples) || samples.length !== r.sample_count) fail("Incomplete QNX transcript.");
  const lines = text.slice(0,-1).split("\n");
  if (lines.length !== header.length + samples.length || !header.every((v,i) => lines[i] === v))
    fail("QNX process identity or waveform binding differs from the receipt.");
  if (await sha256(text) !== r.stdout_sha256 || await sha256(lines.slice(header.length).join("\n") + "\n") !== r.waveform_sha256)
    fail("The QNX transcript hash differs from its receipt.");
  for (let i = 0; i < samples.length; i++) {
    const row = lines[header.length + i].split(" ");
    if (row.length !== names.length || samples[i].time_ms !== i * 20 ||
        !names.every((name,j) => row[j] !== "" && Number.isFinite(samples[i][name]) && Number(row[j]) === samples[i][name]))
      fail("A displayed sample differs from its original QNX row.");
  }
}
export function massResidual(s) {
  return s.input_u - s.left_u - s.right_u - s.arterial_u - s.brain_u - s.exhaled_u - s.drained_u;
}
async function inspectRun(run, reference, ventilation) {
  const r = run?.receipt, upstream = run?.upstream_receipt;
  if (run?.schema !== "ecg-transit/v1" || run.backend !== "qnx" || !["recorded","live"].includes(run.mode) ||
      !reference || !ventilation || run.preset !== reference.preset || run.duration_ms !== 20000 ||
      run.sample_ms !== 20 || run.pulse_ms !== 1800 || !receiptOK(r, reference.receipt, 1001) ||
      !receiptOK(upstream, ventilation.receipt, 251) || r.input_sha256 !== upstream.waveform_sha256 ||
      upstream.worker_pid === r.worker_pid || !run.settings ||
      !Object.entries(reference.settings).every(([k,v]) => run.settings[k] === v))
    fail("The transit recording does not match its QNX protocol and upstream breath.");
  if (run.mode === "recorded" && r.stdout_sha256 !== reference.receipt.stdout_sha256)
    fail("Recorded process receipt differs from the archive.");
  await Promise.all([
    transcript(run.upstream_stdout, upstream, [
      "VENTILATION1 " + run.preset + " " + upstream.worker_pid, "SYSTEM " + upstream.guest_system,
      "SOURCE " + upstream.source_sha256, "INTERPRETER " + upstream.interpreter_sha256
    ], ventilation.samples, lungFields),
    transcript(run.stdout, r, [
      "TRANSIT1 " + run.preset + " " + r.worker_pid, "SYSTEM " + r.guest_system,
      "SOURCE " + r.source_sha256, "INPUT " + [r.input_sha256,upstream.stdout_sha256,upstream.worker_pid].join(" "),
      "INTERPRETER " + r.interpreter_sha256
    ], run.samples, fields)
  ]);
  if (!run.samples.every(s => fields.every(k => s[k] >= 0) && Math.abs(massResidual(s)) <= 5e-8))
    fail("The tracer inventory does not balance.");
  return run;
}
export function peakIndex(rows, value) {
  let best = 0;
  for (let i = 1; i < rows.length; i++) if (value(rows[i],i) > value(rows[best],best)) best = i;
  return best;
}
export function transitLandmarks(run, other) {
  return {
    pulseEnd:run.pulse_ms / run.sample_ms,
    arterialPeak:peakIndex(run.samples, s => s.arterial_u),
    brainPeak:peakIndex(run.samples, s => s.brain_u),
    maxGap:peakIndex(run.samples, (s,i) => Math.abs(s.brain_u - other.samples[i].brain_u))
  };
}
export async function prepareTransit(archive, breaths) {
  const cases = indexOfCases(archive, "ecg-transit-archive/v1");
  const lungs = indexOfCases(breaths, "ecg-ventilation-archive/v1");
  await Promise.all(presetNames.map(async key => {
    const run = cases.get(key), breath = lungs.get(key);
    if (run.receipt.source_sha256 !== archive.source_sha256 || breath.receipt.source_sha256 !== breaths.source_sha256)
      fail("A model fingerprint differs from the source archive.");
    await inspectRun(run, run, breath);
  }));
  // Shared per-pool display scales preserve the difference between the two protocols.
  const scales = {};
  for (const region of regions) {
    scales[region] = Math.max(...presetNames.flatMap(key => cases.get(key).samples.map(row => row[region + "_u"])));
    if (!(scales[region] > 0)) fail("Empty tracer compartment.");
  }
  return {
    cases, lungs,
    inspectLive: async candidate => {
      const ref = cases.get(candidate?.preset);
      if (candidate?.mode !== "live" || !ref || ref.receipt.stdout_sha256 === candidate.receipt?.stdout_sha256 ||
          candidate.upstream_receipt?.stdout_sha256 === lungs.get(candidate.preset).receipt.stdout_sha256)
        fail("Expected two fresh QNX process receipts.");
      return inspectRun(candidate, ref, lungs.get(candidate.preset));
    },
    normalizeFor: key => {
      const breath = lungs.get(key);
      return row => {
        const phase = row.time_ms % breath.period_ms;
        const sample = breath.samples[phase / breath.sample_ms];
        const result = {leftMl:sample.left_ml, rightMl:sample.right_ml};
        for (const region of regions) result[region] = row[region + "_u"] / scales[region];
        return result;
      };
    }
  };
}
