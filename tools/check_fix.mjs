#!/usr/bin/env node
// Offline CI gate. No application code is run and no network is needed.
import {fileURLToPath} from "node:url";
import {ipcFile,readExampleIPC,exampleTraces} from "../web/delivery-ipc.js";
import {limitNotes} from "../web/reply-limit.js";
import {argsOf,bounded,digest,saveNew} from "./watchdog_io.mjs";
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
  [--max-reply-us US [--reply-csv FILE]]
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
An optional --max-reply-us limit requires two full logs. Both runs
must meet the limit, inclusive, at every arrival. Use up to three decimal
places. Examples use the two recorded full logs unless you supply both.
Use fresh output paths. Exit 0 for a pass, 1 for a failed replacement,
2 for invalid arguments, files or missing evidence.`;
async function main(){
  const args=argsOf(process.argv.slice(2),["--input","--example","--zip","--prefix","--capture","--original","--candidate","--packets",
    "--html","--junit","--report","--markdown","--changes","--trace","--repeat-trace","--max-reply-us","--reply-csv"],
    ["--help","--require-qnx"]);
  if(args["--help"]){console.log(usage);return;}
  const variant=args["--example"],input=args["--input"],prefix=args["--prefix"]??"256";
  if(!!input===!!variant||variant&&!["trial","guard"].includes(variant)||
    !variant&&(args["--zip"]||args["--capture"])||args["--prefix"]&&!args["--zip"]||
    !/^25[567]$/.test(prefix))throw Error(usage);
  const records=variant?await readFixExamples(await read(fixFile),digest):null;
  const proof=variant?await loadProof():null;
  const example=variant?await fixExample(records,variant,
    await readReviewExamples(await read(reviewFile),digest),proof,digest):null;
  const recorded=async()=>{
    const raw=await bounded(fileURLToPath(new URL("../evidence/"+ipcFile,import.meta.url)),1024*1024);
    return exampleTraces(await readExampleIPC(raw,records,proof,digest),example,proof,digest);
  };
  const result=await validationFiles({file:input,example,original:args["--original"],candidate:args["--candidate"],
    trace:args["--trace"],repeatTrace:args["--repeat-trace"],
    maxReplyUS:args["--max-reply-us"],exampleTraces:recorded,includeTimings:!!args["--reply-csv"],
    capture:args["--packets"],requirement:args["--require-qnx"]?"host-qnx":null});
  const report=fixReport(result);
  const outputs=[["--zip",r=>archive(prefixFiles(r,Number(prefix)))],
    ["--capture",r=>JSON.stringify(r.example.data)+"\n"],["--html",fixHTML],["--junit",fixJUnit],["--changes",fixChanges],
    ["--reply-csv",r=>r.timings],["--markdown",fixMarkdown],["--report",()=>JSON.stringify(report,null,2)+"\n"]];
  await saveNew(outputs.filter(([name])=>args[name]).map(([name,build])=>[args[name],build(result)]));
  for(const key of ["reduced","full"])for(const s of report[key].sides){
    console.log(`${key} / ${s.system} / ${report[key].packets} packets    ${s.pass?"PASS":"FAIL"}    ${s.fixed} fixed, ${s.new_errors} new, ${s.remaining} remaining`+
      (s.first?`    first error at CSV line ${s.first.csv_line}`:""));
  }
  if(report.header_files_matched.length)console.log("Source matched · "+report.header_files_matched.join(" and "));
  if(report.capture_file_matched)console.log("Capture matched.");
  if(result.ipc)console.log("QNX logs matched · "+result.ipc.logs.length+" × "+result.ipc.packets+" replies");
  if(result.reply)for(const line of limitNotes(result.reply))console.log(line);
  console.log(verdictText(result));
  process.exitCode=report.pass?0:1;
}
try{await main();}catch(error){console.error(error.message);process.exitCode=2;}
