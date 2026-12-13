// Rebuild both QNX monitor ledgers, then test an optional local packet stream.
import {dirname,isAbsolute,relative,resolve,sep} from "node:path";
import {pathToFileURL} from "node:url";
import {findings,compilerLog,sarif,diagnosticKit} from "../web/organ-sensor-diagnostics.js";
import {lstat,readFile} from "node:fs/promises";
import {decodeRecordings} from "../web/organ-data.js";
import {sensorFile,sensorTables,audit,packetText,parsePackets,maxTraffic,sensorPosition,sensorParams} from "../web/organ-sensor-data.js";
import {sensorProof,sensorSample,sensorJUnit,sensorKit} from "../web/organ-sensor-tools.js";
import {unitFile,verifyUnits,policyFor,policyScore,policyCases,unitJUnit,unitSource,strict,readUnit,maxUnitBytes,fieldNames} from "../web/organ-sensor-policy.js";
import {argumentsFor,checkOutputs,saveOutputs,digest} from "./probe_files.mjs";

const usage=`Usage: node tools/check_sensors.mjs [--faults | --observed packets.txt]
         [--junit test.xml] [--ms 3360] [--channel wrist] [--sample frame.json]
         [--packets packets.txt] [--c-test guard.c] [--kit sensors.zip]
         [--diagnostics] [--sarif packets.sarif] [--diagnostic-kit packet-issues.zip]
         [--guard display|replay|strict|sequence,payload | --check-c packet.c]
         [--unit packet.c]
         [--html replay.html --template build/ECG-Organ-Replay.html]

Recheck both QNX runs. Grade the clean run by default. --faults grades
the deliberate errors. --observed grades a local guard --packets file
and cannot be used with --kit, --packets or --html. Status codes are
0 for a clean stream, 1 for a mismatch and 2 for invalid input. With
--guard the exit status and JUnit grade the packet predicate instead.
--unit exports eight C tests for a selected channel at a single tick.
--check-c reads five CHECK_ flags from an exported C test for this stream.
Only those switches may change. No source code executes. It grades the
same eight cases as --guard. With --check-c, diagnostics point to the
C file. Otherwise --diagnostics and --sarif need --observed or --packets.`;

async function main(args){
  if(args.length===1&&["--help","-h"].includes(args[0])){console.log(usage);return 0;}
  const diagnostics=args.includes("--diagnostics");
  if(diagnostics)args.splice(args.indexOf("--diagnostics"),1);
  const faults=args.includes("--faults");
  if(faults)args.splice(args.indexOf("--faults"),1);
  const opts=argumentsFor(args,["--observed","--junit","--ms","--channel","--sample","--packets",
    "--c-test","--kit","--html","--template","--guard","--check-c","--unit","--sarif","--diagnostic-kit"],usage);
  const get=k=>opts.get("--"+k);
  const issues=get("sarif"),diagKit=get("diagnostic-kit");
  const guard=get("guard"),unit=get("unit"),sourcePath=get("check-c");
  const gradeRule=!!(guard||sourcePath);
  const file=get("observed"),xml=get("junit"),sample=get("sample"),packets=get("packets"),
    code=get("c-test"),kit=get("kit"),html=get("html"),template=get("template");
  if((file&&(faults||kit||packets||html))||!!html!==!!template||((issues||diagnostics)&&!file&&!packets&&!sourcePath)||
    (sourcePath&&(guard||get("channel")||get("ms")||html))||
    [[issues,".sarif"],[diagKit,".zip"],[unit,".c"],[xml,".xml"],[sample,".json"],[packets,".txt"],[code,".c"],[kit,".zip"],[html,".html"]]
      .some(([path,ext])=>path&&!path.endsWith(ext)))throw Error(usage);
  await checkOutputs([xml,sample,packets,code,kit,html,unit,issues,diagKit]);
  const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");
  const tables=sensorTables(await decodeRecordings(read,digest));
  const source=await readFile(new URL("../native/sensor_guard.c",import.meta.url),"utf8");
  const proof=await sensorProof(tables,await read(sensorFile),source,digest);
  await verifyUnits(tables,proof.runs[0].report,await read(unitFile),digest);
  const params=new URLSearchParams({mode:faults?"faults":"clean"});
  for(const k of ["ms","channel"])if(get(k))params.set(k,get(k));
  const state=sensorPosition(params);
  let report=proof.runs[faults?0:1].report;
  if(file){
    const info=await lstat(file);
    if(!info.isFile()||info.size>maxTraffic)throw Error("Choose a regular guard --packets output.");
    state.mode=parsePackets(await readFile(file,"utf8"));
    report=audit(tables,state.mode);
    if(!get("ms"))state.ms=report.events[0]?.start??0;
    if(!get("channel"))state.slot=report.events.find(e=>e.start<=state.ms&&state.ms<e.end)?.slot??0;
  }
  let loaded;
  if(sourcePath){
    const info=await lstat(sourcePath);
    if(!info.isFile()||info.size>maxUnitBytes)throw Error("Choose an exported packet.c file up to 8 KiB.");
    loaded=readUnit(tables,state.mode,await readFile(sourcePath,"utf8"));
    Object.assign(state,loaded.state);
  }
  let portable;
  if(html){
    const page=await readFile(template,"utf8"),slot='data-offline-start=""';
    if(page.split(slot).length!==2||!page.includes('id="offline-pack"')||
      !page.includes('id="to-sensors"'))throw Error("Use a template from tools/build_organ_offline.py.");
    portable=page.replace(slot,'data-offline-start="'+encodeURIComponent(sensorParams(state).toString())+'"');
  }
  const bits=loaded?loaded.bits:guard?policyFor(guard,report):strict;
  const tests=policyCases(tables,state,bits);
  let locations;
  if(diagnostics||issues){
    if(loaded){
      const entries=loaded.settings.flatMap(({enabled,line,column,name},i)=>enabled?[]:[{
        line,column,end:column+1,rule:i+1,ms:state.ms,slot:state.slot,mask:2<<i,
        message:fieldNames[i]+" mutation accepted. Set CHECK_"+name+" to 1."
      }]);
      locations={guard:true,total:entries.length,entries};
    }else locations=findings(tables,state.mode,report);
  }
  let issueText;
  if(issues){
    const input=resolve(sourcePath||file||packets),part=relative(dirname(resolve(issues)),input);
    const uri=isAbsolute(part)?pathToFileURL(input).href:part.split(sep).map(encodeURIComponent).join("/");
    issueText=sarif(locations,uri);
  }
  await saveOutputs([[issues,issueText],[diagKit,diagKit&&await diagnosticKit(tables,state.mode,report,digest)],
    [unit,unit&&unitSource(tables,state,bits)],
    [xml,xml&&(gradeRule?unitJUnit(tests):sensorJUnit(report))],[code,code&&proof.code],[html,portable],
    [packets,packets&&packetText(tables,state.mode)],[sample,sample&&sensorSample(tables,state,proof)],
    [kit,kit&&await sensorKit(tables,state,proof,digest)]]);
  if(diagnostics){
    const label=(sourcePath||file||packets).replace(/[\x00-\x1f\x7f]/g,"?");
    process.stderr.write(compilerLog(locations,label));
    if(locations.total>locations.entries.length)console.error("Showing the first "+locations.entries.length+
      " of "+locations.total+" locations. See JUnit for the complete counts.");
  }
  for(const run of proof.runs){
    console.log("QNX 8.0 | "+run.mode+" | "+run.messages+" IPC requests | "+run.report.total+" matched decisions");
  }
  console.log("QNX 8.0 | 6 mutation sweeps | 945000 matched decisions");
  console.log((file?"Observed":state.mode)+" | "+report.wrong+"/"+report.total+" failed checks | "+
    report.hidden+" hidden by rounding | "+report.events.length+" incidents"+
    (report.events.length?" | first at "+report.events[0].start+" ms":""));
  if(gradeRule){
    const result=policyScore(report,bits);
    console.log("Guard | "+result.missed+" replay errors missed | "+result.mutationsMissed+
      " mutation misses | "+tests.filter(c=>c.pass).length+"/8 packet tests passed");
    return Number(tests.some(c=>!c.pass));
  }
  return Number(report.wrong>0);
}

try{process.exitCode=await main(process.argv.slice(2));}
catch(error){console.error(error.message);process.exitCode=2;}
