#!/usr/bin/env node
import {open} from "node:fs/promises";
import {parseArgs} from "node:util";
import {createRefreshAudit,inspectRefresh,refreshCsv,verifyRefreshTarget} from "../web/refresh-data.js";

const usage = [
  "node tools/refresh_audit.mjs [--target FILE] [--beat N --period MS --phase MS --time MS] [--require-visible]",
  "node tools/refresh_audit.mjs [--target FILE] --csv",
  "Exit codes: 0 verified; 1 selected policy misses a sampled gap when gated; 2 invalid evidence, arguments or inconclusive gate."
].join("\n");
const fixture = name => new URL("../evidence/"+name+".json",import.meta.url);

async function readJson(path) {
  const file = await open(path,"r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 8*1024*1024) throw Error("Choose an evidence file smaller than 8 MiB.");
    return JSON.parse(await file.readFile("utf8"));
  } finally {await file.close();}
}

function integer(text,name) {
  if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text))) throw Error("--"+name+" requires a whole number.");
  return Number(text);
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") {console.log(usage);return;}
  const options = {target:{type:"string"},beat:{type:"string"},period:{type:"string"},phase:{type:"string"},
    time:{type:"string"},csv:{type:"boolean"},"require-visible":{type:"boolean"}};
  const {values} = parseArgs({args,options});
  if (values.csv && ["beat","period","phase","time","require-visible"].some(key => key in values)) throw Error(usage);
  const [cardiac,evidence] = await Promise.all([readJson(fixture("qnx-loadstep")),readJson(values.target ?? fixture("refresh-target"))]);
  const audit = createRefreshAudit(...[75,145].map(load => cardiac.cases.find(run => run.step_pct === load)));
  const target = await verifyRefreshTarget(audit,evidence);
  if (values.csv) {process.stdout.write(refreshCsv(audit));return;}
  const beat = integer(values.beat ?? "4","beat");
  const point = inspectRefresh(audit,beat,integer(values.period ?? "16","period"),integer(values.phase ?? "0","phase"),
    integer(values.time ?? String(audit.beats[beat-1]?.gapTimes[0] ?? 0),"time"));
  const row = audit.beats[beat-1], period = row.periods.find(p => p.periodMs === point.periodMs);
  console.log(JSON.stringify({verified:true,policies:target.policies,stdoutSha256:target.stdoutSha256,close75:row.close75,
    close145:row.close145,observingPhases:period.observed,totalPhases:period.phases.length,...point}));
  if (values["require-visible"]) {
    if (point.status === "no-gap") process.exitCode = 2;
    else if (point.status === "missed") process.exitCode = 1;
  }
}
try {await main(process.argv.slice(2));}
catch (error) {console.error("Refresh audit failed. "+error.message);process.exitCode=2;}
