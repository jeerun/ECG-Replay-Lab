import {checkCapturedRun, requireEvidence} from "./native-pair.js";
import {nativeWaveformDigest} from "./refresh-data.js";

// SHA-256 of the guest ELF and LOADSTEP1 waveform bytes in the original target transcripts.
const cardiacElf = "7399de78b453b11cf88d861e30ad72e3ada0acd33880e1e1f1b1a5bcd95aca90";
const waveforms = new Map([
  [75, "3ff42c24dd8e9b32ad2d80861b1d16f19903932e0a7e3986c5e60d86ef55a1d0"],
  [145, "3b92e7a973b7cff7d55ebe602c95eafd7696ed0493d5cb6d7c1e217b14a9d6d1"],
]);
const sampleMs = 4;

function sampleLandmarks(samples) {
  let peakOutflow = 0, peakFilling = 0;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].aortic_ml_s > samples[peakOutflow].aortic_ml_s) peakOutflow = i;
    if (samples[i].mitral_ml_s > samples[peakFilling].mitral_ml_s) peakFilling = i;
  }
  return Object.freeze({aorticOpen:samples.findIndex(s => s.aortic_open), peakOutflow, peakFilling});
}

export async function inspectEchoRun(run, archive, previousLive = null) {
  requireEvidence(archive?.schema === "ecg-loadstep-archive/v1" && archive.guest_system === "QNX 8.0.0 x86pc" &&
    archive.guest_elf_sha256 === cardiacElf && Array.isArray(archive.cases) && waveforms.has(run?.step_pct),
    "Choose a QNX cardiac recording at 75% or 145% resistance.");
  const load = run.step_pct;
  const reference = archive.cases.find(c => c.step_pct === load);
  requireEvidence(reference?.schema === "ecg-loadstep/v1" && reference.mode === "recorded" &&
    reference.period_ms === 840 && reference.beats?.length === 13 &&
    reference.receipt?.guest_elf_sha256 === cardiacElf && reference.receipt.ipc_messages === 1 &&
    reference.receipt.sample_count === 2743 && reference.receipt.waveform_sha256 === waveforms.get(load),
    "The source recording does not match the QNX cardiac solver.");
  checkCapturedRun(run, reference, previousLive);
  // JSON.stringify turns a native -0.0000000 summary value into 0. Rebuild the
  // wire bytes from the matching reference, which retains the original sign.
  requireEvidence(await nativeWaveformDigest(reference) === waveforms.get(load),
    "The cardiac waveform differs from the QNX transcript.");
  const peaks = run.beats.map(beat => sampleLandmarks(beat.samples));
  function beatIndex(beat) {
    requireEvidence(Number.isInteger(beat) && beat >= 1 && beat <= run.beats.length,
      "Select a recorded beat between 1 and 13.");
    return beat - 1;
  }
  function at(beat, index) {
    const samples = run.beats[beatIndex(beat)].samples;
    requireEvidence(Number.isInteger(index) && index >= 0 && index < samples.length, "Select a native sample from the beat.");
    return samples[index];
  }
  return {run, receipt:run.receipt, load, beats:run.beats, sampleMs, periodMs:run.period_ms,
    at, landmarks:beat => peaks[beatIndex(beat)]};
}
