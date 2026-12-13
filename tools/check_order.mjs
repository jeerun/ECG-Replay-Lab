// Host verifier for six concurrent QNX requests. Read observations as data.
// Never import or evaluate a renderer supplied by a recording.
import {lstat,readFile} from "node:fs/promises";
import {decodeRecordings} from "../web/organ-data.js";
import {orderFiles,readOrder,confirmOrders,policies,panelNames,rules,reportFor,holdOnePaint,observations,readObservations} from "../web/organ-order.js";
import {orderCSV,orderJUnit,orderTrace,orderTest} from "../web/organ-order-tools.js";
import {compareScreens,readReferences,referenceFile} from "../web/organ-order-reference.js";
import {orderCTest} from "../web/organ-order-c.js";
import {caseSource,frameCase,frameDiffFile,readFrameProof} from "../web/organ-order-case.js";
import {packageOrder} from "../web/organ-order-report.js";
import {patchFile,readPatchProof} from "../web/organ-order-patch.js";
import {argumentsFor,checkOutputs,digest,saveOutputs} from "./probe_files.mjs";

const usage=`Usage: node tools/check_order.mjs --list [--receipt qnx.json | --reference native.json | --frame-proof checks.json | --patch-proof patch.json]
       node tools/check_order.mjs --policy arrival|panel|batch|versioned [--test renderer.test.mjs]
       node tools/check_order.mjs --observed frames.json
       node tools/check_order.mjs --scenario hold --repro frame-repro.c

  --run 1|2             Choose a bundled capture for --policy or --scenario
  --scenario hold       Hold the fifth host paint on order 36
  --repro output.c      Replay one order through the first different callback
  --order 1..720        Select the order for --repro (first difference or 36)
For --scenario or --repro the default --against is versioned. A C prefix
compares only its selected callbacks. The CLI still checks all 720 orders.

For a built-in policy, --c-test renderer.c also exports a C11 / C++17 test.
For the two bundled captures, --against POLICY compares every callback to a
recorded QNX C replay. A difference fails the check in addition to the four
screen rules. --list --reference native.json verifies a new local C replay.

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
  const opts=argumentsFor(list?args.slice(1):args,list?["--receipt","--reference","--frame-proof","--patch-proof"]:
    ["--policy","--observed","--scenario","--repro","--order","--run","--receipt","--junit","--test","--c-test","--against","--reference","--trace","--csv","--save","--html","--template"],usage);
  const get=k=>opts.get("--"+k);
  const policy=get("policy"),observed=get("observed"),receipt=get("receipt"),test=get("test"),native=get("c-test");
  const junit=get("junit"),trace=get("trace"),csv=get("csv"),save=get("save");
  const run=get("run");
  const scenario=get("scenario"),repro=get("repro"),order=get("order");
  if(!list && ([policy,observed,scenario].filter(Boolean).length!==1 || policy&&!policies.includes(policy) ||
      run&&(receipt||observed||!["1","2"].includes(run)) ||
      scenario&&scenario!=="hold" || repro&&!repro.endsWith(".c") ||
      order&&(!repro||!/^[1-9]\d{0,2}$/.test(order)||Number(order)>720) ||
      test&&(!policy || !test.endsWith(".test.mjs")) ||
      native&&(!policy || !native.endsWith(".c")) || save&&!save.endsWith(".json")))throw Error(usage);
  const against=get("against")||((repro||scenario)?"versioned":null),reference=get("reference");
  const proof=get("frame-proof"),patch=get("patch-proof");
  if(proof&&patch||(proof||patch)&&(receipt||reference)||against&&!policies.includes(against) || reference&&!list ||
     receipt&&(reference||against))throw Error(usage);
  const html=get("html"),template=get("template");
  if(!!html!==!!template || html&&!html.endsWith(".html"))throw Error(usage);
  await checkOutputs([junit,trace,csv,save,test,native,html,repro]);
  const data=await decodeRecordings(read,digest);
  const runs=receipt?[await readOrder(data,await local(receipt),null,digest)]:
    confirmOrders(...await Promise.all(orderFiles.map(async ([file,hash])=>readOrder(data,await read(file),hash,digest))));
  const doc=observed?JSON.parse(await local(observed)):null;
  const study=observed?runs.find(r=>r.hash===doc?.capture_sha256):runs[Number(run||1)-1];
  if(!study)throw Error("The host recording does not match a verified QNX capture.");
  console.log((receipt?"Verified local capture":"Two matching QNX runs")+" | 720 controlled orders per run | "+study.hash);
  const nativeReports=(!receipt&&(list||against))?
    await readReferences(runs,reference?await local(reference):await read(referenceFile),digest,reference?null:undefined):null;
  if(nativeReports)console.log("QNX C replay | "+(reference?"local":"bundled")+
    " | 8 executions verified | 34,560 screens matched");
  if(list){
    if(!receipt&&!reference){
      await readFrameProof(runs,nativeReports,proof?await local(proof):await read(frameDiffFile),digest,proof?null:undefined);
      console.log("QNX frame diff | "+(proof?"local":"bundled")+" | 2 C sources verified | 6 checks matched");
      await readPatchProof(runs,nativeReports,patch?await local(patch):await read(patchFile),digest,patch?null:undefined);
      console.log("QNX patch | "+(patch?"local":"bundled")+" | 6 prefix and 8 swap checks matched | 4 renderer executables verified");
    }
    for(const key of policies)print(reportFor(study,key));
    return 0;
  }
  const report=observed?readObservations(study,doc):scenario?holdOnePaint(study):reportFor(study,policy);
  print(report);
  const baseline=against&&nativeReports[runs.indexOf(study)][against];
  const comparison=against&&compareScreens(report,baseline.report);
  if(comparison){
    const {first,changed,orders}=comparison;
    console.log("Against QNX "+against+" | "+changed+"/4320 screens differ in "+orders+" orders");
    if(first)console.log("First difference | order "+first.trial+" step "+first.step+
      " | host "+first.visible+" | QNX "+first.reference);
  }
  for(const [k,rule] of Object.entries(rules)){
    const i=report.results.findIndex(x=>x.flags[k]);
    if(i<0)continue;
    const example=report.results[i];
    console.log(rule+" | order "+(i+1)+" step "+example.flags[k]+" | "+example.frames.join(" "));
  }
  const first=report.results.findIndex(t=>!t.pass);
  const view={policy:report.policy,trial:first<0?36:first+1,step:first<0?6:report.results[first].first,
    tab:against?"host":"replay",filter:"any",...(against?{against}:{}),...(native?{driver:"c"}:{})};
  if(scenario)view.scenario=scenario;
  let source;
  if(repro){
    const n=Number(order)||comparison.first?.trial||36;
    const {length,first,shared,consistent,actual,expected}=frameCase(study,report,baseline,n);
    Object.assign(view,{tab:"diff",trial:n,step:length});
    const at=length-1;
    if(first&&actual[at][1]===expected[at][1])
      view.organ=panelNames.find((_,i)=>actual[at][i]!==expected[at][i]);
    console.log("C replay | order "+n+" | "+length+"/6 replies | "+(first?"first difference":"match")+
      " | "+consistent+"/"+shared+" host histories agree on this prefix");
    source=caseSource(study,report,baseline,n,scenario);
  }
  const page=html&&await packageOrder(await readFile(template,"utf8"),study,view,observed||scenario?report:null,digest,nativeReports);
  await saveOutputs([[html,page],[repro,source],[test,test&&orderTest(study,policy)],
    [native,native&&orderCTest(study,policy)],[save,save&&observations(study,report)],
    [junit,junit&&orderJUnit(study,report,baseline)],[csv,csv&&orderCSV(study,report)],[trace,trace&&orderTrace(study)]]);
  return report.passed===720&&!comparison?.changed?0:1;
}

try{process.exitCode=await main(process.argv.slice(2));}
catch(e){console.error(e.message);process.exitCode=2;}
