import {requireEvidence as check,sameKeys,matchesValue} from "./native-pair.js";
import {sha256} from "./organ-data.js";
import {rolloverRules,guardTable,rollover,counterDump} from "./organ-order-wrap.js";
import {counterSource,counterSummary,counterCase,counterPair} from "./organ-order-wrap-c.js";

export const rolloverFile="qnx-rollover.json";
const pinned="a2e0e28f1d98a54e78ec0a7501865f7d21616987ddee319ec6f1d49252c868b1";
const error="Could not verify the recorded QNX counter sweep.";
const fields={capture_sha256:0,rule:0,source_sha256:0,executable_sha256:0,dump_sha256:0,summary:0,
  exit:0,example:0,probe:0,screens:0,starts:0};

// The guest emits all 65,536 decisions and every six-reply screen mask.
// Recreate those bytes from the expression and independently validated
// capture. Also check each compact native row against the replay itself.
export async function readRolloverProof(studies,raw,digest=sha256){
  check(typeof raw==="string"&&raw.length<32768,error);
  const text=raw.replaceAll("\r\n","\n");
  check(await digest(text)===pinned,error);
  const doc=JSON.parse(text),keys=Object.keys(rolloverRules);
  check(sameKeys(doc,{schema:0,system:0,records:0})&&doc.schema==="ecg-counter-receipt/v1"&&
    doc.system==="QNX 8.0.0 x86pc"&&studies.length===2&&studies.every((s,i)=>s.capture===i)&&
    Array.isArray(doc.records)&&doc.records.length===2*keys.length,error);
  const proofs=[{},{}],executables=new Set();
  const guards=keys.map(k=>guardTable(rolloverRules[k]));
  await Promise.all(doc.records.map(async (row,i)=>{
    const study=studies[i%2],guard=guards[i>>1];
    check(sameKeys(row,fields)&&row.rule===guard.rule&&row.capture_sha256===study.hash&&
      typeof row.executable_sha256==="string"&&/^[a-f0-9]{64}$/.test(row.executable_sha256)&&
      !executables.has(row.executable_sha256),error);
    executables.add(row.executable_sha256);
    const result=rollover(study,guard),screens=[...new Set(result.starts.map(m=>m.trace))];
    const map=result.starts.map(m=>screens.indexOf(m.trace)).join("");
    check(matchesValue(row.screens,screens)&&row.starts===map&&row.exit===+!result.passed&&
      row.summary===counterSummary(result)&&row.example===counterCase(result,255,36)&&
      row.probe===counterPair(result,0,128),error);
    const [source,dump]=await Promise.all([digest(counterSource(study,guard.expression)),digest(counterDump(result))]);
    check(source===row.source_sha256&&dump===row.dump_sha256,error);
    proofs[i%2][row.rule]={row,result};
  }));
  return {proofs,text,system:doc.system};
}
