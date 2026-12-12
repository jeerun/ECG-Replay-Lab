#!/usr/bin/env node
import {readFile, stat} from "node:fs/promises";
import {prepareStudio,studioSourceName} from "../web/studio-data.js";
import {compareStudioPair} from "../web/studio-pair-data.js";
import {makeTriggerScope,triggerScopeCsv} from "../web/studio-trigger-scope-data.js";
import {openBreakpointReport} from "../web/studio-breakpoint-report.js";
import {nativeCheckSchema,openNativeCheck} from "../web/studio-native-check.js";

const usage = "node tools/studio_breakpoint.mjs <report.json> [--fail-on-hit | --scope-csv]";

async function archive(name) {
  return JSON.parse(await readFile(new URL("../evidence/" + name + ".json", import.meta.url), "utf8"));
}

async function verify(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);
    return 0;
  }
  if (!args[0] || args[0].startsWith("--") || args.length > 2 || (args.length === 2 && !["--fail-on-hit","--scope-csv"].includes(args[1]))) {
    throw new Error(usage);
  }
  if ((await stat(args[0])).size > 1024 * 1024) throw new Error("Breakpoint file exceeds 1 MiB.");
  const [text, profile, heart, brain] = await Promise.all([
    readFile(args[0], "utf8"), archive("qnx-timing-profile"), archive("qnx-loadstep"), archive("qnx-cerebral")
  ]);
  const file=JSON.parse(text), data=prepareStudio(profile,{heart,brain});
  const opened=file?.schema===nativeCheckSchema?await openNativeCheck(data,file,await archive("qnx-breakpoint-worker")):openBreakpointReport(data,file);
  const {point,result}=opened;
  if(opened.check){
    if(!opened.check.matched){console.error("QNX results differ. "+opened.check.firstMismatch);return 1;}
  }
  if(args[1]==="--scope-csv"){
    const scope=makeTriggerScope(compareStudioPair(point.study),result);
    process.stdout.write(triggerScopeCsv(scope));return 0;
  }
  if(opened.check){
    const r=opened.proof.receipt;
    console.log("QNX cross-check matched "+opened.proof.sample_count+" pressure pairs · PID "+r.caller_pid+" → "+r.worker_pid+
      " · "+(r.roundtrip_ns/1e6).toFixed(6)+" ms round trip");
  }
  const {hits, rule} = result;
  const source = studioSourceName(point.run);
  const condition = {
    absolute:"|high − low| ≥ " + rule.thresholdMmhg,
    above:"high − low ≥ " + rule.thresholdMmhg,
    below:"high − low ≤ −" + rule.thresholdMmhg
  }[rule.direction];
  console.log("VERIFIED · " + source + " · " + hits.length + " trigger windows");
  console.log(condition + " mmHg · " + rule.holdMs + " ms minimum hold · evaluated within each beat");
  console.log("Saved cursor · beat " + point.beat + " · " + point.timeMs + " ms");
  if (hits.length) {
    console.log("Beat\tStart ms\tTrigger ms\tEnd ms\tPeak ms\tTrigger Δ mmHg\tPeak Δ mmHg");
    for (const hit of hits) {
      console.log([hit.beat, hit.startMs, hit.triggerMs, hit.endMs, hit.peakMs,
        hit.triggerDeltaMmhg.toFixed(8), hit.peakDeltaMmhg.toFixed(8)].join("\t"));
    }
  }
  if (args[1] === "--fail-on-hit" && hits.length) {
    console.log("Hit gate failed.");
    return 1;
  }
  return 0;
}

try {
  process.exitCode = await verify(process.argv.slice(2));
} catch (error) {
  console.error("Breakpoint report verification failed. " + error.message);
  process.exitCode = 2;
}
