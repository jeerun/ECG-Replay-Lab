// Replay two beats against the sensor monitor and the paired packet programs.
import {readFile,lstat} from "node:fs/promises";
import {resolve,relative,dirname,isAbsolute,sep} from "node:path";
import {pathToFileURL} from "node:url";
import {argumentsFor,checkOutputs,saveOutputs,digest} from "./probe_files.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {sensorFile,sensorTables} from "../web/organ-sensor-data.js";
import {sensorProof} from "../web/organ-sensor-tools.js";
import {alternateFile,alternateMonitor,compareReplies,compareMonitors,monitorKit,monitorJUnit,maxReplies,
  replyIndex,replyDiagnostics,replySarif} from "../web/organ-monitor.js";
import {requireEvidence as check} from "../web/native-pair.js";
import {unitJUnit} from "../web/organ-sensor-policy.js";
import {wristFile,wristTime,from,until,step,wristSample,wristFixtures,system,transcripts,
  verifyWrist,wristVariants,repairs,wristBuild,wristKit,parseGuard,guardName} from "../web/organ-wrist-data.js";

const usage=`Usage: node tools/check_wrist.mjs [--mode faults|clean] [--ms 3360]
         [--guard fitted[+channel][+pid][+row]|strict] [--junit result.xml] [--kit builds.zip]
       node tools/check_wrist.mjs --mode faults|clean [--ms 3360]
         [--ipc-kit comparison.zip | --replies rerun.txt] [--junit result.xml]
         [--diagnostics] [--sarif replies.sarif]
       node tools/check_wrist.mjs --windows host.json --qnx guest.json --pair new.json

The default checks all recorded outputs including the expected failures.
--guard grades the selected build and exits 1 on any missed mutation.
With --replies, --diagnostics and --sarif point to the first changed
mask in each affected channel. A --record header counts as one line.
Choose a new path for every output. No compiler or network is needed.`;
const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");
const hex=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);

async function recording(path,os){
  const info=await lstat(path);
  check(info.isFile()&&info.size<900000,"Choose a wrist result file under 900 kB.");
  const doc=JSON.parse(await readFile(path,"utf8"));
  check(doc.schema==="ecg-wrist-tests/v1"&&doc.system===os&&Array.isArray(doc.runs)&&
    doc.runs.length===1680,"Invalid "+os+" capture.");
  return doc.runs;
}

// A fresh pair is local evidence. It never changes the digest in the app.
// Allowlist fields so a capture cannot inject unrelated data into the export.
async function pair(windows,qnx,jobs){
  const host=await recording(windows,"Windows"),target=await recording(qnx,system);
  const items=jobs.map((item,i)=>{
    const {mode,ms,slot,bits}=item;
    const w=host[i],q=target[i],source=digest(item.source);
    const log=transcripts(item,q.executable_sha256);
    for(const [r,output] of [[w,log.host],[q,log.qnx]]){
      check(r.mode===mode&&r.ms===ms&&r.slot===slot&&r.bits===bits&&r.source_sha256===source&&
        hex(r.executable_sha256)&&r.stdout_sha256===digest(output)&&Array.isArray(r.exit)&&
        r.exit.length===3&&log.exit.every((code,j)=>r.exit[j]===code),"Mismatched wrist program at index "+i+".");
    }
    return JSON.stringify({mode,ms,slot,bits,source_sha256:source,exit:log.exit,
      exe_sha256:w.executable_sha256,elf_sha256:q.executable_sha256,
      host_stdout_sha256:w.stdout_sha256,qnx_stdout_sha256:q.stdout_sha256});
  });
  return '{"schema":"ecg-wrist-pair/v1","host":"Windows","qnx":"'+system+'","runs":[\n'+items.join(",\n")+"\n]}\n";
}

async function run(args){
  if(args.length===1&&args[0]==="--help"){console.log(usage);return;}
  const diagnostics=args.includes("--diagnostics");
  if(diagnostics)args.splice(args.indexOf("--diagnostics"),1);
  const opt=argumentsFor(args,["--mode","--ms","--guard","--junit","--kit","--windows","--qnx","--pair",
    "--replies","--ipc-kit","--sarif"],usage);
  const mode=opt.get("--mode")??"faults",time=opt.get("--ms")??"3360",ms=Number(time);
  const variant=opt.get("--guard"),xml=opt.get("--junit"),kit=opt.get("--kit");
  const replies=opt.get("--replies"),ipc=opt.get("--ipc-kit");
  const issues=opt.get("--sarif");
  if(((diagnostics||issues)&&!replies)||(issues&&!issues.endsWith(".sarif")))throw Error(usage);
  const windows=opt.get("--windows"),qnx=opt.get("--qnx"),out=opt.get("--pair");
  if(windows||qnx||out){
    if(!windows||!qnx||!out?.endsWith(".json")||opt.size!==3)throw Error(usage);
  }
  if((replies||ipc)&&(variant||kit||(replies&&ipc)))throw Error(usage);
  if(!["faults","clean"].includes(mode)||!wristTime(ms)||String(ms)!==time||
      (xml&&(!(variant||ipc||replies)||!xml.endsWith(".xml")))||(ipc&&!ipc.endsWith(".zip"))||
      (kit&&!kit.endsWith(".zip")))throw Error(usage);
  const choice=parseGuard(variant??"fitted");
  await checkOutputs([out,xml,kit,ipc,issues]);
  const tables=sensorTables(await decodeRecordings(read,digest));
  const code=await readFile(new URL("../native/sensor_guard.c",import.meta.url),"utf8");
  const proof=await sensorProof(tables,await read(sensorFile),code,digest);
  const report=proof.runs[0].report;
  if(out){
    const text=await pair(windows,qnx,wristFixtures(tables,report));
    await saveOutputs([[out,text]]);
    console.log("Local pair, 1,680 verified builds per platform. SHA-256 "+digest(text));
    return;
  }
  if(ipc||replies){
    let result,bytes;
    if(replies){
      const stat=await lstat(replies);
      check(stat.isFile()&&stat.size<=maxReplies,"Select a regular monitor output up to 1 MiB.");
      result=compareReplies(proof,mode,await readFile(replies,"utf8"));
      console.log("Local "+result.format+" compared with the "+mode+" reference. Origin unverified.");
    }else{
      const other=await alternateMonitor(proof,await read(alternateFile),digest);
      result=compareMonitors(proof,other,mode);
      bytes=await monitorKit(tables,proof,other,wristSample(tables,proof,ms,mode),digest);
      console.log("Recorded QNX builds with and without the sequence check ("+mode+").");
    }
    const index=diagnostics||issues?replyIndex(proof,mode,result):null;
    let sarif;
    if(issues){
      const input=resolve(replies),part=relative(dirname(resolve(issues)),input);
      const uri=isAbsolute(part)?pathToFileURL(input).href:part.split(sep).map(encodeURIComponent).join("/");
      sarif=replySarif(index,uri);
    }
    await saveOutputs([[ipc,bytes],[xml,xml&&monitorJUnit(result)],[issues,sarif]]);
    if(diagnostics)process.stderr.write(replyDiagnostics(index,resolve(replies)));
    console.log(result.changed+"/157500 changed masks, "+result.cleared+" cleared, "+result.added+" newly flagged.");
    console.log(result.prior+" flagged in the reference, "+result.wrong+" in the comparison.");
    for(const channel of result.channels){
      const d=channel.first;
      if(d)console.log(channel.name+" at "+d.ms+" ms: "+d.prior+" -> "+d.now+" ("+channel.changed+" changes)");
    }
    if(result.changed)process.exitCode=1;
    return;
  }
  const verified=await verifyWrist(tables,report,await read(wristFile),digest);
  let late=0;
  for(const m of ["faults","clean"]){
    for(let at=from;at<until;at+=step){
      const frame=wristSample(tables,proof,at,m);
      if(frame.lag)late++;
      for(const bits of wristVariants(verified.fitted)){
        const build=wristBuild(tables,frame,verified,bits);
        const missing=repairs.filter(r=>!(bits&r.bit)).map(r=>r.id);
        check(missing.join(",")===build.missed.join(","),"Unexpected missed mutation.");
      }
    }
  }
  check(late===70,"Unexpected delayed publication count.");
  const sample=wristSample(tables,proof,ms,mode);
  const selected=wristBuild(tables,sample,verified,choice);
  await saveOutputs([[kit,kit&&await wristKit(tables,proof,sample,verified,choice,digest)],
    [xml,xml&&unitJUnit(selected.tests)]]);
  console.log("Windows and QNX 8 agree on 1,680 builds, 5,040 invocations and 28,560 verdicts each.");
  console.log("140 wrist publications per stream. 70 delayed with faults. 0 delayed in the control.");
  console.log("At "+ms+" ms ("+mode+"), expected "+sample.expected.seq+", received "+sample.seen.seq+
    ", lag "+sample.lag+" ms, mask "+sample.mask+".");
  for(const bits of variant?[choice]:wristVariants(verified.fitted)){
    const label=guardName(bits);
    const names=wristBuild(tables,sample,verified,bits).missed;
    console.log(label+" "+(8-names.length)+"/8"+(names.length?" missed "+names.join(", "):""));
  }
  if(variant&&selected.missed.length)process.exitCode=1;
}

run(process.argv.slice(2)).catch(error=>{
  console.error(error.message||usage);process.exitCode=2;
});
