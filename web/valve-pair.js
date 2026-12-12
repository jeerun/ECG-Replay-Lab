import {assertDistinct, checkCapturedRun, requireEvidence, sameKeys} from "./native-pair.js";

export {checkCapturedRun as checkValveRun};
const schema = "ecg-valve-pair/v1";

export function requirePairPosition(position, run) {
  requireEvidence(sameKeys(position,{beat:0,time_ms:0}) && Number.isInteger(position.beat) &&
    position.beat>=1 && position.beat<=run.beats.length && Number.isFinite(position.time_ms) &&
    position.time_ms>=0 && position.time_ms<=run.period_ms && Number.isInteger(position.time_ms*4),
    "The saved cursor must identify a beat and a 0.25 ms model instant.");
  return position;
}

export function checkValvePair(pair, references) {
  requireEvidence(sameKeys(pair,{schema:"",low:null,high:null,position:null}) && pair.schema===schema,
    "Choose an ECG Replay Lab valve comparison JSON.");
  checkCapturedRun(pair.low,references.low);
  checkCapturedRun(pair.high,references.high);
  const a=pair.low.receipt, b=pair.high.receipt;
  requireEvidence(pair.low.mode===pair.high.mode && a.guest_elf_sha256===b.guest_elf_sha256,
    "Both arms must come from the same acquisition mode and QNX executable.");
  assertDistinct(b,a);
  requireEvidence(BigInt(a.reply_ns)<=BigInt(b.send_ns),"The 145% request must follow the 75% reply on the guest clock.");
  requirePairPosition(pair.position,pair.low);
  return pair;
}

export function valvePair(low,high,position) {
  return {schema,low,high,position};
}
