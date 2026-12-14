import {fileURLToPath} from "node:url";
import {argsOf,bounded,digest,saveNew} from "./watchdog_io.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {motionFile,maxMotion,verifyMotion} from "../web/motion-data.js";
import {motionSummary,motionJUnit,motionCSV,motionTrace,motionSarif,pinMotion} from "../web/motion-report.js";

const file=name=>fileURLToPath(new URL("../evidence/"+name,import.meta.url));
const usage=`Usage: node tools/check_motion.mjs [--input motion.json] [--policy route|sequence]
  [--json report.json] [--junit test.xml] [--csv transactions.csv] [--trace perfetto.json]
  [--sarif findings.sarif] [--html replay.html [--template build/ECG-Organ-Replay.html]]
0 = all selected poses matched the requested worker, 1 = wrong worker would be displayed,
2 = invalid evidence, arguments or output. The default is the bundled QNX route check.
An imported recording is checked for internal consistency. Its provenance is external.`;
async function main(){
  const o=argsOf(process.argv.slice(2),["--policy","--input","--json","--junit","--csv","--trace","--sarif","--html","--template"],["--help"]);
  if(o["--help"]){console.log(usage);return 0;}
  const policy=o["--policy"]??"route";
  if(o["--template"]&&!o["--html"]||!["route","sequence"].includes(policy))throw Error(usage);
  const data=await decodeRecordings(name=>bounded(file(name),8*1024*1024),digest);
  const raw=await bounded(o["--input"]||file(motionFile),maxMotion);
  const run=await verifyMotion(raw,data,{bundled:!o["--input"],digest});
  const summary=motionSummary(run,policy);
  let html;
  if(o["--html"]){
    const template=o["--template"]??fileURLToPath(new URL("../build/ECG-Organ-Replay.html",import.meta.url));
    html=pinMotion(await bounded(template,32*1024*1024),run,policy);
  }
  await saveNew([[o["--sarif"],o["--sarif"]&&JSON.stringify(motionSarif(run,policy),null,2)+"\n"],
    [o["--html"],html],[o["--json"],JSON.stringify(summary,null,2)+"\n"],[o["--junit"],motionJUnit(summary)],
    [o["--csv"],o["--csv"]&&motionCSV(run)],[o["--trace"],o["--trace"]&&JSON.stringify(motionTrace(run))+"\n"]]);
  console.log(`QNX motion · ${run.poses.length} frames · ${run.transactions.length} verified IPC transactions · ${policy} ${summary.pass?"PASS":"FAIL"}`);
  console.log(`Right lung #${summary.frame} · expected PID ${summary.retry.pid}, selected PID ${summary.displayed.pid} · ${(summary.delta_centi_ml/100).toFixed(2)} mL error`);
  console.log(`Rejection at stdout line ${summary.rejected.stdout_line}, traceprinter line ${summary.rejected.send_line}. Retry at line ${summary.retry.send_line}.`);
  return summary.pass?0:1;
}
try{process.exitCode=await main();}
catch(e){console.error(e instanceof SyntaxError?"Invalid motion JSON.":e.message);process.exitCode=2;}
