import {fileURLToPath} from "node:url";
import {argsOf,bounded,diagnosticName,digest,relativeUri,saveNew} from "./watchdog_io.mjs";
import {bundledWatchdog,verifyRepeat,explainWatchdog,parseWatchdog,sweep,gradeWatchdog,chooseDeadline,watchdogSource,
  lanes,budgets,recordLimit,compareWatchdog,milliseconds} from "../web/watchdog-data.js";
import {watchdogFindings,watchdogSummary,watchdogJUnit,watchdogSarif,watchdogTrace} from "../web/watchdog-report.js";

const help=`Usage: node tools/check_watchdog.mjs [--lane separate|shared]
  [--auto | --deadline 12|24|36|48|60|72|84|96] [--capture A|B|C|both | --input run.txt]
  [--sweep] [--diagnostics] [--junit result.xml] [--sarif issues.sarif]
  [--trace events.json] [--json results.json] [--proof witness.json] [--compare-b diff.json]

Default: choose the first passing separate deadline on A alone, then grade A and B.
With an explicit --lane and no deadline, use 24 ms unless --auto is given.
--input grades one new recording, defaulting to 36 ms. --auto always learns on A.
--capture both covers A and B. C is an independent repeat challenge.
--trace and --proof each need one recording. Each trace has one monotonic time origin.
--compare-b compares C or --input with B at the same deadline, matching run and hold.
--sweep prints all deadlines. Only the selected deadline determines the exit code.
Use new output names. Exit 0 pass, 1 contract failure, 2 input or output error.`;
const project=rel=>fileURLToPath(new URL("../"+rel,import.meta.url));
const json=value=>JSON.stringify(value,null,2)+"\n";

async function main(argv){
  if(argv.length===1&&argv[0]==="--help"){console.log(help);return 0;}
  const o=argsOf(argv,["--lane","--deadline","--capture","--input","--trace","--sarif","--junit","--json","--proof","--compare-b"],
    ["--auto","--sweep","--diagnostics"]);
  const lane=o["--lane"]??"separate",input=o["--input"],requested=o["--capture"]??"both";
  const auto=o["--auto"]||!input&&!o["--lane"]&&!o["--deadline"];
  const fixed=o["--deadline"]??(o["--lane"]?"24":"36");
  if(!lanes.includes(lane)||!["A","B","C","both"].includes(requested)||
      input&&o["--capture"]||o["--deadline"]&&o["--auto"]||!budgets.map(String).includes(fixed)||
      o["--compare-b"]&&!input&&requested!=="C"||
      (o["--trace"]||o["--proof"])&&!input&&requested==="both")throw Error(help);

  let files=["a","b"].map(id=>project("evidence/watchdog-"+id+".txt"));
  let captures=[];
  if(!input||auto||o["--compare-b"]){
    const source=await bounded(project("native/watchdog.c"),128*1024);
    if(digest(source.replace(/\r\n/g,"\n"))!==watchdogSource)
      throw Error("The reference probe differs from the one used to record the bundled captures.");
    captures=await bundledWatchdog(await Promise.all(files.map(f=>bounded(f,recordLimit))),digest);
  }
  const budget=auto?chooseDeadline(captures[0],lane):Number(fixed);
  const baseline=captures[1];
  if(input){
    const local=parseWatchdog(await bounded(input,recordLimit));
    files=[input];captures=[{...local,id:"Local"}];
    console.log("Local WATCH1 transcript. Provenance is unverified.");
  }else if(requested==="C"){
    const file=project("evidence/watchdog-c.txt");
    captures=[await verifyRepeat(await bounded(file,recordLimit),digest)];files=[file];
  }else if(requested!=="both"){
    const index=requested==="A"?0:1;
    captures=[captures[index]];files=[files[index]];
  }
  if(o["--sweep"])for(const c of captures){
    for(const row of sweep(c,lane))console.log(watchdogSummary(row));
  }
  if(budget==null){
    console.error("No deadline passed on A. No deadline selected or reports written.");
    return 1;
  }
  if(auto)console.log("Chosen on A only: "+lane+" @ "+budget+" ms.");
  const grades=captures.map(c=>gradeWatchdog(c,lane,budget));
  for(const [i,g] of grades.entries()){
    console.log(watchdogSummary(g));
    if(o["--diagnostics"])for(const {rule,line,message} of watchdogFindings(g)){
      console.error(diagnosticName(files[i])+":"+line+":1: error: "+message+" ["+rule+"]");
    }
  }
  let proof;
  if(o["--proof"]){
    proof=explainWatchdog(captures[0],lane);
    for(const p of [proof.workload,proof.elapsed]){
      console.log(p.rule+" | "+(p.possible.length?"passing ms "+p.possible.join(", "):
        "no passing deadline | minimum witness "+p.witness.map(w=>"#"+w.id+" at line "+w.line).join(", ")));
    }
  }
  let comparison;
  if(o["--compare-b"]||o["--diagnostics"]&&requested==="C"){
    comparison=compareWatchdog(baseline,captures[0],lane,budget);
    console.log(`B to ${comparison.candidate.id} | ${comparison.regressed} new failures | ${comparison.recovered} recovered | ${comparison.unchanged} unchanged verdicts`);
    for(const row of comparison.pairs.filter(p=>p.change!=="unchanged")){
      console.log(`#${row.id} | ${row.before.status} to ${row.after.status} | close ${milliseconds(row.before.closed_ns,6)} to ${milliseconds(row.after.closed_ns,6)} ms | pulse lines ${row.before.pulse_line} and ${row.after.pulse_line}`);
    }
  }
  const summary={schema:"ecg-watchdog-verdict/v1",lane,deadline_ms:budget,selected_on:auto?"A":null,
    captures:grades.map(g=>({id:g.capture.id,sha256:digest(g.capture.text),passed:g.passed,total:64,
      ...g.counts,minimum_alert_lead_ns:g.worst,findings:watchdogFindings(g)}))};
  await saveNew([[o["--junit"],watchdogJUnit(grades)],
    [o["--sarif"],json(watchdogSarif(grades,files.map(relativeUri)))],
    [o["--trace"],o["--trace"]&&json(watchdogTrace(grades[0]))],
    [o["--json"],json(summary)],[o["--proof"],proof&&json(proof)],
    [o["--compare-b"],comparison&&json(comparison)]]);
  if(!input&&requested==="both")console.log("A+B only. Run --capture C --auto for the independent counterexample.");
  return Number(!grades.every(g=>g.ok));
}
try{process.exitCode=await main(process.argv.slice(2));}
catch(error){console.error(error.message);process.exitCode=2;}
