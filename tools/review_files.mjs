// The CLI and the GitHub Action use the same file selection and release rules.
// A receipt is data. It cannot name a file, program, command, directory or URL.
import {lstat,readFile} from "node:fs/promises";
import {dirname,join,resolve} from "node:path";
import {bounded,digest} from "./watchdog_io.mjs";
import {maxFile} from "../web/delivery-data.js";
import {ReviewInputError,reviewResults,checkReviewInput,checkProgram,maxProgram} from "../web/delivery-review.js";

async function readTest(name,schema,locate){
  const receipt=await bounded(await locate(name),16384);
  let record;
  try{record=JSON.parse(receipt);}catch{}
  if(record?.schema!==schema)throw new ReviewInputError("Choose the original "+schema+" JSON test result.");
  return {record,receipt};
}

async function load({ctest,after,receiver},locate){
  if(receiver){
    const dir=dirname(receiver);
    const {record,receipt}=await readTest(receiver,"ecg-receiver-run/v1",locate);
    const csv=async name=>bounded(await locate(join(dir,name)),maxFile);
    const files=[receipt,await csv("host.csv")];
    if(record.qnx)files.push(await csv("qnx.csv"));
    return reviewResults(files,digest);
  }
  const files=[];
  for(const path of [ctest,after].filter(Boolean)){
    if(!/\.json$/i.test(path))throw new ReviewInputError("A CTest receipt needs a .json extension.");
    const {receipt}=await readTest(path,"ecg-ctest/v1",locate);
    files.push(receipt,await bounded(await locate(path.slice(0,-5)+".csv"),maxFile));
  }
  return reviewResults(files,digest);
}

async function matchFile(review,i,path){
  const stat=await lstat(path);
  if(!stat.isFile()||!stat.size||stat.size>maxProgram)throw new ReviewInputError("Choose a regular test program up to 128 MiB.");
  review.sides[i].programDigest=await checkProgram(review,i,await readFile(path));
}

export async function reviewFiles({ctest,after,receiver,input,program,other,requirement,example},locate=async path=>path){
  if([ctest,receiver,example].filter(Boolean).length!==1||after&&!ctest)
    throw new ReviewInputError("Choose one test type. A second receipt requires CTest.");
  if(ctest&&after&&resolve(ctest)===resolve(after))throw new ReviewInputError("Choose separate receipts for the two builds.");
  if(requirement&&!["qnx","host-qnx"].includes(requirement))throw new ReviewInputError("Use qnx or host-qnx for the required platforms.");
  const result=example??await load({ctest,after,receiver},locate);
  if(requirement==="host-qnx"&&!result.platform)throw new ReviewInputError("Expected both host and QNX results.");
  if(requirement==="qnx"&&!result.sides.some(s=>s.target))throw new ReviewInputError("Expected a QNX result.");
  if(other&&!result.pair)throw new ReviewInputError("--other-program needs two results.");
  if(program)await matchFile(result,result.sides.length-1,await locate(program));
  if(other)await matchFile(result,0,await locate(other));
  if(input){
    await checkReviewInput(result,await bounded(await locate(input),maxFile),digest);
    result.inputMatched=true;
  }
  return result;
}
