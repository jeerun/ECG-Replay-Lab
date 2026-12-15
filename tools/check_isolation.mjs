#!/usr/bin/env node
// No receiver code is compiled or executed. All files are local.
import {fileURLToPath} from "node:url";
import {argsOf,bounded,digest,saveNew} from "./watchdog_io.mjs";
import {archive} from "../web/organ-order-kit.js";
import {deliveryProof,deliveryFile} from "../web/delivery-data.js";
import {reviewFile,readReviewExamples} from "../web/delivery-review.js";
import {isolationFile,readIsolation,isolationFiles} from "../web/delivery-isolation.js";

const usage=`Usage: node tools/check_isolation.mjs [--zip FILE [--mask 1..7] [--fixed]]

Verify the recorded 20,000-packet reduction and all 28 Windows and QNX
results. Optionally save a C11 regression test in a new ZIP. Add 1 to
keep the first arrival, 2 for the second and 4 for the last. The default
is all three with the original application header. --fixed selects the
corrected header. No guest or network required.`;
const read=name=>bounded(fileURLToPath(new URL("../evidence/"+name,import.meta.url)),65536);

async function main(){
  const args=argsOf(process.argv.slice(2),["--zip","--mask"],["--fixed","--help"]);
  if(args["--help"]){console.log(usage);return;}
  const out=args["--zip"],mask=args["--mask"]??"7";
  if(!/^[1-7]$/.test(mask)||(!out&&(args["--mask"]||args["--fixed"])))throw Error(usage);
  const proof=await deliveryProof(await read(deliveryFile),digest);
  const examples=await readReviewExamples(await read(reviewFile),digest);
  const data=await readIsolation(await read(isolationFile),examples,proof,digest);
  console.log("Verified 20,000 to 3 packets. Original lines "+data.lines.join(", ")+".");
  console.log("Mask   Windows   QNX app   Fixed Windows   Fixed QNX   Input sequence");
  const mark=pass=>pass?"PASS":"FAIL";
  for(const [i,{original,control}] of data.byMask){
    const [h,q,c,t]=[...original.sides,...control.sides].map(s=>mark(s.run.pass));
    const packets=original.sides[0].run.rows.map(r=>r.seq).join(" ");
    console.log(`${i}      ${h}      ${q}      ${c}            ${t}        ${packets}`);
  }
  console.log("28 recorded results verified. Only the original QNX application on all three arrivals fails as intended.");
  if(out){
    const files=isolationFiles(data,Number(mask),!!args["--fixed"]);
    const bytes=archive(files);
    await saveNew([[out,bytes]]);
    console.log("Saved C11 test. ZIP SHA-256 "+digest(bytes));
  }
}
try{await main();}catch(error){console.error(error.message);process.exitCode=2;}
