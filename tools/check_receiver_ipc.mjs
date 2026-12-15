#!/usr/bin/env node
// Offline replay of a two-process QNX trace. No user code is executed.
import {fileURLToPath} from "node:url";
import {argsOf,bounded,digest,saveNew} from "./watchdog_io.mjs";
import {loadProof,exampleBytes as read,validationFiles} from "./validation_files.mjs";
import {archive} from "../web/organ-order-kit.js";
import {reviewFile,readReviewExamples} from "../web/delivery-review.js";
import {fixFile,readFixExamples,fixExample} from "../web/delivery-validation-example.js";
import {ipcFile,readExampleIPC,exampleTraces,readReceiverIPC,matchIPC,maxIPCBytes,ipcSummary,ipcPerfetto,ipcHTML,ipcFiles}
  from "../web/delivery-ipc.js";

const usage=`Usage: node tools/check_receiver_ipc.mjs (--input trace.json | --example trial|guard)
  [--validation validation.json] [--capture FILE] [--repeat] [--short] [--zip FILE] [--perfetto FILE]
  [--report FILE] [--csv FILE] [--html FILE]

Compare the reply log with the guard. --validation also checks this prefix
against the direct QNX candidate. For recorded examples, --repeat selects
the second run, --short selects 257 packets, --capture writes trace.json
and --zip saves the source kit. New output files only. Exit 0 on pass,
1 on a display mismatch, 2 on
invalid evidence or setup. Timing is descriptive and never gates correctness.`;

async function main(){
  const args=argsOf(process.argv.slice(2),["--input","--example","--zip","--validation","--perfetto",
    "--report","--csv","--html","--capture"],["--repeat","--short","--help"]);
  if(args["--help"]){console.log(usage);return;}
  const mode=args["--example"];
  if(!!mode===!!args["--input"]||mode&&!["trial","guard"].includes(mode)||
    !mode&&(args["--capture"]||args["--repeat"]||args["--zip"]||args["--short"]))throw Error(usage);
  const proof=await loadProof();
  let trace,example;
  if(mode){
    const records=await readFixExamples(await read(fixFile),digest);
    const raw=await bounded(fileURLToPath(new URL("../evidence/"+ipcFile,import.meta.url)),1024*1024);
    const set=await readExampleIPC(raw,records,proof,digest);
    const result=await fixExample(records,mode,await readReviewExamples(await read(reviewFile),digest),proof,digest);
    example={...result.example,probe:set.probe,focus:255};
    const recordings=args["--short"]?set[mode]:await exampleTraces(set,result,proof,digest);
    trace=recordings[args["--repeat"]?1:0];
    matchIPC(trace,result);
  }else trace=await readReceiverIPC(await bounded(args["--input"],maxIPCBytes),proof,digest);
  if(args["--validation"]){
    const validation=await validationFiles({file:args["--validation"],requirement:"host-qnx"});
    matchIPC(trace,validation);
    console.log("Matched the direct QNX candidate, input prefix and each display.");
  }
  const report=ipcSummary(trace);
  const outputs=[["--zip",()=>archive(ipcFiles(trace,example))],["--perfetto",()=>ipcPerfetto(trace)],
    ["--capture",()=>JSON.stringify(trace.record)+"\n"],
    ["--report",()=>JSON.stringify(report,null,2)+"\n"],["--csv",()=>trace.csv],
    ["--html",()=>ipcHTML(trace,example?.focus)]];
  await saveNew(outputs.filter(([name])=>args[name]).map(([name,build])=>[args[name],build()]));
  console.log("QNX 8.0 · client "+report.client+" · receiver "+report.receiver+" · "+report.packets+
    " round trips · "+report.display_mismatches+" display errors");
  if(report.first){
    const f=report.first;
    console.log("First mismatch at CSV line "+f.csv_line+". Received "+f.sequence+
      ", expected "+(f.expected??"blank")+", returned "+(f.displayed??"blank")+".");
  }
  process.exitCode=report.pass?0:1;
}
try{await main();}catch(error){console.error(error.message);process.exitCode=2;}
