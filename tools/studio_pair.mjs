#!/usr/bin/env node
// Verify the same comparison point that opens in Studio, using the shipped QNX references.
import {readFile, stat} from "node:fs/promises";
import {once} from "node:events";
import {openPairPoint} from "../web/studio-pair-point.js";
import {prepareStudio,studioSourceName} from "../web/studio-data.js";
import {compareStudioPair} from "../web/studio-pair-data.js";

const usage="node tools/studio_pair.mjs <point.json> [--csv]";
const args=process.argv.slice(2);
async function archive(name){
  return JSON.parse(await readFile(new URL("../evidence/"+name+".json",import.meta.url),"utf8"));
}
async function run(){
  if(args.length===1 && args[0]==="--help"){console.log(usage);return;}
  if(!args[0] || args[0].startsWith("--") || args.length>2 || (args.length===2 && args[1]!=="--csv"))throw Error(usage);
  if((await stat(args[0])).size>64*1024)throw Error("Comparison point exceeds 64 KiB.");
  const [file,profile,heart,brain]=await Promise.all([readFile(args[0],"utf8"),archive("qnx-timing-profile"),
    archive("qnx-loadstep"),archive("qnx-cerebral")]);
  const point=openPairPoint(prepareStudio(profile,{heart,brain}),JSON.parse(file));
  const protocol=compareStudioPair(point.study),beat=protocol.beats[point.beat-1];
  const row=beat.samples.find(sample=>sample.timeMs===point.timeMs);
  if(args[1]==="--csv"){
    // The extra column identifies the exported cursor in the complete native beat.
    const rows=["beat,time_ms,inlet_mmhg,low_mmhg,high_mmhg,high_minus_low_mmhg,selected"];
    for(const s of beat.samples)rows.push([s.beat,s.timeMs,s.inletMmhg.toFixed(6),s.lowMmhg.toFixed(8),
      s.highMmhg.toFixed(8),s.deltaMmhg.toFixed(8),Number(s.index===row.index)].join(","));
    if(!process.stdout.write(rows.join("\n")+"\n"))await once(process.stdout,"drain");
    return;
  }
  console.log("VERIFIED · "+studioSourceName(point.run)+
    " · beat "+point.beat+" · "+row.timeMs+" ms\n"+
    "Shared inlet "+row.inletMmhg.toFixed(6)+" mmHg\n"+
    "Bed pressure (mmHg) · C 0.08 "+row.lowMmhg.toFixed(8)+" · C 0.32 "+row.highMmhg.toFixed(8)+
    " · high minus low "+row.deltaMmhg.toFixed(8)+"\n"+
    "Maximum absolute difference in beat "+point.beat+" at "+beat.peak.timeMs+" ms · signed difference "+beat.peak.deltaMmhg.toFixed(8)+" mmHg\n"+
    "QNX worker PIDs · heart "+protocol.receipts.heart.worker_pid+" · low "+protocol.receipts.low.worker_pid+" · high "+protocol.receipts.high.worker_pid);
}
try{await run();}catch(error){console.error("Pair point check failed. "+error.message);process.exitCode=2;}
