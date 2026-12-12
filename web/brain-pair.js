import {assertDistinct, checkCapturedRun, requireEvidence, sameKeys} from "./native-pair.js";

export function referencesFor(archive,step) {
  requireEvidence([75,145].includes(step),"Choose an available cardiac resistance.");
  const low=archive.cases.find(run=>run.step_pct===step && run.compliance_milli===80);
  const high=archive.cases.find(run=>run.step_pct===step && run.compliance_milli===320);
  requireEvidence(low && high && low.source_waveform_sha256===high.source_waveform_sha256 &&
    /^[a-f0-9]{64}$/.test(low.source_waveform_sha256),"The two cerebral models need one verified aortic input.");
  return {low,high};
}

export function brainPair(low,high,position) {
  return {schema:"ecg-cerebral-pair/v1",low,high,position};
}

export function checkBrainPair(pair,archive,previous) {
  requireEvidence(sameKeys(pair,{schema:"",low:0,high:0,position:0}) && pair.schema==="ecg-cerebral-pair/v1",
    "Choose an ECG Replay Lab cerebral study JSON.");
  const {low,high}=pair, refs=referencesFor(archive,low?.step_pct);
  checkCapturedRun(low,refs.low,previous?.low);
  checkCapturedRun(high,refs.high,previous?.high);
  requireEvidence(low.mode===high.mode && low.receipt.guest_elf_sha256===high.receipt.guest_elf_sha256,
    "Both arms must use the same acquisition mode and cerebral executable.");
  assertDistinct(high.receipt,low.receipt);
  if(low.mode==="live")for(const reference of archive.cases){
    assertDistinct(low.receipt,reference.receipt);
    assertDistinct(high.receipt,reference.receipt);
  }
  requireEvidence(BigInt(low.receipt.reply_ns)<=BigInt(high.receipt.send_ns),
    "The lower-compliance request must finish before the second request starts.");
  const pos=pair.position;
  requireEvidence(sameKeys(pos,{beat:0,time_ms:0,compliance_milli:0}) && Number.isInteger(pos.beat) &&
    pos.beat>=1 && pos.beat<=low.beats.length && Number.isFinite(pos.time_ms) && pos.time_ms>=0 &&
    pos.time_ms<=low.period_ms && Number.isInteger(pos.time_ms / low.receipt.cerebral_step_ms) && [80,320].includes(pos.compliance_milli),"The saved cerebral cursor is invalid.");
  return pair;
}
