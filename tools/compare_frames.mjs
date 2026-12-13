// Compare two sets of visible screens without loading renderer code.
import {readFile,lstat} from "node:fs/promises";
import {decodeRecordings} from "../web/organ-data.js";
import {orderFiles,readOrder,confirmOrders,reportFor,readObservations} from "../web/organ-order.js";
import {readReferences,referenceFile} from "../web/organ-order-reference.js";
import {compareBuilds,buildDelta,shiftedPaint} from "../web/organ-order-patch.js";
import {patchKit} from "../web/organ-order-kit.js";
import {packageOrder} from "../web/organ-order-report.js";
import {orderJUnit} from "../web/organ-order-tools.js";
import {argumentsFor,checkOutputs,digest,saveOutputs} from "./probe_files.mjs";

const usage=`Usage: node tools/compare_frames.mjs [--run 1|2] [--scenario shift]
       node tools/compare_frames.mjs --before before.json --after after.json

Without files, replay the whole-frame and revision-checked C renderers.
Both builds must use one bundled QNX capture. Each screen is compared
with its recorded versioned C reference, even if all four local rules pass.

  --scenario shift     Move a simulated late paint between orders 36 and 34
  --order 1..720       Focus the report and C prefix on one order
  --json changes.json  All differing callbacks, their inputs and transitions
  --junit after.xml    Strict gate for the second build
  --kit patch.zip      C replay, observations, results and checksums
  --html report.html   Interactive report with --template ECG-Organ-Replay.html

Use new paths for all outputs. Exit 0 if every screen of the second build
matches, 1 if any difference remains, 2 on invalid evidence, arguments or I/O.`;
const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");

async function local(path){
  const info=await lstat(path);
  if(!info.isFile()||info.size>1048576)throw Error("Choose a regular frames.json file up to 1 MiB.");
  return JSON.parse((await readFile(path,"utf8")).replace(/^\uFEFF/,""));
}

async function main(args){
  if(args.length===1&&["--help","-h"].includes(args[0])){console.log(usage);return 0;}
  const opts=argumentsFor(args,["--scenario","--run","--before","--after","--order","--json","--junit","--kit","--html","--template"],usage);
  const get=k=>opts.get("--"+k);
  const run=get("run"),left=get("before"),right=get("after"),order=get("order");
  const json=get("json"),junit=get("junit"),kit=get("kit"),html=get("html"),template=get("template");
  const scenario=get("scenario");
  if(scenario&&(scenario!=="shift"||left)||!!left!==!!right||run&&(left||!["1","2"].includes(run))||
    order&&(!/^[1-9]\d{0,2}$/.test(order)||Number(order)>720)||
    !!html!==!!template||html&&!html.endsWith(".html")||kit&&!kit.endsWith(".zip")||
    json&&!json.endsWith(".json")||junit&&!junit.endsWith(".xml"))throw Error(usage);
  await checkOutputs([json,junit,kit,html]);
  const data=await decodeRecordings(read,digest);
  const runs=confirmOrders(...await Promise.all(orderFiles.map(async ([file,hash])=>
    readOrder(data,await read(file),hash,digest))));
  const references=await readReferences(runs,await read(referenceFile),digest);
  const docs=left?await Promise.all([local(left),local(right)]):null;
  const study=docs?runs.find(r=>docs.every(d=>d?.capture_sha256===r.hash)):runs[Number(run||1)-1];
  if(!study)throw Error("Both builds must belong to the same bundled QNX capture.");
  const ref=references[study.capture],control=ref.versioned;
  const demo=scenario?shiftedPaint(study):null;
  const [before,after]=demo?[demo.before,demo.after]:
    docs?docs.map(d=>readObservations(study,d)):["batch","versioned"].map(p=>reportFor(study,p));
  const {summary,total,first,example,adjacent}=compareBuilds(study,before,after,control);
  console.log("QNX 8.0 | run "+(study.capture+1)+" | "+(demo?"simulated delay":docs?"two local recordings":"whole frame → frame + revision"));
  for(const side of ["before","after"]){
    const {orders,screens,pattern}=summary[side];
    console.log(side+" | "+orders+"/720 orders differ | "+screens+"/4320 screens differ");
    if(pattern)console.log("Every mismatching order and only those orders have "+pattern.revision+" at reply "+pattern.reply);
  }
  console.log(total.fixed+" fixed | "+total.regressed+" regressed | "+total.unresolved+" still different ("+
    total.changedWrong+" changed) | "+total.matches+" unchanged matches");
  for(const k of ["regressed","changedWrong","unresolved","fixed"]){
    const f=first[k];
    if(f)console.log("First "+k+" | order "+f.trial+" reply "+f.step+" "+f.input+" | "+
      f.before+" → "+f.after+" | QNX "+f.expected);
  }
  if(adjacent)console.log("Swap replies "+adjacent.left+" and "+adjacent.right+" | order "+adjacent.fixed+
    " fixed, order "+adjacent.regressed+" regressed | same difference at reply "+adjacent.step);
  const trial=Number(order)||(docs||demo?example?.trial:null)||36;
  const step=example?.trial===trial?example.step:6;
  const side=(demo||docs)&&summary.after.screens?"after":"before";
  const pair=demo??(docs?{before,after,side}:null);
  const view={tab:"patch",trial,step,policy:pair?"observed":"batch",filter:pair?"any":"stale",driver:"c",against:"versioned"};
  if(scenario)view.scenario=scenario;
  const page=html&&await packageOrder(await readFile(template,"utf8"),study,view,pair?.[side]??null,digest,references,pair);
  const archive=kit&&await patchKit(study,ref,trial,pair,digest);
  await saveOutputs([[json,json&&await buildDelta(study,before,after,control,digest)],
    [junit,junit&&orderJUnit(study,after,control)],[html,page],[kit,archive]]);
  return summary.after.screens?1:0;
}

try{process.exitCode=await main(process.argv.slice(2));}
catch(e){console.error(e.message);process.exitCode=2;}
