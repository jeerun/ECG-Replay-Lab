// Cold replay, trace reduction and QNX verification. Node.js 22+, no packages.
import {mkdir,readFile,stat} from "node:fs/promises";
import {join} from "node:path";
import {decodeRecordings} from "../web/organ-data.js";
import {inspectTrace,keys,maxTraceBytes,observedXML} from "../web/organ-trace.js";
import {failureGroups,reduceFailure,replaySequence,writeSequence} from "../web/organ-reducer-data.js";
import {cacheTrace,entryReport,readCacheGuest} from "../web/organ-cache-guest.js";
import {argumentsFor,checkOutputs,digest,saveOutputs} from "./probe_files.mjs";

const usage=`Usage: node tools/replay_cache.mjs
  --suite readouts.json --key text|time|identity --out new-folder
  --reduce readouts.json [--at N] [--key text|time] --out requests.json
  --generate readouts.json [--at N] [--key text|time] --out requests.json
  --replay requests.json --key text|time|identity [--junit report.xml] [--readouts file.json]
  --follow qnx.json --key text|time|identity --at N [--batch N] [--out entry.json]
  --verify qnx.json [--trace file.trace.json] [--key text|time|identity --readouts file.json]
--reduce keeps captured requests only. --generate permits a hypothetical setup.\n--suite requires a full match with the chosen policy and creates one file per distinct failure.
--follow lists the writer and all reads of one cache entry in a verified QNX batch (default 1).
--verify checks IPC evidence. Use --replay to fail a build on an incorrect binding.`;
const serialize=x=>JSON.stringify(x,null,2)+"\n";
async function main(args){
  if(args.length===1 && ["--help","-h"].includes(args[0])){console.log(usage);return 0;}
  const [action,file,...rest]=args;
  const flags={"--follow":["--at","--batch","--key","--out"],"--suite":["--key","--out"],"--reduce":["--at","--key","--out"],"--generate":["--at","--key","--out"],
    "--replay":["--key","--readouts","--junit"],"--verify":["--key","--readouts","--trace"]};
  if(!Object.hasOwn(flags,action) || !file || file.startsWith("--"))throw Error(usage);
  const opts=argumentsFor(rest,flags[action],usage);
  const mode=opts.get("--key"),out=opts.get("--out"),readouts=opts.get("--readouts"),
    xml=opts.get("--junit"),trace=opts.get("--trace");
  if(mode!==undefined && !keys.includes(mode))throw Error(usage);
  const info=await stat(file);
  if(!info.isFile() || info.size>maxTraceBytes)throw Error("Choose a regular input up to 8 MiB.");
  await checkOutputs([out,readouts,xml,trace]);
  const raw=(await readFile(file,"utf8")).replace(/^\uFEFF/,"");
  const data=await decodeRecordings(name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8"),digest);
  if(action==="--follow"){
    const at=opts.get("--at"),group=opts.get("--batch")??"1";
    if(!mode || ![at,group].every(s=>/^[1-9]\d{0,4}$/.test(s)))throw Error(usage);
    const guest=await readCacheGuest(data,raw,null,digest);
    const entry=entryReport(guest,mode,Number(group),Number(at));
    const {writer,reads,correct_reads,wrong_reads}=entry;
    const bounds=reads.length?" · first read #"+reads[0].request+" · last read #"+reads.at(-1).request:"";
    console.log(mode+" · batch "+group+" · writer #"+writer.request+" · PID "+writer.pid+" · row "+writer.row+bounds);
    console.log(reads.length+(reads.length===1?" read · ":" reads · ")+correct_reads+" correct · "+wrong_reads+" wrong.");
    for(const r of reads.filter(r=>!r.correct).slice(0,20))
      console.log("#"+r.request+" "+r.signal+" expected PID "+r.expected_pid+" row "+r.expected_row+
        " · "+r.round_trip_ns+" ns round trip.");
    if(out)await saveOutputs([[out,serialize(entry)]]);
    return 0;
  }
  if(action==="--verify"){
    if(Boolean(mode)!==Boolean(readouts))throw Error(usage);
    const guest=await readCacheGuest(data,raw,null,digest);
    console.log("Verified "+guest.calls.length+" recorded QNX calls and all three cache keys.");
    for(const key of keys){
      const {report}=guest.results[key][0],n=report.results.length;
      console.log(key+" · first batch · "+(n-report.failures.length)+"/"+n+" correct bindings.");
    }
    await saveOutputs([[trace,trace && cacheTrace(guest)],
      [readouts,readouts && serialize(guest.results[mode][0].report.trace)]]);
    return 0;
  }
  let input;
  try{input=JSON.parse(raw);}catch{throw Error("Choose valid JSON.");}
  if(action==="--replay"){
    if(!mode)throw Error(usage);
    const report=replaySequence(data,input,mode),n=report.results.length;
    console.log((report.passed?"PASS":"FAIL")+" · cold start · "+mode+" · "+(n-report.failures.length)+"/"+n+" correct.");
    for(const i of report.failures.slice(0,20)){
      const row=report.results[i];
      console.log("#"+(i+1)+" "+row.signal+" reused #"+(report.writers[i]+1)+" · expected PID "+row.expected.pid+
        " row "+row.expected.index+", bound PID "+row.shown.pid+" row "+row.shown.index+".");
    }
    await saveOutputs([[xml,xml && observedXML(report)],[readouts,readouts && serialize(report.trace)]]);
    return report.passed?0:1;
  }
  if(action==="--suite"){
    if(!out || !mode)throw Error(usage);
    const report=inspectTrace(data,input),groups=failureGroups(data,report,mode);
    if(!groups.length){console.log("No failing pairs. No folder created.");return 1;}
    await mkdir(out);
    console.log(report.failures.length+" mismatches reduced to "+groups.length+" cold-start cases.");
    for(const [i,g] of groups.entries()){
      const name=String(i+1).padStart(2,"0")+"-"+g.input.requests[1].signal.split("/")[0]+".json";
      await saveOutputs([[join(out,name),writeSequence(g.input)]]);
      if(i<20)console.log(name+" · "+g.count+" occurrences · example #"+(g.writer+1)+" → #"+(g.index+1));
    }
    return 0;
  }
  if(!out || mode==="identity")throw Error(usage);
  const report=inspectTrace(data,input),at=opts.get("--at");
  if(at!==undefined && !/^[1-9]\d{0,4}$/.test(at))throw Error(usage);
  const index=at===undefined?report.failures[0]:Number(at)-1;
  if(index===undefined){console.log("No mismatch to reduce.");return 1;}
  const r=reduceFailure(data,report,index,mode);
  if(r.kind==="unavailable"){console.log(r.reason);return 1;}
  if(r.kind==="generated"){
    if(action!=="--generate"){
      console.log("No matching captured prefix. --generate can try a hypothetical setup.");
      return 1;
    }
    console.log("Generated setup. This example cannot establish the cause of the original failure.");
  }else{
    console.log("Kept #"+(r.writer+1)+" and #"+(r.index+1)+" of "+r.size+
      ". Matched "+r.checked+" requests for this widget through the failure.");
  }
  const body=writeSequence(r.input);
  await saveOutputs([[out,body]]);
  console.log("Cold replay · "+r.mode+" · first alone PASS · second alone PASS · both FAIL · identity PASS.");
  console.log(Buffer.byteLength(body)+" bytes. Only requested signals and times.");
  return 0;
}

try{process.exitCode=await main(process.argv.slice(2));}
catch(error){console.error(error.message);process.exitCode=2;}
