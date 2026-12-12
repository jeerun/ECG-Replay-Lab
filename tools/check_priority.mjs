#!/usr/bin/env node
// Host gate for one channel and workload. Other cells remain in the CSV and trace.
import {readFile} from "node:fs/promises";
import {argumentsFor,checkOutputs,digest,openStudy,saveOutputs} from "./probe_files.mjs";
import {packageExperiment} from "../web/organ-experiment.js";
import {verifyPriority,priorityFile,priorityRepeat,pairPriority,patternAt,patternJUnit,bandsCSV,
  policies,loads,validBudget,comparePriority,
  priorityCSV,priorityJUnit,priorityTrace} from "../web/organ-priority-data.js";

const usage="node tools/check_priority.mjs [--verify capture.json] [--record original|repeat|pair] [--policy inherit|fixed] [--load busy|idle] [--budget-us 4000] [--run 1] [--csv new.csv] [--junit new.xml] [--trace new.trace.json] [--html new.html [--template lab.html]]";
const ms=t=>(t/1e6).toFixed(6)+" ms";

async function main(args){
  const opts=argumentsFor(args,["--verify","--record","--policy","--load","--budget-us","--run","--csv","--junit",
    "--trace","--html","--template"],usage);
  const record=opts.get("--record")||"original",input=opts.get("--verify");
  const policy=opts.get("--policy")||"inherit",load=opts.get("--load")||"busy";
  const run=Number(opts.get("--run")||1),budget=Number(opts.get("--budget-us")||4000);
  const csv=opts.get("--csv"),xml=opts.get("--junit"),trace=opts.get("--trace"),html=opts.get("--html");
  const template=opts.get("--template")||"build/ECG-Organ-Replay.html";
  if(!["original","repeat","pair"].includes(record) ||
     (record==="pair" && ["--load","--policy","--trace","--run"].some(k=>opts.has(k))) ||
     (record!=="pair" && input && opts.has("--record")) ||
     !policies.includes(policy) || !loads.includes(load) || !validBudget(budget) ||
     (opts.has("--budget-us") && String(budget)!==opts.get("--budget-us")) ||
     (opts.has("--run") && (!(trace||html) || !Number.isInteger(run) || String(run)!==opts.get("--run"))) ||
     (opts.has("--template") && !html))throw Error(usage);
  await checkOutputs([csv,xml,trace,html]);
  const second=()=>openStudy(input,priorityRepeat,(raw,heart,bundled,digest)=>
    verifyPriority(raw,heart,bundled,digest,bundled?"repeat":"local"));
  if(record==="pair"){
    const pair=pairPriority(await openStudy(null,priorityFile,verifyPriority),await second());
    const outcome=patternAt(pair,budget),report=patternJUnit(pair,budget);
    const view={test:"priority",record,budget,focus:"all",exception:1};
    const page=html?await packageExperiment(await readFile(template,"utf8"),pair,view,digest):null;
    await saveOutputs([[html,page],[csv,csv?bandsCSV(pair):null],[xml,report.xml]]);
    console.log(`QNX priority pattern | ${pair.bundled?"archived repeat":"local repeat (origin unverified)"} | ${report.tests} calls | only busy / fixed should miss`);
    console.log(`Common whole-us budgets: ${pair.low<=pair.high?pair.low+".."+pair.high:"none"}`);
    console.log(`${report.failures?"FAIL":"PASS"} at ${budget} us | original ${outcome.original} exceptions | repeat ${outcome.repeat} exceptions`);
    if(report.failures){
      const {key,run,call:c}=outcome.exceptions[0];
      console.log(`First exception: ${key} run ${run} / ${c.load} / ${c.policy} / ${c.total} ns`);
    }
    return Number(report.failures>0);
  }
  const study=record==="repeat"?await second():await openStudy(input,priorityFile,verifyPriority);
  if(run<1 || run>study.runs.length)throw Error("Select a recorded run.");
  const summary=comparePriority(study,load,budget),report=priorityJUnit(study,load,policy,budget);
  const view={test:"priority",record:study.record,policy,load,run,budget,at:summary.limit,zoom:"pair"};
  const page=html?await packageExperiment(await readFile(template,"utf8"),study,view,digest):null;
  await saveOutputs([[html,page],[csv,csv?priorityCSV(study,budget):null],
    [trace,trace?priorityTrace(study,run,budget):null],[xml,report.xml]]);
  console.log(`${study.bundled?"Recorded QNX 8.0.0 / "+study.record:"Local file (origin unverified)"} | ${summary.count} runs | ${summary.count*4} MsgSend calls | CPU 0`);
  for(const name of policies){
    const s=summary[name];
    console.log(`${name} / ${load} | median ${ms(s.median)} | p95 ${ms(s.p95)} | ${s.misses}/${summary.count} over ${budget} us`);
  }
  console.log(`${report.failures?"FAIL":"PASS"} ${policy} / ${load} | ${report.tests-report.failures} of ${report.tests} replies within budget`);
  return Number(report.failures>0);
}

try{process.exitCode=await main(process.argv.slice(2));}
catch(e){console.error("Priority verification failed:",e.message);process.exitCode=2;}
