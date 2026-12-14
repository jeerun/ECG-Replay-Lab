import {fileURLToPath} from "node:url";
import {argsOf,bounded,digest,saveNew} from "./watchdog_io.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {sensorTables} from "../web/organ-sensor-data.js";
import {linkFile,maxLinkBytes,verifyLinks,linkCode} from "../web/signal-link-data.js";
import {trialFile,patchFile,rules,sourceHash,wristSource,verifyTrial,verifyPatch,trialReport,trialJUnit,pinTrial,checkCandidate,maxCandidateBytes} from "../web/wrist-trial.js";

const root=name=>fileURLToPath(new URL("../"+name,import.meta.url));
const usage=`Usage: node tools/check_wrist_trial.mjs [--rule packet|latest|sample|linked]
       [--receipt qnx-wrist-trial.json] [--patch qnx-wrist-patch.json] [--junit result.xml] [--json result.json]
       [--c wrist.c] [--before-c before.c] [--html case.html [--template build/ECG-Organ-Replay.html]]
       node tools/check_wrist_trial.mjs --candidate run.txt [--junit result.xml] [--json result.json] [--html case.html]
       node tools/check_wrist_trial.mjs --source
0 = agrees with QNX, 1 = display mismatch, 2 = invalid evidence, arguments or output.
--candidate checks full stdout from ./wrist without arguments. Only the LINKED rule may change.
--source prints standalone C. It never compiles a program from a supplied file.`;

async function main(){
  const args=argsOf(process.argv.slice(2),["--rule","--receipt","--candidate","--junit","--json","--html","--template","--c","--before-c","--patch"],["--source","--help"]);
  if(args["--help"]){console.log(usage);return 0;}
  const rule=args["--rule"]??"linked";
  if(!rules.includes(rule)||(args["--source"]&&Object.keys(args).length!==1)||
      (args["--candidate"]&&["--rule","--c","--before-c","--patch","--receipt"].some(flag=>args[flag]))||
      (args["--template"]&&!args["--html"])||(args["--patch"]&&args["--html"]))throw Error(usage);
  const data=await decodeRecordings(n=>bounded(root("evidence/"+n),8*1024*1024),digest);
  const tables=sensorTables(data);
  const guard=await bounded(root("native/sensor_guard.c"),18000);
  const proof=await verifyLinks(await bounded(root("evidence/"+linkFile),maxLinkBytes),guard,tables,{digest});
  const source=(await bounded(root("native/wrist_trial.c"),16000)).replaceAll("\r\n","\n");
  if(digest(source)!==sourceHash||linkCode(guard,tables,await bounded(root("native/signal_links.c"),20000))!==proof.code)
    throw Error("The local C sources differ from the checked QNX monitor.");
  if(args["--source"]){
    process.stdout.write(wristSource(proof,source));
    return 0;
  }
  const raw=await bounded(args["--receipt"]??root("evidence/"+trialFile),32000);
  const trial=await verifyTrial(raw,proof,{digest,bundled:!args["--receipt"]});
  const log=await bounded(args["--patch"]??root("evidence/"+patchFile),12000);
  const patch=await verifyPatch(log,trial,{digest,bundled:!args["--patch"]});
  const local=args["--candidate"]?await checkCandidate(await bounded(args["--candidate"],maxCandidateBytes),
    trial,proof,{digest}):null;
  const r=local?local.report:{...trialReport(trial,rule),patch_sha256:patch.hash};
  const html=args["--html"]&&pinTrial(await bounded(args["--template"]??root("build/ECG-Organ-Replay.html"),32*1024*1024),r,local);
  await saveNew([[args["--html"],html],[args["--c"],trial.code],[args["--before-c"],patch.baseline],
    [args["--junit"],trialJUnit(r)],[args["--json"],JSON.stringify(r,null,2)+"\n"]]);
  if(local)console.log("Local output · "+local.hash+" · "+r.format+" format · source and machine unverified");
  console.log("Wrist display · "+r.rule+" · "+(r.pass?"PASS":"FAIL")+" · "+r.shown+" invalid ticks shown · "+r.hidden+" valid ticks hidden");
  console.log(r.scored+" scored · "+r.waiting+" warming · "+(local?"candidate compared with recorded QNX 8.0 decisions":
    (trial.engine==="wasm"?"C in WebAssembly":"JS lookup")+" checked against QNX 8.0"));
  if(!local)console.log("QNX C check · without source validation exit "+patch.before.exit+" · restored exit "+patch.after.exit);
  for(const t of r.tests)console.log(t.mode+" · "+t.shown+" shown in error · "+t.hidden+" hidden in error"+
    (t.first?" · first at "+t.first.ms+" ms, QNX stdout L"+t.first.line:""));
  return r.pass?0:1;
}
try{process.exitCode=await main();}
catch(err){console.error(err instanceof SyntaxError?"Invalid wrist recording JSON.":err.message);process.exitCode=2;}
