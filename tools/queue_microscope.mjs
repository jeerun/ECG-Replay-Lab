#!/usr/bin/env node
import {open} from "node:fs/promises";
import {parseArgs} from "node:util";
import {sameKeys} from "../web/native-pair.js";
import {createReceiverClock} from "../web/receiver-clock-data.js";
import {createFrameBudget, verifyFrameBudgetTarget} from "../web/frame-budget-data.js";
import {inspectQueueMicroscope} from "../web/queue-microscope-data.js";

const usage = [
  "node tools/queue_microscope.mjs [--study FILE] [--run reference|stall] [--policy latest|fifo] [--beat 1..13]",
  "    [--lower-us COST] [--upper-us COST] [--probe FILE] [--trace]",
  "Inspect slot 30 and the immediately following measured read. Defaults: reference, latest, beat 4, 18750/19000 us.",
  "Choose adjacent 250 us steps or repeat a single cost, from 250 through 40000 us.",
  "Outputs one JSON report, using elapsed integer nanoseconds from the receiver origin.",
  "Optional --probe verifies a saved QNX IPC receipt for exactly these settings. Add --trace to export its IPC durations in Perfetto format.",
  "Invalid inputs or evidence exit 2."
].join("\n");

const bundled = name => new URL("../evidence/" + name + ".json", import.meta.url);
async function readJson(path) {
  const file = await open(path,"r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error("Expected an evidence file of at most 8 MiB.");
    return JSON.parse(await file.readFile("utf8"));
  } finally { await file.close(); }
}
async function loadStudy(path) {
  if (path === undefined) {
    const [clock,audit] = await Promise.all([readJson(bundled("display-clock")),readJson(bundled("frame-budget-target"))]);
    return {clock,audit};
  }
  const study = await readJson(path);
  if (!sameKeys(study,{schema:0,clock:0,audit:0}) || study.schema !== "ecg-frame-budget-study/v1")
    throw Error("Expected a receiver clock and its QNX frame-budget audit in one saved study.");
  return study;
}
function integer(text) {
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) throw Error(usage);
  return Number(text);
}
async function main(args) {
  if (args.length===1 && args[0]==="--help") { console.log(usage); return; }
  const options = Object.fromEntries(["study","run","policy","beat","lower-us","upper-us","probe"].map(key=>[key,{type:"string"}]));
  options.trace = {type:"boolean"};
  const {values} = parseArgs({args,options});
  if (values.trace && values.probe === undefined) throw Error("Choose --probe FILE to export a measured QNX IPC trace.");
  const lowerUs = integer(values["lower-us"] ?? "18750");
  const selection = {runId:values.run ?? "reference", policy:values.policy ?? "latest", beat:integer(values.beat ?? "4"),
    lowerUs, upperUs:integer(values["upper-us"] ?? String(Math.min(lowerUs+250,40000)))};
  const [cardiac,refresh,study] = await Promise.all([
    readJson(bundled("qnx-loadstep")),readJson(bundled("refresh-target")),loadStudy(values.study)
  ]);
  const clock = await createReceiverClock(cardiac,refresh,study.clock);
  const sweep = createFrameBudget(clock);
  const audit = await verifyFrameBudgetTarget(sweep,study.audit);
  const report = inspectQueueMicroscope(sweep,selection,audit);
  let output = report;
  if (values.probe !== undefined) {
    const {verifyQueueProbe} = await import("../web/queue-probe-proof.js");
    const raw = await readJson(values.probe);
    const probe = await verifyQueueProbe(clock,raw,selection);
    if (values.trace) {
      const {queueIpcTrace} = await import("../web/queue-ipc-trace.js");
      output = queueIpcTrace(report,raw,probe);
    }
    console.error("Verified QNX queue probe",probe.stdoutSha256);
  }
  process.stdout.write(JSON.stringify(output)+"\n");
}
try { await main(process.argv.slice(2)); }
catch (error) { console.error("Queue microscope check failed. "+error.message); process.exitCode = 2; }
