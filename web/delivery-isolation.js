// One recorded reduction, shared by Node and the offline viewer. The controls
// select independently built runs. Never interpolate a missing observation.
import {sha256} from "./organ-data.js";
import {packetCSV} from "./delivery-data.js";
import {receiverFiles} from "./delivery-kit.js";
import {reviewExample,reviewResults} from "./delivery-review.js";

export const isolationFile="qnx-isolation.json";
export const isolationHash="e558da333eaed7bad8b116db61fb9aa7a921a3d93861a60d45f1dcfdd99609fa";
const need=ok=>{if(!ok)throw Error("The isolation results do not match the recorded builds.");};
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const csv=rows=>packetCSV({rows,observed:false});
const json=value=>JSON.stringify(value,null,2)+"\n";
export function chooseRows(rows,mask){
  need(Number.isInteger(mask)&&mask>=1&&mask<=7);
  return rows.filter((_,i)=>mask&(1<<i));
}

export async function readIsolation(raw,examples,proof,digest=sha256){
  need(typeof raw==="string"&&raw.length<65536);
  const text=raw.replaceAll("\r\n","\n");
  need(await digest(text)===isolationHash);
  const record=JSON.parse(text);
  const {schema,platform,original_lines:lines,cases,first,source,search}=record;
  need(schema==="ecg-receiver-isolation/v1"&&platform==="qnx"&&record.control&&record.control_pass&&
    record.single_deletion_checked&&equal(lines,[19999,20000,20001])&&cases.length===7&&
    equal(first,{line:20001,sequence:20000,expected:20000,displayed:19999}));
  // The Windows linker can embed the build time. Match source, C fixture,
  // observations and verdicts to the other 20K run, not the new PE digest.
  const full=await reviewExample(examples,"limit",proof,digest),base=full.records[0];
  need(/^[0-9a-f]{64}$/.test(source.host.program_sha256)&&
    equal({...source,host:{...source.host,program_sha256:base.host.program_sha256}},base));
  const rows=lines.map(line=>full.sides[0].run.rows[line-2]);
  const byMask=new Map();
  const corrected=receiverFiles(proof.records.safe.run)["receiver.h"];
  const header={original:proof.platform.header,control:corrected};
  need(await digest(proof.source)===source.sources["delivery.c"]);
  for(const [index,item] of cases.entries()){
    const {mask}=item;
    need(mask===index+1);
    const subset=chooseRows(rows,mask),input=csv(subset);
    const run={mask,input,lines:chooseRows(lines,mask)};
    for(const version of ["original","control"]){
      const {receipt,host,qnx}=item[version];
      const review=await reviewResults([json(receipt),host,qnx],digest);
      const fail=version==="original"&&mask===7;
      const sources=examples.limit[version==="original"?"fault":"fixed"].sources;
      need(review.platform&&review.inputMatched&&review.budget===full.budget&&
        csv(review.sides[0].run.rows)===input&&csv(review.sides[1].run.rows)===input&&
        receipt.sources["delivery.c"]===source.sources["delivery.c"]&&
        receipt.sources["receiver.h"]===sources["receiver.h"]&&
        await digest(header[version])===sources["receiver.h"]&&
        receipt.host.pass&&receipt.qnx.pass===!fail&&receipt.qnx.display_mismatches===+fail&&
        review.parity.first===(fail?2:null));
      if(fail){
        const end=review.sides[1].run.rows[2];
        need(review.inputHash===record.reduced_sha256&&end.shown===first.displayed&&
          end.seq===first.sequence&&end.expected===first.expected);
      }
      run[version]=review;
    }
    byMask.set(mask,run);
  }
  // Check the search log as well as all seven confirmed, nonempty subsets.
  need(search.length===4&&record.search_trials===4);
  const probes=search.map((probe,i)=>{
    const mask=[4,6,7,5][i],sample=byMask.get(mask);
    const ranges=mask===5?[[lines[0],lines[0]],[lines[2],lines[2]]]:[[sample.lines[0],lines[2]]];
    need(probe.version==="original"&&probe.stage==="search"&&probe.host_pass&&
      equal(probe.line_ranges,ranges)&&probe.packets===sample.lines.length&&
      probe.input_sha256===sample.original.inputHash&&equal(probe.first,mask===7?first:null));
    return mask;
  });
  return {byMask,probes,rows,lines,header,text,record,license:examples.license,guard:proof.source};
}

export function isolationFiles(verified,mask=7,fixed=false){
  const sample=verified.byMask.get(mask);
  need(sample&&typeof fixed==="boolean");
  const version=fixed?"control":"original",review=sample[version];
  const {receipt,host,qnx}=verified.record.cases[mask-1][version];
  const fixture=receiverFiles(review.sides[0].run);
  const mapping={source_sha256:verified.record.source.input_sha256,original_lines:sample.lines,
    packets_sha256:review.inputHash,selected_header:fixed?"corrected.h":"stuck-on-target.h",
    recorded_host:"Windows x64",recorded_target:receipt.qnx.system};
  const intro=[
    "ECG Replay Lab  /  Isolated receiver test","",
    "Original CSV lines "+sample.lines.join(", ")+" of a synthetic 20,000-packet test.",
    "receiver.h is a copy of "+mapping.selected_header+". The recorded Windows",
    "build passes. The recorded QNX application "+(receipt.qnx.pass?"passes.":"fails at packet 20000."),
    "The original example deliberately stops after the first held packet",
    "in its QNX-only branch. This tests application logic, not the kernel.","",
    "1. Compile the selected C11 test in this folder. No network required.","",
    "    cc -std=c11 -O2 test_receiver.c -o screen",
    "    ./screen --csv > local.csv","",
    "   Or use CMake with a new build directory.","",
    "    cmake -S . -B build",
    "    cmake --build build --config Release",
    "    ctest --test-dir build -C Release --output-on-failure","",
    "2. Edit receive_packet in receiver.h to test your own trusted code.",
    "   Rebuild after each change. The process starts with empty state.",
    "   The frozen expectations in test_receiver.c come from packet timing.",
    "   A mismatch exits 1. An execution or input error exits 2.","",
    "3. To repeat the platform comparison from an ECG Replay Lab checkout,",
    "   replace KIT with this folder and lab with your configured QNX 8.0",
    "   x86-64 SSH alias. The sample headers below are unchanged.","",
    "    python tools/check_receiver.py --input KIT/packets.csv --receiver KIT/stuck-on-target.h --qnx-ssh lab --out original",
    "    python tools/check_receiver.py --input KIT/packets.csv --receiver KIT/corrected.h --qnx-ssh lab --out corrected","",
    "   Expected exits for this selection are "+(mask===7?"1 and 0.":"0 and 0."),
    "   Choose receiver.json, host.csv and qnx.csv from one run in",
    "   Build check > My results. The files here are saved observations.",
    "   source-lines.json maps this input to the 20K run in arrival order.",
    "   Verify all 28 observations with node tools/check_isolation.mjs",
    "   in https://github.com/jeerun/ECG-Replay-Lab",""
  ].join("\n");
  return {"START HERE.txt":intro,LICENSE:verified.license,"packets.csv":sample.input,
    "source-lines.json":json(mapping),"test_receiver.c":fixture["test_receiver.c"],
    "CMakeLists.txt":fixture["CMakeLists.txt"],"delivery.c":verified.guard,
    "receiver.h":verified.header[version],"stuck-on-target.h":verified.header.original,
    "corrected.h":verified.header.control,"receiver.json":json(receipt),"host.csv":host,"qnx.csv":qnx};
}
