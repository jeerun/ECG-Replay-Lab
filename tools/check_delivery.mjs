// The input is numeric metadata or the text output of the native C probe.
import {fileURLToPath} from "node:url";
import {argsOf,bounded,digest,saveNew} from "./watchdog_io.mjs";
import {parsePackets,parseDeliveryLog,deliveryReport,deliveryJUnit,packetCSV,runDelivery,deliveryProof,
  defaultBudget,budgetUS,maxFile,pinDelivery,deliveryFile,matchDeliveryLog,minimizeDelivery,
  displayInput,compareDisplays,platformDifferences,displayChanges,displayPairText} from "../web/delivery-data.js";
import {deliveryKit,reducedKit,verifyReceiverSource} from "../web/delivery-kit.js";

const root=file=>fileURLToPath(new URL("../"+file,import.meta.url));
const usage=`Usage: node tools/check_delivery.mjs --input packets.csv|result.txt|- [--budget-ms 100]
         [--check transport|display] [--result native.txt] [--junit report.xml]
         [--json report.json] [--kit delivery.zip] [--html report.html [--template original.html]]
         [--minimal small.csv] [--repro regression.zip]
         [--before prior.csv [--changes display.csv] [--platform]]
       node tools/check_delivery.mjs --example demo|bug|safe|bridge|regressed [the same output options]

CSV header: sequence,sent_us,received_us[,displayed_sequence]
Use one clock, in receive order. A dash in the fourth column means blank.
--check transport fails for a late, repeated, backwards or clock-reversed sample.
--check display compares the observed sequence with the last accepted packet.
--result checks every row in a separate native log against the supplied CSV.
--before compares two displayed sequences for identical arrivals. --input is the new build.
The new display must pass every row. --changes saves all rows wrong in either build.
--platform labels a paired HTML or changes report as Host and QNX. The check still scores the candidate.
--minimal and --repro only write files on a failing check. They preserve its first issue.
0 pass, 1 failed check, 2 bad input, inconsistent native output or I/O error.`;

async function readInput(path){
  if(path!=="-")return bounded(path,maxFile);
  const chunks=[];let n=0;
  for await(const chunk of process.stdin){
    if((n+=chunk.length)>maxFile)throw Error("Input is larger than 3 MiB.");
    chunks.push(chunk);
  }
  return new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(Buffer.concat(chunks));
}

async function main(){
  const args=argsOf(process.argv.slice(2),["--input","--example","--check","--budget-ms","--json",
    "--junit","--html","--template","--kit","--result","--minimal","--repro","--before","--changes"],["--help","--platform"]);
  if(args["--help"]){console.log(usage);return 0;}
  const path=args["--input"],ex=args["--example"],pathLog=args["--result"];
  const prior=args["--before"];
  if(args["--platform"]&&(!prior||!args["--html"]&&!args["--changes"]))throw Error(usage);
  if(prior==="-"||(args["--changes"]&&!prior)||prior&&args["--check"]==="transport")throw Error(usage);
  if(Boolean(path)===Boolean(ex)||(ex&&!["demo","bug","safe","bridge","regressed"].includes(ex))||
    (args["--template"]&&!args["--html"])||(ex&&pathLog))throw Error(usage);
  const proof=await deliveryProof(await bounded(root("evidence/"+deliveryFile),32000),digest);
  await verifyReceiverSource(proof,digest);
  const code=(await bounded(root("native/delivery.c"),30000)).replaceAll("\r\n","\n");
  if(code!==proof.source)throw Error("Native source differs from the version used in the QNX examples.");
  const text=path?await readInput(path):null;
  let log=ex?proof.records[ex]:null,input;
  if(path){
    if(text.startsWith("DELIVERY ")||text.startsWith("SYSTEM ")){
      if(pathLog)throw Error("Use a CSV input with --result.");
      log=parseDeliveryLog(text);
    }else input=parsePackets(text);
  }
  if(pathLog){
    log=parseDeliveryLog(await bounded(pathLog,maxFile));
  }
  const before=prior?displayInput(await bounded(prior,maxFile)):null;
  const budget=args["--budget-ms"]?budgetUS(args["--budget-ms"]):log?.run.budget??before?.log?.run.budget??defaultBudget;
  const gate=args["--check"]??(prior?"display":log?.run.gate??"transport");
  const run=runDelivery(input??log.run,budget,gate),report=deliveryReport(run);
  const changed=log&&(gate!==log.run.gate||budget!==log.run.budget);
  if(pathLog)matchDeliveryLog(run,log);
  const raw=log?.raw??packetCSV(run);
  const pair=before?compareDisplays(before,{input:run,raw,log},budget):null;
  if(pair)report.comparison=pair.report;
  if(args["--platform"]){
    pair.layout="platform";
    pair.selected=platformDifferences(pair).first??pair.selected;
  }
  const html=args["--html"]?await pinDelivery(await bounded(
    args["--template"]??root("build/ECG-Organ-Replay.html"),32*1024*1024),run,pair?displayPairText(pair):raw,digest,pair?.selected):null;
  const minimal=(args["--minimal"]||args["--repro"])&&minimizeDelivery(run);
  await saveNew([[args["--junit"],deliveryJUnit(run)],[args["--json"],JSON.stringify(report,null,2)+"\n"],
    [args["--changes"],args["--changes"]?displayChanges(pair):null],
    [args["--html"],html],[args["--kit"],args["--kit"]?deliveryKit(run,code,log):null],
    [minimal&&args["--minimal"],minimal?packetCSV(minimal.run):null],
    [minimal&&args["--repro"],minimal&&args["--repro"]?reducedKit(run,code):null]]);
  if(log)console.log((ex?"Bundled":"Imported")+" "+(log.info?"QNX "+log.info.os:"host")+
    " log checked"+(changed?" · new settings evaluated on the host":"")+".");
  console.log((report.pass?"PASS":"FAIL")+" · "+gate+" · "+report.packets+(report.packets===1?" packet · ":" packets · ")+report.rejected+
    " held · p95 "+report.p95_us+" us · limit "+report.budget_us+" us");
  if(run.observed)console.log("Display mismatches: "+report.display_mismatches);
  if(pair){
    const c=pair.report;
    console.log("Same arrivals · display mismatches "+c.before_mismatches+" → "+c.after_mismatches+
      " · "+c.fixed+" fixed · "+c.new_mismatches+" new · "+c.remaining+" still wrong");
    if(c.first_new)console.log("First new mismatch at CSV line "+c.first_new.csv_line+
      " · #"+c.first_new.sequence+" · before "+(c.first_new.before??"blank")+" · after "+(c.first_new.after??"blank"));
  }
  const f=report.first;
  if(f)console.log("CSV line "+f.csv_line+" · #"+f.sequence+" · age "+f.age_us+" us · expected "+
    (f.expected_sequence??"blank")+(run.observed?" · displayed "+(f.displayed_sequence??"blank"):""));
  if(minimal)console.log("Reduced "+run.rows.length+" to "+minimal.lines.length+" · original CSV lines "+minimal.lines.join(", "));
  return run.pass?0:1;
}
try{process.exitCode=await main();}catch(e){console.error(e.message);process.exitCode=2;}
