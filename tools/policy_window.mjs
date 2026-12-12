#!/usr/bin/env node
import {open} from "node:fs/promises";
import {parseArgs} from "node:util";
import {inspectPolicyWindow, policyWindowDecision} from "../web/policy-window-data.js";
import {policyIntervals} from "../web/policy-intervals.js";
import {policyIntervalTrace} from "../web/policy-perfetto.js";
import {findCostPair, verifyValveTrace} from "../web/policy-trace-import.js";
import {pressureUnits} from "../web/pressure-residual-data.js";

const usage = [
  "node tools/policy_window.mjs WINDOW.json --channel brain|aorta --max-delta-mmhg DECIMAL --max-age-ns INTEGER",
  "node tools/policy_window.mjs WINDOW.json --intervals --cost-us US --neighbor-us US --policy fifo|latest --beat 1..13 --load 75|145 [--max-disagreement-ns NS]",
  "node tools/policy_window.mjs WINDOW.json --trace --cost-us US --neighbor-us US --policy fifo|latest --beat 1..13 --load 75|145 [--cursor-ns NS]",
  "node tools/policy_window.mjs WINDOW.json --verify-trace TRACE.json",
  "Exit 0 for a valid export, verified trace or passing inclusive budget, 1 for a budget exceeded, or 2 for invalid input."
].join("\n");

async function readJson(path) {
  const file = await open(path, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error("Choose an evidence file of at most 8 MiB.");
    return JSON.parse(await file.readFile("utf8"));
  } finally {
    await file.close();
  }
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") {
    console.log(usage);
    return 0;
  }
  const stringKeys = ["channel","max-delta-mmhg","max-age-ns","cost-us","neighbor-us","policy","beat","load",
    "cursor-ns","max-disagreement-ns","verify-trace"];
  const options = Object.fromEntries(stringKeys.map(name => [name,{type:"string"}]));
  options.intervals = options.trace = {type:"boolean"};
  const {values, positionals, tokens} = parseArgs({args, options, allowPositionals:true, tokens:true});
  const keys = Object.keys(values);
  if (positionals.length !== 1 || tokens.filter(t => t.kind === "option").length !== keys.length) throw Error(usage);
  const pairKeys = ["cost-us","neighbor-us","policy","beat","load"];
  function requireKeys(required, optional=[]) {
    if (!required.every(key => Object.hasOwn(values,key)) || keys.some(key => !required.includes(key) && !optional.includes(key)))
      throw Error(usage);
  }
  function integer(key) {
    const text = values[key], n = Number(text);
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(n)) throw Error(usage);
    return n;
  }
  if (Object.hasOwn(values,"verify-trace")) requireKeys(["verify-trace"]);
  else if (values.trace) requireKeys(["trace",...pairKeys],["cursor-ns"]);
  else if (values.intervals) requireKeys(["intervals",...pairKeys],["max-disagreement-ns"]);
  else requireKeys(["channel","max-delta-mmhg","max-age-ns"]);
  const archive = name => readJson(new URL("../evidence/" + name + ".json", import.meta.url));
  const [file, heart, brain, refresh] = await Promise.all([readJson(positionals[0]),
    archive("qnx-loadstep"), archive("qnx-cerebral"), archive("refresh-target")]);
  const window = await inspectPolicyWindow(file, {heart, brain, refresh});
  if (Object.hasOwn(values,"verify-trace")) {
    const trace = await readJson(values["verify-trace"]);
    console.log(JSON.stringify(verifyValveTrace(window,trace)));
    return 0;
  }
  if (values.intervals || values.trace) {
    const [left,right] = findCostPair(window,integer("cost-us"),integer("neighbor-us"));
    const {policy} = values, beat = integer("beat"), load = integer("load");
    if (values.trace) {
      const cursorNs = Object.hasOwn(values,"cursor-ns") ? integer("cursor-ns") : null;
      console.log(JSON.stringify(policyIntervalTrace(left,right,policy,beat,load,cursorNs)));
      return 0;
    }
    const report = policyIntervals(left,right,policy,beat,load);
    if (Object.hasOwn(values,"max-disagreement-ns")) {
      const maxNs = integer("max-disagreement-ns"), pass = report.totalNs <= maxNs;
      console.log(JSON.stringify({...report,gate:{maxNs,pass}}));
      return pass ? 0 : 1;
    }
    console.log(JSON.stringify(report));
    return 0;
  }
  const decision = policyWindowDecision(window, values.channel, pressureUnits(values["max-delta-mmhg"]), integer("max-age-ns"));
  console.log(JSON.stringify(decision));
  return decision.eligible.length ? 0 : 1;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
