// Grade a pure 8-bit display guard against captured schedules and all ID pairs.
import {readFile,lstat} from "node:fs/promises";
import {decodeRecordings} from "../web/organ-data.js";
import {orderFiles,readOrder,confirmOrders} from "../web/organ-order.js";
import {readRolloverProof,rolloverFile} from "../web/organ-order-wrap-proof.js";
import {rolloverRules,rollover,readCounterDump,counterDump,pairCheck} from "../web/organ-order-wrap.js";
import {counterSummary,counterCase,counterPair} from "../web/organ-order-wrap-c.js";
import {counterSelection,counterJUnit,candidateSource,counterReport,counterKit} from "../web/organ-order-wrap-tools.js";
import {packageOrder} from "../web/organ-order-report.js";
import {argumentsFor,checkOutputs,digest,saveOutputs} from "./probe_files.mjs";

const usage=`Usage: node tools/check_rollover.mjs [--run 1|2] [--rule plain|changed|next|inclusive|half]
       node tools/check_rollover.mjs --expr "delta > 0 && delta < 128"
       node tools/check_rollover.mjs --observed trace.txt

Grade all 256 starting IDs across 720 QNX orders and all 65,536 ID pairs.
The default 'plain' comparison fails on 255 -> 0. Each --expr comparison
uses current, incoming or delta on the left, a field or 0..255 on the right.
Combine comparisons with &&, || or !(...). No input code runs.

  --start 0..255 --order 1..720   Select a six-reply example (default 255, 36)
  --from 0..255 --to 0..255       Inspect a separate pair, including skipped IDs
  --c-test counter.c              Editable C11 / C++17 offline check
  --dump trace.txt                Decisions and all screens for --observed
  --json report.json              Counts, witnesses and selected example
  --junit results.xml             256 schedule rows and 256 pair rows
  --kit rollover.zip              Source, trace, results, QNX proof and checksums
  --html report.html              With --template ECG-Organ-Replay.html

Use new output files. Exit 0 for a full pass, 1 for differences or 2 for
invalid inputs, arguments or I/O. A passing example alone cannot pass CI.`;

const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");

async function main(args){
  if(args.length===1&&["--help","-h"].includes(args[0])){console.log(usage);return 0;}
  const extensions={"c-test":".c",dump:".txt",json:".json",junit:".xml",kit:".zip",html:".html"};
  const flags=["run","rule","expr","observed","start","order","from","to","template",...Object.keys(extensions)];
  const opts=argumentsFor(args,flags.map(s=>"--"+s),usage);
  const get=k=>opts.get("--"+k);
  function integer(k,min,max,d){
    const s=get(k);
    if(s===undefined)return d;
    if(!/^(0|[1-9]\d{0,2})$/.test(s)||+s<min||+s>max)throw Error(usage);
    return Number(s);
  }
  const start=integer("start",0,255,255),trial=integer("order",1,720,36);
  const run=integer("run",1,2,1),rule=get("rule"),expr=get("expr"),file=get("observed");
  if([rule,expr,file].filter(Boolean).length>1||file&&get("run")||rule&&!Object.hasOwn(rolloverRules,rule)||
    !!get("from")!==!!get("to")||!!get("html")!==!!get("template")||
    Object.entries(extensions).some(([key,ext])=>get(key)&&!get(key).endsWith(ext)))throw Error(usage);
  await checkOutputs(Object.keys(extensions).map(get));
  const data=await decodeRecordings(read,digest);
  const studies=confirmOrders(...await Promise.all(orderFiles.map(async ([name,hash])=>
    readOrder(data,await read(name),hash,digest))));
  const proof=await readRolloverProof(studies,await read(rolloverFile),digest);
  let r;
  if(file){
    const info=await lstat(file);
    if(!info.isFile()||info.size>202000)throw Error("Choose a regular file written with --dump.");
    r=readCounterDump(studies,await readFile(file,"utf8"));
  }else r=expr?rollover(studies[run-1],expr):proof.proofs[run-1][rule||"plain"].result;
  const selected=counterSelection(r),view={tab:"wrap",policy:"versioned",driver:"c",filter:"stale",
    against:"versioned",step:6,trial,start,...selected,
    from:integer("from",0,255,selected.from),to:integer("to",0,255,selected.to)};
  const doc=get("html")&&await packageOrder(await readFile(get("template"),"utf8"),r.study,view,null,digest);
  const source=get("c-test")&&candidateSource(r),dump=get("dump")&&counterDump(r);
  const report=get("json")&&await counterReport(r,view,digest),junit=get("junit")&&counterJUnit(r);
  const kit=get("kit")&&await counterKit(r,view,proof,digest);
  await saveOutputs([[get("html"),doc],[get("c-test"),source],[get("dump"),dump],
    [get("json"),report],[get("junit"),junit],[get("kit"),kit]]);
  const scope=r.rule==="imported"?"Local trace":r.rule==="custom"?"Local model":"Verified QNX C";
  console.log(scope+" | run "+(r.study.capture+1)+" | "+(r.expression??"imported table"));
  console.log(counterCase(r,start,trial).trimEnd());
  console.log("Probe | "+counterPair(r,view.from,view.to).trimEnd());
  if(r.first)console.log("First wrong screen | start "+r.first.current+" order "+r.first.order+" reply "+r.first.step);
  if(r.firstPair){
    const p=pairCheck(r,r.firstPair.current,r.firstPair.incoming);
    console.log("First wrong decision | "+p.kind+" | "+counterPair(r,p.current,p.incoming).trimEnd());
  }
  console.log(counterSummary(r).trimEnd());
  return +!r.passed;
}

try{process.exitCode=await main(process.argv.slice(2));}
catch(err){console.error(err.message);process.exitCode=2;}
