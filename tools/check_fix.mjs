#!/usr/bin/env node
// Offline CI gate. No application code is run and no network is needed.
import {argsOf,digest,saveNew} from "./watchdog_io.mjs";
import {validationFiles,loadProof,exampleBytes as read} from "./validation_files.mjs";
import {archive} from "../web/organ-order-kit.js";
import {reviewFile,readReviewExamples} from "../web/delivery-review.js";
import {fixFile,readFixExamples,fixExample,prefixFiles} from "../web/delivery-validation-example.js";
import {fixReport,fixChanges,fixMarkdown,fixHTML,fixJUnit,verdictText}
  from "../web/delivery-validation.js";

const usage=`Usage: node tools/check_fix.mjs (--input validation.json | --example trial|guard)
  [--zip FILE [--prefix 255|256|257]] [--capture FILE]
  [--original old.h] [--candidate new.h] [--packets packets.csv]
  [--trace trace.json [--repeat-trace repeat.json]]
  [--require-qnx] [--html FILE] [--report FILE] [--changes FILE]
  [--junit FILE] [--markdown FILE]

Rescore the original and replacement on both the reduced and full input.
For recorded examples, --zip saves a C test for an independently run
prefix (default 256). --capture saves the complete validation.json.
Require complete host and target observations with --require-qnx.
Check source headers and the original capture against the tested digests
with --original, --candidate and --packets. No header is executed.
Use --trace to verify every reply against the direct QNX run. A repeat
must cover the same input, use the same program and have a different log.
Use fresh output paths. Exit 0 for a pass, 1 for a failed replacement,
2 for invalid arguments, files or missing evidence.`;
async function main(){
  const args=argsOf(process.argv.slice(2),["--input","--example","--zip","--prefix","--capture","--original","--candidate","--packets",
    "--html","--junit","--report","--markdown","--changes","--trace","--repeat-trace"],
    ["--help","--require-qnx"]);
  if(args["--help"]){console.log(usage);return;}
  const variant=args["--example"],input=args["--input"],prefix=args["--prefix"]??"256";
  if(!!input===!!variant||variant&&!["trial","guard"].includes(variant)||
    !variant&&(args["--zip"]||args["--capture"])||args["--prefix"]&&!args["--zip"]||
    !/^25[567]$/.test(prefix))throw Error(usage);
  const example=variant?await fixExample(await readFixExamples(await read(fixFile),digest),variant,
    await readReviewExamples(await read(reviewFile),digest),await loadProof(),digest):null;
  const result=await validationFiles({file:input,example,original:args["--original"],candidate:args["--candidate"],
    trace:args["--trace"],repeatTrace:args["--repeat-trace"],
    capture:args["--packets"],requirement:args["--require-qnx"]?"host-qnx":null});
  const report=fixReport(result);
  const outputs=[["--zip",r=>archive(prefixFiles(r,Number(prefix)))],
    ["--capture",r=>JSON.stringify(r.example.data)+"\n"],["--html",fixHTML],["--junit",fixJUnit],["--changes",fixChanges],
    ["--markdown",fixMarkdown],["--report",()=>JSON.stringify(report,null,2)+"\n"]];
  await saveNew(outputs.filter(([name])=>args[name]).map(([name,build])=>[args[name],build(result)]));
  for(const key of ["reduced","full"])for(const s of report[key].sides){
    console.log(`${key} / ${s.system} / ${report[key].packets} packets    ${s.pass?"PASS":"FAIL"}    ${s.fixed} fixed, ${s.new_errors} new, ${s.remaining} remaining`+
      (s.first?`    first error at CSV line ${s.first.csv_line}`:""));
  }
  if(report.header_files_matched.length)console.log("Source matched · "+report.header_files_matched.join(" and "));
  if(report.capture_file_matched)console.log("Capture matched.");
  if(result.ipc)console.log("QNX logs matched · "+result.ipc.logs.length+" × "+result.ipc.packets+" replies");
  console.log(verdictText(result));
  process.exitCode=result.pass?0:1;
}
try{await main();}catch(error){console.error(error.message);process.exitCode=2;}
