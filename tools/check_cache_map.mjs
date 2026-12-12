// Check the guest's writer decisions, then gate the selected cache policy.
import {readFile,stat} from "node:fs/promises";
import {decodeRecordings} from "../web/organ-data.js";
import {keys} from "../web/organ-trace.js";
import {mapFile,readCacheMap,mapSummary,mapXML,widgets} from "../web/organ-cache-map.js";
import {writeSequence} from "../web/organ-reducer-data.js";
import {argumentsFor,checkOutputs,digest,saveOutputs} from "./probe_files.mjs";

const usage=`Usage: node tools/check_cache_map.mjs --key text|time|identity
  [--verify map.json] [--widget heart|lungs|brain] [--first-failure requests.json] [--junit results.xml]
The default input is the checked QNX pair map. A failed binding exits 1.`;

async function main(args){
  if(args.length===1 && ["-h","--help"].includes(args[0])){console.log(usage);return 0;}
  const options=argumentsFor(args,["--key","--widget","--verify","--first-failure","--junit"],usage);
  const key=options.get("--key"),widget=options.get("--widget")??null,file=options.get("--verify"),
    first=options.get("--first-failure"),xml=options.get("--junit");
  if(!keys.includes(key) || (widget!==null && !widgets.includes(widget)))throw Error(usage);
  await checkOutputs([xml,first]);
  if(file){
    const info=await stat(file);
    if(!info.isFile() || info.size>1024*1024)throw Error("Choose a regular file up to 1 MiB.");
  }
  const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");
  const data=await decodeRecordings(read,digest);
  const raw=file?await readFile(file,"utf8"):await read(mapFile);
  const map=await readCacheMap(data,raw,!file,digest);
  const summary=mapSummary(map,key,widget);
  console.log("Verified "+map.total+" pair records in "+map.batches.length+" QNX batches.");
  const example=summary.results.find(r=>r.example)?.example;
  for(const r of summary.results)console.log(r.widget+" · "+r.count+" / "+r.total+" incorrect with "+key);
  if(example){
    const {first:a,target:b,batch,pair}=example;
    console.log("Batch "+(batch+1)+", pair "+(pair+1)+" · "+a.signal+" "+a.requested_ms+" ms → "+
      b.signal+" "+b.requested_ms+" ms. Both read "+b.text+".");
  }else if(first)console.log("All pairs pass. No failure file created.");
  await saveOutputs([[xml,xml && mapXML(summary)],[example && first,example && first && writeSequence(example.input)]]);
  return summary.wrong?1:0;
}
main(process.argv.slice(2)).then(code=>{process.exitCode=code;}).catch(error=>{
  console.error(error.message);process.exitCode=2;
});
