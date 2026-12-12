import {requireEvidence, sameKeys} from "./native-pair.js";
import {PAINT_POLICIES} from "./paint-queue-data.js";
import {createReceiverClock} from "./receiver-clock-data.js";
import {createFrameBudget, verifyFrameBudgetTarget} from "./frame-budget-data.js";
import {heldRaceFrame, inspectReceiptRace} from "./receipt-race-data.js";
import {queueProbeIdentity} from "./queue-probe-proof.js";
import {verifyLineageProof} from "./race-lineage-proof.js";
import {pressureResidual, sampleUnits, verifyPressureStudies} from "./pressure-residual-data.js";
import {recordedStudy, checkCirculationStudy} from "./circulation-data.js";

const loads = [75,145];
const channels = ["aorta","brain"];
const nsPerMs = 1_000_000;

function heldIntervals(frames,startNs,endNs) {
  const holds = [];
  for (const [i,frame] of frames.entries()) {
    const start = Math.max(startNs,frame.finishNs);
    const end = Math.min(endNs,frames[i+1]?.finishNs ?? endNs);
    if (start < end) holds.push({startNs:start,endNs:end,slot:frame.slot,sourceMs:frame.sourceMs});
  }
  requireEvidence(holds[0]?.startNs === startNs && holds.at(-1)?.endNs === endNs,
    "The retimed display has incomplete coverage of the common trial interval.");
  return holds;
}

function worstAge(holds) {
  let peak = null;
  for (const hold of holds) {
    // The next completion owns the endpoint. The oldest observable frame is one ns earlier.
    const cursorNs = hold.endNs - 1;
    const maxNs = cursorNs - hold.sourceMs * nsPerMs;
    requireEvidence(Number.isSafeInteger(maxNs) && hold.startNs >= hold.sourceMs * nsPerMs,
      "The held sample is outside the replay time domain.");
    if (!peak || maxNs > peak.maxNs) peak = {...hold,cursorNs,maxNs};
  }
  return peak;
}

function frameSample(frames,proof,readNs,cursorNs,beat,study,stepMs) {
  const frame = heldRaceFrame(frames,cursorNs);
  const native = proof.at(readNs,cursorNs)?.held;
  requireEvidence(frame && native && frame.slot === native.slot && frame.finishNs === native.finishNs,
    "The displayed source tag differs from the native job at this cursor.");
  const index = frame.sourceMs / stepMs;
  const heart = study.heart.beats[beat-1].samples[index];
  const brain = study.high.beats[beat-1].samples[index];
  requireEvidence(heart?.time_ms === frame.sourceMs && brain?.time_ms === frame.sourceMs,
    "The source tag has no matching cardiac and cerebral sample.");
  return {slot:frame.slot,sourceMs:frame.sourceMs,ageNs:cursorNs-frame.sourceMs*nsPerMs,
    open:heart.aortic_open,aortaUnits:sampleUnits(heart.ao_mmhg),brainUnits:sampleUnits(brain.bed_mmhg),
    lineNumber:native.lineNumber,text:native.text};
}

export async function inspectPolicyTrial(input,archives) {
  requireEvidence(sameKeys(input,{schema:0,study:0,run:0,costUs:0,atNs:0,proofs:0}) &&
    input.schema === "ecg-policy-trial/v1" && sameKeys(input.study,{schema:0,clock:0,audit:0}) &&
    input.study.schema === "ecg-frame-budget-study/v1" && sameKeys(input.proofs,{fifo:0,latest:0}) &&
    ["reference","stall"].includes(input.run) && Number.isSafeInteger(input.costUs) &&
    Number.isSafeInteger(input.atNs) && input.atNs >= 0,
    "Choose a policy trial with a receiver study, both native policy receipts and an exact read time.");
  const {run,costUs,atNs} = input;
  const studies = Object.fromEntries(loads.map(load => [load,checkCirculationStudy(recordedStudy(archives,load),archives)]));
  const [clock] = await Promise.all([createReceiverClock(archives.heart,archives.refresh,input.study.clock),
    verifyPressureStudies(studies)]);
  const sweep = createFrameBudget(clock);
  const audit = await verifyFrameBudgetTarget(sweep,input.study.audit);
  const entries = await Promise.all(PAINT_POLICIES.map(async policy => {
    const race = inspectReceiptRace(sweep,{runId:run,beat:4,costUs,atNs,policy},audit);
    const proof = await verifyLineageProof(clock,input.proofs[policy],race);
    const residual = pressureResidual(clock,race,studies,proof);
    return [policy,{race,proof,residual}];
  }));
  const lanes = Object.fromEntries(entries);
  const {firstComparedNs:startNs,beatEndNs:endNs,receiverPid,observedNs,clockSha256,auditSha256,
    cardiacSha256,cerebralSha256,cellCount,unitsPerMmHg} = lanes.fifo.residual;
  const originalHash = lanes.fifo.residual.native.original.inputSha256;
  const candidateHash = lanes.fifo.residual.native.adjusted.inputSha256;
  const policies = {};
  for (const [policy,{race,residual}] of entries) {
    const {original,adjusted,stdoutSha256} = residual.native;
    requireEvidence(original.inputSha256 === originalHash && adjusted.inputSha256 === candidateHash &&
      observedNs === residual.observedNs && startNs === residual.firstComparedNs && endNs === residual.beatEndNs &&
      startNs < endNs, "The policies must share both trial inputs and the same positive comparison interval.");
    requireEvidence(channels.every(channel => residual.channels[channel].scoredCells === cellCount),
      "The pressure comparison lacks matched valve states for one or more beat and load combinations.");
    const holds = heldIntervals(race.candidate.frames,startNs,endNs);
    policies[policy] = {pressure:residual.channels,age:worstAge(holds),proofSha256:stdoutSha256,
      inputSha256:adjusted.inputSha256,observedInputSha256:original.inputSha256,
      callerPid:adjusted.callerPid,workerPid:adjusted.workerPid,holds};
  }
  const report = {schema:"ecg-policy-trial-report/v1",run,costUs,atNs,receiverPid,observedNs,clockSha256,
    auditSha256,cardiacSha256,cerebralSha256,cellCount,unitsPerMmHg,startNs,endNs,policies};
  function nativeReplay(policy) {
    requireEvidence(PAINT_POLICIES.includes(policy), "Choose a verified queue policy.");
    const {proof,race}=lanes[policy];
    const selected=clock.runs.find(entry=>entry.id===run);
    const call=proof.calls.find(call=>call.atNs===atNs);
    const trial=proof.at(atNs,0);
    const origin=BigInt(selected.originNs);
    const jobs=selected.receipts.map(receipt=>{
      const observedReadNs=Number(BigInt(receipt.receiveNs)-origin);
      return {...trial.job(receipt.slot),sourceMs:receipt.deadlineMs,observedReadNs,
        readNs:receipt.slot===race.challenger.slot?atNs:observedReadNs};
    });
    return {originNs:selected.originNs,stepMs:clock.stepMs,guestSystem:clock.guestSystem,elfSha256:queueProbeIdentity.elfSha,
      sourceSha256:queueProbeIdentity.sourceSha,proofSha256:proof.stdoutSha256,call:{...call},jobs};
  }
  return {report,studies,nativeReplay,at(cursorNs,beat,load) {
    requireEvidence(Number.isSafeInteger(cursorNs) && cursorNs >= startNs && cursorNs < endNs &&
      Number.isInteger(beat) && beat >= 1 && beat <= clock.beats.length && loads.includes(load),
      "Choose a cursor inside the common interval, a recorded beat and a 75 or 145 percent load.");
    const position = {cursorNs,beat,load};
    for (const [policy,{race,proof}] of entries) {
      const original = frameSample(race.baseline.frames,proof,observedNs,cursorNs,beat,studies[load],clock.stepMs);
      const adjusted = frameSample(race.candidate.frames,proof,atNs,cursorNs,beat,studies[load],clock.stepMs);
      position[policy] = {...adjusted,original};
    }
    return position;
  }};
}

export function policyTrialDecision(report,channel,maxDeltaUnits,maxAgeNs) {
  requireEvidence(report?.schema === "ecg-policy-trial-report/v1" && channels.includes(channel) &&
    Number.isSafeInteger(maxDeltaUnits) && maxDeltaUnits >= 0 && Number.isSafeInteger(maxAgeNs) && maxAgeNs >= 0,
    "Choose a pressure channel, a nonnegative exact pressure limit and an integer source-age limit.");
  const {run,costUs,atNs,observedNs,receiverPid,clockSha256,auditSha256,cardiacSha256,cerebralSha256,
    startNs,endNs,cellCount,unitsPerMmHg} = report;
  const policies = {};
  const eligible = [];
  for (const name of PAINT_POLICIES) {
    const p = report.policies[name];
    const result = p.pressure[channel], peak = result.peak;
    requireEvidence(peak && result.scoredCells === cellCount,"The selected channel has incomplete comparison coverage.");
    const pressurePass = peak.absUnits <= maxDeltaUnits;
    const agePass = p.age.maxNs <= maxAgeNs;
    if (pressurePass && agePass) eligible.push(name);
    policies[name] = {eligible:pressurePass && agePass,pressurePass,agePass,peakUnits:peak.absUnits,ageNs:p.age.maxNs,
      peak,age:p.age,proofSha256:p.proofSha256,observedInputSha256:p.observedInputSha256,
      inputSha256:p.inputSha256,callerPid:p.callerPid,workerPid:p.workerPid};
  }
  return {schema:"ecg-policy-trial-decision/v1",run,costUs,atNs,observedNs,receiverPid,clockSha256,auditSha256,
    cardiacSha256,cerebralSha256,startNs,endNs,cellCount,unitsPerMmHg,channel,maxDeltaUnits,maxAgeNs,eligible,policies};
}
