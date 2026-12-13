import {requireEvidence as check,sameKeys} from "./native-pair.js";
import {sha256} from "./organ-data.js";
import {policies,panelNames,rules,holdOnePaint,observations,readObservations,readOrder,reportFor} from "./organ-order.js";
import {caseSource} from "./organ-order-case.js";
import {orderJUnit} from "./organ-order-tools.js";

export const orderTabs=["replay","map","timing","host","diff"];
const slot='<script id="order-report" type="application/octet-stream" data-digest=""></script>';
const error="The embedded reply order report failed verification.";

function validView(study,v,custom){
  const driver=Object.hasOwn(v??{},"driver"),against=Object.hasOwn(v??{},"against");
  const scenario=Object.hasOwn(v??{},"scenario"),organ=Object.hasOwn(v??{},"organ");
  const optional={};
  for(const [key,lo,hi] of [["depth",-45,50],["layer",0,1],["tint",0,1],["zoom",0,1]]){
    if(!Object.hasOwn(v??{},key))continue;
    check(Number.isInteger(v[key])&&v[key]>=lo&&v[key]<=hi,error);
    optional[key]=0;
  }
  check(sameKeys(v,{...optional,policy:0,trial:0,step:0,tab:0,filter:0,...(driver?{driver:0}:{}),
    ...(against?{against:0}:{}),...(scenario?{scenario:0}:{}),...(organ?{organ:0}:{})}) &&
    (v.tab!=="diff"||study.capture>=0) && (!organ||panelNames.includes(v.organ)) &&
    (!scenario||v.scenario==="hold"&&study.capture>=0&&custom&&
      observations(study,custom)===observations(study,holdOnePaint(study))) &&
    (!against||policies.includes(v.against)) &&
    (!driver||v.driver==="node"||v.driver==="c") &&
    (policies.includes(v.policy)||custom&&v.policy==="observed") &&
    Number.isInteger(v.trial) && v.trial>=1 && v.trial<=720 && Number.isInteger(v.step) &&
    v.step>=0 && v.step<=6 && orderTabs.includes(v.tab) &&
    typeof v.filter==="string" && (v.filter==="any" || Object.hasOwn(rules,v.filter)),error);
}

async function resultFor(study,view,report,digest,references){
  if(view.tab!=="diff")return digest(orderJUnit(study,report));
  const policy=view.against??"versioned",reference=references?.[study.capture]?.[policy];
  check(reference?.row.policy===policy,error);
  // A report must regenerate both files from its verified evidence. The
  // selected order can match even if another order fails the full suite.
  const source=caseSource(study,report,reference,view.trial,view.scenario);
  return digest(JSON.stringify({trial:view.trial,step:view.step,source:await digest(source),
    junit:await digest(orderJUnit(study,report,reference))}));
}

export async function packageOrder(template,study,view,custom=null,digest=sha256,references=null){
  check(template.includes('data-offline-start=""') && template.split(slot).length===2,
    "Build a fresh Organ replay file with tools/build_organ_offline.py.");
  validView(study,view,custom);
  check(!custom || custom.hash===study.hash,error);
  const report=view.policy==="observed"?custom:reportFor(study,view.policy);
  const input=study.capture<0?JSON.stringify(JSON.parse(study.text)):null;
  const body=JSON.stringify({capture:study.hash,input,view,
    frames:custom?JSON.parse(observations(study,custom)):null,
    result:await resultFor(study,view,report,digest,references)});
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
  const custom=doc.frames===null?null:readObservations(study,doc.frames);
  validView(study,doc.view,custom);
  const report=doc.view.policy==="observed"?custom:reportFor(study,doc.view.policy);
  check(await resultFor(study,doc.view,report,digest,references)===doc.result,error);
  return {study,view:doc.view,custom};
}
