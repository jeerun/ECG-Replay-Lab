import {fileURLToPath} from "node:url";
import {argsOf,bounded,diagnosticName,digest,saveNew} from "./watchdog_io.mjs";
import {raceFiles,raceGuards,raceOrders,verifyRace,raceReport,raceJUnit,raceSource,raceOutput,parseRaceRun} from "../web/pulse-race.js";

const help=`Usage: node tools/check_race.mjs [--guard pending|ticket|both|always | --input run.txt]
  [--order 1..22] [--emit race.c] [--expected qnx.txt] [--cpu 1|2]
  [--json summary.json] [--junit result.xml] [--diagnostics]

Recheck 22 controlled interleavings. Default: both checks, focus order 16.
--order chooses the focus and exported test. The CLI exit always covers all 22.
--emit writes a standalone C test. Run it with --all before importing its stdout.
--expected writes the recorded output of the focused C program on the chosen guest.
--input reads a local --all run without executing any supplied code.
Use new output names. Exit 0 pass, 1 incorrect alert decisions, 2 input or output error.`;
const path=k=>fileURLToPath(new URL("../"+raceFiles[k],import.meta.url));
async function main(argv){
  if(argv.length===1&&argv[0]==="--help"){console.log(help);return 0;}
  const o=argsOf(argv,["--guard","--input","--order","--cpu","--emit","--expected","--json","--junit"],["--diagnostics"]);
  const input=o["--input"],guard=o["--guard"]??"both",cpu=o["--cpu"]??"1",focus=o["--order"]??"16";
  if(!Object.hasOwn(raceGuards,guard)||!["1","2"].includes(cpu)||!raceOrders.some((_,i)=>String(i+1)===focus)||
     (input&&["--guard","--cpu","--emit","--expected"].some(key=>Object.hasOwn(o,key)))||
     Object.values(o).some(value=>value===""))throw Error(help);
  const parts=Object.fromEntries(await Promise.all(Object.keys(raceFiles).map(async k=>
    [k,(await bounded(path(k),131072)).replace(/\r\n/g,"\n")])));
  const study=await verifyRace(parts,digest);
  const local=input?parseRaceRun(await bounded(input,16384)):null;
  const report=raceReport(study,guard,+focus,local),order=report.orders[+focus-1];
  await saveNew([[o["--json"],JSON.stringify(report,null,2)+"\n"],[o["--junit"],raceJUnit(report)],
    [o["--emit"],input?null:raceSource(study.source,+focus,guard)],
    [o["--expected"],input?null:raceOutput(study,+focus,guard,+cpu)]]);
  console.log(input?"Local C run (unverified)":"QNX 8.0 · 1 and 2 vCPUs · host C11 · recorded");
  console.log("Guard "+(report.expression??"local")+" | "+report.passed+"/22 orders pass | "+report.extra+
    " extra alerts | "+report.kept+"/"+report.required+" required alerts kept");
  console.log("Order "+focus+" "+order.word+" | "+(order.pass?"PASS":"FAIL"));
  for(const c of order.checks)console.log("  Step "+c.step+" | pulse "+c.pulse+" | "+(c.pending?"open ":"closed ")+
    c.active+" | "+(c.alarm?"alert":"quiet")+" | expected "+(c.expected?"alert":"quiet"));
  console.log(report.shortest_flip.length?"Shortest path to the opposite result: "+report.shortest_flip.join(" -> "):
    "No opposite result in the 22 schedules.");
  if(o["--diagnostics"]){
    const file=diagnosticName(input||path(cpu==="1"?"raceOne":"raceTwo"));
    for(const row of report.orders)for(const c of row.checks)if(!c.ok)
      console.error(file+":"+c.line+":1: error: Order "+row.id+" step "+c.step+" "+(c.alarm?"unexpected":"missing")+
        " alert from pulse "+c.pulse+", ticket "+c.active+" "+(c.pending?"open":"closed")+" [ECG221]");
  }
  return report.passed===report.total?0:1;
}
try{process.exitCode=await main(process.argv.slice(2));}
catch(error){console.error(error.message);process.exitCode=2;}
