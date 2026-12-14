#!/usr/bin/env node
// Review existing test artifacts without compiling or executing the tested program.
import {fileURLToPath} from "node:url";
import {reviewFiles} from "./review_files.mjs";
import {argsOf,bounded,saveNew,digest} from "./watchdog_io.mjs";
import {deliveryProof,deliveryFile,displayChanges} from "../web/delivery-data.js";
import {reviewFile,readReviewExamples,reviewExample,
  programMatches,reviewReport,reviewMarkdown,reviewHTML} from "../web/delivery-review.js";

const usage=`Usage: node tools/review_build.mjs --ctest build/qnx.json [--after fixed/qnx.json]
       node tools/review_build.mjs --receiver output/receiver.json
       node tools/review_build.mjs --example counter|limit|fixed
       [--input capture.csv] [--require qnx|host-qnx]
       [--program test-bin] [--other-program first-bin]
       [--html review.html] [--markdown review.md]
       [--json review.json] [--changes changes.csv]

CTest pairs a JSON receipt with the CSV of the same stem. --after uses the
second build for the gate. An explicit host/QNX pair always requires both.
The Python receiver test uses host.csv and, for a target run, qnx.csv.
Supply --input for the exact capture, including any prior display column.
--program checks the single, After or QNX test executable. --other-program
checks Before or Host in a pair. --require qnx needs a QNX result. Use
--require host-qnx to insist on both platforms. Reports only write new
files. No receiver code runs. Exit 0 passes, 1 means a display mismatch
and 2 means invalid, inconsistent or unreadable input.`;
const evidence=name=>bounded(fileURLToPath(new URL("../evidence/"+name,import.meta.url)),65536);

async function main(){
  const o=argsOf(process.argv.slice(2),["--ctest","--after","--receiver","--example","--input",
    "--require","--program","--other-program","--html","--markdown","--json","--changes"],["--help"]);
  if(o["--help"]){console.log(usage);return 0;}
  const kind=o["--example"];
  let example;
  if(kind){
    if(!["counter","limit","fixed"].includes(kind))throw Error(usage);
    const proof=await deliveryProof(await evidence(deliveryFile),digest);
    example=await reviewExample(await readReviewExamples(await evidence(reviewFile),digest),kind,proof,digest);
  }
  const result=await reviewFiles({example,ctest:o["--ctest"],after:o["--after"],receiver:o["--receiver"],
    input:o["--input"],program:o["--program"],other:o["--other-program"],requirement:o["--require"]});
  if(o["--changes"]&&!result.pair)throw Error("--changes needs two builds.");
  const report=reviewReport(result);
  await saveNew([[o["--html"],reviewHTML(result)],[o["--markdown"],reviewMarkdown(result)],
    [o["--json"],JSON.stringify(report,null,2)+"\n"],[o["--changes"],o["--changes"]&&displayChanges(result.pair)]]);
  console.log("Matched display CSVs, generated C test and verdicts on "+result.packets+" arrivals.");
  if(!report.input_verified)console.log("Original capture hash unchecked. Supply --input to verify it.");
  for(const s of result.sides)if(programMatches(s))console.log(s.name+" program matched the recorded SHA-256.");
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
