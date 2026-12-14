#!/usr/bin/env node
// Review existing test artifacts without compiling or executing the tested program.
import {fileURLToPath} from "node:url";
import {dirname,join,resolve} from "node:path";
import {argsOf,bounded,saveNew,digest} from "./watchdog_io.mjs";
import {deliveryProof,deliveryFile,maxFile,displayChanges} from "../web/delivery-data.js";
import {reviewFile,readReviewExamples,reviewExample,reviewResults,checkReviewInput,
  reviewReport,reviewMarkdown,reviewHTML} from "../web/delivery-review.js";

const usage=`Usage: node tools/review_build.mjs --ctest build/qnx.json [--after fixed/qnx.json]
       node tools/review_build.mjs --receiver output/receiver.json
       node tools/review_build.mjs --example counter|limit|fixed
       [--input capture.csv] [--html review.html] [--markdown review.md]
       [--json review.json] [--changes changes.csv]

CTest pairs a JSON receipt with the CSV of the same stem. --after uses the
second build for the gate. An explicit host/QNX pair always requires both.
The Python receiver test uses host.csv and, for a target run, qnx.csv.
Supply --input for the exact capture, including any prior display column.
Reports only write new files. No receiver code runs. Exit 0 passes, 1 means
a display mismatch and 2 means invalid, inconsistent or unreadable input.`;
const evidence=name=>bounded(fileURLToPath(new URL("../evidence/"+name,import.meta.url)),65536);

async function load(o){
  if(o["--example"]){
    const kind=o["--example"];
    if(!["counter","limit","fixed"].includes(kind))throw Error(usage);
    const proof=await deliveryProof(await evidence(deliveryFile),digest);
    return reviewExample(await readReviewExamples(await evidence(reviewFile),digest),kind,proof,digest);
  }
  if(o["--receiver"]){
    const path=o["--receiver"],dir=dirname(path),receipt=await bounded(path,16384);
    // Paths are fixed names next to the caller-supplied receipt. Its contents
    // cannot select another directory, a command or any additional filenames.
    let r;
    try{r=JSON.parse(receipt);}catch{}
    if(r?.schema!=="ecg-receiver-run/v1")throw Error("Use receiver.json produced by check_receiver.py.");
    const files=[receipt,await bounded(join(dir,"host.csv"),maxFile)];
    if(r.qnx)files.push(await bounded(join(dir,"qnx.csv"),maxFile));
    return reviewResults(files,digest);
  }
  const files=[];
  for(const path of [o["--ctest"],o["--after"]].filter(Boolean)){
    if(!/\.json$/i.test(path))throw Error("A CTest receipt needs a .json extension.");
    const receipt=await bounded(path,16384);
    let r;
    try{r=JSON.parse(receipt);}catch{}
    if(r?.schema!=="ecg-ctest/v1")throw Error("Use the CTest JSON produced by ECGReceiver.cmake.");
    files.push(receipt,await bounded(path.slice(0,-5)+".csv",maxFile));
  }
  return reviewResults(files,digest);
}

async function main(){
  const o=argsOf(process.argv.slice(2),["--ctest","--after","--receiver","--example","--input",
    "--html","--markdown","--json","--changes"],["--help"]);
  if(o["--help"]){console.log(usage);return 0;}
  if([o["--ctest"],o["--receiver"],o["--example"]].filter(Boolean).length!==1||
      o["--after"]&&!o["--ctest"])throw Error(usage);
  if(o["--ctest"]&&o["--after"]&&resolve(o["--ctest"])===resolve(o["--after"]))
    throw Error("Choose separate receipts for the two builds.");
  const result=await load(o);
  if(o["--input"]){
    await checkReviewInput(result,await bounded(o["--input"],maxFile),digest);
    result.inputMatched=true;
  }
  if(o["--changes"]&&!result.pair)throw Error("--changes needs two builds.");
  const report=reviewReport(result);
  await saveNew([[o["--html"],reviewHTML(result)],[o["--markdown"],reviewMarkdown(result)],
    [o["--json"],JSON.stringify(report,null,2)+"\n"],[o["--changes"],o["--changes"]&&displayChanges(result.pair)]]);
  console.log("Matched display CSVs, generated C test and verdicts on "+result.packets+" arrivals.");
  if(!report.input_verified)console.log("Original capture hash unchecked. Supply --input to verify it.");
  for(const {name,run} of result.sides){
    const i=run.mismatches[0],r=run.rows[i];
    console.log(name+" "+(run.pass?"PASS":"FAIL at CSV line "+(i+2)+", packet "+r.seq+
      ", displayed "+(r.shown??"blank")+", expected "+(r.expected??"blank"))+" ("+run.mismatches.length+(run.mismatches.length===1?" mismatch)":" mismatches)"));
  }
  if(report.comparison)console.log(report.comparison.fixed+" fixed, "+report.comparison.new_mismatches+
    " new, "+report.comparison.remaining+" still wrong.");
  console.log((report.pass?"PASS":"FAIL")+" · "+({after:"after build",both:"host + QNX check",single:"single build"})[report.gate]);
  return report.pass?0:1;
}
try{process.exitCode=await main();}catch(e){console.error(e.message);process.exitCode=2;}
