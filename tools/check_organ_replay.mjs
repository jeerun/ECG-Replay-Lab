#!/usr/bin/env node
// Reconstruct the exported frame with the recordings in this checkout.
// Usage: node tools/check_organ_replay.mjs case.json [--junit result.xml]
import {createHash} from "node:crypto";
import {lstat,readFile,writeFile} from "node:fs/promises";
import {channels,decodeRecordings,defaults,example,lungRouting,makeCase,scanFrames,verifyCase} from "../web/organ-data.js";

import {attachTrace,inspectTrace,maxTraceBytes,observedXML} from "../web/organ-trace.js";
import {attachComparison,compareBuilds,comparisonXML,oneRequest,outcomes,replayRequest} from "../web/organ-compare-data.js";
import {resolve} from "node:path";

const usage="Usage: node tools/check_organ_replay.mjs (case.json | --curves curves.csv | --observed readouts.json | --compare before.json after.json [--first-failure request.json] | --repro request.json | --scan | --routing | --demo heart|lungs|brain|matched) [--junit new-file.xml] [--html report.html [--template lab.html]] (HTML for --observed, --compare or --repro)";
function junit(report){
  const rows=Object.entries(report.checks).map(([key,r])=>{
    const desc=`Expected ${r.expected.time_ms} ms, displayed ${r.shown.time_ms} ms (PID ${r.shown.pid}).`;
    return `  <testcase classname="qnx.organ_replay" name="${key}.sample_identity">`+
      (r.passed?"":`<failure type="StaleFrame" message="${r.age_ms} ms stale">${desc}</failure>`)+
      `<system-out>${desc} Expected ${r.expected.value}, displayed ${r.shown.value} ${channels[key].units}. Waveform ${r.shown.waveform}</system-out></testcase>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="Organ replay" tests="3" failures="${report.passed?0:1}" errors="0">\n${rows.join("\n")}\n</testsuite>\n`;
}
function scanSuite(scan) {
  const list=scan.runs.map(run=>{
    const n=run.pairs.length;
    const failure=run.detected!==n || run.clean!==n;
    const label=run.channel+".worker_"+run.pid;
    const msg=`${run.detected}/${n} stale detected, ${run.clean}/${n} clean controls passed, ${run.missed} missed by rounding.`;
    console.log(`${failure?"FAIL":"PASS"} ${label}  ${msg}`);
    const xml=`  <testcase classname="qnx.organ_scan" name="${label}">`+
      (failure?`<failure type="IdentityMismatch">${msg}</failure>`:"")+
      `<system-out>${msg}</system-out></testcase>`;
    return {failure,xml};
  });
  const failures=list.filter(item=>item.failure).length;
  console.log(`${scan.missed}/${scan.count} stale readouts look current at 1 decimal, ${scan.twoDecimals} at 2 decimals.`);
  console.log(`Identity check: ${scan.detected}/${scan.count} stale detected, ${scan.clean}/${scan.count} clean controls passed.`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="Organ scan" tests="${list.length}" failures="${failures}" errors="0">\n${list.map(item=>item.xml).join("\n")}\n</testsuite>\n`;
}
function routingSuite(audit) {
  const {count,identical,different,detected,clean}=audit;
  const {expected,shown}=audit.swapped.results[0];
  const controls=[
    ["different_workers",detected===count && identical===count && different===count,
      `${detected}/${count} wrong workers detected. ${identical} identical right readouts at the same time, ${different} different left volumes. Requested PID ${expected.pid}, received PID ${shown.pid}.`],
    ["correct_worker",clean===count,`${clean}/${count} correct worker controls passed.`]
  ];
  const cases=controls.map(([name,ok,msg])=>{
    console.log(`${ok?"PASS":"FAIL"} lungs.${name}  ${msg}`);
    return `  <testcase classname="qnx.lung_routing" name="${name}">`+
      (ok?"":`<failure type="RoutingError">${msg}</failure>`)+
      `<system-out>${msg}</system-out></testcase>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="Lung routing" tests="2" failures="${controls.filter(([,ok])=>!ok).length}" errors="0">\n${cases.join("\n")}\n</testsuite>\n`;
}
// Compare canonical CSV fields with the verified recordings. The checker
// reads the native events independently of the exporter, using intervals
// (previous, current]. An event on a grid line belongs to that exact row.
async function checkCurves(data,input,output){
  const stat=await lstat(input);
  if(!stat.isFile() || stat.size>128*1024)throw Error("Choose a regular curves CSV up to 128 KiB.");
  const text=(await readFile(input,"utf8")).replace(/^\uFEFF/,"").replaceAll("\r\n","\n");
  const lines=text.replace(/\n$/,"").split("\n");
  const columns=["beat","time_ms","aorta_mmhg","brain_008_mmhg","brain_032_mmhg",
    "heart_worker","brain_008_worker","brain_032_worker","aortic_open","aortic_ml_s",
    "aortic_event","event_ms","sample_offset_ms"];
  const {heart,low,high}=data.pulse,beat=heart.beats[7],rows=beat.samples;
  if(lines.shift()!==columns.join(",") || lines.length!==rows.length)
    throw Error("Expected the 13-column Export curves header and 211 rows from beat 8.");
  const events=beat.events.filter(e=>e.kind==="aortic_open"||e.kind==="aortic_close");
  const bad=[],cases=[];
  const number=/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
  for(const [i,sample] of rows.entries()){
    const t=sample.time_ms,fields=lines[i].split(",");
    const valid=fields.length===columns.length && fields.every((v,j)=>{
      if(j===8)return v==="true"||v==="false";
      if(j===10)return v===""||v==="aortic_open"||v==="aortic_close";
      return (j>10 && v==="") || (v.length<=32 && number.test(v));
    });
    if(!valid)throw Error("Invalid curves CSV fields at row "+i+" (zero based).");
    const event=events.find(e=>e.time_ms>(rows[i-1]?.time_ms??-1) && e.time_ms<=t);
    const expected=[8,t,sample.ao_mmhg,low.beats[7].samples[i].bed_mmhg,high.beats[7].samples[i].bed_mmhg,
      heart.receipt.worker_pid,low.receipt.worker_pid,high.receipt.worker_pid,sample.aortic_open,
      sample.aortic_ml_s,event?.kind??"",event?.time_ms??"",event?t-event.time_ms:""];
    const issues=[],changed=new Set();
    for(const [j,value] of expected.entries()){
      const actual=fields[j];
      if(actual!==String(value)){
        changed.add(columns[j]);
        issues.push(columns[j]+" expected "+(String(value)||"empty")+", got "+(actual||"empty"));
      }
    }
    const id="row "+i+" ("+t+" ms)";
    let detail="";
    if(issues.length){
      const closest=events.reduce((a,b)=>Math.abs(a.time_ms-t)<=Math.abs(b.time_ms-t)?a:b);
      const query=new URLSearchParams({view:"circulation",camera:"valve",beat:t});
      const lowChanged=changed.has("brain_008_mmhg")||changed.has("brain_008_worker");
      const highChanged=changed.has("brain_032_mmhg")||changed.has("brain_032_worker");
      if(lowChanged || highChanged){
        query.set("camera","brain");
        query.set("arm",lowChanged?"low":"high");
      }else if(closest.kind==="aortic_close")query.set("edge","close");
      const link="https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?"+query;
      const message=id+" · "+issues.join(" | ");
      bad.push("FAIL "+message+"\nReference "+link);
      // Field values are restricted to the tokens above. Only URLs contain XML delimiters.
      detail='><failure type="CurveMismatch" message="'+message+'"/><system-out>Reference '+
        link.replaceAll("&","&amp;")+'</system-out></testcase>';
    }
    cases.push('  <testcase classname="qnx.beat8" name="'+id+'"'+(detail||'/>'));
  }
  if(output){
    const xml=['<?xml version="1.0" encoding="UTF-8"?>',
      '<testsuite name="QNX circulation" tests="'+cases.length+'" failures="'+bad.length+'" errors="0">',
      ...cases,'</testsuite>',''].join("\n");
    await writeFile(output,xml,{flag:"wx"});
  }
  for(const line of bad.slice(0,10))console.log(line);
  console.log((bad.length?"FAIL":"PASS")+" "+(rows.length-bad.length)+"/"+rows.length+
    " QNX curve rows match. "+bad.length+" mismatches.");
  return bad.length?1:0;
}

function logObserved(report){
  let failures=0;
  report.results.forEach(({signal,expected,shown,text,mismatches,passed},i)=>{
    const name=signal.replace("/",".")+"."+(i+1);
    const desc=`requested ${expected.time_ms} ms (PID ${expected.pid}), displayed ${shown.time_ms} ms (PID ${shown.pid}), text ${text}`;
    if(!passed)failures++;
    if(i<10 || (!passed && failures<=10))console.log(`${passed?"PASS":"FAIL"} ${name}  ${desc}${passed?"":"  mismatch in "+mismatches.join(", ")}`);
  });
  const n=report.results.length;
  console.log(`${n-failures}/${n} host readouts match. ${failures} ${failures===1?"mismatch":"mismatches"}.`);
}

async function outputs(args,allowHtml,pair){
  const files=new Map();
  const allowed=new Set(["--junit"]);
  if(allowHtml){allowed.add("--html");allowed.add("--template");}
  if(pair)allowed.add("--first-failure");
  for(let i=0;i<args.length;i+=2){
    const option=args[i],value=args[i+1];
    if(!allowed.has(option) ||
       files.has(option) || !value || value.startsWith("--"))throw Error(usage);
    files.set(option,value);
  }
  const junit=files.get("--junit"),html=files.get("--html"),template=files.get("--template");
  if(template && !html)throw Error(usage);
  const first=files.get("--first-failure");
  const paths=[html,junit,first].filter(Boolean);
  if(new Set(paths.map(file=>process.platform==="win32"?resolve(file).toLowerCase():resolve(file))).size!==paths.length)
    throw Error("Choose separate HTML, JUnit and request paths.");
  for(const file of paths){
    try{await lstat(file);}
    catch(error){if(error.code==="ENOENT")continue;throw error;}
    throw Error("Choose a new output file. Already exists: "+file);
  }
  return {junit,html,template,first};
}

async function loadLab(template){
  if(template)return readFile(template,"utf8");
  try{return await readFile(new URL("../build/ECG-Organ-Replay.html",import.meta.url),"utf8");}
  catch{throw Error("Build the offline lab first with python tools/build_organ_offline.py or use --template lab.html.");}
}
async function readCapture(path){
  const raw=await readFile(path);
  if(raw.length>maxTraceBytes)throw Error("Choose a readouts file up to 8 MiB.");
  try{return JSON.parse(raw.toString("utf8").replace(/^\uFEFF/,""));}
  catch{throw Error("Could not parse host readouts. Choose a JSON export.");}
}

function logComparison(report){
  const {totals,rows,before,after,sameText,passed}=report,n=rows.length;
  console.log(`${passed?"PASS":"FAIL"}  ${n-before.failures.length}/${n} before -> ${n-after.failures.length}/${n} after. ${sameText}/${n} labels unchanged.`);
  console.log(`${totals.fixed} fixed, ${totals.regressed} new failure${totals.regressed===1?"":"s"}, ${totals.failing} still failing, ${totals.passing} passing.`);
  const describe=r=>r.shown.time_ms+" ms PID "+r.shown.pid+(r.passed?" PASS":" FAIL "+r.mismatches.join(", "));
  for(const i of report.issues.slice(0,20)){
    const {before:a,after:b,change}=rows[i];
    console.log(`#${i+1} ${a.signal} · ${outcomes[change]} · requested ${a.expected.time_ms} ms PID ${a.expected.pid} · ${describe(a)} -> ${describe(b)}`);
  }
}

async function main(args) {
  const observed=args[0]==="--observed",pair=args[0]==="--compare",repro=args[0]==="--repro";
  const scanning=args[0]==="--scan" || args[0]==="--routing";
  const demo=args[0]==="--demo";
  const curves=args[0]==="--curves";
  const named=demo||observed||pair||repro||curves;
  const input=named?args[1]:args[0];
  if(pair && (!args[2] || args[2].startsWith("--")))throw Error(usage);
  const rest=args.slice(pair?3:named?2:1);
  if(!input || (!scanning && input.startsWith("--")) ||
    (demo && input!=="matched" && !Object.hasOwn(channels,input)))throw Error(usage);
  const out=await outputs(rest,observed||pair||repro,pair);
  const data=await decodeRecordings(file=>readFile(new URL("../evidence/"+file,import.meta.url),"utf8"),
    text=>createHash("sha256").update(text).digest("hex"));
  if(curves)return checkCurves(data,input,out.junit);
  if(pair||repro){
    const before=await readCapture(input);
    const report=repro?replayRequest(data,before):compareBuilds(data,before,await readCapture(args[2]));
    if(out.html){
      const html=await attachComparison(await loadLab(out.template),report);
      await writeFile(out.html,html,{flag:"wx"});
    }
    if(out.junit)await writeFile(out.junit,comparisonXML(report),{flag:"wx"});
    if(out.first && !report.passed){
      const index=report.after.failures[0];
      await writeFile(out.first,oneRequest(report,index),{flag:"wx"});
      console.log("Saved request "+(index+1)+" to "+out.first);
    }
    if(repro)console.log("One request only. Other build results are unknown.");
    logComparison(report);
    return report.passed?0:1;
  }
  if(observed){
    const report=inspectTrace(data,await readCapture(input));
    if(out.html){
      const html=await attachTrace(await loadLab(out.template),report,report.failures[0]??0);
      await writeFile(out.html,html,{flag:"wx"});
    }
    if(out.junit)await writeFile(out.junit,observedXML(report),{flag:"wx"});
    logObserved(report);
    return report.passed?0:1;
  }
  if(scanning){
    const routing=input==="--routing";
    const scan=routing?lungRouting(data):scanFrames(data);
    const xml=routing?routingSuite(scan):scanSuite(scan);
    if(out.junit)await writeFile(out.junit,xml,{flag:"wx"});
    return scan.passed?0:1;
  }
  const report=demo?makeCase(data,input==="matched"?defaults:example(data,defaults,input)):
    verifyCase(data,JSON.parse(await readFile(input,"utf8")));
  if(out.junit)await writeFile(out.junit,junit(report),{flag:"wx"});
  for(const [key,r] of Object.entries(report.checks)){
    const {expected,shown}=r;
    console.log(`${r.passed?"PASS":"FAIL"} ${key}  PID ${shown.pid}  requested ${expected.time_ms} ms  displayed ${shown.time_ms} ms  ${r.age_ms} ms old`);
    if(!r.passed)console.log(`  ${expected.value} vs ${shown.value} ${channels[key].units}  rounded display ${r.sameDisplay?"matches":"differs"}`);
  }
  return report.passed?0:1;
}
try{process.exitCode=await main(process.argv.slice(2));}
catch(error){console.error("Invalid replay or command. "+error.message);process.exitCode=2;}
