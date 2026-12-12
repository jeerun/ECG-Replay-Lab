// Compare two sequences of *observations*, each checked independently against
// the recorded workers. File order matters even for repeated requests.
import {sameKeys} from "./native-pair.js";
import {defaults, samples, sha256} from "./organ-data.js";
import {inspectTrace, maxTraceBytes} from "./organ-trace.js";

export const requestSchema="ecg-readout-pair/v1";
export const outcomes={fixed:"Fixed",regressed:"New failure",failing:"Still failing",passing:"Passing"};

// The same three requests, on the two clocks, under three simulated host
// builds. CI also assembles these from browser exports (including Swap workers).
export function exampleBuilds(data,patch){
  if(!["a","b"].includes(patch))throw Error("Unknown host example.");
  const {pulse,ventilation}=data;
  const bind=(signal,requested_ms,run,index,field)=>{
    const row=samples(run)[index];
    const {worker_pid:pid,waveform_sha256:waveform}=run.receipt;
    const value=row[field];
    return {signal,requested_ms,text:value.toFixed(1),
      shown:{pid,waveform,index,time_ms:row.time_ms,value}};
  };
  const capture=(heartIndex,lung)=>({schema:"ecg-organ-observations/v1",observations:[
    bind("heart",defaults.beat,pulse.heart,heartIndex,"ao_mmhg"),
    bind("lungs/obstructed",defaults.breath,lung,27,"right_ml"),
    bind("brain/high",defaults.beat,pulse.high,101,"bed_mmhg")
  ]});
  return [capture(100,ventilation.obstructed),capture(101,patch==="a"?ventilation.symmetric:ventilation.obstructed)];
}

function audit(data,trace,side){
  try{return inspectTrace(data,trace);}
  catch(e){
    const detail=/^Invalid host observation \d+\.$/.test(e.message)?e.message:
      "Choose a readouts JSON file with 1 to 10,000 observations.";
    throw Error(side+" file. "+detail);
  }
}

export function compareBuilds(data,beforeTrace,afterTrace){
  const before=audit(data,beforeTrace,"Before"),after=audit(data,afterTrace,"After");
  if(before.results.length!==after.results.length)
    throw Error("Different request counts. Compare captures of the same requests in the same order.");
  const totals={fixed:0,regressed:0,failing:0,passing:0};
  const issues=[];
  let sameText=0;
  const rows=before.results.map((a,i)=>{
    const b=after.results[i];
    if(a.signal!==b.signal || a.expected.time_ms!==b.expected.time_ms)
      throw Error("Request "+(i+1)+" differs. Match the signal and requested time at every position.");
    const change=a.passed?(b.passed?"passing":"regressed"):(b.passed?"fixed":"failing");
    if(change!=="passing")issues.push(i);
    totals[change]++;
    if(a.text===b.text)sameText++;
    return {before:a,after:b,change};
  });
  return {rows,before,after,totals,sameText,issues,passed:after.passed};
}

// Isolate the two input bindings only. A recipient recomputes the verdict
// for this request. It says nothing about other requests in the source files.
export function oneRequest(report,index){
  if(!Number.isInteger(index) || !report.rows[index])throw Error("Invalid request.");
  return JSON.stringify({schema:requestSchema,before:report.before.trace.observations[index],
    after:report.after.trace.observations[index]},null,2)+"\n";
}
export function replayRequest(data,record){
  if(!sameKeys(record,{schema:0,before:0,after:0}) || record.schema!==requestSchema)
    throw Error("Choose a single request exported from Compare builds.");
  const trace=input=>({schema:"ecg-organ-observations/v1",observations:[input]});
  return compareBuilds(data,trace(record.before),trace(record.after));
}

// Fail for *any* candidate error, including failures already in the baseline.
// Preserve the expected and both observed tuples to make the XML useful in CI.
export function comparisonXML(report){
  const {rows,after,totals,sameText}=report;
  const source=s=>"PID "+s.pid+" sha256 "+s.waveform+" row "+s.index+" at "+s.time_ms+" ms value "+s.value;
  const result=r=>source(r.shown)+" text "+r.text+(r.passed?" PASS":" FAIL "+r.mismatches.join(", "));
  const cases=rows.map(({before:a,after:b,change},i)=>{
    const name=b.signal.replace("/",".")+"."+(i+1);
    const type=change==="regressed"?"NewFailure":"ExistingFailure";
    const detail="Requested "+source(b.expected)+". Before "+result(a)+". After "+result(b)+".";
    return '  <testcase classname="qnx.build_compare" name="'+name+'">'+
      (b.passed?'':'<failure type="'+type+'" message="'+outcomes[change]+'. '+b.mismatches.join(", ")+'">'+detail+'</failure>')+
      '<system-out>'+outcomes[change]+'. '+detail+'</system-out></testcase>';
  });
  const props=Object.entries({...totals,sameText}).map(([k,v])=>'    <property name="'+k+'" value="'+v+'"/>');
  return ['<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuite name="Compare builds" tests="'+rows.length+'" failures="'+after.failures.length+'" errors="0">',
    '  <properties>',...props,'  </properties>',...cases,'</testsuite>',''].join("\n");
}

const slot='<script id="build-pair" type="application/octet-stream" data-digest=""></script>';
const valid=(report,index,side)=>Number.isInteger(index) && !!report.rows[index] && ["before","after"].includes(side);
export function initialView(report){
  const index=report.issues[0]??0;
  return {index,side:report.rows[index].change==="fixed"?"before":"after"};
}

export async function attachComparison(template,report,view=initialView(report),digest=sha256){
  if(!template.includes('data-offline-start=""') || template.split(slot).length!==2)
    throw Error("Build a fresh offline lab with tools/build_organ_offline.py.");
  if(!valid(report,view.index,view.side))throw Error("Invalid build comparison view.");
  // Only validated ASCII trace fields, selected request and digests travel.
  const payload=btoa(JSON.stringify({before:report.before.trace,after:report.after.trace,
    index:view.index,side:view.side,xml:await digest(comparisonXML(report))}));
  const hash=await digest(payload);
  return template.replace(slot,'<script id="build-pair" type="application/octet-stream" data-digest="'+hash+'">'+payload+'</script>');
}

export async function readComparison(data,payload,hash,digest=sha256){
  const invalid="Cannot verify the comparison. Rebuild it from the original captures.";
  if(!payload || payload.length>3*maxTraceBytes || await digest(payload)!==hash)throw Error(invalid);
  const {before,after,index,side,xml}=JSON.parse(atob(payload));
  const report=compareBuilds(data,before,after);
  if(!valid(report,index,side) || await digest(comparisonXML(report))!==xml)throw Error(invalid);
  return {report,index,side};
}
