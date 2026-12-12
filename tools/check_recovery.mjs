#!/usr/bin/env node
// Verify all recorded QNX sends, model values and retries before applying a host policy.
import {readFile} from "node:fs/promises";
import {argumentsFor,checkOutputs,digest,openStudy,saveOutputs} from "./probe_files.mjs";
import {packageExperiment} from "../web/organ-experiment.js";
import {verifyRecovery,recoveryFile,recoverySummary,recoveryJUnit,recoveryTrace} from "../web/organ-recovery-data.js";

const usage="node tools/check_recovery.mjs [--verify capture.json] [--policy guard|hold] [--junit new.xml] [--trace new.trace.json] [--html report.html [--template lab.html]] [--run 1]";
async function main(args){
  const options=argumentsFor(args,["--verify","--policy","--junit","--trace","--run","--html","--template"],usage);
  const file=options.get("--verify"),policy=options.get("--policy")||"guard";
  const junit=options.get("--junit"),trace=options.get("--trace"),run=options.get("--run")||"1";
  const html=options.get("--html"),template=options.get("--template")||"build/ECG-Organ-Replay.html";
  if((options.has("--template") && !html)||!["guard","hold"].includes(policy) || (options.has("--run") && !trace && !html) || !/^[1-9]\d?$/.test(run))throw Error(usage);
  await checkOutputs([junit,trace,html]);
  const study=await openStudy(file,recoveryFile,verifyRecovery);
  const stats=recoverySummary(study),report=recoveryJUnit(study,policy);
  const body=trace?recoveryTrace(study,Number(run)):null;
  const reportHTML=html?await packageExperiment(await readFile(template,"utf8"),study,
    {test:"recovery",scenario:"exit",stage:2,policy,run:Number(run)},digest):null;
  await saveOutputs([[html,reportHTML],[trace,body],[junit,report.xml]]);
  console.log(`${study.bundled?"Recorded QNX 8.0.0":"Local file (origin unverified)"} · ${study.runs.length} runs · ${stats.requests} MsgSend calls`);
  console.log(`${stats.errors} controlled errors · ${stats.retries} successful retries · ${stats.held} stale values with identical rounded text`);
  console.log(`${report.failures?"FAIL":"PASS"} host policy ${policy} · ${report.failures}/${report.tests} stale presentations`);
  return Number(report.failures>0);
}
try{process.exitCode=await main(process.argv.slice(2));}
catch(e){console.error("Recovery verification failed:",e.message);process.exitCode=2;}
