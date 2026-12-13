// Host verifier for six concurrent QNX requests. Read observations as data.
// Never import or evaluate a renderer supplied by a recording.
import {lstat,readFile} from "node:fs/promises";
import {decodeRecordings} from "../web/organ-data.js";
import {orderFiles,readOrder,confirmOrders,policies,rules,reportFor,observations,readObservations} from "../web/organ-order.js";
import {orderCSV,orderJUnit,orderTrace,orderTest} from "../web/organ-order-tools.js";
import {packageOrder} from "../web/organ-order-report.js";
import {argumentsFor,checkOutputs,digest,saveOutputs} from "./probe_files.mjs";

const usage=`Usage: node tools/check_order.mjs --list [--receipt qnx.json]
       node tools/check_order.mjs --policy arrival|panel|batch|versioned [--test renderer.test.mjs]
       node tools/check_order.mjs --observed frames.json

Optional for either check
  --receipt qnx.json    Verify one local capture. Otherwise verify both bundled runs.
  --junit result.xml    One test per order
  --csv results.csv     All 4,320 completions and visible frames
  --save frames.json    Only the six panel snapshots per order and input identifiers
  --html report.html    Open offline with --template build/ECG-Organ-Replay.html
  --trace ipc.json      Perfetto slices for the QNX data calls and echo receipts

All output files must be new. Exit 0 for pass or list, 1 for a failed rendering
contract, 2 for invalid evidence, usage or I/O.`;
const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");
async function local(path){
  const meta=await lstat(path);
  if(!meta.isFile() || meta.size>1048576)throw Error("Choose a regular file up to 1 MiB.");
  return (await readFile(path,"utf8")).replace(/^\uFEFF/,"");
}

function print(report){
  const r=report.counts;
  console.log(report.policy+" | "+report.passed+"/720 pass | "+r.mixed+" mixed | "+
    r.backward+" backwards | "+r.stale+" old at end | "+r.early+" early");
}

async function main(args){
  if(args.length===1 && ["--help","-h"].includes(args[0])){console.log(usage);return 0;}
  const list=args[0]==="--list";
  const opts=argumentsFor(list?args.slice(1):args,list?["--receipt"]:
    ["--policy","--observed","--receipt","--junit","--test","--trace","--csv","--save","--html","--template"],usage);
  const get=k=>opts.get("--"+k);
  const policy=get("policy"),observed=get("observed"),receipt=get("receipt"),test=get("test");
  const junit=get("junit"),trace=get("trace"),csv=get("csv"),save=get("save");
  if(!list && (!!policy===!!observed || policy&&!policies.includes(policy) ||
      test&&(!policy || !test.endsWith(".test.mjs")) || save&&!save.endsWith(".json")))throw Error(usage);
  const html=get("html"),template=get("template");
  if(!!html!==!!template || html&&!html.endsWith(".html"))throw Error(usage);
  await checkOutputs([junit,trace,csv,save,test,html]);
  const data=await decodeRecordings(read,digest);
  const runs=receipt?[await readOrder(data,await local(receipt),null,digest)]:
    confirmOrders(...await Promise.all(orderFiles.map(async ([file,hash])=>readOrder(data,await read(file),hash,digest))));
  const doc=observed?JSON.parse(await local(observed)):null;
  const study=observed?runs.find(r=>r.hash===doc?.capture_sha256):runs[0];
  if(!study)throw Error("The host recording does not match a verified QNX capture.");
  console.log((receipt?"Verified local capture":"Two matching QNX runs")+" | 720 controlled orders per run | "+study.hash);
  if(list){
    for(const key of policies)print(reportFor(study,key));
    return 0;
  }
  const report=observed?readObservations(study,doc):reportFor(study,policy);
  print(report);
  for(const [k,rule] of Object.entries(rules)){
    const i=report.results.findIndex(x=>x.flags[k]);
    if(i<0)continue;
    const example=report.results[i];
    console.log(rule+" | order "+(i+1)+" step "+example.flags[k]+" | "+example.frames.join(" "));
  }
  const first=report.results.findIndex(t=>!t.pass);
  const view={policy:report.policy,trial:first<0?36:first+1,step:first<0?6:report.results[first].first,tab:"replay",filter:"any"};
  const page=html&&await packageOrder(await readFile(template,"utf8"),study,view,observed?report:null,digest);
  await saveOutputs([[html,page],[test,test&&orderTest(study,policy)],[save,save&&observations(study,report)],
    [junit,junit&&orderJUnit(study,report)],[csv,csv&&orderCSV(study,report)],[trace,trace&&orderTrace(study)]]);
  return report.passed===720?0:1;
}

try{process.exitCode=await main(process.argv.slice(2));}
catch(e){console.error(e.message);process.exitCode=2;}
