import {fileURLToPath} from "node:url";
import {argsOf,bounded,digest,saveNew} from "./watchdog_io.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {sensorTables} from "../web/organ-sensor-data.js";
import {linkFile,maxLinkBytes,verifyLinks,linkCode,linkPosition} from "../web/signal-link-data.js";
import {linkReport,linkCSV,linkJUnit,pinLinks} from "../web/signal-link-report.js";
import {signalTrace} from "../web/simulation-ipc.js";

const path=name=>fileURLToPath(new URL("../"+name,import.meta.url));
const usage=`Usage: node tools/check_signal_links.mjs [--input capture.json] [--mode faults|clean]
  [--policy linked|fields|numbers] [--json report.json] [--junit test.xml] [--csv ticks.csv] [--trace qnx.trace.json]
  [--html replay.html [--template build/ECG-Organ-Replay.html] [--ms 6720] [--channel oxygen] [--display timeline|pairs]]
  node tools/check_signal_links.mjs --source
0 = no invalid join would be released, 1 = an invalid join gets through,
2 = invalid arguments, evidence or output. The default is the linked guard.
--source emits standalone C for QNX or host comparison. No code from --input is run.`;

async function main(){
  const o=argsOf(process.argv.slice(2),["--input","--mode","--policy","--json","--junit","--csv","--trace","--html","--template","--ms","--channel","--display"],["--help","--source"]);
  if(o["--help"]){console.log(usage);return 0;}
  const mode=o["--mode"]??"faults",policy=o["--policy"]??"linked";
  if(!o["--html"]&&["--template","--ms","--channel","--display"].some(k=>Object.hasOwn(o,k)))throw Error(usage);
  const state=linkPosition(new URLSearchParams({mode,policy,display:o["--display"]??"timeline",ms:o["--ms"]??6720,channel:o["--channel"]??"oxygen"}));
  const data=await decodeRecordings(name=>bounded(path("evidence/"+name),8*1024*1024),digest);
  const tables=sensorTables(data),guard=await bounded(path("native/sensor_guard.c"),18000);
  const src=await bounded(path("native/signal_links.c"),20000);
  const code=linkCode(guard,tables,src);
  if(o["--source"]){
    if(Object.keys(o).length!==1)throw Error(usage);
    process.stdout.write(code);
    return 0;
  }
  const raw=await bounded(o["--input"]??path("evidence/"+linkFile),maxLinkBytes);
  const proof=await verifyLinks(raw,guard,tables,{digest,bundled:!o["--input"]});
  if(code!==proof.code)throw Error("The checked-in program differs from the QNX recording.");
  const run=proof.runs[mode],r=linkReport(run,policy);
  let html;
  if(o["--html"]){
    html=pinLinks(await bounded(o["--template"]??path("build/ECG-Organ-Replay.html"),32*1024*1024),proof,state);
  }
  await saveNew([[o["--html"],html],[o["--json"],JSON.stringify(r,null,2)+"\n"],[o["--junit"],linkJUnit(r)],
    [o["--csv"],o["--csv"]&&linkCSV(run,policy)],
    [o["--trace"],o["--trace"]&&JSON.stringify(signalTrace(run))]]);
  console.log(`QNX signal links · ${mode} · ${policy} ${r.pass?"PASS":"FAIL"} · ${r.leaks} invalid joins released`);
  console.log(`${r.frames} frames · ${r.optical} synthetic SpO2 publications · ${r.rejected} rejected joins · ${r.preroll} waiting for history`);
  for(const j of r.joins)if(j.first)console.log(`${j.name} · ${j.leaks} leaked · first at ${j.first.ms} ms, stdout L${j.first.line}`);
  return r.pass?0:1;
}
try{process.exitCode=await main();}
catch(e){console.error(e instanceof SyntaxError?"Invalid signal capture JSON.":e.message);process.exitCode=2;}
