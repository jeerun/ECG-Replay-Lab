#!/usr/bin/env node
import {open} from "node:fs/promises";
import {parseArgs} from "node:util";
import {createReceiverClock} from "../web/receiver-clock-data.js";
import {inspectPaintQueue, projectPaintQueue, paintQueueCsv, verifyPaintTarget} from "../web/paint-queue-data.js";
import {sameKeys} from "../web/native-pair.js";

const bundled = name => new URL("../evidence/" + name + ".json", import.meta.url);
const usage = [
  "node tools/paint_queue.mjs [--study FILE | --capture FILE [--proof FILE]]",
  "    [--run reference|stall] [--beat 1..13] [--cost 4|8|12|16] [--policy fifo|latest]",
  "    [--time MS] [--require-gap] | [--csv]",
  "node tools/paint_queue.mjs [--study FILE | --capture FILE [--proof FILE]] [--run reference|stall] [--cost MS] [--beat N] --trace",
  "The default study checks both archived guest runs and the guest queue audit. A custom capture alone runs the host model.",
  "CSV lists all 64 tagged jobs in receive order. Nanoseconds are relative to the selected run origin.",
  "Exit 0 for verified inspection or an observed closing-gap sample, 1 for a missed gap with --require-gap,",
  "and 2 for an inconclusive gated beat, invalid evidence or invalid options."
].join("\n");

async function readJson(path) {
  const file = await open(path, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error("Choose an evidence file of at most 8 MiB.");
    return JSON.parse(await file.readFile("utf8"));
  } finally { await file.close(); }
}

async function readStudy(values) {
  if (values.study !== undefined) {
    if (values.capture !== undefined || values.proof !== undefined) throw Error(usage);
    const study = await readJson(values.study);
    if (!sameKeys(study,{schema:0,clock:0,audit:0}) || study.schema !== "ecg-paint-queue-study/v1" || !study.audit)
      throw Error("Expected a complete renderer queue study with its QNX audit.");
    return [study.clock,study.audit];
  }
  const captured = values.capture !== undefined;
  const proof = values.proof ?? (captured ? null : bundled("paint-queue-target"));
  const [capture,audit] = await Promise.all([readJson(values.capture ?? bundled("display-clock")), proof === null ? null : readJson(proof)]);
  if (proof !== null && audit === null) throw Error("Expected a QNX renderer queue audit.");
  return [capture,audit];
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") {console.log(usage);return;}
  const options = Object.fromEntries(["study","capture","proof","run","beat","cost","policy","time"].map(k => [k,{type:"string"}]));
  options["require-gap"] = {type:"boolean"};options.csv = {type:"boolean"};options.trace = {type:"boolean"};
  const {values} = parseArgs({args,options});
  if (values.trace && ["policy","time","require-gap","csv"].some(key => key in values)) throw Error(usage);
  if (values.csv && (values["require-gap"] || values.time !== undefined)) throw Error(usage);
  const beat = values.beat ?? "4", cost = values.cost ?? "8", time = values.time ?? "520";
  if (!/^\d+$/.test(beat) || !/^\d+$/.test(cost) || !/^\d+(?:\.\d{1,6})?$/.test(time)) throw Error(usage);
  const [cardiac, refresh, [capture, audit]] = await Promise.all([
    readJson(bundled("qnx-loadstep")), readJson(bundled("refresh-target")), readStudy(values)
  ]);
  const clock = await createReceiverClock(cardiac,refresh,capture);
  const guestAudit = audit === null ? null : await verifyPaintTarget(clock,audit);
  const runId = values.run ?? "stall";
  if (values.trace) {
    const {paintQueueTrace} = await import("../web/paint-queue-trace.js");
    console.log(JSON.stringify(paintQueueTrace(clock,{runId,beat:Number(beat),costMs:Number(cost),audit:guestAudit})));
    return;
  }
  const p = projectPaintQueue(clock,runId,Number(beat),Number(cost),values.policy ?? "fifo");
  if (values.csv) {process.stdout.write(paintQueueCsv(p));return;}
  const cursor = inspectPaintQueue(p,Number(time));
  console.log(JSON.stringify({schema:"ecg-paint-queue-inspection/v1",guestSystem:clock.guestSystem,
    clockSha256:clock.stdoutSha256,cardiacSha256:clock.cardiacSha256,guestAudit,run:p.run.id,runPid:p.run.pid,
    policy:p.policy,costMs:p.costMs,beat:p.beat,beatMs:p.beatMs,receivedFullRun:p.jobs.length,
    inBeat:p.summary,coverage:p.coverage,cursor}));
  if (values["require-gap"] && p.coverage.status !== "observed") process.exitCode = p.coverage.status === "missed" ? 1 : 2;
}

try { await main(process.argv.slice(2)); }
catch (error) { console.error("Renderer queue check failed. " + error.message);process.exitCode = 2; }
