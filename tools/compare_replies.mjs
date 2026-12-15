#!/usr/bin/env node
// Compare two captures of the same QNX receiver. No receiver code is executed.
import {join} from "node:path";
import {argsOf,bounded,digest,saveNew} from "./watchdog_io.mjs";
import {loadProof,validationFiles} from "./validation_files.mjs";
import {readReceiverIPC,maxIPCBytes} from "../web/delivery-ipc.js";
import {replyLimitNS,replyLimitUS} from "../web/reply-limit.js";
import {compareCaptures,comparisonCSV,comparisonHTML} from "./reply_comparison.mjs";

const usage=`Usage: node tools/compare_replies.mjs --input validation.json
       --before DIR --after DIR --max-reply-us NUMBER
       [--html comparison.html] [--report comparison.json] [--csv arrivals.csv]

Each directory must contain trace.json and trace-repeat.json from
tools/trace_receiver.py --repeat. Supply a complete validation for the
same QNX receiver. The two pairs must have four distinct log digests,
one reported executable and identical inputs, age limits and displays.

The limit is inclusive and applies to each recorded MsgSend round trip.
Exit 0 if display checks and all four runs pass, 1 for a recorded failure
in either capture, 2 for invalid input or setup. New output files only.`;

async function main(argv){
  if(argv.length===1&&argv[0]==="--help"){console.log(usage);return;}
  const required=["--input","--before","--after","--max-reply-us"];
  const args=argsOf(argv,[...required,"--html","--report","--csv"],[]);
  if(required.some(key=>!args[key]))throw Error(usage);
  const limit=replyLimitNS(args["--max-reply-us"]);
  const validation=await validationFiles({file:args["--input"],requirement:"host-qnx"});
  const proof=await loadProof();
  async function loadPair(dir){
    const traces=[];
    for(const file of ["trace.json","trace-repeat.json"]){
      const raw=await bounded(join(dir,file),maxIPCBytes);
      traces.push(await readReceiverIPC(raw,proof,digest));
    }
    return traces;
  }
  const before=await loadPair(args["--before"]),after=await loadPair(args["--after"]);
  const result=compareCaptures(validation,before,after,limit);
  const summary=result.summary;
  const outputs=[["--html",comparisonHTML],["--report",()=>JSON.stringify(summary,null,2)+"\n"],
    ["--csv",comparisonCSV]];
  await saveNew(outputs.filter(([key])=>args[key]).map(([key,generate])=>[args[key],generate(result)]));
  console.log("QNX 8.0 · 4 matching receiver runs · "+summary.packets_per_run+" arrivals each");
  console.log("Display checks "+(summary.display_pass?"PASS":"FAIL")+" · Reply limit "+replyLimitUS(limit)+" µs");
  for(const label of ["before","after"]){
    const s=summary[label];
    console.log((label==="before"?"Before":"After")+" · "+s.over_limit+" of "+s.replies+" replies late");
  }
  const c=summary.arrivals;
  console.log("Late arrivals · Before only "+c.before_only+" · Both "+c.both+" · After only "+c.after_only);
  const first=summary.first_issue;
  if(first)console.log("First issue in the full comparison at CSV line "+first.csv_line+", packet #"+first.sequence+".");
  if(!summary.before.pass&&summary.after.pass)console.log("The new timing check passed. The earlier delay remains in the evidence.");
  console.log(summary.pass?"All display checks and four recorded runs passed.":"At least one recorded check failed.");
  process.exitCode=summary.pass?0:1;
}
try{await main(process.argv.slice(2));}
catch(error){console.error(error.message);process.exitCode=2;}
