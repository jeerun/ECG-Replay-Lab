#!/usr/bin/env node
import {open} from "node:fs/promises";
import {parseArgs} from "node:util";
import {createReceiverClock, projectReceiverBeat, inspectReceiverClock, receiverClockCsv, receiverClockTrace} from "../web/receiver-clock-data.js";

const usage = [
  "node tools/receiver_clock.mjs [--capture FILE] [--run reference|stall] [--beat 1..13] [--time MS] [--max-gap-ms MS]",
  "node tools/receiver_clock.mjs [--capture FILE] [--run reference|stall] [--beat 1..13] --csv",
  "node tools/receiver_clock.mjs [--capture FILE] --trace",
  "The gap budget covers all 64 tagged receipts of the selected run. CSV contains receipts within the selected 840 ms beat.",
  "Exit codes: 0 verified/within budget; 1 measured inter-receipt gap over budget; 2 invalid evidence or options."
].join("\n");
const bundled = name => new URL("../evidence/" + name + ".json", import.meta.url);

async function readJson(file) {
  const handle = await open(file, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error("Choose an evidence file smaller than 8 MiB.");
    return JSON.parse(await handle.readFile("utf8"));
  } finally { await handle.close(); }
}

function milliseconds(value, key) {
  if (!/^\d+(?:\.\d{1,6})?$/.test(value) || !Number.isSafeInteger(Number(value.split(".")[0])) ||
    Number(value) > Number.MAX_SAFE_INTEGER / 1e6) throw Error("--" + key + " expects nonnegative milliseconds with up to six decimal places.");
  return Number(value);
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") { console.log(usage); return; }
  const options = {capture:{type:"string"}, run:{type:"string"}, beat:{type:"string"}, time:{type:"string"},
    "max-gap-ms":{type:"string"}, csv:{type:"boolean"}, trace:{type:"boolean"}};
  const {values} = parseArgs({args, options});
  if (values.trace && ["run","beat","time","max-gap-ms","csv"].some(key => key in values)) throw Error(usage);
  if (values.csv && (values.time !== undefined || values["max-gap-ms"] !== undefined)) throw Error(usage);
  const beatText = values.beat ?? "4";
  if (!/^\d+$/.test(beatText)) throw Error("--beat expects a recorded beat number.");
  const time = milliseconds(values.time ?? "484", "time");
  const budget = values["max-gap-ms"] === undefined ? null : milliseconds(values["max-gap-ms"], "max-gap-ms");
  const files = [bundled("qnx-loadstep"), bundled("refresh-target"), values.capture ?? bundled("display-clock")];
  const clock = await createReceiverClock(...await Promise.all(files.map(readJson)));
  if (values.trace) { console.log(JSON.stringify(receiverClockTrace(clock))); return; }
  const study = projectReceiverBeat(clock, values.run ?? "stall", Number(beatText)), run = study.run;
  if (values.csv) { process.stdout.write(receiverClockCsv(study)); return; }
  const cursor = inspectReceiverClock(study, time);
  const withinBudget = budget === null ? null : run.maxGapMs <= budget;
  console.log(JSON.stringify({verified:true, guestSystem:clock.guestSystem, stdoutSha256:clock.stdoutSha256,
    run:run.id, runSha256:run.stdoutSha256, pid:run.pid, capturedReceipts:run.receipts.length, beat:study.beat,
    inBeatReceipts:study.receipts.length, stall:run.stall, maxGapMs:run.maxGapMs, maxGap:run.maxGap,
    gapBudgetMs:budget, withinBudget, nativeClosingSplitMs:study.source.gapTimes, visibleTimes:study.visibleTimes,
    missedTimes:study.missedTimes, cursor}));
  if (withinBudget === false) process.exitCode = 1;
}

try { await main(process.argv.slice(2)); }
catch (error) { console.error("Receiver clock check failed. " + error.message); process.exitCode = 2; }
