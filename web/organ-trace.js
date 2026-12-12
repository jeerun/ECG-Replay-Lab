// A small host with one cached binding per widget. The grid visits the peaks
// and a preset change at constant lung volume. These are actions, not verdicts.
import {channels,checkObservations,defaults,samples,selectRuns,sha256} from "./organ-data.js";

export const maxTraceBytes=8*1024*1024;
export const keys=["text","time","identity"];
const visits={
  heart:[0,68,136,200,256,296,340,380,400,404,440,512,600,680,760,840],
  lungs:[0,100,200,300,400,540,540,680,900,1240,1560,1960,2220,2700,3600,5000],
  brain:[0,64,128,192,256,320,384,448,512,564,632,636,704,748,796,840]
};

function target(signal,time) {
  const [key,option]=signal.split("/");
  const settings=key==="heart"?{}:key==="lungs"?{preset:option}:{arm:option};
  return {key,position:{...defaults,...settings,[channels[key].clock]:time}};
}

export function hostCache(data,mode) {
  if(!keys.includes(mode))throw Error("Unknown cache key.");
  const observations=[];
  for(const [channel,times] of Object.entries(visits)){
    const spec=channels[channel];
    let lastKey,binding;
    times.forEach((requested_ms,i)=>{
      const signal=channel==="heart"?"heart":channel==="brain"?"brain/high":
        i<6?"lungs/symmetric":"lungs/obstructed";
      const run=selectRuns(data,target(signal,requested_ms).position)[channel];
      const index=requested_ms/spec.step,receipt=run.receipt,row=samples(run)[index];
      const value=row[spec.field],text=value.toFixed(1);
      const next={pid:receipt.worker_pid,waveform:receipt.waveform_sha256,index,time_ms:row.time_ms,value};
      const key=mode==="text"?text:mode==="time"?text+"@"+requested_ms:
        [next.pid,next.waveform,index].join("/");
      if(key!==lastKey){lastKey=key;binding=next;}
      observations.push({signal,requested_ms,text,shown:{...binding}});
    });
  }
  return {schema:"ecg-organ-observations/v1",observations};
}

export function inspectTrace(data,trace) {
  const report=checkObservations(data,trace);
  const failures=report.results.flatMap((r,i)=>r.passed?[]:[i]);
  const hidden=failures.filter(i=>!report.results[i].mismatches.includes("text")).length;
  return {...report,failures,hidden,trace};
}

// Resolve the displayed tuple against real rows. A plausible time, a short hash
// prefix or a PID alone cannot establish its origin. Never infer a cache bug
// from an imported observation. Only offer tests that reproduce every field.
export function explainRow(data,result) {
  const {signal,expected,shown,text,passed}=result;
  const {key,position}=target(signal,expected.time_ms),spec=channels[key];
  const run=selectRuns(data,position)[key];
  const candidates=key==="lungs"?Object.values(data.ventilation):
    key==="brain"?[data.pulse.low,data.pulse.high]:[run];
  const source=candidates.find(r=>{
    const row=samples(r)[shown.index];
    return r.receipt.worker_pid===shown.pid && r.receipt.waveform_sha256===shown.waveform &&
      row && row.time_ms===shown.time_ms && row[spec.field]===shown.value;
  });
  const base={key,spec,run,source,action:null};
  if(!source)return {...base,title:"Unverified source",note:"No recorded row matches all five source fields. Inspect the differences before replaying."};
  if(text!==shown.value.toFixed(1))return {...base,title:"Display text differs",note:"The recorded row would display "+shown.value.toFixed(1)+" "+spec.units+". The host supplied different text."};
  if(passed)return {...base,title:"Verified sample",note:"The worker, waveform, sample and display text match.",action:{position}};
  if(source!==run){
    const routing=signal==="lungs/obstructed" && source===data.ventilation.symmetric && expected.index===shown.index;
    const note=routing?"Same time and right volume. The displayed row came from the 1× run instead of the requested 4× run.":
      "This row belongs to another recorded worker"+(shown.time_ms!==expected.time_ms?" and a different sample time.":".");
    return {...base,title:"Different worker",note,action:routing?{routing:expected.time_ms}:null};
  }
  const delta=expected.time_ms-shown.time_ms;
  return {...base,title:Math.abs(delta)+" ms "+(delta>0?"behind":"ahead"),
    note:"Requested row "+expected.index+", displayed row "+shown.index+". "+
      (text===expected.value.toFixed(1)?"Both read "+text+" "+spec.units+" at one decimal.":"The displayed number also differs."),
    action:delta===spec.step?{position:{...position,fault:key}}:null};
}

// Only consume checkObservations results. The wire format limits every field
// used in XML to numeric strings, known signals and fixed identifiers.
export function observedXML(report){
  let failures=0;
  const list=report.results.map(({signal,expected,shown,text,mismatches,passed},i)=>{
    const name=signal.replace("/",".")+"."+(i+1);
    const desc=`requested ${expected.time_ms} ms (PID ${expected.pid}), displayed ${shown.time_ms} ms (PID ${shown.pid}), text ${text}`;
    if(!passed)failures++;
    return `  <testcase classname="qnx.host_readout" name="${name}">`+
      (passed?"":`<failure type="ReadoutMismatch" message="${mismatches.join(", ")}">${desc}</failure>`)+
      `<system-out>${desc}. Expected ${expected.value}, displayed ${shown.value}.</system-out></testcase>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="Host readouts" tests="${list.length}" failures="${failures}" errors="0">\n${list.join("\n")}\n</testsuite>\n`;
}

// Only validated ASCII observation data travels with the offline report.
// Bind the selection, capture and JUnit output. Recompute on open so a stale
// verifier, a damaged export or an invalid row cannot appear as a green run.
const slot='<script id="host-trace" type="application/octet-stream" data-digest=""></script>';
export async function attachTrace(template,report,index,digest=sha256) {
  if(!template.includes('data-offline-start=""') || template.split(slot).length!==2)
    throw Error("Use a fresh offline lab from tools/build_organ_offline.py.");
  if(!Number.isInteger(index) || !report.results[index])throw Error("Invalid selection.");
  const payload=btoa(JSON.stringify({trace:report.trace,index,xml:await digest(observedXML(report))}));
  const hash=await digest(payload);
  return template.replace(slot,`<script id="host-trace" type="application/octet-stream" data-digest="${hash}">${payload}</script>`);
}
export async function readTrace(data,payload,hash,digest=sha256) {
  const message="This report could not be verified. Rebuild it from the original readouts.";
  if(!payload || payload.length>maxTraceBytes || await digest(payload)!==hash)throw Error(message);
  const {trace,index,xml}=JSON.parse(atob(payload));
  const report=inspectTrace(data,trace);
  if(!Number.isInteger(index) || !report.results[index] || await digest(observedXML(report))!==xml)throw Error(message);
  return {report,index};
}
