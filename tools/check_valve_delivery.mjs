import {fileURLToPath} from "node:url";
import {argsOf,bounded,digest,saveNew} from "./watchdog_io.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {recordings,verifyContinuity,maxCapture} from "../web/continuity-data.js";
import {motionFile,maxMotion,verifyMotion} from "../web/motion-data.js";
import {valveStudy,valveCheck,valveCSV,valveJUnit} from "../web/motion-valve.js";

const file=name=>fileURLToPath(new URL("../evidence/"+name,import.meta.url));
const usage=`Usage: node tools/check_valve_delivery.mjs [--recording A|B|K|T|K2|T2 | --display display.json]
  [--motion motion.json] [--case early|late] [--budget-us 0] [--json check.json] [--csv intervals.csv] [--junit check.xml]
Compare the two last-delivered synthetic aortic valve states from publisher exit until both standbys have sent a frame.
0 = disagreement within budget, 1 = over budget, 2 = argument, evidence or output error.
Defaults to A, early, bundled motion and zero microseconds. Local inputs are checked for internal consistency.`;
async function main(){
  const o=argsOf(process.argv.slice(2),["--recording","--display","--motion","--case","--budget-us","--csv","--json","--junit"],["--help"]);
  if(o["--help"]){console.log(usage);return 0;}
  const name=o["--recording"]??"A",scenario=o["--case"]??"early",budget=o["--budget-us"]??"0";
  if(o["--recording"]&&o["--display"]||!Object.hasOwn(recordings,name)||
     !["early","late"].includes(scenario)||!/^(0|[1-9]\d{0,7})$/.test(budget))throw Error(usage);
  const data=await decodeRecordings(name=>bounded(file(name),8*1024*1024),digest);
  const display=await verifyContinuity(await bounded(o["--display"]||file(recordings[name][0]),maxCapture),data,
    {bundled:!o["--display"],profile:name,digest});
  const batch=await verifyMotion(await bounded(o["--motion"]||file(motionFile),maxMotion),data,{bundled:!o["--motion"],digest});
  const test=valveStudy(display,display.runs.find(r=>r.name===scenario),batch),report=valveCheck(test,Number(budget));
  const {pass,pulse,poll}=report;
  await saveNew([[o["--json"],JSON.stringify(report,null,2)+"\n"],[o["--csv"],valveCSV(test)],[o["--junit"],valveJUnit(report)]]);
  console.log(`Valve display ${display.recording} / ${scenario} · ${test.count} of ${test.rows.length} intervals differ · ${test.split} ns vs ${budget} µs · ${pass?"PASS":"FAIL"}`);
  console.log(`At ${report.selected_ns} ns, pulse #${pulse.frame} (L${pulse.display_line}), poll #${poll.frame} (L${poll.display_line}).`);
  return pass?0:1;
}
try{process.exitCode=await main();}
catch(e){console.error(e instanceof SyntaxError?"Invalid recording JSON.":e.message);process.exitCode=2;}
