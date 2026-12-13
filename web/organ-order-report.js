import {requireEvidence as check,sameKeys} from "./native-pair.js";
import {sha256} from "./organ-data.js";
import {policies,panelNames,rules,holdOnePaint,observations,readObservations,readOrder,reportFor} from "./organ-order.js";
import {caseSource} from "./organ-order-case.js";
import {orderJUnit} from "./organ-order-tools.js";
import {buildDelta,revisionPatch,shiftedPaint} from "./organ-order-patch.js";

import {selectedCounter,counterReport} from "./organ-order-wrap-tools.js";

export const orderTabs=["replay","map","timing","host","diff","patch","wrap"];
const slot='<script id="order-report" type="application/octet-stream" data-digest=""></script>';
const error="The embedded reply order report failed verification.";

function validView(study,v,custom,pair){
  if(pair){
    check(["before","after"].includes(pair.side)&&study.capture>=0&&
      pair[pair.side]===custom&&(!v?.scenario||v.scenario==="shift")&&
      [pair.before,pair.after].every(r=>r?.policy==="observed"&&r.hash===study.hash),error);
  }
  if(v?.scenario==="shift"){
    const expected=shiftedPaint(study);
    check(pair&&["before","after"].every(side=>
      observations(study,pair[side])===observations(study,expected[side])),error);
  }
  if(v?.tab==="patch"){
    check(study.capture>=0 && v.step>0 && (v.against??"versioned")==="versioned" &&
      (pair?v.policy==="observed":!custom&&["batch","versioned"].includes(v.policy)),error);
  }
  const driver=Object.hasOwn(v??{},"driver"),against=Object.hasOwn(v??{},"against");
  const scenario=Object.hasOwn(v??{},"scenario"),organ=Object.hasOwn(v??{},"organ");
  const optional={};
  if(v?.tab==="wrap"){
    check(study.capture>=0&&!custom&&!pair&&!scenario&&v.step>0&&v.policy==="versioned"&&
      v.driver==="c"&&v.against==="versioned"&&v.filter==="stale",error);
    Object.assign(optional,{start:0,guard:0,from:0,to:0});
    if(["custom","imported"].includes(v.guard))optional.candidate=0;
  }
  for(const [key,lo,hi] of [["depth",-45,50],["layer",0,1],["tint",0,1],["zoom",0,1]]){
    if(!Object.hasOwn(v??{},key))continue;
    check(Number.isInteger(v[key])&&v[key]>=lo&&v[key]<=hi,error);
    optional[key]=0;
  }
  check(sameKeys(v,{...optional,policy:0,trial:0,step:0,tab:0,filter:0,...(driver?{driver:0}:{}),
    ...(against?{against:0}:{}),...(scenario?{scenario:0}:{}),...(organ?{organ:0}:{})}) &&
    (v.tab!=="diff"||study.capture>=0) && (!organ||panelNames.includes(v.organ)) &&
    (!scenario||v.scenario==="shift"||v.scenario==="hold"&&study.capture>=0&&custom&&
      observations(study,custom)===observations(study,holdOnePaint(study))) &&
    (!against||policies.includes(v.against)) &&
    (!driver||v.driver==="node"||v.driver==="c") &&
    (policies.includes(v.policy)||custom&&v.policy==="observed") &&
    Number.isInteger(v.trial) && v.trial>=1 && v.trial<=720 && Number.isInteger(v.step) &&
    v.step>=0 && v.step<=6 && orderTabs.includes(v.tab) &&
    typeof v.filter==="string" && (v.filter==="any" || Object.hasOwn(rules,v.filter)),error);
}

async function resultFor(study,view,report,digest,references){
  if(view.tab==="wrap"){
    const result=selectedCounter(study,view);
    const output=await counterReport(result,view,digest);
    return digest(JSON.stringify({output,step:view.step}));
  }
  if(view.tab!=="diff")return digest(orderJUnit(study,report));
  const policy=view.against??"versioned",reference=references?.[study.capture]?.[policy];
  check(reference?.row.policy===policy,error);
  // A report must regenerate both files from its verified evidence. The
  // selected order can match even if another order fails the full suite.
  const source=caseSource(study,report,reference,view.trial,view.scenario);
  return digest(JSON.stringify({trial:view.trial,step:view.step,source:await digest(source),
    junit:await digest(orderJUnit(study,report,reference))}));
}

async function resultDigest(study,view,report,digest,references,pair){
  const result=await resultFor(study,view,report,digest,references);
  if(view.tab!=="patch"&&!pair)return result;
  const ref=references?.[study.capture];
  check(ref?.versioned&&ref?.batch,error);
  const before=pair?.before??ref.batch.report,after=pair?.after??ref.versioned.report;
  const changes=await digest(await buildDelta(study,before,after,ref.versioned,digest));
  return digest(JSON.stringify({result,changes,patch:pair?null:await digest(revisionPatch(study)),
    side:pair?.side??view.policy,trial:view.trial,step:view.step}));
}

export async function packageOrder(template,study,view,custom=null,digest=sha256,references=null,pair=null){
  check(template.includes('data-offline-start=""') && template.split(slot).length===2,
    "Build a fresh Organ replay file with tools/build_organ_offline.py.");
  validView(study,view,custom,pair);
  check(!custom || custom.hash===study.hash,error);
  const report=view.policy==="observed"?custom:reportFor(study,view.policy);
  const input=study.capture<0?JSON.stringify(JSON.parse(study.text)):null;
  // The CLI and the browser may assemble an identical selection in different orders.
  const selection=Object.fromEntries(Object.keys(view).sort().map(k=>[k,view[k]]));
  const body=JSON.stringify({capture:study.hash,input,view:selection,
    frames:pair?{side:pair.side,before:JSON.parse(observations(study,pair.before)),
      after:JSON.parse(observations(study,pair.after))}:custom?JSON.parse(observations(study,custom)):null,
    result:await resultDigest(study,view,report,digest,references,pair)});
  const text=btoa(body);
  return template.replace(slot,'<script id="order-report" type="application/octet-stream" data-digest="'+
    await digest(text)+'">'+text+"</script>");
}

export async function unpackOrder(data,payload,expected,runs,digest=sha256,references=null){
  check(payload && payload.length<=2*1024*1024 && await digest(payload)===expected,error);
  const doc=JSON.parse(atob(payload));
  check(sameKeys(doc,{capture:0,input:0,view:0,frames:0,result:0}),error);
  const study=doc.input===null?runs.find(o=>o.hash===doc.capture):await readOrder(data,doc.input,null,digest);
  check(study && study.hash===doc.capture,error);
  const pair=doc.frames&&sameKeys(doc.frames,{side:0,before:0,after:0})?{
    side:doc.frames.side,before:readObservations(study,doc.frames.before),after:readObservations(study,doc.frames.after)
  }:null;
  const custom=pair?pair[pair.side]:doc.frames===null?null:readObservations(study,doc.frames);
  validView(study,doc.view,custom,pair);
  const report=doc.view.policy==="observed"?custom:reportFor(study,doc.view.policy);
  check(await resultDigest(study,doc.view,report,digest,references,pair)===doc.result,error);
  return {study,view:doc.view,custom,...(pair?{pair}:{})};
}
