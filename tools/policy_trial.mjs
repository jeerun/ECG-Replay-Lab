#!/usr/bin/env node
import {open} from "node:fs/promises";
import {parseArgs} from "node:util";
import {inspectPolicyTrial, policyTrialDecision} from "../web/policy-trial-data.js";
import {pressureUnits} from "../web/pressure-residual-data.js";

const usage = [
  "node tools/policy_trial.mjs CASE.json",
  "    [--channel brain|aorta --max-delta-mmhg DECIMAL --max-age-ns INTEGER]",
  "    [--cursor-ns INTEGER --beat 1..13 --load 75|145]",
  "Supply either all three budget arguments or all three cursor arguments, or neither for the full report.",
  "Budgets include equality. Exit codes: 0 for a report or any eligible policy, 1 for none, 2 for an error."
].join("\n");

async function readJson(path) {
  const file = await open(path,"r");
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 8 * 1024 * 1024) throw Error("Choose an evidence file of at most 8 MiB.");
    return JSON.parse(await file.readFile("utf8"));
  } finally {
    await file.close();
  }
}

function integer(text) {
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) throw Error(usage);
  return Number(text);
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);
    return 0;
  }
  const gateKeys = ["channel","max-delta-mmhg","max-age-ns"];
  const cursorKeys = ["cursor-ns","beat","load"];
  const options = Object.fromEntries([...gateKeys,...cursorKeys].map(key => [key,{type:"string"}]));
  const {values,positionals,tokens} = parseArgs({args,options,allowPositionals:true,tokens:true});
  const gate = gateKeys.filter(key => values[key] !== undefined).length;
  const cursor = cursorKeys.filter(key => values[key] !== undefined).length;
  if (positionals.length !== 1 || (gate && (gate !== 3 || cursor)) || (cursor && cursor !== 3) ||
    tokens.filter(token => token.kind === "option").length !== Object.keys(values).length) throw Error(usage);
  const limit = gate ? pressureUnits(values["max-delta-mmhg"]) : null;
  const ageNs = gate ? integer(values["max-age-ns"]) : null;
  const bundle = name => readJson(new URL("../evidence/"+name+".json",import.meta.url));
  const [input,heart,brain,refresh] = await Promise.all([readJson(positionals[0]),bundle("qnx-loadstep"),
    bundle("qnx-cerebral"),bundle("refresh-target")]);
  const trial = await inspectPolicyTrial(input,{heart,brain,refresh});
  if (cursor) {
    console.log(JSON.stringify(trial.at(integer(values["cursor-ns"]),integer(values.beat),integer(values.load))));
    return 0;
  }
  if (gate) {
    const decision = policyTrialDecision(trial.report,values.channel,limit,ageNs);
    console.log(JSON.stringify(decision));
    return decision.eligible.length ? 0 : 1;
  }
  console.log(JSON.stringify(trial.report));
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}

