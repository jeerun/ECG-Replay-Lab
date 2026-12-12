// Compare actual QNX stdout. No verdicts or chart coordinates are stored in a capture.
import {sha256} from "./organ-data.js";
import {requireEvidence as check,sameKeys} from "./native-pair.js";

export const captureName="qnx-one-bit.json", maxCaptureBytes=128*1024;
const archiveHash="49cfe59b1838b15dd5f3f01b9bb3375aa10653b8c45d9dc1d3b9809848b97996";
const editedWaveform="cdafc6a693e2ab1aa91bf61f5b7f467f10d3866b03b7f2a91e31eda4751c0bb2";
export const variants=["comment","changed","restored"];
export const signals={
  airway_cmh2o:["Airway pressure","cmH₂O"],left_ml:["Left volume","mL"],right_ml:["Right volume","mL"],
  left_ml_s:["Left flow","mL/s"],right_ml_s:["Right flow","mL/s"]
};
const fields=Object.keys(signals);

function derivePrograms(original) {
  const comment=original.replace("# Two passive","# two passive");
  const changed=original.replace('"obstructed" ? 32 : 8','"obstructed" ? 12 : 8');
  return {baseline:original,comment,changed,restored:original};
}

export function sourceDiff(before,after) {
  check(before.length===after.length,"The program length changed.");
  let offset=-1,mask=0;
  for(let i=0;i<before.length;i++){
    if(before[i]===after[i])continue;
    const xor=before.charCodeAt(i)^after.charCodeAt(i);
    check(offset===-1 && (xor&(xor-1))===0,"Expected exactly one changed bit.");
    offset=i;mask=xor;
  }
  // Show the original constant again after the restore.
  if(offset<0)offset=before.indexOf("32 : 8");
  const line=before.slice(0,offset).split("\n").length;
  const column=offset-before.lastIndexOf("\n",offset)-1;
  const describe=source=>({
    line:source.split("\n")[line-1],char:source[offset],
    binary:source.charCodeAt(offset).toString(2).padStart(8,"0")
  });
  return {offset,mask,line,column,before:describe(before),after:describe(after)};
}

async function decodeRun(record,source,name,reference,digest){
  check(sameKeys(record,{stdout:0,stdout_sha256:0}) && typeof record.stdout==="string" &&
    await digest(record.stdout)===record.stdout_sha256,"The guest transcript digest differs.");
  const lines=record.stdout.split("\n"),id=/^VENTILATION1 obstructed ([1-9][0-9]{0,9})$/.exec(lines[0]);
  const sourceHash=await digest(source);
  check(lines.length===256 && lines[255]==="" && id && Number(id[1])<2**31 &&
    lines[1]==="SYSTEM "+reference.guest_system && lines[2]==="SOURCE "+sourceHash &&
    lines[3]==="INTERPRETER "+reference.interpreter_sha256,"Unexpected QNX worker, program or interpreter.");
  const waveform=await digest(lines.slice(4).join("\n"));
  check(waveform===(name==="changed"?editedWaveform:reference.waveform_sha256),
    "A waveform differs from the verified reference for its source.");
  const rows=lines.slice(4,-1);
  const samples=rows.map((line,i)=>{
    const values=line.split(" ");
    check(values.length===6 && values[0]===String(i*20) &&
      values.slice(1).every(v=>/^-?\d{1,4}\.\d{6}$/.test(v)),"Invalid sample grid or precision.");
    return {time_ms:i*20,...Object.fromEntries(fields.map((f,n)=>[f,Number(values[n+1])]))};
  });
  return {pid:Number(id[1]),source,sourceHash,waveform,stdoutHash:record.stdout_sha256,rows,samples};
}

export async function verifyBitCapture(raw,reference,bundled=true,digest=sha256){
  check(typeof raw==="string" && raw.length<=maxCaptureBytes,"Choose a capture up to 128 KiB.");
  const text=raw.replace(/\r\n/g,"\n");
  if(bundled)check(await digest(text)===archiveHash,"Unexpected one-bit recording. Reload the original file.");
  const record=JSON.parse(text);
  check(sameKeys(record,{schema:0,reference_source:0,runs:0}) && record.schema==="ecg-qnx-one-bit/v1" &&
    typeof record.reference_source==="string" && await digest(record.reference_source)===reference.source_sha256 &&
    text===JSON.stringify(record,null,2)+"\n","Use the original four-run JSON export.");
  const sources=derivePrograms(record.reference_source),runs={},ids=new Set();
  check(sameKeys(record.runs,sources),"Expected four captures in this experiment.");
  for(const [name,source] of Object.entries(sources)){
    const run=await decodeRun(record.runs[name],source,name,reference,digest);
    check(!ids.has(run.pid),"The four workers need distinct process IDs.");
    ids.add(run.pid);
    run.edit=sourceDiff(sources.baseline,source);
    check(Boolean(run.edit.mask)===(name==="changed" || name==="comment"),"Unexpected source edit.");
    runs[name]=run;
  }
  return {runs,text,bundled,system:reference.guest_system,interpreter:reference.interpreter_sha256};
}

export function compareBitRuns(study,name) {
  check(variants.includes(name),"Choose a recorded edit.");
  const first=study.runs.baseline,last=study.runs[name];
  const checks={};
  for(const field of fields){
    const gaps=first.samples.map((a,i)=>last.samples[i][field]-a[field]);
    const changed=gaps.filter(delta=>delta!==0).length;
    const peak=gaps.reduce((p,d,i)=>Math.abs(d)>Math.abs(gaps[p])?i:p,0);
    checks[field]={changed,peak,gaps};
  }
  return {first,last,checks,name,failed:fields.filter(f=>checks[f].changed).length,count:first.samples.length};
}

export function bitJUnit({first,last,checks,name,failed,count}){
  const xml=['<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuite name="qnx.one_bit.${name}" tests="${fields.length}" failures="${failed}" errors="0">`];
  for(const field of fields){
    const {changed}=checks[field];
    xml.push(`  <testcase classname="qnx.one_bit.${name}" name="${field}">`);
    if(changed)xml.push(`    <failure message="${changed}/${count} samples differ, expected 0"/>`);
    xml.push(`    <system-out>${changed}/${count} differ. PID ${first.pid} vs ${last.pid}. Source ${last.sourceHash}. Waveform ${last.waveform}.</system-out>`,
      "  </testcase>");
  }
  return [...xml,"</testsuite>",""].join("\n");
}
