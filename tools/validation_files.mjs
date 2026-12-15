// Recheck a complete fix receipt in a local script or a constrained CI
// workspace. All additional paths must come from the caller.
import {lstat,readFile} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {bounded,digest} from "./watchdog_io.mjs";
import {deliveryFile,deliveryProof,maxFile} from "../web/delivery-data.js";
import {ReviewInputError,checkReviewInput} from "../web/delivery-review.js";
import {readReceiverIPC,maxIPCBytes,ipcEvidence} from "../web/delivery-ipc.js";
import {readValidation,maxValidationBytes,maxHeaderBytes,checkFixHeader} from "../web/delivery-validation.js";

export const exampleBytes=name=>bounded(fileURLToPath(new URL("../evidence/"+name,import.meta.url)),65536);
export const loadProof=async()=>deliveryProof(await exampleBytes(deliveryFile),digest);

export async function validationFiles({file,example,capture,original,candidate,requirement,trace,repeatTrace},locate=async name=>name){
  if(!!file===!!example)throw new ReviewInputError("Supply a single fix validation result.");
  if(requirement&&!["qnx","host-qnx"].includes(requirement))throw new ReviewInputError("Use qnx or host-qnx.");
  if(repeatTrace&&!trace)throw new ReviewInputError("Supply a first QNX trace before a repeat.");
  const proof=!example||trace?await loadProof():null;
  const result=example??await readValidation(await bounded(await locate(file),maxValidationBytes),proof,digest);
  if(requirement&&!result.platform)throw new ReviewInputError("Missing QNX results. Repeat with --qnx-ssh.");
  if(capture){
    await checkReviewInput(result.full.before,await bounded(await locate(capture),maxFile),digest);
    result.captureMatched=true;
  }
  result.matched={};
  for(const [role,name] of Object.entries({original,candidate})){
    if(!name)continue;
    const path=await locate(name),stat=await lstat(path);
    if(!stat.isFile()||!stat.size||stat.size>maxHeaderBytes)throw new ReviewInputError("Choose a header up to 1 MiB.");
    const bytes=await readFile(path);
    try{result.matched[role]=await checkFixHeader(result,role,bytes);}
    catch{throw new ReviewInputError("The "+role+" header differs from the tested source. Rerun the tests.");}
  }
  if(trace){
    const traces=[];
    for(const path of [trace,repeatTrace].filter(Boolean)){
      const raw=await bounded(await locate(path),maxIPCBytes);
      try{traces.push(await readReceiverIPC(raw,proof,digest));}
      catch{throw new ReviewInputError("Choose an unedited QNX trace from trace_receiver.py.");}
    }
    try{result.ipc=ipcEvidence(traces,result);}
    catch(e){throw new ReviewInputError(e.message);}
  }
  return result;
}
