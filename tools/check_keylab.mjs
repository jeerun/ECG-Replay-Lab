// Host-only verifier. No QNX SDK or third-party Node dependencies.
import {readFile,lstat} from "node:fs/promises";
import {decodeRecordings} from "../web/organ-data.js";
import {keyFiles,readKeyLab,compareRuns,parseFields,selectedFields,testKey,keyJUnit,keyTestSource,keySweepSource,keyTrace} from "../web/organ-keylab.js";
import {argumentsFor,checkOutputs,digest,saveOutputs} from "./probe_files.mjs";

const usage=`Usage: node tools/check_keylab.mjs --list [--receipt capture.json]
       node tools/check_keylab.mjs --fields pid,time_ms [--receipt capture.json]
           [--test key.test.mjs] [--full-test all.test.mjs]
           [--junit report.xml] [--trace ipc.trace.json]

Choose a comma-separated subset of text,time_ms,pid,waveform,index or none.
By default verify both bundled runs. --receipt verifies one local QNX run.
--list prints every key. With --fields, a collision returns exit 1.
--test saves four focused checks. --full-test includes every row for testing custom keys.
Output paths must be new. Run either file with node --test <file>.`;
const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");

async function main(args){
  if(args.length===1 && ["--help","-h"].includes(args[0])){console.log(usage);return 0;}
  const list=args[0]==="--list";
  const opts=argumentsFor(list?args.slice(1):args,list?["--receipt"]:["--fields","--receipt","--test","--full-test","--junit","--trace"],usage);
  const receipt=opts.get("--receipt"),test=opts.get("--test"),junit=opts.get("--junit"),trace=opts.get("--trace");
  if(!list && !opts.has("--fields"))throw Error(usage);
  const mask=list?null:parseFields(opts.get("--fields"));
  const full=opts.get("--full-test");
  if([test,full].some(path=>path && !path.endsWith(".test.mjs")))
    throw Error("Use a .test.mjs file for each standalone test.");
  await checkOutputs([test,full,junit,trace]);
  const data=await decodeRecordings(read,digest);
  let study;
  if(receipt){
    const info=await lstat(receipt);
    if(!info.isFile() || info.size>1048576)throw Error("Choose a regular file up to 1 MiB.");
    study=await readKeyLab(data,(await readFile(receipt,"utf8")).replace(/^\uFEFF/,""),null,digest);
  }else{
    const runs=await Promise.all(keyFiles.map(async ([name,hash])=>readKeyLab(data,await read(name),hash,digest)));
    [study]=compareRuns(...runs);
  }
  const {expanded:e,recorded:r}=study;
  console.log((receipt?"One verified QNX run":"Two matching QNX runs")+" · "+study.calls+" IPC replies per run");
  console.log(r.passing.length+"/32 keys pass with recorded PIDs · "+e.passing.length+"/32 pass with the replay workers");
  if(list){
    console.log("Original wrong / "+r.pairs+" | Replay wrong / "+e.pairs+" | Fields");
    for(let k=0;k<32;k++){
      const label=selectedFields(k).join(",")||"none";
      console.log(r.misses[k]+" | "+e.misses[k]+" | "+label+(e.minimal.includes(k)?" *":""));
    }
    console.log("* Minimal passing keys on these five signals.");
    return 0;
  }
  const result=testKey(study,mask);
  console.log((result.passed?"PASS":"FAIL")+" · "+(result.fields.join(",")||"none")+
    " · "+result.original+"/"+r.pairs+" original wrong · "+result.missed+"/"+e.pairs+" replay wrong");
  for(const t of result.cases)
    console.log((t.pass?"PASS":"FAIL")+" · "+t.label+" · "+(t.reuse?"reuse":"replace")+" · replies #"+t.left.call+" → #"+t.right.call);
  await saveOutputs([[test,test && keyTestSource(study,mask)],[full,full && keySweepSource(study,mask)],
    [junit,junit && keyJUnit(study,mask)],
    [trace,trace && keyTrace(study)]]);
  return result.passed?0:1;
}

try{process.exitCode=await main(process.argv.slice(2));}
catch(error){console.error(error.message);process.exitCode=2;}
