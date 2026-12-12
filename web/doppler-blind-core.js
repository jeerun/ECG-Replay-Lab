const presets = [[0, 8000], [60, 8000], [0, 2000], [45, 4000]];
const summaryFields = ["source_sv_ml", "flow_sv_ml", "true_vti_cm", "projected_vti_cm", "measured_vti_cm",
  "apparent_sv_ml", "peak_true_cm_s", "peak_projected_cm_s", "peak_measured_cm_s", "nyquist_cm_s"];
const frameFields = ["flow_ml_s", "true_cm_s", "projected_cm_s", "measured_cm_s", "shift_hz", "measured_hz"];
const digest = /^[0-9a-f]{64}$/;
const clockFields = ["send_ns", "receive_ns", "done_ns", "reply_ns"];
const integerIn = (value, minimum, maximum) => Number.isSafeInteger(value) && value >= minimum && value <= maximum;

function requireEvidence(condition, message) {
  if (!condition) throw new Error(message);
}

function atSettings(records, angle, rate) {
  const matches = records.filter(c => c?.angle_deg === angle && c.prf_hz === rate);
  requireEvidence(matches.length === 1, "The comparison requires one recording for each reference setting.");
  return matches[0];
}

function validateExecution(receipt, expectedElf) {
  requireEvidence(digest.test(expectedElf) && receipt?.guest_elf_sha256 === expectedElf && receipt.ipc_messages === 1 &&
    integerIn(receipt.worker_pid, 1, 2147483647) && integerIn(receipt.caller_pid, 1, 2147483647) &&
    receipt.caller_pid !== receipt.worker_pid && digest.test(receipt.iq_sha256) && digest.test(receipt.waveform_sha256),
    "Invalid native execution record.");
  const timestamps = clockFields.map(key => receipt[key]);
  requireEvidence(timestamps.every(s => typeof s === "string" && /^[1-9]\d{0,19}$/.test(s)), "Invalid guest timestamps.");
  const [sent, received, done, replied] = timestamps.map(BigInt);
  requireEvidence(sent <= received && received < done && done <= replied && replied < 2n ** 64n &&
    Number.isSafeInteger(receipt.compute_ns) && Number.isSafeInteger(receipt.roundtrip_ns) &&
    BigInt(receipt.compute_ns) === done - received && BigInt(receipt.roundtrip_ns) === replied - sent,
    "The guest timing record is inconsistent.");
}

function validateAcquisition(c, expectedElf) {
  requireEvidence(c?.schema === "ecg-doppler/v1" && c.backend === "qnx" && ["live", "recorded"].includes(c.mode) &&
    digest.test(c.source_waveform_sha256) && c.period_ms === 840 && c.frame_ms === 4 &&
    c.diameter_cm === 2 && c.frequency_hz === 2000000 && c.sound_speed_m_s === 1540 &&
    c.iq_format === "s16le-iq" && c.iq_count === c.period_ms * c.prf_hz / 1000 + 1 &&
    typeof c.iq_b64 === "string" && c.iq_b64.length === 4 * Math.ceil(c.iq_count * 4 / 3),
    "Incomplete native Doppler acquisition.");
  validateExecution(c.receipt, expectedElf);
  const s = c.summary;
  const perFrame = c.prf_hz * c.frame_ms / 1000;
  requireEvidence(s && summaryFields.every(k => Number.isFinite(s[k])) && s.nyquist_cm_s > 0 &&
    integerIn(s.aliased_pulses, 0, c.iq_count - 1) && Array.isArray(c.frames) &&
    c.frames.length === c.period_ms / c.frame_ms && c.frames.every((row, i) => row &&
      row.time_ms === (i + 0.5) * c.frame_ms && frameFields.every(k => Number.isFinite(row[k])) &&
      integerIn(row.aliased_pulses, 0, perFrame)) &&
    c.frames.reduce((n, row) => n + row.aliased_pulses, 0) === s.aliased_pulses &&
    integerIn(c.ejection_open_ms * 4, 0, c.period_ms * 4) &&
    integerIn(c.ejection_close_ms * 4, c.ejection_open_ms * 4 + 1, c.period_ms * 4),
    "Invalid native measurements or frame grid.");
}

function requireDistinct(capture, prior) {
  // PIDs can recur after reboot. Compare the guest request tuple and its four clock readings.
  const current = capture.receipt;
  for (const other of prior) {
    const previous = other.receipt;
    const sameRequest = current.caller_pid === previous.caller_pid && current.worker_pid === previous.worker_pid &&
      current.send_ns === previous.send_ns;
    const sameClocks = clockFields.every(key => current[key] === previous[key]);
    requireEvidence(!sameRequest && !sameClocks, "This comparison needs independent guest executions.");
  }
}

function requireReproduction(capture, reference) {
  requireEvidence(capture.iq_b64 === reference.iq_b64 &&
    capture.receipt.iq_sha256 === reference.receipt.iq_sha256 &&
    capture.receipt.waveform_sha256 === reference.receipt.waveform_sha256,
    "The repeat did not reproduce the reference waveform.");
}

function studyCaptures(archive, control) {
  requireEvidence(archive?.schema === "ecg-doppler-archive/v1" && digest.test(archive.guest_elf_sha256) &&
    archive.guest_executable === "/tmp/ecg-doppler-" + archive.guest_elf_sha256.slice(0, 16) &&
    Array.isArray(archive.cases) && Array.isArray(archive.host_comparisons),
    "The reference archive is unavailable.");
  requireEvidence(control?.angle_deg === 0 && control.prf_hz === 8000, "The repeat must use the aligned reference settings.");
  const originals = presets.map(([angle, rate]) => {
    const c = atSettings(archive.cases, angle, rate);
    validateAcquisition(c, archive.guest_elf_sha256);
    const host = atSettings(archive.host_comparisons, angle, rate);
    requireEvidence(c.mode === "recorded" && host.iq_count === c.iq_count &&
      host.iq_sha256 === c.receipt.iq_sha256 && host.waveform_sha256 === c.receipt.waveform_sha256,
      "The archive differs from its native reference comparison.");
    return c;
  });
  validateAcquisition(control, archive.guest_elf_sha256);
  const [baseline] = originals;
  const captures = [...originals, control];
  const sourceFields = ["source_waveform_sha256", "ejection_open_ms", "ejection_close_ms"];
  for (const c of captures.slice(1)) {
    requireEvidence(sourceFields.every(k => c[k] === baseline[k]) && c.summary.source_sv_ml === baseline.summary.source_sv_ml &&
      c.frames.every((row, i) => row.flow_ml_s === baseline.frames[i].flow_ml_s && row.true_cm_s === baseline.frames[i].true_cm_s),
      "The acquisitions do not share a modeled source beat.");
  }
  requireDistinct(control, archive.cases);
  requireReproduction(control, baseline);
  return captures;
}

// Byte layout of the native payload digest in doppler_target.payload_digest.
// The four guest clock readings identify the execution and are kept outside the waveform digest.
function payloadBytes(c, iq) {
  const tag = new TextEncoder().encode("ecg-doppler-payload/v1\0");
  const frameSize = frameFields.length * 8 + 4;
  const bytes = new Uint8Array(tag.length + 5 * 4 + summaryFields.length * 8 + frameSize * c.frames.length + iq.length);
  bytes.set(tag);
  const view = new DataView(bytes.buffer);
  let offset = tag.length;
  function uint32(value) {
    view.setUint32(offset, value, true);
    offset += 4;
  }
  function fixedPoint(value) {
    const fixed = Math.round(value * 1e8);
    requireEvidence(Number.isSafeInteger(fixed), "Invalid native fixed-point measurement.");
    view.setBigInt64(offset, BigInt(fixed), true);
    offset += 8;
  }
  for (const value of [c.angle_deg, c.prf_hz, c.ejection_open_ms * 4, c.ejection_close_ms * 4, c.summary.aliased_pulses]) uint32(value);
  for (const key of summaryFields) fixedPoint(c.summary[key]);
  for (const row of c.frames) {
    for (const key of frameFields) fixedPoint(row[key]);
    uint32(row.aliased_pulses);
  }
  bytes.set(iq, offset);
  return bytes;
}

async function sha256(bytes) {
  const result = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(result), x => x.toString(16).padStart(2, "0")).join("");
}

async function verifyDigests(c) {
  const iq = Uint8Array.from(atob(c.iq_b64), ch => ch.charCodeAt(0));
  requireEvidence(iq.length === c.iq_count * 4, "The raw sample count differs from the acquisition record.");
  const [iqHash, waveformHash] = await Promise.all([sha256(iq), sha256(payloadBytes(c, iq))]);
  requireEvidence(iqHash === c.receipt.iq_sha256 && waveformHash === c.receipt.waveform_sha256,
    "The acquisition bytes differ from their recorded fingerprints.");
}

export async function verifyIqDigests(archive, control) {
  await Promise.all(studyCaptures(archive, control).map(verifyDigests));
}

export async function verifyReacquisition(capture, reference, prior) {
  validateAcquisition(capture, reference.receipt.guest_elf_sha256);
  requireEvidence(capture.mode === "live", "Expected a fresh QNX acquisition.");
  requireEvidence(capture.angle_deg === reference.angle_deg && capture.prf_hz === reference.prf_hz,
    "Acquired settings differ from the reference.");
  requireEvidence(capture.source_waveform_sha256 === reference.source_waveform_sha256,
    "The acquisitions do not share a modeled source beat.");
  await verifyDigests(capture);
  requireReproduction(capture, reference);
  requireDistinct(capture, [reference, ...prior]);
  return capture;
}

function change(a, b) {
  if (a.angle_deg !== b.angle_deg) return a.prf_hz === b.prf_hz ? "angle" : "both";
  return a.prf_hz === b.prf_hz ? "repeat" : "rate";
}

export function buildDeck(archive, control, random = Math.random) {
  const [reference, ...others] = studyCaptures(archive, control);
  const deck = others.map(candidate => {
    const [a, b] = random() < 0.5 ? [reference, candidate] : [candidate, reference];
    return {a, b, kind:change(a, b)};
  });
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}
