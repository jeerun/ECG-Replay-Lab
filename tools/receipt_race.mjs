#!/usr/bin/env node
import {open} from "node:fs/promises";
import {parseArgs} from "node:util";
import {sameKeys} from "../web/native-pair.js";
import {createReceiverClock} from "../web/receiver-clock-data.js";
import {createFrameBudget, verifyFrameBudgetTarget} from "../web/frame-budget-data.js";
import {inspectReceiptRace} from "../web/receipt-race-data.js";
import {createRaceLineage,lineageRecord} from "../web/race-lineage-data.js";
import {scanBeats,beatScanJUnit} from "../web/beat-scan-data.js";
import {pressureResidual,pressureUnits,residualGate,verifyPressureStudies} from "../web/pressure-residual-data.js";
import {pressureBounds, racePressureWindow, pressureWindowCsv} from "../web/race-pressure-data.js";
import {recordedStudy, checkCirculationStudy} from "../web/circulation-data.js";

const usage = [
  "node tools/receipt_race.mjs [--study FILE] [--run reference|stall] [--policy latest|fifo]",
  "    [--beat 1..13] [--cost-us 250..40000] [--at-ns RELATIVE_NS] [--proof FILE] [--require-flip]",
  "    [--pressure-csv [--load 75|145] [--window event|beat] | --lineage [--cursor-ns RELATIVE_NS]]",
  "    [--beat-scan [--max-disagreement-ns N [--junit]]]",
  "    [--pressure-residual [--channel aorta|brain --max-delta-mmhg DECIMAL]]",
  "Pressure residual compares held pressures only while both displays show the same aortic valve state.",
  "Its inclusive peak-magnitude gate accepts up to eight decimal places in mmHg, exits 1 on a violation,",
  "and exits 2 for invalid evidence or incomplete comparison coverage without a known violation.",
  "Beat scan replays one timing choice across both 13-beat recordings. Its gate exits 1 if any beat and protocol",
  "exceeds N total ns of displayed valve disagreement, 0 at or below the allowance and 2 for invalid input.",
  "Lineage follows the frames held on each display at the cursor. It defaults to a valve witness or promotion.",
  "Defaults to the 19000 us Keep latest renderer, reference run, beat 4. Cost steps are 250 us.",
  "Retimes the read after tag 30. The default candidate is the promotion time clamped to the admissible interval.",
  "Outputs JSON. A proof must cover the same clock, run, policy, cost and selected candidate time.",
  "With --lineage, --beat-scan or --pressure-residual a receipt may cover the requested time as one of its additional verified trials.",
  "The gate exits 0 when the candidate changes visibility of the tagged split-valve sample within the beat,",
  "1 if it stays the same, and 2 on invalid input, invalid evidence, missing challenger or absent source split."
].join("\n");
const evidence = name => new URL("../evidence/"+name+".json",import.meta.url);

async function readJson(path) {
  const file = await open(path,"r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 8 * 1024 * 1024) throw Error("Expected an evidence file of at most 8 MiB.");
    return JSON.parse(await file.readFile("utf8"));
  } finally { await file.close(); }
}

async function studyParts(path) {
  if (path === undefined) return Promise.all([readJson(evidence("display-clock")),readJson(evidence("frame-budget-target"))]);
  const file = await readJson(path);
  if (!sameKeys(file,{schema:0,clock:0,audit:0}) || file.schema !== "ecg-frame-budget-study/v1")
    throw Error("Choose a saved frame budget study containing the clock and its target audit.");
  return [file.clock,file.audit];
}

function integer(value) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw Error(usage);
  return Number(value);
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") {console.log(usage);return;}
  const options = Object.fromEntries(["study","run","policy","beat","cost-us","at-ns","proof","load","window","cursor-ns","max-disagreement-ns","channel","max-delta-mmhg"].map(key => [key,{type:"string"}]));
  options["pressure-residual"] = {type:"boolean"};
  options["pressure-csv"] = {type:"boolean"};
  options.junit = {type:"boolean"};
  options["beat-scan"] = {type:"boolean"};
  options.lineage = {type:"boolean"};
  options["require-flip"] = {type:"boolean"};
  const {values} = parseArgs({args,options});
  const residualMode = values["pressure-residual"];
  const hasDeltaLimit = values["max-delta-mmhg"] !== undefined;
  if ([values.lineage,values["pressure-csv"],values["beat-scan"],residualMode].filter(Boolean).length > 1 ||
    hasDeltaLimit !== (values.channel !== undefined) ||
    (hasDeltaLimit && (!residualMode || !["aorta","brain"].includes(values.channel))) ||
    (values["cursor-ns"] !== undefined && !values.lineage) ||
    (values.junit && values["max-disagreement-ns"] === undefined) ||
    (values["max-disagreement-ns"] !== undefined && !values["beat-scan"]) ||
    ((values["beat-scan"] || residualMode) && (values["require-flip"] || values.beat !== undefined))) throw Error(usage);
  const deltaLimit = hasDeltaLimit ? pressureUnits(values["max-delta-mmhg"]) : null;
  const maxDisagreementNs = values["max-disagreement-ns"] === undefined ? null : integer(values["max-disagreement-ns"]);
  if (!values["pressure-csv"] && (values.load !== undefined || values.window !== undefined)) throw Error(usage);
  const selection = {runId:values.run ?? "reference",policy:values.policy ?? "latest",beat:integer(values.beat ?? "4"),
    costUs:integer(values["cost-us"] ?? "19000"),atNs:values["at-ns"] === undefined ? undefined : integer(values["at-ns"])};
  const [cardiac,refresh,[raw,budget]] = await Promise.all([
    readJson(evidence("qnx-loadstep")),readJson(evidence("refresh-target")),studyParts(values.study)
  ]);
  const clock = await createReceiverClock(cardiac,refresh,raw);
  const sweep = createFrameBudget(clock);
  const audit = await verifyFrameBudgetTarget(sweep,budget);
  const report = inspectReceiptRace(sweep,selection,audit);
  let proof;
  if (values.proof !== undefined) {
    const raw = await readJson(values.proof);
    if (values.lineage || values["beat-scan"] || residualMode) {
      const {verifyLineageProof} = await import("../web/race-lineage-proof.js");
      const captured = inspectReceiptRace(sweep,{...selection,atNs:raw.at_ns},audit);
      proof = await verifyLineageProof(clock,raw,captured);
    } else {
      const {verifyReceiptRace} = await import("../web/receipt-race-proof.js");
      proof = await verifyReceiptRace(clock,raw,report);
    }
    console.error("Verified QNX receipt race",proof.stdoutSha256);
  }
  if (values.lineage) {
    const cursorNs = values["cursor-ns"] === undefined
      ? report.witness?.cursorNs ?? Math.min(report.promotionNs,report.beatEndNs)
      : integer(values["cursor-ns"]);
    const view = createRaceLineage(clock,report).at(cursorNs);
    const record = lineageRecord(view,report,proof);
    if (proof && (!record.original.native || !record.adjusted.native)) throw Error("The native receipt does not cover both selected trial inputs.");
    process.stdout.write(JSON.stringify(record)+"\n");
  } else if (residualMode) {
    const archives = {heart:cardiac,brain:await readJson(evidence("qnx-cerebral"))};
    const studies = Object.fromEntries([75,145].map(load => [load,checkCirculationStudy(recordedStudy(archives,load),archives)]));
    const scan = pressureResidual(clock,report,await verifyPressureStudies(studies),proof);
    process.stdout.write(JSON.stringify(scan)+"\n");
    if (hasDeltaLimit) process.exitCode = residualGate(scan,values.channel,deltaLimit);
  } else if (values["beat-scan"]) {
    const scan = scanBeats(clock,report,proof);
    process.stdout.write(values.junit ? beatScanJUnit(scan,maxDisagreementNs) : JSON.stringify(scan)+"\n");
    if (maxDisagreementNs !== null) process.exitCode = scan.peakNs > maxDisagreementNs ? 1 : 0;
  } else if (values["pressure-csv"]) {
    const load = integer(values.load ?? String(report.witness?.load ?? 75));
    if (![75,145].includes(load) || !report.candidate) throw Error("Select a recorded resistance and an available next read.");
    const {startNs,endNs}=pressureBounds(report,values.window ?? "event");
    const archives={heart:cardiac,brain:await readJson(evidence("qnx-cerebral"))};
    const linked=checkCirculationStudy(recordedStudy(archives,load),archives);
    process.stdout.write(pressureWindowCsv(report,racePressureWindow(report,linked,startNs,endNs)));
  } else process.stdout.write(JSON.stringify(report)+"\n");
  if (values["require-flip"]) process.exitCode = report.flip === null ? 2 : report.flip ? 0 : 1;
}

try { await main(process.argv.slice(2)); }
catch (error) { console.error("Receipt race check failed. "+error.message); process.exitCode = 2; }
