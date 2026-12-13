import {bounded,argsOf,saveNew,diagnosticName,relativeUri} from "./watchdog_io.mjs";
import {scanTimers,nameTimerFields,timerSarif,sourceLimit} from "../web/timer-check.js";

const help=`Usage: node tools/check_timer.mjs --file example.c [--diagnostics] [--sarif issues.sarif]
            [--from linux|qnx --fixed new-file.c]

Inspect direct braced struct itimerspec initializers. No compilation or preprocessing.
--from selects the field order the author intended, not the build destination.
New files only. The exit code always grades the input.
0 named or zero, 1 review required, 2 invalid input or unsupported file.`;

async function main(argv){
  if(argv.length===1&&argv[0]==="--help"){console.log(help);return 0;}
  const opt=argsOf(argv,["--file","--from","--fixed","--sarif"],["--diagnostics"]);
  const file=opt["--file"],origin=opt["--from"],dest=opt["--fixed"];
  if(!file||Boolean(origin)!==Boolean(dest)||origin&&!["linux","qnx"].includes(origin))throw Error(help);
  const source=await bounded(file,sourceLimit);
  const result=scanTimers(source);
  if(!result.declarations)throw Error("No supported struct itimerspec initializer found.");
  if(opt["--diagnostics"])for(const issue of result.issues){
    console.error(diagnosticName(file)+":"+issue.line+":"+issue.column+": error: "+issue.message+" [ECG201]");
  }
  const fixed=dest&&nameTimerFields(source,origin);
  await saveNew([[dest,fixed],[opt["--sarif"],timerSarif(result,relativeUri(file))]]);
  console.log(result.declarations+" timer initializers | "+result.explicit+" named | "+result.zero+
    " zero | "+result.issues.length+" for review");
  if(fixed)console.log("Saved a separate "+origin+"-order rewrite. Review, compile and test it on the target.");
  return Number(result.issues.length>0);
}
try{process.exitCode=await main(process.argv.slice(2));}
catch(error){console.error(error.message);process.exitCode=2;}
