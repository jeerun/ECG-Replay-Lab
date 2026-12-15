// Rebuild the portable C test from both authenticated QNX signal logs.
import {readFileSync} from "node:fs";
import {digest} from "./watchdog_io.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {sensorTables} from "../web/organ-sensor-data.js";
import {linkFile,verifyLinks} from "../web/signal-link-data.js";
import {pairStudy,pairCode,pairLine,pairReceipt,verifyPairLog} from "../web/simulation-pairs.js";

const read=name=>readFileSync(new URL("../"+name,import.meta.url),"utf8").replaceAll("\r\n","\n");
const evidence=name=>read("evidence/"+name);
const data=await decodeRecordings(evidence,digest);
const proof=await verifyLinks(evidence(linkFile),read("native/sensor_guard.c"),sensorTables(data),{digest});
const study=pairStudy(proof),code=pairCode(study),lines=study.scores.map(pairLine);
const args=process.argv.slice(2);
if(args.length===1&&args[0]==="--fixture"){
  process.stdout.write(JSON.stringify({source:code,capture:proof.hash,lines}));
}else if(args.length===1&&args[0]==="--source"){
  process.stdout.write(code);
}else if(!args.length||args.length===2&&args[0]==="--check"){
  const raw=args.length?readFileSync(args[1],"utf8"):evidence(pairReceipt);
  const log=await verifyPairLog(raw,study,{digest,bundled:!args.length});
  console.log("Verified host and QNX receipts");
  console.log(log.qnx[1]);
  console.log("C source SHA-256",digest(code));
  console.log(lines.join("\n"));
}else{
  console.error("Usage: node tools/check_pair_rules.mjs [--source | --fixture | --check FILE.json]");
  process.exitCode=2;
}
