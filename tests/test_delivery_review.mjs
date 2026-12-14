import assert from "node:assert/strict";
import {test} from "node:test";
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {digest} from "../tools/watchdog_io.mjs";
import {deliveryProof,deliveryFile,packetCSV,parsePackets,displayChanges} from "../web/delivery-data.js";
import {receiverFiles} from "../web/delivery-kit.js";
import {reviewHash,reviewFile,reviewExample,reviewResults,readReviewExamples,reviewReport,
  checkReviewInput,reviewMarkdown,reviewHTML,limitFiles} from "../web/delivery-review.js";

const root=fileURLToPath(new URL("../",import.meta.url));
const read=k=>readFileSync(join(root,k),"utf8").replaceAll("\r\n","\n");
const evidence=name=>read("evidence/"+name);
const raw=evidence(reviewFile),examples=await readReviewExamples(raw,digest);
const proof=await deliveryProof(evidence(deliveryFile),digest);
const {fault,fixed,input}=examples.counter;
const record=(r,extra)=>JSON.stringify({...r.receipt,...extra});
const ctest=(x,extra={})=>[record(x,extra),x.csv];
const verify=(...texts)=>reviewResults(texts,digest);
const command=(cwd,...args)=>spawnSync(process.execPath,[join(root,"tools/review_build.mjs"),...args],
  {cwd,encoding:"utf8",timeout:30000,windowsHide:true});
function temp(t){
  mkdirSync(join(root,"build"),{recursive:true});
  const dir=mkdtempSync(join(root,"build","review-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;
}

test("browser examples contain the original QNX observations and code",async()=>{
  assert.equal(digest(raw),reviewHash);
  assert.equal(examples.license,read("LICENSE"));
  assert.equal(input,read("examples/packet-timing/rollover.csv"));
  assert.equal(examples.counter.source,read("examples/packet-timing/cmake/screen.c"));
  assert.deepEqual(examples.limit,JSON.parse(evidence("qnx-receiver-limit.json")));
  for(const [entry,k] of [[fault,"bug"],[fixed,"fixed"]]){
    assert.equal(entry.csv,evidence("qnx-ctest/rollover-"+k+".csv"));
    assert.deepEqual(entry.receipt,JSON.parse(evidence("qnx-ctest/rollover-"+k+".json")));
  }
  await assert.rejects(readReviewExamples(raw.replace("x86pc","X86pc")),/changed/);
  const r=await reviewExample(examples,"counter",proof);
  assert.match(r.oldCode,/id <= current/);assert.match(r.newCode,/uint32_t step/);
  assert.equal(r.mismatch.length,4);
  assert.deepEqual(r.pair.detail(r.selected),{csv_line:5,sequence:0,before:4294967295,
    after:0,expected:0,status:"fixed"});
  assert.equal(r.inputMatched,true);
});

test("match CSV bytes by digest while JSON order chooses the new CTest build",async()=>{
  const result=await verify(fixed.csv,record(fault),record(fixed),fault.csv);
  const summary=reviewReport(result);
  assert.equal(summary.gate,"after");
  assert.equal(summary.comparison.fixed,4);assert.equal(summary.pass,true);
  assert.equal(summary.first_failure,null);
  assert.equal(await checkReviewInput(result,input.replaceAll("\n","\r\n")),input);
  assert.equal(reviewMarkdown(result).includes("| 5 | 0 | 0 | 4294967295 | 0 |"),true);
  const reversed=await verify(...ctest(fixed),...ctest(fault));
  assert.equal(reviewReport(reversed).pass,false);
  assert.equal(reviewReport(reversed).first_failure.csv_line,5);
  assert.equal(reversed.pair.report.new_mismatches,4);
  const unchanged=await verify(...ctest(fault),...ctest(fault));
  assert.equal(unchanged.pair.report.remaining,4);
  assert.equal(reviewReport(unchanged).pass,false);
  assert.match(reviewHTML(result),/PASS · After build/);
  assert.doesNotMatch(reviewHTML(result),/<script|href=|src=|file:/i);
});

test("a platform pair always scores both sides, even for identical wrong output",async()=>{
  const host={qnx_system:null};
  const pair=await verify(...ctest(fixed),...ctest(fault,host));
  const report=reviewReport(pair);
  assert.equal(pair.sides[0].name,"Host");assert.equal(pair.sides[1].name,"QNX");
  assert.equal(report.gate,"both");assert.equal(report.pass,false);
  assert.equal(report.first_difference.csv_line,5);
  assert.equal(report.first_failure.csv_line,5);
  assert.match(displayChanges(pair.pair),/5,0,4294967295,0,0,host_only,0/);
  const same=reviewReport(await verify(...ctest(fault),...ctest(fault,host)));
  assert.equal(same.pass,false);assert.equal(same.differences,0);
  const single=reviewReport(await verify(...ctest(fixed,host)));
  assert.equal(single.pass,true);assert.equal(single.gate,"single");
});

test("reject changed output, fixture, clock, budget and forged verdicts",async()=>{
  await assert.rejects(verify(fixed.csv,record(fault)),/checksum/);
  await assert.rejects(verify(record(fault),fault.csv.replaceAll("\n","\r\n")),/checksum/);
  await assert.rejects(verify(...ctest(fault,{display_mismatches:0,pass:true})),/verdict/);
  await assert.rejects(verify(...ctest(fixed,{pass:false})),/verdict/);
  await assert.rejects(verify(...ctest(fixed,{fixture_sha256:"0".repeat(64)})),/generated C test/);
  await assert.rejects(verify(...ctest(fixed,{budget_us:100001})),/verdict/);
  await assert.rejects(verify(...ctest(fixed,{packets:8})),/Packet count/);
  const changed=fixed.csv.replace(",104000,",",104001,");
  await assert.rejects(verify(changed,record(fixed,{csv_sha256:digest(changed)})),/generated C test/);
  await assert.rejects(verify(...ctest(fault),...ctest(fixed,{budget_us:45})),/time limits/);
  await assert.rejects(verify(...ctest(fault),...ctest(fixed,{input_sha256:"b".repeat(64)})),/Different test/);
  await assert.rejects(verify(...ctest(fixed),evidence("qnx-ctest/browser.csv"),evidence("qnx-ctest/browser.json")),/Different test/);
  await assert.rejects(verify(...ctest(fault),record(fixed)),/own output/);
  await assert.rejects(verify(...ctest(fixed),fixed.csv),/own output/);
});

test("malformed JSON, extra fields, aliases and non-numeric CSV never become reports",async()=>{
  for(const patch of [{qnx_system:"<script>"},{schema:"ecg-ctest/v2"},{program_sha256:["c".repeat(64)]},
    {pass:1},{packets:"7"},{display_mismatches:0.01},{unexpected:"foo"},{input_sha256:1}]){
    await assert.rejects(verify(...ctest(fixed,patch)));
  }
  for(const text of ['{"pass":false,'+record(fixed).slice(1),record(fixed).replace("pass","pa\\u0073s"),
    record(fixed).repeat(60),'{"bad":',"{ }","true",input]){
    await assert.rejects(verify(fixed.csv,text));
  }
  const invalid=fixed.csv.replace("103000","=3+9");
  await assert.rejects(verify(invalid,record(fixed,{csv_sha256:digest(invalid)})),/Line/);
});

test("a prior display column needs the original capture to verify its digest",async()=>{
  const change={input_sha256:digest(fault.csv)};
  const r=await verify(...ctest(fixed,change));
  assert.equal(r.inputMatched,false);assert.equal(reviewReport(r).input_verified,false);
  assert.match(reviewHTML(r),/input hash was not verified/);
  assert.equal(await checkReviewInput(r,fault.csv),fault.csv);
  await assert.rejects(checkReviewInput(r,fixed.csv),/does not match/);
  await assert.rejects(checkReviewInput(r,input),/does not match/);
  assert.equal(r.sides[0].run.pass,true);
});

test("receiver tests bind the host, QNX and cross-platform verdicts",async()=>{
  const {fault:negative,fixed:positive}=proof.platform;
  const before=packetCSV(proof.records.bug.run);
  const host=packetCSV(proof.records.safe.run),qnx=packetCSV(proof.records.regressed.run);
  const run=(r,...csv)=>verify(JSON.stringify(r),...csv);
  const fail=await run(negative,host,qnx);
  assert.equal(fail.inputMatched,false);
  assert.equal(await checkReviewInput(fail,before),before);
  assert.equal(reviewReport(fail).first_failure.csv_line,5);
  const pass=await run(positive,host,host);
  assert.equal(reviewReport(pass).pass,true);
  const alone={...positive,qnx:null,same_display:null};
  assert.equal(reviewReport(await run(alone,host)).pass,true);
  await assert.rejects(run({...alone,pass:false},host),/host summary/);
  await assert.rejects(run({...alone,previous_display:false},host),/packet input/);
  await assert.rejects(run({...negative,same_display:true},host,qnx),/summary/);
  await assert.rejects(run({...negative,first_difference:{...negative.first_difference,sequence:99}},host,qnx),/summary/);
  await assert.rejects(run({...negative,qnx:{...negative.qnx,system:"Linux"}},host,qnx));
  await assert.rejects(run({...positive,pass:false},host,host),/summary/);
  await assert.rejects(run(positive,host),/host.csv and qnx.csv/);
  await assert.rejects(run(negative,host,qnx,JSON.stringify(positive)),/one receiver/);
});

test("both 20K runs match their real fixtures, headers and original platform outputs",async t=>{
  const result=await reviewExample(examples,"limit",proof,digest);
  assert.equal(result.packets,20000);assert.equal(result.inputMatched,true);
  assert.equal(result.selected,19999);
  assert.deepEqual(reviewReport(result).first_failure,{csv_line:20001,sequence:20000,expected:20000,displayed:[20000,19999]});
  assert.match(displayChanges(result.pair),/20001,20000,20000,19999,20000,qnx_only,0/);
  const corrected=await reviewExample(examples,"fixed",proof,digest);
  assert.equal(corrected.selected,19999);
  assert.equal(reviewReport(corrected).pass,true);
  assert.deepEqual(corrected.mismatch,[]);
  const files=await limitFiles(examples,proof,digest);
  const dir=temp(t);
  for(const [key,value] of Object.entries(files))writeFileSync(join(dir,key),value);
  for(const key of ["fault","fixed"]){
    const r=examples.limit[key];
    assert.equal(digest(files["packets.csv"]),r.input_sha256);
    assert.equal(digest(files["host.csv"]),r.host.csv_sha256);
    assert.equal(digest(files["qnx-"+key+".csv"]),r.qnx.csv_sha256);
    assert.equal(digest(files[key==="fault"?"stuck-on-target.h":"receiver.h"]),r.sources["receiver.h"]);
    assert.equal(digest(files["test_receiver.c"]),r.sources["test_receiver.c"]);
  }
  const job=spawnSync(process.execPath,["test-receiver.mjs","--save","check.csv"],{cwd:dir,encoding:"utf8",timeout:30000,windowsHide:true});
  assert.equal(job.status,0,job.stderr);
  assert.equal(readFileSync(join(dir,"check.csv"),"utf8"),files["host.csv"]);
  const wrong=structuredClone(examples);
  wrong.limit.fault.qnx.csv_sha256=wrong.limit.fixed.qnx.csv_sha256;
  await assert.rejects(reviewExample(wrong,"limit",proof));
  await assert.rejects(limitFiles(wrong,proof));
});

test("CLI makes the same reports, refuses overwrite and returns a distinct input error",async t=>{
  const dir=temp(t);
  const a=join(root,"evidence/qnx-ctest/rollover-bug.json"),b=join(root,"evidence/qnx-ctest/rollover-fixed.json");
  const capture=join(root,"examples/packet-timing/rollover.csv");
  const options=["--ctest",a,"--after",b,"--input",capture];
  const verified=command(dir,...options,"--json","review.json","--markdown","review.md","--html","review.html","--changes","changes.csv");
  assert.equal(verified.status,0,verified.stderr);
  const built=await verify(...ctest(fault),...ctest(fixed));
  assert.equal(readFileSync(join(dir,"review.md"),"utf8"),reviewMarkdown(built));
  assert.equal(readFileSync(join(dir,"review.html"),"utf8"),reviewHTML(built));
  assert.deepEqual(JSON.parse(readFileSync(join(dir,"review.json"))),reviewReport(built));
  assert.equal(readFileSync(join(dir,"changes.csv"),"utf8"),displayChanges(built.pair));
  assert.equal(command(dir,...options,"--json","review.json").status,2);
  assert.equal(command(dir,"--ctest",a,"--after",a).status,2);
  assert.equal(command(dir,"--ctest",a,"--input",join(root,"examples/packet-timing/browser.csv")).status,2);
  assert.equal(command(dir,"--ctest",a,"--changes","out.csv").status,2);
  const fail=command(dir,"--ctest",a);
  assert.equal(fail.status,1);assert.match(fail.stdout,/CSV line 5, packet 0/);
  const file=packetCSV(proof.records.safe.run);
  writeFileSync(join(dir,"host.csv"),file);
  writeFileSync(join(dir,"qnx.csv"),file);
  writeFileSync(join(dir,"receiver.json"),JSON.stringify(proof.platform.fixed));
  assert.equal(command(dir,"--receiver","receiver.json").status,0);
  writeFileSync(join(dir,"qnx.csv"),file.replace("39000","39001"));
  assert.equal(command(dir,"--receiver","receiver.json").status,2);
  assert.equal(command(dir,"--example","counter").status,0);
  assert.equal(command(dir,"--example","limit").status,1);
  assert.equal(command(dir,"--example","fixed").status,0);
  assert.equal(command(dir,"--receiver","receiver.json","--example","limit").status,2);
  assert.equal(command(dir,"--help").status,0);
});

test("one blank observation and a zero display remain distinct",async()=>{
  const csv="sequence,sent_us,received_us,displayed_sequence\n0,1,3,0\n";
  const entry={schema:"ecg-ctest/v1",qnx_system:null,packets:1,budget_us:1,pass:false,display_mismatches:1,
    fixture_sha256:digest(receiverFiles({...parsePackets(csv),budget:1})["test_receiver.c"]),
    input_sha256:digest(packetCSV({...parsePackets(csv),observed:false})),csv_sha256:digest(csv),
    program_sha256:"f".repeat(64)};
  const x=await verify(csv,JSON.stringify(entry));
  assert.deepEqual(reviewReport(x).first_failure,{csv_line:2,sequence:0,expected:null,displayed:[0]});
  assert.match(reviewHTML(x),/should show Blank/);
});
