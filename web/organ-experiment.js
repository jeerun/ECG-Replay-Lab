// An offline report contains only a validated transcript and a selected view.
// Its checksums catch accidental damage or verifier drift; they are not signatures.
import {sha256} from "./organ-data.js";
import {requireEvidence as check,sameKeys} from "./native-pair.js";
import {verifyBitCapture,variants,signals,compareBitRuns,bitJUnit} from "./organ-bit-data.js";
import {verifyRecovery,recoveryJUnit,recoveryTrace,scenarios} from "./organ-recovery-data.js";
import {verifyPriority,verifyPriorityPair,patternAt,patternJUnit,bandsCSV,policies,loads,validBudget,
  priorityAxis,priorityTrace,priorityJUnit,priorityCSV} from "./organ-priority-data.js";

const slot='<script id="experiment" type="application/octet-stream" data-digest=""></script>';
const failure="The embedded QNX experiment failed verification.";

async function evidence(study,view,digest){
  const {test}=view;
  if(test==="bit"){
    const {edit,signal,at}=view;
    check(sameKeys(view,{test:0,edit:0,signal:0,at:0}) && variants.includes(edit) &&
      typeof signal==="string" && Object.hasOwn(signals,signal) &&
      Number.isInteger(at) && at>=0 && at<=5000 && at%20===0,failure);
    return digest(bitJUnit(compareBitRuns(study,edit)));
  }
  if(test==="priority"){
    const {policy,load,run,budget,at,zoom,record}=view;
    check(study.record===record,failure);
    if(record==="pair"){
      check(sameKeys(view,{test:0,record:0,budget:0,focus:0,exception:0}) && validBudget(budget) &&
        ["all","edge"].includes(view.focus) && Number.isInteger(view.exception) && view.exception>=1 &&
        view.exception<=Math.max(1,patternAt(study,budget).exceptions.length),failure);
      return digest(patternJUnit(study,budget).xml+bandsCSV(study));
    }
    check(sameKeys(view,{test:0,policy:0,load:0,run:0,budget:0,at:0,zoom:0,record:0}) &&
      policies.includes(policy) && loads.includes(load) && validBudget(budget) &&
      Number.isInteger(run) && run>=1 && run<=study.runs.length &&
      ["pair","first"].includes(zoom) && Number.isSafeInteger(at) && at>=0 &&
      (at<=priorityAxis(study.runs[run-1].cases[load],budget*1000,zoom) ||
       (zoom==="pair" && at===budget*1000)),failure);
    return digest(priorityJUnit(study,load,policy,budget).xml+
      priorityTrace(study,run,budget)+priorityCSV(study,budget));
  }
  const {scenario,stage,policy,run}=view;
  check(test==="recovery" && sameKeys(view,{test:0,scenario:0,stage:0,policy:0,run:0}) &&
    scenarios.includes(scenario) && ["guard","hold"].includes(policy) &&
    Number.isInteger(run) && run>=1 && run<=study.runs.length &&
    Number.isInteger(stage) && stage>=1 && stage<=study.runs[run-1].cases[scenario].length,failure);
  return digest(recoveryJUnit(study,policy).xml+recoveryTrace(study,run));
}

export async function packageExperiment(template,study,view,digest=sha256){
  check(template.includes('data-offline-start=""') && template.split(slot).length===2,
    "Build a fresh offline lab with tools/build_organ_offline.py.");
  const result=await evidence(study,view,digest);
  const payload=btoa(JSON.stringify({text:study.text,bundled:study.bundled,view,result}));
  const hash=await digest(payload);
  return template.replace(slot,`<script id="experiment" type="application/octet-stream" data-digest="${hash}">${payload}</script>`);
}

export async function unpackExperiment(data,payload,expected,digest=sha256){
  check(payload && payload.length<512*1024 && await digest(payload)===expected,failure);
  const input=JSON.parse(atob(payload));
  check(sameKeys(input,{text:0,bundled:0,view:0,result:0}) && typeof input.bundled==="boolean" &&
    ["bit","recovery","priority"].includes(input.view?.test),failure);
  const {text,bundled,view,result}=input;
  let study;
  if(view.test==="bit")study=await verifyBitCapture(text,data.ventilation.obstructed.receipt,bundled,digest);
  else if(view.test==="recovery")study=await verifyRecovery(text,data.pulse.heart,bundled,digest);
  else if(view.record==="pair")study=await verifyPriorityPair(text,data.pulse.heart,bundled,digest);
  else study=await verifyPriority(text,data.pulse.heart,bundled,digest,view.record);
  check(await evidence(study,view,digest)===result,failure);
  return {study,view};
}
