// Trusted inputs for capture_rollover.py. Only checked-in presets and
// the two pinned QNX recordings can reach the cross-compiler.
import {readFile} from "node:fs/promises";
import {decodeRecordings} from "../web/organ-data.js";
import {orderFiles,readOrder,confirmOrders} from "../web/organ-order.js";
import {rolloverRules,rollover,counterDump,guardTable} from "../web/organ-order-wrap.js";
import {counterSource,counterSummary,counterCase,counterPair} from "../web/organ-order-wrap-c.js";
import {digest} from "./probe_files.mjs";

const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");
const data=await decodeRecordings(read,digest);
const studies=confirmOrders(...await Promise.all(orderFiles.map(async ([file,hash])=>
  readOrder(data,await read(file),hash,digest))));
const rows=[];
for(const [rule,input] of Object.entries(rolloverRules)){
  const guard=guardTable(input);
  for(const study of studies){
    const r=rollover(study,guard);
    rows.push({capture_sha256:study.hash,rule,source:counterSource(study,input),
      summary:counterSummary(r),example:counterCase(r,255,36),probe:counterPair(r,0,128),
      dump_sha256:digest(counterDump(r))});
  }
}
console.log(JSON.stringify(rows));
