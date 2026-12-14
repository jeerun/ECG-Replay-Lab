// Receipt review is shared by the offline viewer and Node. Nothing in a report
// can supply a filename, a URL, executable code or the expected screen values.
import {sha256} from "./organ-data.js";
import {parsePackets,packetCSV,displayInput,compareDisplays,runDelivery,platformDifferences,
  maxFile,maxRows,maxBudget,defaultBudget,observedHeader,referenceFlags} from "./delivery-data.js";
import {receiverFiles,recorderFiles} from "./delivery-kit.js";

export const reviewFile="qnx-builds.json";
export const reviewHash="02c6a5e99270c480b88b3a60695e9f065bc3de402a3d29c18477f61daf896471";
const ctest="ecg-ctest/v1",receiver="ecg-receiver-run/v1",qnx="QNX 8.0.0 x86pc";
// The same limit as receiver_ctest.py. Test executables are hashed as raw
// bytes. They are never decoded as text, executed or packed into a report.
export const maxProgram=128*1024*1024;
const invalid="Choose the original CTest JSON or receiver.json and its display CSV files.";
const resultFields="program_sha256 csv_sha256 pass display_mismatches";
const common="schema packets budget_us input_sha256";
// Only fixed messages and role names from this module may appear in CI.
export class ReviewInputError extends Error{}
function require(ok,message=invalid){if(!ok)throw new ReviewInputError(message);}
const hash=s=>typeof s==="string"&&/^[a-f0-9]{64}$/.test(s);
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
const shape=(o,list)=>o&&typeof o==="object"&&!Array.isArray(o)&&
  Object.keys(o).sort().join(" ")===list.split(" ").sort().join(" ")&&
  list.split(" ").every(k=>Object.hasOwn(o,k));
const display=n=>n===null?"-":String(n);
const count=n=>n.toLocaleString("en-US");

function checkResult(r,packets,extra=""){
  require(shape(r,resultFields+extra)&&hash(r.program_sha256)&&hash(r.csv_sha256)&&
    typeof r.pass==="boolean"&&integer(r.display_mismatches,0,packets));
}
function parseReceipt(raw){
  // The formats contain only fixed ASCII keys and simple scalar values. Reject
  // duplicate keys as well as escaped aliases instead of taking the last claim.
  require(raw.length<=16384&&!/[\\\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\uffff]/.test(raw));
  let record;
  try{record=JSON.parse(raw);}catch{throw new ReviewInputError(invalid);}
  const r=record;
  require(r&&integer(r.packets,1,maxRows)&&integer(r.budget_us,1,maxBudget)&&hash(r.input_sha256));
  if(r.schema===ctest){
    require(shape(r,common+" qnx_system fixture_sha256 "+resultFields)&&hash(r.fixture_sha256)&&
      (r.qnx_system===null||r.qnx_system===qnx));
    checkResult(r,r.packets," "+common+" qnx_system fixture_sha256");
  }else{
    require(r.schema===receiver&&shape(r,common+" previous_display sources host qnx same_display first_difference pass")&&
      typeof r.previous_display==="boolean"&&shape(r.sources,"test_receiver.c receiver.h delivery.c")&&
      Object.values(r.sources).every(hash)&&typeof r.pass==="boolean");
    checkResult(r.host,r.packets);
    if(r.qnx!==null){
      checkResult(r.qnx,r.packets," system");
      require(r.qnx.system===qnx&&typeof r.same_display==="boolean");
      if(r.first_difference!==null)require(shape(r.first_difference,"csv_line sequence host qnx"));
    }else require(r.same_display===null&&r.first_difference===null);
  }
  const keys=text=>text.match(/"[^"]*"\s*:/g)?.length;
  require(keys(raw)===keys(JSON.stringify(r)),"The receipt repeats a field. Select the original JSON.");
  return r;
}

export async function checkProgram(review,index,bytes){
  const side=review.sides[index];
  require(side&&bytes instanceof Uint8Array&&bytes.byteLength>0&&bytes.byteLength<=maxProgram,
    "Choose the compiled test program (1 byte to 128 MiB).");
  const hash=await globalThis.crypto.subtle.digest("SHA-256",bytes);
  const actual=Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
  if(actual!==side.result.program_sha256){
    const match=review.sides.find(s=>s.result.program_sha256===actual);
    throw new ReviewInputError(match?"This file matches "+match.name+". Choose the "+side.name+" test program.":
      side.name+" program mismatch. Choose the exact test executable from this run.");
  }
  return actual;
}

export const programMatches=side=>side.programDigest===side.result.program_sha256;

function checkSummary(receipt,run){
  require(receipt.display_mismatches===run.mismatches.length&&receipt.pass===run.pass,
    "The receipt verdict differs from the replay. Rerun the build and keep its original files.");
}
function checkPlatform(r,pair){
  const {first}=platformDifferences(pair),d=r.first_difference;
  const difference=pair.detail(first);
  require(r.same_display===(first===null)&&
    (first===null?d===null:d&&d.csv_line===difference.csv_line&&d.sequence===difference.sequence&&
      d.host===display(difference.before)&&d.qnx===display(difference.after))&&
    r.pass===(r.host.pass&&r.qnx.pass&&first===null),
    "The host and QNX summary disagrees with the two CSVs.");
}

// A capture may itself contain a prior display column. That column never enters
// the generated test. Verify its digest only when those original bytes are known.
export async function checkReviewInput(review,raw,digest=sha256){
  const input=parsePackets(raw);
  const canonical=packetCSV(input);
  require(await digest(canonical)===review.inputHash&&
    (review.previous===undefined||review.previous===input.observed)&&
    packetCSV({...input,observed:false})===packetCSV({...review.sides[0].data.input,observed:false}),
    "This capture does not match the input in the receipt. Select the original test CSV.");
  return canonical;
}

// Pair each CSV by its full digest. Two identical outputs still require two
// observations. For two CTest builds, JSON selection order sets Before/After.
export async function reviewResults(texts,digest=sha256){
  require(Array.isArray(texts)&&texts.length>=2&&texts.length<=4,
    "Choose a JSON receipt and its CSVs, or two CTest pairs (up to four files).");
  const records=[],csv=[];
  for(const raw of texts){
    require(typeof raw==="string"&&raw.length<=maxFile,"Choose files up to 3 MiB.");
    if(raw.trimStart().startsWith("{"))records.push(parseReceipt(raw));
    else{
      require(raw.startsWith(observedHeader),"Use a display CSV from the test output. It must include displayed_sequence.");
      csv.push({raw,hash:await digest(raw)});
    }
  }
  require(records.length,invalid);
  const r=records[0],isCTest=r.schema===ctest;
  require(isCTest?records.every(x=>x.schema===ctest)&&records.length<=2:records.length===1,
    "Select one receiver.json with its outputs, or one or two CTest pairs.");
  const specs=isCTest?records.map(x=>({result:x,target:!!x.qnx_system})):
    [{result:r.host,target:false},...(r.qnx?[{result:r.qnx,target:true}]:[])];
  require(specs.length===csv.length,isCTest?"Each CTest JSON needs its own output CSV.":
    r.qnx?"Select receiver.json, host.csv and qnx.csv together.":"Select receiver.json and host.csv together.");
  const fixture=isCTest?r.fixture_sha256:r.sources["test_receiver.c"];
  if(records.length===2){
    const other=records[1];
    require(r.budget_us===other.budget_us,"Different time limits. Run both tests at the same limit.");
    require(r.input_sha256===other.input_sha256&&fixture===other.fixture_sha256&&r.packets===other.packets,
      "Different test inputs or generated C tests. Select two builds of the same test.");
  }
  const platform=specs.length===2&&specs[0].target!==specs[1].target;
  if(platform&&specs[0].target){specs.reverse();records.reverse();}
  const sides=specs.map(({result,target},i)=>{
    const index=csv.findIndex(x=>x.hash===result.csv_sha256);
    require(index>=0,"CSV checksum mismatch. Use the unedited output from the same run as the JSON.");
    const {raw}=csv.splice(index,1)[0],data=displayInput(raw);
    require(data.raw===raw&&data.input.rows.length===r.packets,"Packet count or CSV encoding differs from the receipt.");
    const system=target?"QNX":"Host";
    const name=platform||specs.length===1?system:i?"After":"Before";
    return {result,target,system,name,data};
  });
  const pair=sides.length===2?compareDisplays(sides[0].data,sides[1].data,r.budget_us):null;
  if(pair&&platform)pair.layout="platform";
  const runs=pair?[pair.baseline,pair.candidate]:[runDelivery(sides[0].data.input,r.budget_us,"display")];
  for(const [i,side] of sides.entries()){
    side.run=runs[i];
    checkSummary(side.result,side.run);
  }
  if(!isCTest){
    if(pair)checkPlatform(r,pair);
    else require(r.pass===r.host.pass,"The host summary disagrees with the CSV.");
  }
  const run=runs[0];
  require(await digest(receiverFiles(run)["test_receiver.c"])===fixture,
    "The generated C test does not match the receipt. Check the time limit and tool version.");
  const original=packetCSV({...run,observed:false});
  const inputMatched=r.previous_display!==true&&await digest(original)===r.input_sha256;
  require(inputMatched||r.previous_display!==false,"The packet input differs from the receiver receipt.");
  const mismatch=pair?pair.groups.changed:run.mismatches;
  const parity=platform?platformDifferences(pair):null;
  return {isCTest,records,sides,pair,platform,parity,fixture,inputHash:r.input_sha256,previous:r.previous_display,
    inputMatched,budget:r.budget_us,packets:r.packets,mismatch,selected:parity?.first??pair?.selected??mismatch[0]??0};
}

// Same ordering as examples/packet-timing/make_limit.py. The published run
// records hashes, not 20,000 rows. Verify both reconstructed CSVs against those
// hashes before showing either build. The host and fixed target use the guard.
function limitCSVs(fixed){
  const rows=[],good=[],stuck=[];
  let last=null,paused=false;
  for(let n=1;n<=20000;n++){
    const seq=n===19998?19999:n===19999?19998:n;
    const row={seq,sent:seq*1000,received:n*1000+3000,shown:seq};
    rows.push(row);
    if(referenceFlags(last,row,defaultBudget))paused=true;
    else last=row;
    good.push({...row,shown:last?.seq??null});
    if(!paused)stuck.push(good.at(-1));
    else stuck.push({...row,shown:stuck.at(-1).shown});
  }
  const csv=rows=>packetCSV({rows,observed:true});
  return {input:csv(rows),host:csv(good),target:csv(fixed?good:stuck)};
}

export async function readReviewExamples(raw,digest=sha256){
  const text=raw.replaceAll("\r\n","\n");
  require(text.length<16000&&await digest(text)===reviewHash,
    "The recorded build examples changed. Reload an original copy of the viewer.");
  const data=JSON.parse(text);
  require(data.schema==="ecg-builds/v1"&&data.limit.schema==="ecg-receiver-limit/v1");
  return data;
}
export async function reviewExample(cases,kind,proof,digest=sha256){
  let result,input,oldCode,newCode;
  if(kind==="counter"){
    const {fault,fixed,source}=cases.counter;
    input=cases.counter.input;
    result=await reviewResults([fault.csv,JSON.stringify(fault.receipt),fixed.csv,JSON.stringify(fixed.receipt)],digest);
    const report=result.pair.report;
    require(report.packets===7&&report.fixed===4&&report.first_fixed.sequence===0&&
      report.first_fixed.before===4294967295&&report.after_mismatches===0&&result.sides.every(s=>s.target));
    oldCode=source.match(/#ifdef DEMO_WRAP_BUG\n(.+)\n#else/)[1].trim();
    newCode=source.match(/(uint32_t step = .+\n +if .+)/)[1].replace(/\n +/g,"\n");
  }else{
    require(kind==="limit"||kind==="fixed");
    const fixed=kind==="fixed",r=cases.limit[fixed?"fixed":"fault"];
    const capture=limitCSVs(fixed);
    input=capture.input;
    result=await reviewResults([capture.host,capture.target,JSON.stringify(r)],digest);
    const h=proof.platform.header,good=receiverFiles(proof.records.safe.run)["receiver.h"];
    require(cases.limit.host===proof.platform.host&&r.packets===20000&&r.host.pass&&r.qnx.pass===fixed&&
      r.qnx.display_mismatches===+!fixed&&result.parity.first===(fixed?null:19999)&&
      r.sources["delivery.c"]===proof.sourceHash&&await digest(fixed?good:h)===r.sources["receiver.h"]);
    // Keep the cursor on the last arrival when the user switches to the fix.
    result.selected=19999;
    oldCode=h.slice(h.indexOf("static int paused;"),h.indexOf("#else")).trim().replace(/\n    /g,"\n");
    newCode=good.split("\n").find(s=>s.includes("delivery_step(")).trim();
  }
  await checkReviewInput(result,input,digest);
  return {...result,kind,inputMatched:true,oldCode,newCode};
}

// Keep the report safe for pull requests. It contains only checked fields,
// fixed role labels and numbers, never paths, user prose or the full capture.
export function reviewMarkdown(review){
  const {sides,pair,platform,parity,inputMatched,packets,budget,isCTest,fixture,inputHash}=review;
  const output=[
    "# Display build check","","**"+gateText(reviewReport(review))+"**","",
    (isCTest?"CTest":"Receiver test")+" · "+count(packets)+" arrivals · "+budget+" µs limit","",
    "| Build | Platform in receipt | Display check | Mismatches | First wrong CSV line |",
    "| --- | --- | --- | ---: | ---: |"
  ];
  for(const {name,system,run} of sides)output.push("| "+name+" | "+system+" | "+(run.pass?"PASS":"FAIL")+" | "+
    run.mismatches.length+" | "+(run.pass?"—":run.mismatches[0]+2)+" |");
  if(platform){
    output.push("","Host and QNX differ on "+parity.count+" of "+packets+" arrivals."+
      (parity.count?" First difference at CSV line "+(parity.first+2)+".":""));
  }else if(pair){
    const {fixed,new_mismatches,remaining}=pair.report;
    output.push("",fixed+" fixed · "+new_mismatches+" new · "+remaining+" still wrong");
  }
  if(review.mismatch.length){
    output.push("","## First mismatches in arrival order","",
      "| CSV line | Packet | Expected | "+sides.map(s=>s.name).join(" | ")+" |",
      "| ---: | ---: | ---: |"+" ---: |".repeat(sides.length));
    for(const i of review.mismatch.slice(0,10)){
      const row=sides[0].run.rows[i];
      output.push("| "+[i+2,row.seq,display(row.expected),...sides.map(x=>display(x.run.rows[i].shown))].join(" | ")+" |");
    }
    if(review.mismatch.length>10)output.push("","Only the first 10 affected arrivals are listed.");
  }
  output.push("","## SHA-256","","The output CSVs, generated C test and display verdicts agree with the receipts.",
    inputMatched?"The input digest also matches the capture.":"The original capture digest was not checked.",
    "Program digests and platform names come from the receipts. This check does not authenticate a machine or binary.","",
    "- Input · `"+inputHash+"`","- Generated test · `"+fixture+"`");
  for(const s of sides)output.push("- "+s.name+" CSV · `"+s.result.csv_sha256+"`",
    "- "+s.name+" program ("+(programMatches(s)?"file matched":"reported")+") · `"+s.result.program_sha256+"`");
  return output.join("\n")+"\n";
}

// Release policy is explicit. A previous bad build may be fixed. A current
// platform failure must never disappear just because its peer passed.
export function reviewReport(review){
  const {sides,platform,pair,parity}=review;
  const gate=platform?sides:[sides.at(-1)];
  const failing=gate.filter(s=>!s.run.pass).map(s=>s.run.mismatches[0]);
  const failure=failing.length?Math.min(...failing):null;
  const row=i=>i===null?null:{
    csv_line:i+2,sequence:sides[0].run.rows[i].seq,expected:sides[0].run.rows[i].expected,
    displayed:sides.map(s=>s.run.rows[i].shown)
  };
  return {schema:"ecg-build-review/v1",pass:failure===null,gate:platform?"both":pair?"after":"single",
    packets:review.packets,budget_us:review.budget,input_sha256:review.inputHash,
    input_verified:review.inputMatched,fixture_sha256:review.fixture,
    builds:sides.map(s=>({name:s.name,reported_platform:s.system,pass:s.run.pass,
      mismatches:s.run.mismatches.length,csv_sha256:s.result.csv_sha256,reported_program_sha256:s.result.program_sha256,
      program_verified:programMatches(s)})),
    first_failure:row(failure),first_difference:parity?row(parity.first):null,
    differences:parity?.count??null,comparison:pair&&!platform?pair.report:null};
}

function gateText(summary){
  return (summary.pass?"PASS":"FAIL")+" · "+({single:"Single build",after:"After build",both:"Host + QNX check"})[summary.gate];
}

// A script-free handoff that also prints on one page for the two examples.
// No executable, imported string, filename or URL is interpolated.
export function reviewHTML(review){
  const r=reviewReport(review),{sides,platform,pair,mismatch}=review;
  const step=s=>s===null?"Blank":"#"+s;
  const issue=platform?r.differences+" different outputs":pair?r.comparison.fixed+" fixed · "+
    r.comparison.new_mismatches+" new · "+r.comparison.remaining+" still wrong":r.builds[0].mismatches+" display errors";
  const chosen=new Set(mismatch.slice(0,8));
  if(r.first_failure)chosen.add(r.first_failure.csv_line-2);
  if(r.first_difference)chosen.add(r.first_difference.csv_line-2);
  const rows=[...chosen].sort((a,b)=>a-b);
  const digest=(title,value)=>`<div><b>${title}</b><code>${value}</code></div>`;
  const scope=review.kind==="counter"?"QNX 8.0 · Counter wrap":
    review.kind?"Windows and QNX 8.0 · "+(review.kind==="fixed"?"Corrected build":"Application fault"):
    review.isCTest?"Imported CTest results":"Imported receiver test";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${gateText(r)} · ECG Replay Lab</title>
<style>
*{box-sizing:border-box}body{max-width:884px;margin:30px auto;padding:0 25px;color:#163244;font:15px/1.45 system-ui,sans-serif;font-variant-numeric:tabular-nums}
header,section{display:flex;align-items:center;gap:12px;flex-wrap:wrap}header{justify-content:space-between;border-bottom:2px solid #13977d;padding:0 0 14px}
h1{font-size:26px;line-height:1.2;margin:20px 0 5px;letter-spacing:-.6px}h2{font-size:16px;margin:21px 0 8px}p{color:#465e6b;margin:6px 0}
article{flex:1;min-width:186px;border:1px solid #bfd3d7;border-radius:7px;padding:12px 16px}article b,article span{display:block}
span{font-size:20px;font-weight:650;letter-spacing:-.4px}.ok{color:#006b54}.bad{color:#ab4000}
section{margin:14px 0}table{width:100%;border-collapse:collapse;text-align:left}td,th{border-bottom:1px solid #d9e2e6;padding:6px 10px;white-space:nowrap}td{font-family:monospace}th{background:#edf5f7}
main{overflow-x:auto}summary{font-weight:bold}small,footer{font-size:13px;color:#405c69}
footer{border-top:1px solid #aac1c9;margin-top:20px;padding-top:10px}footer div{display:flex;flex-wrap:wrap;margin:4px 0;gap:3px 8px}
footer b{min-width:135px}code{overflow-wrap:anywhere;font-size:12px}
@media(max-width:520px){body{padding:0 14px}header{font-size:14px}th,td{font-size:12px;padding:6px}}
@media screen and (max-width:570px){
body{margin:15px auto}h1{font-size:22px}header{gap:6px}article{padding:9px 12px}
main{overflow:visible}table,tbody{display:block}thead{position:absolute;clip-path:inset(50%);height:1px;width:1px;overflow:hidden}
tr{display:grid;grid-template-columns:1fr 1fr;padding:7px 3px;gap:5px 14px;border-top:1px solid #cbdbde}
td{padding:0;font-size:14px;border:0}td:before{content:attr(data-label);display:block;font:12px/1.4 system-ui,sans-serif;color:#526b78}
td:first-child{grid-column:1/-1;font-weight:700;font-size:13px}td:first-child:before{display:inline;color:inherit;margin-right:4px}
}
@media print{body{font-size:10pt;margin:auto;padding:0}footer,small{font-size:9pt}code{font-size:8pt}main{overflow:visible}tr,article{break-inside:avoid}}
</style></head>
<body><header><b>ECG Replay Lab · Build check</b><b class="${r.pass?"ok":"bad"}">${gateText(r)}</b></header>
<h1>${scope}</h1><p>${count(r.packets)} arrivals · ${r.budget_us/1000} ms limit · ${issue}</p>
<section>${r.builds.map(s=>`<article><b>${s.name}${s.name===s.reported_platform?"":" · "+s.reported_platform}</b>
<span class="${s.pass?"ok":"bad"}">${s.pass?"Pass":"Fail"} · ${count(r.packets-s.mismatches)} / ${count(r.packets)}</span>correct display decisions</article>`).join("")}</section>
${r.first_failure?`<p><b class="bad">First failure at CSV line ${r.first_failure.csv_line}.</b> Packet #${r.first_failure.sequence} should show ${step(r.first_failure.expected)}.</p>`:
  pair&&!platform?"<p>The release check scores the second build. The first is a baseline.</p>":"<p>Every displayed value matches the independent guard.</p>"}
${rows.length?`<h2>Display mismatches</h2><main><table><thead><tr><th>CSV line</th><th>Packet</th><th>Expected</th>${sides.map(s=>"<th>"+s.name+"</th>").join("")}</tr></thead>
<tbody>${rows.map(i=>`<tr><td data-label="CSV line">${i+2}</td><td data-label="Packet">#${sides[0].run.rows[i].seq}</td><td data-label="Expected">${step(sides[0].run.rows[i].expected)}</td>${sides.map(s=>`<td data-label="${s.name}" class="${s.run.rows[i].wrong?"bad":"ok"}">${step(s.run.rows[i].shown)}</td>`).join("")}</tr>`).join("")}</tbody></table></main>
<small>Showing ${rows.length} of ${count(mismatch.length)} affected arrivals.</small>`:""}
<h2>What was checked</h2>
<p>The display CSVs, generated C test and replay verdicts agree with the receipts. ${r.input_verified?"The input capture also matches.":"The original input hash was not verified."}</p>
<footer>${digest("Input",r.input_sha256)}${digest("Generated C test",r.fixture_sha256)}
${sides.map(s=>digest(s.name+" CSV",s.result.csv_sha256)+digest(s.name+" program"+(programMatches(s)?" ✓ matched":""),s.result.program_sha256)).join("\n")}
<p>SHA-256 · A check mark means the selected program matched the recorded digest. Other program hashes come from the tests. This review cannot establish who ran a test.</p></footer>
</body></html>
`;
}

export async function limitFiles(cases,proof,digest=sha256){
  // Regenerate the input, both outputs and the C fixture, then check each
  // against the recorded run whose header will ship in the archive.
  const {input,host,target}=limitCSVs(false);
  const files=receiverFiles({rows:parsePackets(input).rows,budget:defaultBudget});
  const generated=await digest(files["test_receiver.c"]);
  for(const key of ["fault","fixed"]){
    const r=cases.limit[key];
    const out=key==="fault"?target:host;
    require(await digest(input)===r.input_sha256&&generated===r.sources["test_receiver.c"]&&
      await digest(proof.source)===r.sources["delivery.c"]&&
      await digest(key==="fault"?proof.platform.header:files["receiver.h"])===r.sources["receiver.h"]&&
      await digest(host)===r.host.csv_sha256&&await digest(out)===r.qnx.csv_sha256);
  }
  const intro=[
    "ECG Replay Lab  /  20,000-packet receiver check",
    "",
    "Synthetic arrivals, with 19999 delivered before 19998. The host",
    "and QNX use the same C source. The bad QNX application branch",
    "stays paused on the last packet. At line 20001 it displays 19999",
    "instead of 20000. The corrected receiver passes on both platforms.",
    "",
    "1. Run the corrected receiver in this folder. No guest needed.",
    "",
    "    cc -std=c11 -O2 test_receiver.c -o screen",
    "    ./screen --csv > local.csv",
    "",
    "   Or run node test-receiver.mjs --save local.csv for the JS example.",
    "   Use a separate build folder with CMake.",
    "    cmake -S . -B build",
    "    cmake --build build --config Release",
    "    ctest --test-dir build -C Release --output-on-failure",
    "",
    "2. Replace receive_packet in receiver.h to test your own trusted C code.",
    "   Rebuild and run. The expected values in test_receiver.c stay fixed.",
    "   The screen must update to 20000 on the last arrival.",
    "",
    "3. To repeat both builds from an ECG Replay Lab checkout, use a fresh",
    "   extraction. Replace KIT with its path and lab with your configured",
    "   QNX 8 x86-64 SSH alias. Use new output folders for each run.",
    "",
    "    python tools/check_receiver.py --input KIT/packets.csv --receiver KIT/stuck-on-target.h --qnx-ssh lab --out failed",
    "    python tools/check_receiver.py --input KIT/packets.csv --receiver KIT/receiver.h --qnx-ssh lab --out passed",
    "",
    "   Expected exits are 1 and 0. In Build check > My results, choose",
    "   receiver.json, host.csv and qnx.csv from one output folder.",
    "",
    "The archive includes the two original receipts and reconstructed CSVs.",
    "Their hashes match the QNX and Windows records. packets.csv contains",
    "an earlier display column that the C test never passes to the program.",
    "stuck-on-target.h is a deliberate application fault for testing only.",
    "Get the source at https://github.com/jeerun/ECG-Replay-Lab",""
  ].join("\n");
  return {"START HERE.txt":intro,LICENSE:cases.license,...files,
    "packets.csv":input,...recorderFiles(proof.source),"stuck-on-target.h":proof.platform.header,
    "host.csv":host,"qnx-fault.csv":target,"qnx-fixed.csv":host,
    "fault.json":JSON.stringify(cases.limit.fault,null,2)+"\n",
    "fixed.json":JSON.stringify(cases.limit.fixed,null,2)+"\n"};
}
