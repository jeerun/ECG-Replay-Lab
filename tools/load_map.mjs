#!/usr/bin/env node
import {readFile, stat} from "node:fs/promises";
import {parseArgs} from "node:util";
import {prepareLoadMap, computeLoadMap, loadMapCsv} from "../web/load-map-data.js";
import {openLoadMapEvidence} from "../web/load-map-evidence.js";
import {DEFAULT_BREAKPOINT_RULE} from "../web/studio-breakpoint-data.js";

const usage = "node tools/load_map.mjs [--direction absolute|above|below --threshold mmHg --hold ms] [--csv | --max-unequal N]\n" +
  "node tools/load_map.mjs --proof <paired-proof.json> [--csv | --max-unequal N]";
const archive = async name => JSON.parse(await readFile(new URL("../evidence/" + name + ".json", import.meta.url), "utf8"));

function numeric(value, fallback) {
  if (value === undefined) return fallback;
  if (!value.trim()) throw Error("A numeric rule value is missing.");
  return Number(value);
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") {console.log(usage); return;}
  const {values} = parseArgs({args, strict:true, options:{
    direction:{type:"string"}, threshold:{type:"string"}, hold:{type:"string"},
    proof:{type:"string"}, csv:{type:"boolean"}, "max-unequal":{type:"string"}
  }});
  const budget = values["max-unequal"];
  if (budget !== undefined && (!budget || /[^0-9]/.test(budget) || Number(budget) > 2743)) {
    throw Error("--max-unequal needs a whole number from 0 to 2743.");
  }
  if (values.csv && budget !== undefined) throw Error("Choose either --csv or --max-unequal.");
  if (values.proof !== undefined && (!values.proof || [values.direction,values.threshold,values.hold].some(v => v !== undefined))) {
    throw Error("A paired proof supplies its own rule.\n" + usage);
  }
  const [heart, brain] = await Promise.all([archive("qnx-loadstep"), archive("qnx-cerebral")]);
  const sources = prepareLoadMap({heart,brain});
  let map, proofs;
  if (values.proof !== undefined) {
    if ((await stat(values.proof)).size > 2 * 1024 * 1024) throw Error("Paired proof exceeds 2 MiB.");
    const [text, worker] = await Promise.all([readFile(values.proof, "utf8"), archive("qnx-breakpoint-worker")]);
    ({map, proofs} = await openLoadMapEvidence(sources, JSON.parse(text), worker));
  } else {
    map = computeLoadMap(sources, {direction:values.direction ?? DEFAULT_BREAKPOINT_RULE.direction,
      thresholdMmhg:numeric(values.threshold, DEFAULT_BREAKPOINT_RULE.thresholdMmhg),
      holdMs:numeric(values.hold, DEFAULT_BREAKPOINT_RULE.holdMs)});
  }
  if (values.csv) {process.stdout.write(loadMapCsv(map)); return;}
  if (proofs) {
    console.log("Verified " + proofs[0].mode + " QNX replies · workers " +
      proofs.map(proof => proof.receipt.worker_pid).join(", ") + " · CSV SHA-256 matched");
  }
  console.log("Load map · " + map.rule.direction + " · " + map.rule.thresholdMmhg + " mmHg · hold " + map.rule.holdMs + " ms");
  console.log("Confirmed windows · 75% " + map.loads[75].scan.hits.length + " · 145% " + map.loads[145].scan.hits.length);
  console.log(map.sampleCount + " samples · neither " + map.counts[0] + " · only 75% " + map.counts[1] +
    " · only 145% " + map.counts[2] + " · both " + map.counts[3]);
  const first = map.firstDifference;
  console.log(first ? "First occupancy difference · beat " + first.beat + " · " + first.timeMs + " ms · " +
    (first.mask === 1 ? "75%" : "145%") + " only" : "No occupancy differences.");
  if (budget !== undefined) {
    const observed = map.counts[1] + map.counts[2], limit = Number(budget);
    const passed = observed <= limit;
    console.log("Occupancy gate " + (passed ? "PASS" : "FAIL") + " · " + observed + " unequal samples · maximum " + limit);
    if (!passed) process.exitCode = 1;
  }
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error("Load map failed. " + error.message);
  process.exitCode = 2;
}
