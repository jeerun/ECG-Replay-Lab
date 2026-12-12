#!/usr/bin/env node
import {open} from "node:fs/promises";
import {parseArgs} from "node:util";
import {sameKeys} from "../web/native-pair.js";
import {createReceiverClock} from "../web/receiver-clock-data.js";
import {createFrameBudget, frameBudgetCsv, inspectBudgetPair, selectFrameBudget, verifyFrameBudgetTarget} from "../web/frame-budget-data.js";

const bundled = name => new URL("../evidence/" + name + ".json", import.meta.url);
const usage = [
  "node tools/frame_budget.mjs [--study FILE] [--run reference|stall] [--beat 1..13] [--policy fifo|latest]",
  "    [--min-us 250..40000] [--max-us 250..40000] [--csv] [--require-all-visible]",
  "Scans every 250 us within the inclusive range. Default selection is reference / beat 4 / latest.",
  "Reads the recorded QNX timer runs and independently verifies all 640 guest budget rows.",
  "A study is an ecg-frame-budget-study/v1 JSON object with clock and audit properties.",
  "Gate exit 0 means every selected cost presented the closing sample by 840 ms, 1 means a cost missed it,",
  "and 2 means the beat has no source gap or the input or evidence is invalid."
].join("\n");

async function readJson(path) {
  const file = await open(path, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error("Choose an evidence file of at most 8 MiB.");
    return JSON.parse(await file.readFile("utf8"));
  } finally { await file.close(); }
}

async function readStudy(path) {
  if (path === undefined) return Promise.all([readJson(bundled("display-clock")), readJson(bundled("frame-budget-target"))]);
  const study = await readJson(path);
  if (!sameKeys(study, {schema:0, clock:0, audit:0}) || study.schema !== "ecg-frame-budget-study/v1" || !study.clock || !study.audit)
    throw Error("Expected a complete frame budget study with its receiver capture and QNX audit.");
  return [study.clock, study.audit];
}

function integer(value) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw Error(usage);
  return Number(value);
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") {console.log(usage); return;}
  const options = Object.fromEntries(["study","run","beat","policy","min-us","max-us"].map(name => [name, {type:"string"}]));
  options.csv = {type:"boolean"};
  options["require-all-visible"] = {type:"boolean"};
  const {values} = parseArgs({args, options});
  const selection = {runId:values.run ?? "reference", beat:integer(values.beat ?? "4"), policy:values.policy ?? "latest",
    minUs:integer(values["min-us"] ?? "250"), maxUs:integer(values["max-us"] ?? "40000")};
  const [cardiac, refresh, [capture, audit]] = await Promise.all([
    readJson(bundled("qnx-loadstep")), readJson(bundled("refresh-target")), readStudy(values.study)
  ]);
  const clock = await createReceiverClock(cardiac, refresh, capture);
  const sweep = createFrameBudget(clock);
  const guestAudit = await verifyFrameBudgetTarget(sweep, audit);
  const result = selectFrameBudget(sweep, selection);
  if (values.csv) process.stdout.write(frameBudgetCsv(result));
  else {
    const flip = result.flips.find(({upperUs}) => result.cells.find(cell => cell.costUs === upperUs).status === "visible") ?? result.flips[0];
    let witness = null;
    if (flip) {
      const pair = inspectBudgetPair(sweep, {...selection, ...flip});
      witness = {...flip, cursorNs:pair.cursorNs, distinct:pair.distinct, ...pair.at(pair.cursorNs)};
    }
    console.log(JSON.stringify({schema:"ecg-frame-budget-inspection/v1", guestAudit,
      cardiacSha256:clock.cardiacSha256, runPid:clock.runs.find(run => run.id === selection.runId).pid,
      ...result, witness}));
  }
  if (values["require-all-visible"]) {
    if (!result.gapTimes.length) process.exitCode = 2;
    else if (result.visible !== result.cells.length) process.exitCode = 1;
  }
}

try { await main(process.argv.slice(2)); }
catch (error) {console.error("Frame budget check failed. " + error.message); process.exitCode = 2;}
