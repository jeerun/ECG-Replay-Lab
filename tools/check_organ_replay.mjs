#!/usr/bin/env node
// Reconstruct the exported frame with the recordings in this checkout.
// Usage: node tools/check_organ_replay.mjs case.json [--junit result.xml]
import {createHash} from "node:crypto";
import {lstat,readFile,writeFile} from "node:fs/promises";
import {channels,decodeRecordings,defaults,example,lungRouting,makeCase,scanFrames,verifyCase} from "../web/organ-data.js";

import {attachTrace,inspectTrace,maxTraceBytes,observedXML} from "../web/organ-trace.js";
import {resolve} from "node:path";

const usage="Usage: node tools/check_organ_replay.mjs (case.json | --observed readouts.json | --scan | --routing | --demo heart|lungs|brain|matched) [--junit new-file.xml] [--html report.html [--template lab.html]] (HTML for --observed only)";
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

async function outputs(args,observed){
  const files=new Map();
  for(let i=0;i<args.length;i+=2){
    const option=args[i],value=args[i+1];
    if((option!=="--junit" && !(observed && ["--html","--template"].includes(option))) ||
       files.has(option) || !value || value.startsWith("--"))throw Error(usage);
    files.set(option,value);
  }
  const junit=files.get("--junit"),html=files.get("--html"),template=files.get("--template");
  if(template && !html)throw Error(usage);
  if(html && junit && resolve(html)===resolve(junit))throw Error("Choose separate HTML and JUnit paths.");
  for(const file of [html,junit].filter(Boolean)){
    try{await lstat(file);}
    catch(error){if(error.code==="ENOENT")continue;throw error;}
    throw Error("Choose a new output file. Already exists: "+file);
  }
  return {junit,html,template};
}

async function loadLab(template){
  if(template)return readFile(template,"utf8");
  try{return await readFile(new URL("../build/ECG-Organ-Replay.html",import.meta.url),"utf8");}
  catch{throw Error("Build the offline lab first with python tools/build_organ_offline.py or use --template lab.html.");}
}
async function main(args) {
  const observed=args[0]==="--observed";
  const scanning=args[0]==="--scan" || args[0]==="--routing";
  const demo=args[0]==="--demo";
  const input=demo||observed?args[1]:args[0];
  const rest=args.slice(demo||observed?2:1);
  if(!input || (!scanning && input.startsWith("--")) ||
    (demo && input!=="matched" && !Object.hasOwn(channels,input)))throw Error(usage);
  const out=await outputs(rest,observed);
  const data=await decodeRecordings(file=>readFile(new URL("../evidence/"+file,import.meta.url),"utf8"),
    text=>createHash("sha256").update(text).digest("hex"));
  if(observed){
    const raw=await readFile(input);
    if(raw.length>maxTraceBytes)throw Error("Choose a readouts file up to 8 MiB.");
    const report=inspectTrace(data,JSON.parse(raw.toString("utf8").replace(/^\uFEFF/,"")));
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
