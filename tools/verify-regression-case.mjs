#!/usr/bin/env node
import {open, readFile, unlink} from "node:fs/promises";
import {parseArgs} from "node:util";
import {prepareLoadMap} from "../web/load-map-data.js";
import {createRegressionCase, verifyRegressionCase} from "../web/regression-case-data.js";

import {explainRuleDelta, ruleDeltaCsv} from "../web/rule-delta-data.js";
import {verifyNominalPair} from "../web/rule-delta-proof.js";

const help = [
  "node tools/verify-regression-case.mjs CASE.json [--gate] [--delta-csv] [--nominal-proof PAIR.json]",
  "node tools/verify-regression-case.mjs --create OUT.json --sweep SWEEP.json --witness PAIR.json --threshold N --hold MS --limit N",
  "Exit 0 verifies or creates a case. With --gate, a reproduced regression exits 1. Invalid evidence or usage exits 2."
].join("\n");
const readFixture = async name => JSON.parse(await readFile(new URL("../evidence/" + name + ".json", import.meta.url), "utf8"));

async function readProof(path, maxMiB) {
  const file = await open(path, "r");
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maxMiB * 1024 * 1024) throw Error("Choose a JSON file of " + maxMiB + " MiB or less.");
    return JSON.parse(await file.readFile("utf8"));
  } finally { await file.close(); }
}

function wholeNumber(value, option) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw Error("--" + option + " needs a whole number.");
  return Number(value);
}

async function writeNewCase(path, value) {
  const file = await open(path, "wx");
  try {
    await file.writeFile(JSON.stringify(value) + "\n");
  } catch (error) {
    await file.close();
    await unlink(path);
    throw error;
  }
  await file.close();
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") {console.log(help); return;}
  const {values, positionals} = parseArgs({args, allowPositionals:true, options:{
    "delta-csv":{type:"boolean"}, "nominal-proof":{type:"string"}, gate:{type:"boolean"}, create:{type:"string"}, sweep:{type:"string"}, witness:{type:"string"},
    threshold:{type:"string"}, hold:{type:"string"}, limit:{type:"string"}
  }});
  const build = Object.hasOwn(values, "create");
  const inputs = ["sweep", "witness", "threshold", "hold", "limit"];
  if (build ? (!values.create || positionals.length || values.gate || values["delta-csv"] || Object.hasOwn(values,"nominal-proof") || inputs.some(key => !values[key])) :
      (positionals.length !== 1 || inputs.some(key => Object.hasOwn(values, key)))) throw Error(help);
  const [heart, brain, archive] = await Promise.all([
    readFixture("qnx-loadstep"), readFixture("qnx-cerebral"), readFixture("qnx-breakpoint-worker")
  ]);
  const sources = prepareLoadMap({heart, brain});
  if (build) {
    const nominal = {thresholdMmhg:wholeNumber(values.threshold,"threshold"), holdMs:wholeNumber(values.hold,"hold"),
      limit:wholeNumber(values.limit,"limit")};
    const [sweep, witness] = await Promise.all([readProof(values.sweep, 8), readProof(values.witness, 2)]);
    const file = await createRegressionCase(sources, archive, sweep, witness, nominal);
    await writeNewCase(values.create, file);
    console.log(JSON.stringify({created:values.create, crc32:file.crc32, nominal:file.nominal, finding:file.finding}));
    return;
  }
  const file = await readProof(positionals[0], 10);
  const checked = await verifyRegressionCase(sources, archive, file);
  const delta = explainRuleDelta(file, checked);
  let nominalCheck;
  if (Object.hasOwn(values, "nominal-proof")) {
    const pair = await readProof(values["nominal-proof"], 2);
    const result = await verifyNominalPair(sources, archive, file, checked, pair);
    nominalCheck = result.proofs.map(proof => ({load:proof.step_pct, stops:proof.hits.length,
      workerPid:proof.receipt.worker_pid, stdoutSha256:proof.stdout_sha256}));
  }
  if (values["delta-csv"]) {
    process.stdout.write(ruleDeltaCsv(delta));
  } else {
    const {grid, witnessResult} = checked;
    console.log(JSON.stringify({verified:true, regression:true, crc32:file.crc32, nominal:file.nominal, finding:file.finding,
      settings:grid.cells.length, samplesPerSetting:grid.sampleCount, sweepReceipts:grid.proofCount,
      directReceipts:witnessResult.proofs.length, nominalCheck,
      change:{added:delta.added, removed:delta.removed, persisting:delta.persisting, net:delta.net, spans:delta.spans.length}}));
  }
  if (values.gate) process.exitCode = 1;
}

try { await main(process.argv.slice(2)); }
catch (error) { console.error("Regression case failed. " + error.message); process.exitCode = 2; }
