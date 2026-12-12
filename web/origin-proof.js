const pools = ["left_u", "right_u", "arterial_u", "brain_u"];
const shaPattern = /^[a-f0-9]{64}$/;
const presets = ["symmetric","obstructed"];
const requireValue = (pass, reason) => { if (!pass) throw Error(reason); };

async function digest(text) {
  const result = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(result), n => n.toString(16).padStart(2,"0")).join("");
}

// Check the recorded omission experiment against the original two QNX parents
// and the host's isolated-input replay before presenting a native match.
export async function checkOriginProof(proof, model, origins, modelSha) {
  requireValue(proof?.schema === "ecg-tracer-origin/v1" && ["recorded","live"].includes(proof.mode) &&
    proof.duration_ms === 20000 && proof.sample_ms === origins.sampleMs &&
    Number.isInteger(proof.source_index) && proof.source_index >= 0 && proof.source_index < origins.sourceCount &&
    ["left","right","both"].includes(proof.side) && proof.cases?.length === 2, "Invalid QNX omission experiment.");
  return checkCases(proof,model,origins,modelSha,
    preset => origins.selected(preset,proof.side,proof.source_index),
    (preset,pid) => ["ORIGIN1",preset,proof.source_index,proof.side,pid]);
}

export async function checkWindowProof(proof, model, origins, modelSha, effects) {
  requireValue(proof?.schema === "ecg-tracer-window/v1" && ["recorded","live"].includes(proof.mode) &&
    proof.duration_ms === 20000 && proof.sample_ms === origins.sampleMs && Number.isInteger(proof.start_index) &&
    Number.isInteger(proof.end_index) && proof.start_index >= 0 && proof.start_index < proof.end_index &&
    proof.end_index <= origins.sourceCount && ["left","right","both"].includes(proof.side) &&
    proof.cases?.length === 2, "Invalid QNX window experiment.");
  return checkCases(proof,model,origins,modelSha,effects,
    (preset,pid) => ["WINDOW1",preset,proof.start_index,proof.end_index,proof.side,pid]);
}

async function checkCases(proof,model,origins,modelSha,effects,header) {
  await Promise.all(presets.map(async preset => {
    const full = model.cases.get(preset);
    const item = proof.cases.find(c => c.preset === preset);
    const r = item?.receipt;
    requireValue(r && r.guest_system === full.receipt.guest_system && r.source_sha256 === modelSha &&
      shaPattern.test(modelSha) && Number.isSafeInteger(r.worker_pid) && r.worker_pid > 0 &&
      Number.isSafeInteger(r.host_elapsed_ns) && r.host_elapsed_ns > 0 &&
      r.interpreter_sha256 === full.receipt.interpreter_sha256 &&
      r.transit_stdout_sha256 === full.receipt.stdout_sha256 &&
      r.ventilation_stdout_sha256 === full.upstream_receipt.stdout_sha256 &&
      r.sample_count === origins.observationCount && item.samples?.length === r.sample_count &&
      typeof item.stdout === "string" && item.stdout.length <= 200000 && item.stdout.endsWith("\n"),
      "The omission receipt does not match its ventilation and transport recordings.");
    const lines = item.stdout.slice(0,-1).split("\n");
    const headers = [
      header(preset,r.worker_pid).join(" "), "SYSTEM " + r.guest_system,
      "SOURCE " + r.source_sha256, "VENTILATION " + r.ventilation_stdout_sha256,
      "TRANSIT " + r.transit_stdout_sha256, "INTERPRETER " + r.interpreter_sha256
    ];
    requireValue(lines.length === headers.length + r.sample_count && headers.every((h,i) => h === lines[i]) &&
      await digest(item.stdout) === r.stdout_sha256 &&
      await digest(lines.slice(headers.length).join("\n") + "\n") === r.waveform_sha256,
      "The omission transcript differs from its QNX receipt.");
    const isolated = effects(preset);
    for (const [i, sample] of item.samples.entries()) {
      const tokens = lines[headers.length+i].split(" ");
      requireValue(tokens.length === 9 && tokens[0] === String(i*proof.sample_ms) && sample.time_ms === i*proof.sample_ms &&
        pools.every((key,j) => {
          const muted = Number(tokens[j+1]), effect = Number(tokens[j+5]);
          return Number.isFinite(muted) && muted >= 0 && Number.isFinite(effect) && tokens[j+1] !== "" && tokens[j+5] !== "" &&
            sample[key] === effect && Math.abs(full.samples[i][key] - muted - effect) < 1e-10 &&
            Math.abs(isolated[i][key] - effect) <= 1.01e-8;
        }), "Omission and isolated-input replay disagree at " + i * proof.sample_ms + " ms.");
    }
  }));
  return proof;
}

export function rowBalance(origins, preset, side, observation) {
  const other = preset === "obstructed" ? "symmetric" : "obstructed";
  let positiveSum = 0, negativeSum = 0;
  let positiveMax = 0, negativeMin = 0, positiveIndex = null, negativeIndex = null;
  for (let i=0; i<origins.sourceCount; i++) {
    const gap = origins.cell(preset,side,i,observation) - origins.cell(other,side,i,observation);
    if (gap > 0) {
      positiveSum += gap;
      if (gap > positiveMax) { positiveMax = gap; positiveIndex = i; }
    } else if (gap < 0) {
      negativeSum += gap;
      if (gap < negativeMin) { negativeMin = gap; negativeIndex = i; }
    }
  }
  const net = positiveSum + negativeSum;
  return {positiveSum,negativeSum,opposingIndex:net < 0 ? positiveIndex : net > 0 ? negativeIndex : null};
}

