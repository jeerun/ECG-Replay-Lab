#!/usr/bin/env node
import {readFile,stat} from "node:fs/promises";
import {parseArgs} from "node:util";
import {prepareLoadMap} from "../web/load-map-data.js";
import {assessSweepBudget} from "../web/rule-sweep-budget.js";
import {verifySweepWitness} from "../web/rule-sweep-witness-data.js";
import {ruleSweepCsv,verifyRuleSweep} from "../web/rule-sweep-data.js";

const usage = "node tools/rule_sweep.mjs [--proof FILE] [--witness PAIRED_FILE] [--csv | --max-unequal N [--threshold mmHg --hold ms]]";
const fixture = name => new URL("../evidence/" + name + ".json",import.meta.url);
const readJson = async path => JSON.parse(await readFile(path,"utf8"));

function integer(text, name) {
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) throw Error(name + " needs a whole number.");
  return Number(text);
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") {console.log(usage);return;}
  const {values} = parseArgs({args,strict:true,options:{
    proof:{type:"string"},witness:{type:"string"},csv:{type:"boolean"},"max-unequal":{type:"string"},threshold:{type:"string"},hold:{type:"string"}
  }});
  const gate = values["max-unequal"] !== undefined;
  if (gate && values.csv) throw Error("Choose either --csv or --max-unequal.");
  if (!gate && (values.threshold !== undefined || values.hold !== undefined)) {
    throw Error("--threshold and --hold select a neighborhood for --max-unequal.");
  }
  const file = values.proof ?? fixture("rule-sweep-absolute");
  if (!file || (await stat(file)).size > 8*1024*1024) throw Error("Choose a sweep proof of 8 MiB or less.");
  const [bundle, heart, brain, worker] = await Promise.all([
    readJson(file), readJson(fixture("qnx-loadstep")), readJson(fixture("qnx-cerebral")), readJson(fixture("qnx-breakpoint-worker"))
  ]);
  const sources=prepareLoadMap({heart,brain});
  const grid=await verifyRuleSweep(sources,bundle,worker);
  let witness;
  if(values.witness!==undefined){
    if(!values.witness || (await stat(values.witness)).size>2*1024*1024)throw Error("Choose a witness of 2 MiB or less.");
    witness=await verifySweepWitness(sources,bundle,grid,await readJson(values.witness),worker);
  }
  if (values.csv) {process.stdout.write(ruleSweepCsv(grid));return;}
  let result, limit;
  const threshold = integer(values.threshold ?? String(witness?.cell.thresholdMmhg ?? 6),"--threshold");
  const hold = integer(values.hold ?? String(witness?.cell.holdMs ?? 20),"--hold");
  if(witness && (threshold!==witness.cell.thresholdMmhg || hold!==witness.cell.holdMs)){
    throw Error("The budget center must match the direct witness rule.");
  }
  if (gate) {
    limit = integer(values["max-unequal"],"--max-unequal");
    result = assessSweepBudget(grid,threshold,hold,limit);
  }
  console.log("Verified " + grid.proofCount + " QNX zero-hold scans and " + grid.cells.length +
    " threshold / hold combinations · " + grid.direction);
  console.log(grid.sampleCount + " paired positions per rule · both full window lists checked at each setting");
  const cell = grid.cells.find(c => c.thresholdMmhg === threshold && c.holdMs === hold);
  console.log(threshold + " mmHg / " + hold + " ms · stops at 75% " + cell.stops75 + " · stops at 145% " + cell.stops145 +
    " · " + cell.unequal + " unequal samples");
  if(witness){
    console.log("Independent direct-cell witness matched both window lists · workers " +
      witness.proofs.map(proof=>proof.receipt.worker_pid).join(", ") + " · " + witness.map.sampleCount + " sampled positions");
  }
  if (result) {
    console.log("Neighborhood " + (result.pass ? "PASS" : "FAIL") + " · " + result.failed + "/" + result.tested +
      " settings exceeded " + limit + " · worst " + result.worstUnequal + " at " + result.worst.thresholdMmhg +
      " mmHg / " + result.worst.holdMs + " ms");
    if (!result.pass) process.exitCode = 1;
  }
}
try {await main(process.argv.slice(2));}
catch (error) {console.error("Rule sweep failed. " + error.message);process.exitCode=2;}
