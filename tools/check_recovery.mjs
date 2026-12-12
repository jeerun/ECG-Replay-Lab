#!/usr/bin/env node
// Verify all recorded QNX sends, model values and retries before applying a host policy.
import {readFile,writeFile,lstat} from "node:fs/promises";
import {resolve} from "node:path";
import {createHash} from "node:crypto";
import {sources} from "../web/organ-data.js";
import {packageExperiment} from "../web/organ-experiment.js";
import {verifyRecovery,recoveryFile,recoverySummary,recoveryJUnit,recoveryTrace,maxRecoveryBytes} from "../web/organ-recovery-data.js";

const usage="node tools/check_recovery.mjs [--verify capture.json] [--policy guard|hold] [--junit new.xml] [--trace new.trace.json] [--html report.html [--template lab.html]] [--run 1]";
const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");
const digest=s=>createHash("sha256").update(s).digest("hex");
async function main(args){
  const options=new Map();
  for(let i=0;i<args.length;i+=2){
    const flag=args[i],value=args[i+1];
    if(!["--verify","--policy","--junit","--trace","--run","--html","--template"].includes(flag) ||
       !value || value.startsWith("--") || options.has(flag))throw Error(usage);
    options.set(flag,value);
  }
  const file=options.get("--verify"),policy=options.get("--policy")||"guard";
  const junit=options.get("--junit"),trace=options.get("--trace"),run=options.get("--run")||"1";
  const html=options.get("--html"),template=options.get("--template")||"build/ECG-Organ-Replay.html";
  if((options.has("--template") && !html)||!["guard","hold"].includes(policy) || (options.has("--run") && !trace && !html) || !/^[1-9]\d?$/.test(run))throw Error(usage);
  const outputs=[junit,trace,html].filter(Boolean);
  if(new Set(outputs.map(p=>resolve(p))).size!==outputs.length)throw Error("Choose different output files.");
  for(const path of outputs){
    try{await lstat(path);throw Error("Choose a new output file.");}
    catch(error){if(error.code!=="ENOENT")throw error;}
  }
  if(file){
    const info=await lstat(file);
    if(!info.isFile() || info.size>maxRecoveryBytes)throw Error("Choose a regular file up to 256 KiB.");
  }
  const record=file?await readFile(file,"utf8"):await read(recoveryFile);
  const reference=(await read(sources.pulse.file)).replace(/\r\n/g,"\n");
  if(digest(reference)!==sources.pulse.sha256)throw Error("The reference heartbeat changed.");
  const study=await verifyRecovery(record,JSON.parse(reference).heart,!file,digest);
  const stats=recoverySummary(study),report=recoveryJUnit(study,policy);
  const body=trace?recoveryTrace(study,Number(run)):null;
  const reportHTML=html?await packageExperiment(await readFile(template,"utf8"),study,
    {test:"recovery",scenario:"exit",stage:2,policy,run:Number(run)},digest):null;
  if(html)await writeFile(html,reportHTML,{flag:"wx"});
  if(trace)await writeFile(trace,body,{flag:"wx"});
  if(junit)await writeFile(junit,report.xml,{flag:"wx"});
  console.log(`${study.bundled?"Recorded QNX 8.0.0":"Local file (origin unverified)"} · ${study.runs.length} runs · ${stats.requests} MsgSend calls`);
  console.log(`${stats.errors} controlled errors · ${stats.retries} successful retries · ${stats.held} stale values with identical rounded text`);
  console.log(`${report.failures?"FAIL":"PASS"} host policy ${policy} · ${report.failures}/${report.tests} stale presentations`);
  return Number(report.failures>0);
}
try{process.exitCode=await main(process.argv.slice(2));}
catch(e){console.error("Recovery verification failed:",e.message);process.exitCode=2;}
