// The native runner saves ordinary frames.json. The receipt stores the
// three letters per screen once, in the order already bound by the capture.
import {requireEvidence as check,sameKeys} from "./native-pair.js";
import {sha256} from "./organ-data.js";
import {policies,rules,reportFor,observations} from "./organ-order.js";
import {orderCTest} from "./organ-order-c.js";

export const referenceFile="qnx-renderers.json";
const pinned="3ffc66570c7fc93298cb820a757d1c90fea43aa4652d4c1e663c00425fa11c6b";
const error="Could not verify the recorded QNX C renderer.";
const fields={capture_sha256:0,policy:0,source_sha256:0,cross_built_elf_sha256:0,
  guest_elf_sha256:0,exit:0,stdout:0,frames_sha256:0,screens:0};

function output(report){
  const lines=[],seen=new Set();
  for(const [i,r] of report.results.entries()){
    for(const key of Object.keys(rules)){
      if(!r.flags[key]||seen.has(key))continue;
      seen.add(key);
      lines.push("First "+key+" failure: order "+(i+1)+" step "+r.flags[key]);
    }
  }
  const totals=Object.keys(rules).map(k=>report.counts[k]+" "+k);
  lines.push(report.passed+"/720 pass | "+totals.join(" | "));
  return lines.join("\n")+"\n";
}

export async function readReferences(studies,text,digest=sha256,expected=pinned){
  const raw=text.replace(/\r\n/g,"\n");
  check(raw.length<=262144 && (expected===null||await digest(raw)===expected),error);
  const doc=JSON.parse(raw);
  check(sameKeys(doc,{schema:0,system:0,runs:0}) && doc.schema==="ecg-qnx-renderers/v1" &&
    doc.system==="QNX 8.0.0 x86pc" && studies.length===2 && studies[0].hash!==studies[1].hash &&
    Array.isArray(doc.runs) && doc.runs.length===2*policies.length,error);
  const references=[{},{}];
  for(const [i,row] of doc.runs.entries()){
    const n=Math.floor(i/policies.length),study=studies[n],key=policies[i%policies.length];
    check(sameKeys(row,fields) && row.capture_sha256===study.hash && row.policy===key &&
      typeof row.guest_elf_sha256==="string" && /^[0-9a-f]{64}$/.test(row.guest_elf_sha256) &&
      row.cross_built_elf_sha256===row.guest_elf_sha256 &&
      typeof row.screens==="string" && /^[AB]{12960}$/.test(row.screens) &&
      row.source_sha256===await digest(orderCTest(study,key)),error);
    const frames=Array.from({length:720},(_,j)=>row.screens.slice(18*j,18*j+18).match(/.../g));
    const report=reportFor(study,"observed",frames);
    check(row.frames_sha256===await digest(observations(study,report)) &&
      row.exit===(report.passed===720?0:1) && row.stdout===output(report) &&
      report.results.every((r,j)=>r.frames.join("")===study.trials[j].screens[key].join("")),error);
    references[n][key]={row,report};
  }
  return references;
}

export function compareScreens(current,reference){
  check(current.hash===reference.hash,"Choose screens from the same capture.");
  let orders=0,changed=0,first=null;
  for(const [i,result] of current.results.entries()){
    let different=false;
    const other=reference.results[i];
    for(const [j,visible] of result.frames.entries()){
      if(visible===other.frames[j])continue;
      first??={trial:i+1,step:j+1,visible,reference:other.frames[j]};
      changed++;
      different=true;
    }
    if(different)orders++;
  }
  return {orders,changed,first};
}
