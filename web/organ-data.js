// Browser and CLI share a replay contract. The two recordings have independent clocks.
import {checkPressureLink, circulationLandmarks} from "./circulation-data.js";
import {matchesValue, sameKeys, requireEvidence as check} from "./native-pair.js";

export const sources = {
  pulse: {file:"qnx-circulation-live.json", sha256:"21254e1e30dbc40ad67eed231a87a4fab8f1123f42e6f27ca415fb94b55a818b"},
  breath:{file:"qnx-ventilation.json", sha256:"786bfcb0ef8ee5fb0898d01ce9fa67d880c629a7639bb7ff8b1a2d46b877543c"}
};
export const channels = Object.freeze({
  heart: {name:"Heart",metric:"Aortic pressure",field:"ao_mmhg",units:"mmHg",step:4,clock:"beat"},
  lungs: {name:"Lungs",metric:"Right volume",field:"right_ml",units:"mL",step:20,clock:"breath"},
  brain: {name:"Brain",metric:"Cerebral pressure",field:"bed_mmhg",units:"mmHg",step:4,clock:"beat"}
});
export const defaults = Object.freeze({beat:404,breath:540,arm:"high",preset:"obstructed",fault:null});
const beatIndex=7;

export async function sha256(text) {
  const bytes=await globalThis.crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("");
}
export async function decodeRecordings(read, digest=sha256) {
  const [pulse,breath]=await Promise.all(Object.values(sources).map(async source=>{
    const text=(await read(source.file)).replace(/\r\n/g,"\n");
    check(await digest(text)===source.sha256,"Unexpected QNX recording. Reload the original "+source.file+".");
    return JSON.parse(text);
  }));
  const {heart,low,high}=pulse;
  for (const run of [heart,low,high]) {
    const r=run.receipt;
    const [sent,received,done,replied]=[r.send_ns,r.receive_ns,r.done_ns,r.reply_ns].map(BigInt);
    check(r.caller_pid!==r.worker_pid && sent<=received && received<=done && done<=replied &&
          done-received===BigInt(r.compute_ns) && replied-sent===BigInt(r.roundtrip_ns),
          "The QNX IPC receipt does not match its measured intervals.");
    const beat=run.beats[beatIndex];
    check(run.backend==="qnx" && run.step_pct===145 && beat.index===beatIndex && beat.samples.length===211 &&
      beat.samples.every((r,i)=>r.time_ms===i*4),"The cardiac grid or protocol changed.");
  }
  for (const run of [low,high]) checkPressureLink(heart,run);
  const ventilation={};
  for (const run of breath.cases) {
    const lines=run.stdout.split("\n"), receipt=run.receipt;
    check(receipt.guest_system==="QNX 8.0.0 x86pc" && lines[0]==="VENTILATION1 "+run.preset+" "+receipt.worker_pid &&
      await digest(run.stdout)===receipt.stdout_sha256 && await digest(lines.slice(4).join("\n"))===receipt.waveform_sha256 &&
      run.samples.length===251 && run.samples.every((r,i)=>{
        const values=lines[i+4].split(" ").map(Number);
        return r.time_ms===20*i && matchesValue(values,[r.time_ms,r.airway_cmh2o,r.left_ml,r.right_ml,r.left_ml_s,r.right_ml_s]);
      }),"The displayed lung waveform differs from its QNX stdout.");
    ventilation[run.preset]=run;
  }
  const marks={};
  for (const arm of ["low","high"]) marks[arm]=circulationLandmarks(heart.beats[beatIndex],pulse[arm].beats[beatIndex]);
  const gap=r=>Math.abs(r.left_ml-r.right_ml);
  marks.volumeGap=ventilation.obstructed.samples.reduce((a,b)=>gap(a)>=gap(b)?a:b).time_ms;
  return {pulse,ventilation,marks};
}

// The solver records transitions on 0.25 ms ticks. Only the two published
// samples bracketing an event are selectable. Never interpolate a QNX row.
export function valveInterval(beat,edge){
  check(edge==="open"||edge==="close","Choose aortic opening or closing.");
  const events=beat.events.filter(e=>e.kind==="aortic_"+edge);
  const at=events[0]?.time_ms;
  check(events.length===1 && Number.isFinite(at) && Number.isInteger(at*4),
    "The recorded valve event is missing, ambiguous or outside the solver grid.");
  const index=beat.samples.findIndex(row=>row.time_ms>=at);
  const before=beat.samples[index-1],after=beat.samples[index];
  check(index>0 && after.time_ms-before.time_ms===channels.heart.step &&
    before.time_ms%channels.heart.step===0 && before.time_ms<at &&
    before.aortic_open===(edge==="close") && after.aortic_open===(edge==="open") &&
    [before,after].every(row=>Number.isFinite(row.aortic_ml_s)),
    "The recorded valve transition does not match its adjacent samples.");
  return {edge,at,before,after,index,offset:after.time_ms-at};
}

export function selectRuns(data,state) {
  const {pulse,ventilation}=data;
  return {heart:pulse.heart, lungs:ventilation[state.preset], brain:pulse[state.arm]};
}
export function samples(run) { return run.beats ? run.beats[beatIndex].samples : run.samples; }
export function validState(state) {
  const valid=(n,step,max)=>Number.isInteger(n) && n>=0 && n<=max && n%step===0;
  return Boolean(state && valid(state.beat,4,840) && valid(state.breath,20,5000) &&
    ["low","high"].includes(state.arm) && ["symmetric","obstructed"].includes(state.preset) &&
    (state.fault===null || (typeof state.fault==="string" && Object.hasOwn(channels,state.fault) &&
      state[channels[state.fault].clock]>=channels[state.fault].step)));
}

export function parsePosition(query) {
  const p=new URLSearchParams(query);
  const value=key=>p.has(key)?p.get(key):defaults[key];
  const state={beat:Number(value("beat")),breath:Number(value("breath")),arm:value("arm"),
    preset:value("preset"),fault:value("fault")};
  return validState(state)?state:{...defaults};
}

export function example(data,state,channel) {
  check(Object.hasOwn(channels,channel),"Choose a known replay channel.");
  const marks=data.marks[state.arm];
  if (channel==="lungs") {
    const run=data.ventilation[state.preset];
    // Pick the last near-plateau sample in inspiration that hides an old value.
    const same=run.samples.findLast((r,i,rows)=>i>0 && r.time_ms<run.inspiration_ms &&
      rows[i-1].right_ml!==r.right_ml && rows[i-1].right_ml.toFixed(1)===r.right_ml.toFixed(1));
    check(same,"The recording has no matching inspiratory plateau.");
    return {...state,breath:same.time_ms,fault:channel};
  }
  return {...state,beat:channel==="heart"?marks.aoPeakMs:marks.bedPeakMs,fault:channel};
}

// A stale presentation advances the requested cursor but retains the previous source row.
// Never modify the recorded waveform or calculate a substituted physiological signal.
export function readFrame(data,state) {
  check(validState(state),"Invalid sample position or model setting.");
  const runs=selectRuns(data,state),frame={};
  for(const [name,spec] of Object.entries(channels)) {
    const run=runs[name],rows=samples(run);
    const index=state[spec.clock]/spec.step;
    const sourceIndex=index-Number(state.fault===name);
    frame[name]={run,rows,index,sourceIndex,expected:rows[index],shown:rows[sourceIndex]};
  }
  return frame;
}

export function checkPresentation(expected,shown) {
  const sameDisplay=expected.value.toFixed(1)===shown.value.toFixed(1);
  const passed=expected.pid===shown.pid && expected.waveform===shown.waveform &&
    expected.index===shown.index && expected.time_ms===shown.time_ms && expected.value===shown.value;
  return {passed,sameDisplay,age_ms:expected.time_ms-shown.time_ms};
}

export function makeCase(data,state) {
  const frame=readFrame(data,state),checks={};
  for(const [key,spec] of Object.entries(channels)) {
    const {run,index,sourceIndex,rows}=frame[key],r=run.receipt;
    const source=i=>({pid:r.worker_pid,waveform:r.waveform_sha256,index:i,
      time_ms:rows[i].time_ms,value:rows[i][spec.field]});
    const expected=source(index),shown=source(sourceIndex);
    checks[key]={field:spec.field,expected,shown,...checkPresentation(expected,shown)};
  }
  return {schema:"ecg-organ-replay/v1",sources,beat_number:beatIndex+1,
    position:{...state},checks,passed:Object.values(checks).every(c=>c.passed)};
}

export function verifyCase(data,input) {
  check(validState(input?.position) && Object.keys(input.position).length===Object.keys(defaults).length,
    "This file has no valid replay position.");
  const canonical=makeCase(data,input.position);
  check(matchesValue(input,canonical),"Replay evidence differs from the bundled recordings or verdict.");
  return canonical;
}

// Enumerate adjacent pairs in each recorded run. The first row has no predecessor.
// Each negative control is paired with a clean control from the same worker.
export function scanFrames(data) {
  const rows=[
    ["heart","Aorta",{}],
    ["brain","Brain · 0.08",{arm:"low"}],
    ["brain","Brain · 0.32",{arm:"high"}],
    ["lungs","Lungs · 1×",{preset:"symmetric"}],
    ["lungs","Lungs · 4×",{preset:"obstructed"}]
  ];
  const result={runs:[],count:0,missed:0,twoDecimals:0,detected:0,clean:0};
  for(const [channel,label,options] of rows) {
    const base={...defaults,...options},spec=channels[channel];
    const run=selectRuns(data,base)[channel],series=samples(run);
    const group={channel,label,options,pid:run.receipt.worker_pid,pairs:[],missed:0,detected:0,clean:0};
    for(let i=1;i<series.length;i++){
      const current={...base,[spec.clock]:series[i].time_ms};
      const negative=makeCase(data,{...current,fault:channel}).checks[channel];
      const positive=makeCase(data,current).checks[channel];
      const {expected,shown,sameDisplay,age_ms}=negative;
      const correct=(!negative.passed && age_ms===spec.step && expected.index===i && shown.index===i-1);
      group.pairs.push({expected,shown,sameDisplay,age_ms,correct});
      group.missed+=Number(sameDisplay);
      result.twoDecimals+=Number(expected.value.toFixed(2)===shown.value.toFixed(2));
      group.detected+=Number(correct);
      group.clean+=Number(positive.passed && positive.expected.index===i && positive.shown.index===i);
    }
    result.runs.push(group);
    result.count+=group.pairs.length;
    for(const key of ["missed","detected","clean"])result[key]+=group[key];
  }
  return {...result,passed:result.detected===result.count && result.clean===result.count};
}

export function scanCSV(report) {
  const lines=["signal,worker_pid,field,unit,requested_ms,displayed_ms,requested_value,displayed_value,age_ms,same_at_1dp,stale_detected,waveform_sha256"];
  for(const run of report.runs){
    const {field,units}=channels[run.channel];
    for(const pair of run.pairs){
      const {expected,shown,age_ms,sameDisplay,correct}=pair;
      lines.push([run.channel,run.pid,field,units,expected.time_ms,shown.time_ms,expected.value,
        shown.value,age_ms,sameDisplay,correct,shown.waveform].join(","));
    }
  }
  return lines.join("\n")+"\n";
}

// Read the caller's own observations without an injection flag or a supplied verdict.
// One record is a primary readout at the host presentation boundary, before GPU scan-out.
export function checkObservations(data,trace) {
  const fail="Expected 1 to 10000 valid host readouts in ecg-organ-observations/v1.";
  check(sameKeys(trace,{schema:0,observations:0}) && trace.schema==="ecg-organ-observations/v1" &&
    Array.isArray(trace.observations) && trace.observations.length>0 && trace.observations.length<=10000,fail);
  const runs=new Map([["heart",["heart",data.pulse.heart]],
    ...["low","high"].map(k=>["brain/"+k,["brain",data.pulse[k]]]),
    ...["symmetric","obstructed"].map(k=>["lungs/"+k,["lungs",data.ventilation[k]]])]);
  const results=trace.observations.map((o,n)=>{
    const error="Invalid host observation "+(n+1)+".";
    check(sameKeys(o,{signal:0,requested_ms:0,shown:0,text:0}) && runs.has(o.signal),error);
    const [channel,run]=runs.get(o.signal),spec=channels[channel],rows=samples(run);
    const index=o.requested_ms/spec.step;
    check(Number.isInteger(o.requested_ms) && Number.isInteger(index) && index>=0 && index<rows.length,error);
    const shown=o.shown;
    check(sameKeys(shown,{pid:0,waveform:0,index:0,time_ms:0,value:0}) &&
      Number.isSafeInteger(shown.pid) && shown.pid>0 && typeof shown.waveform==="string" &&
      /^[0-9a-f]{64}$/.test(shown.waveform) && Number.isSafeInteger(shown.index) && shown.index>=0 &&
      Number.isSafeInteger(shown.time_ms) && shown.time_ms>=0 && Number.isFinite(shown.value) &&
      typeof o.text==="string" && o.text.length<=24 && /^-?\d+(?:\.\d+)?$/.test(o.text),error);
    const expected={pid:run.receipt.worker_pid,waveform:run.receipt.waveform_sha256,index,
      time_ms:rows[index].time_ms,value:rows[index][spec.field]};
    const mismatches=Object.keys(expected).filter(key=>shown[key]!==expected[key]);
    if(o.text!==expected.value.toFixed(1))mismatches.push("text");
    return {signal:o.signal,expected,shown,text:o.text,mismatches,passed:mismatches.length===0};
  });
  return {results,passed:results.every(r=>r.passed)};
}

// A misrouted readout can have the correct timestamp AND exact numeric value.
// Request the 4× run and present a row with its real receipt from either run.
// The existing observation verifier only sees the requested signal and binding.
export function lungRouting(data) {
  const {obstructed,symmetric}=data.ventilation;
  const bind=(run,index)=>{
    const row=run.samples[index],receipt=run.receipt;
    return {signal:"lungs/obstructed",requested_ms:obstructed.samples[index].time_ms,
      text:row.right_ml.toFixed(1),shown:{pid:receipt.worker_pid,waveform:receipt.waveform_sha256,
        index,time_ms:row.time_ms,value:row.right_ml}};
  };
  const measure=run=>{
    const trace={schema:"ecg-organ-observations/v1",observations:run.samples.map((_,i)=>bind(run,i))};
    return {trace,...checkObservations(data,trace)};
  };
  const swapped=measure(symmetric),matched=measure(obstructed);
  const count=obstructed.samples.length;
  const identical=swapped.results.filter(({expected,shown})=>
    expected.time_ms===shown.time_ms && expected.index===shown.index && expected.value===shown.value).length;
  const different=obstructed.samples.filter((r,i)=>r.left_ml!==symmetric.samples[i].left_ml).length;
  // Count only errors explained entirely by both provenance fields.
  const detected=swapped.results.filter(r=>!r.passed && r.mismatches.length===2 &&
    r.mismatches.includes("pid") && r.mismatches.includes("waveform")).length;
  const clean=matched.results.filter(r=>r.passed).length;
  return {swapped,matched,count,identical,different,detected,clean,
    passed:count>0 && [identical,different,detected,clean].every(n=>n===count)};
}
