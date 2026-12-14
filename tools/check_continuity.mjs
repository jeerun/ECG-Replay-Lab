import {fileURLToPath} from "node:url";
import {argsOf,bounded,digest,saveNew} from "./watchdog_io.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {attachKernel,kernelCatalog,maxKernel,kernelCSV,kernelTrace} from "../web/continuity-kernel.js";
import {recordings,verifyContinuity,maxCapture} from "../web/continuity-data.js";
import {pinInvestigation} from "../web/continuity-tools.js";
import {investigation,continuityKit,continuityFiles,continuityReport,continuityJUnit,continuityTrace,continuityCSV} from "../web/continuity-report.js";

const usage=`Usage: node tools/check_continuity.mjs [--input capture.json [--kernel kernel.json] | --recording A|B|K|T|K2|T2]
  [--reject-queued] [--kernel-csv ipc.csv] [--kernel-trace events.json]
  [--policy pulse|poll] [--max-delay-ms 0..1000|off]
  [--max-missed 0..419] [--json summary.json] [--junit result.xml]
  [--case early|late] [--trace trace.json] [--csv frames.csv]
  [--header continuity_rows.h] [--kit evidence.zip]
  [--html report.html [--template build/ECG-Organ-Replay.html]]

Both QNX runs count toward the gate. --case selects the trace, CSV and HTML view.
--html opens on a loss, peak delay, rejected SEND block or handoff in the selected case.
--reject-queued fails on a SEND block in any data publisher, independent of --policy.
--kernel-csv and --kernel-trace require a trace recording or a matched capture and kernel excerpt.
Build a trusted offline template with python tools/build_organ_offline.py first.
The interactive monitor marks a period of 20 ms. Budget options affect CI results.
--kit writes both traces and CSVs, source, inputs, results and SHA256SUMS.
Default: recording A, pulse policy, zero missed frames, 20 ms delay budget.
Delay starts at the scheduled model slot and ends at supervisor receipt.
Exit 0 on pass, 1 on a failed gate, 2 on invalid input or an output error.
Imports are data. This command never executes them or connects to QNX.`;

const file=name=>fileURLToPath(new URL("../"+name,import.meta.url));
const json=x=>JSON.stringify(x,null,2)+"\n";

async function main(){
  const o=argsOf(process.argv.slice(2),["--recording","--max-delay-ms","--input","--policy","--max-missed","--json","--junit","--case","--trace","--csv","--header","--kit","--html","--template","--kernel","--kernel-csv","--kernel-trace"],["--help","--reject-queued"]);
  if(o["--help"]){console.log(usage);return 0;}
  if(o["--template"]&&!o["--html"])throw Error(usage);
  const which=o["--case"]??"early",policy=o["--policy"]??"pulse",arg=o["--max-missed"]??"0";
  if(!/^(0|[1-9]\d{0,2})$/.test(arg)||!["early","late"].includes(which))throw Error(usage);
  const origin=o["--recording"]??"A",budget=o["--max-delay-ms"]??"20";
  if(o["--kernel"]&&!o["--input"]||!Object.hasOwn(recordings,origin)||o["--recording"]&&o["--input"]||!/^(off|0|[1-9]\d{0,3})$/.test(budget))throw Error(usage);
  const data=await decodeRecordings(name=>bounded(file("evidence/"+name),8*1024*1024),digest);
  const raw=await bounded(o["--input"]||file("evidence/"+recordings[origin][0]),maxCapture);
  const study=await verifyContinuity(raw,data,{bundled:!o["--input"],profile:origin,digest});
  const imported=o["--kernel"],rejectQueued=Boolean(o["--reject-queued"]);
  if(imported||Object.hasOwn(kernelCatalog,study.recording)){
    const excerpt=await bounded(imported??file("evidence/"+kernelCatalog[study.recording][0]),maxKernel);
    await attachKernel(study,excerpt,{bundled:!imported,digest});
  }
  if((o["--kernel-csv"]||o["--kernel-trace"])&&!study.kernel)throw Error("This capture has no kernel events.");
  const src=(await bounded(file("native/continuity.c"),32000)).replaceAll("\r\n","\n");
  const build=study.offsetNs?src.replace("stamp(epoch + SECOND)","stamp(epoch + SECOND + PERIOD / 2)"):src;
  if(build!==study.doc.source)throw Error("The native continuity probe has changed.");
  const report=continuityReport(study,policy,+arg,budget==="off"?null:+budget,rejectQueued),run=study.runs[which==="early"?0:1];
  const kit=o["--kit"]?await continuityKit(continuityFiles(study,policy,+arg,report.max_delay_ms,rejectQueued),digest):null;
  let page;
  if(o["--html"]){
    const base=await bounded(o["--template"]??file("build/ECG-Organ-Replay.html"),32*1024*1024);
    if(!base.includes('id="continuity-import" type="application/octet-stream" data-digest=""></script>'))
      throw Error("Use a fresh offline template built by tools/build_organ_offline.py.");
    page=pinInvestigation(base,study,investigation(run,data,report),report);
  }
  await saveNew([[o["--kernel-csv"],o["--kernel-csv"]?kernelCSV(run.kernel):null],
    [o["--kernel-trace"],o["--kernel-trace"]?json(kernelTrace(run.kernel)):null],[o["--html"],page],[o["--kit"],kit],[o["--json"],json(report)],[o["--junit"],continuityJUnit(report)],
    [o["--trace"],json(continuityTrace(run))],[o["--csv"],continuityCSV(run)],[o["--header"],study.table]]);
  console.log(`QNX 8.0.0 x86pc | ${study.bundled?"recording "+study.recording:"imported, unattested"} | ${policy} | limit ${arg} per run | delay in ms: ${budget}`);
  for(const c of report.cases){
    const selected=c[policy];
    console.log(`${c.pass?"PASS":"FAIL"} | ${c.case} | missed frames: pulse ${c.pulse.missed}, poll ${c.poll.missed} | `+
      `#${c.primary_last} to #${selected.first_seq} in ${(selected.handoff_interarrival_ns/1e6).toFixed(6)} ms | `+
      `late: ${selected.late??"off"} | peak #${selected.worst_seq} at ${(selected.worst_delay_ns/1e6).toFixed(6)} ms | `+
      `${c.case}.txt lines ${selected.stdout_lines.last_shared}, ${selected.stdout_lines.first}`);
    if(c.kernel){
      const k=c.kernel,q=k.queued[0];
      console.log("QNX trace | "+k.frames+" data messages | "+k.send_blocked+" SEND blocked"+
        (q?" | first "+q.worker+" #"+q.seq+" for "+q.send_block_ns+" ns | traceprinter lines "+q.first_line+"–"+q.last_line:""));
    }
  }
  return report.pass?0:1;
}
try{process.exitCode=await main();}
catch(error){console.error("Continuity check: "+error.message);process.exitCode=2;}
