import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync,readFileSync,writeFileSync,mkdirSync,existsSync,realpathSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {join,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {compareCaptures,comparisonCSV,comparisonHTML} from "../tools/reply_comparison.mjs";
import {digest} from "../tools/watchdog_io.mjs";
import {loadProof} from "../tools/validation_files.mjs";
import {reviewFile,readReviewExamples} from "../web/delivery-review.js";
import {fixFile,readFixExamples,fixExample} from "../web/delivery-validation-example.js";
import {ipcFile,readExampleIPC,exampleTraces,readReceiverIPC} from "../web/delivery-ipc.js";

const read=name=>readFileSync(new URL("../evidence/"+name,import.meta.url),"utf8").replaceAll("\r\n","\n");
const proof=await loadProof(),cases=await readReviewExamples(read(reviewFile),digest);
const records=await readFixExamples(read(fixFile),digest);
const archive=await readExampleIPC(read(ipcFile),records,proof,digest);
const validation=await fixExample(records,"guard",cases,proof,digest);
const recorded=await exampleTraces(archive,validation,proof,digest);

// These artificial elapsed times give each set operation a known answer.
// The fixtures exist only in this test and are never target evidence.
async function fixture(trace,run,over={},program=trace.record.program_sha256){
  const head=trace.record.log.split("\n").slice(0,3);
  head[1]="ELF "+program;
  let start=run*1000;
  const lines=trace.run.rows.map((row,i)=>{
    const sent=start,elapsed=over[i+1]??1000;
    start+=elapsed+1;
    return [i+1,row.seq,row.sent,row.received,row.shown??"-",sent,sent+3,sent+4,sent+elapsed].join(" ");
  });
  const log=[...head,...lines,""].join("\n");
  return readReceiverIPC(JSON.stringify({...trace.record,program_sha256:program,log,log_sha256:digest(log)}),proof,digest);
}
const [a,b,c,d]=await Promise.all([
  fixture(recorded[0],1,{1:1001,3:1200}),
  fixture(recorded[1],2,{1:1010,3:1001}),
  fixture(recorded[0],3,{2:1300,3:1600}),
  fixture(recorded[1],4,{2:1400})
]);

test("four replies per arrival, inclusive limit, unique arrivals versus individual late replies",()=>{
  const output=compareCaptures(validation,[a,b],[c,d],1000);
  const {summary:s}=output;
  assert.equal(s.pass,false);
  assert.equal(s.display_pass,true);
  assert.equal(s.before.replies,40000);
  assert.equal(s.before.over_limit,4);
  assert.equal(s.after.over_limit,3);
  assert.equal(s.first_issue.csv_line,2);
  assert.deepEqual(s.arrivals,{before_only:1,both:1,after_only:1,neither:19997,wrong:0});
  const lines=comparisonCSV(output).trim().split("\n");
  assert.equal(lines.length,20001);
  assert.match(lines[1],/^1,2,1,1,1,true,1001,1010,1000,1000,1000,before_only$/);
  assert.match(lines[2],/,after_only$/);
  assert.match(lines[3],/,both$/);
  assert.match(lines[4],/,neither$/);
  const passing=compareCaptures(validation,[a,b],[c,d],1600);
  assert.equal(passing.summary.pass,true);
  assert.equal(passing.summary.first_issue,null);
  assert.equal(s.limit_ns,1000);
});

test("a passing rerun preserves the recorded miss and its input row",()=>{
  const s=compareCaptures(validation,recorded,[a,b],1000000).summary;
  assert.equal(s.pass,false);
  assert.equal(s.before.over_limit,1);
  assert.equal(s.after.over_limit,0);
  assert.deepEqual(s.first_issue,{arrival:4955,csv_line:4956,sequence:4955,display_pass:true,late_group:"before_only"});
  assert.equal(s.before.runs[1].first_late.elapsed_ns,1300949);
  assert.equal(s.before.runs[1].first_late.crossed,"to_receive");
});

test("reject partial evidence, log reuse, a different program and receiver mismatch",async()=>{
  assert.throws(()=>compareCaptures(validation,[a],[c,d],1000),/two complete/);
  assert.throws(()=>compareCaptures(validation,[a,b],[c,a],1000),/distinct/);
  assert.throws(()=>compareCaptures(validation,[a,a],[c,d],1000),/identical/);
  const other=await Promise.all([fixture(c,5,{},"a".repeat(64)),fixture(d,6,{},"a".repeat(64))]);
  assert.throws(()=>compareCaptures(validation,[a,b],other,1000),/executable/);
  assert.throws(()=>compareCaptures(validation,recorded,archive.guard,1000),/prefix/);
  const trial=await fixExample(records,"trial",cases,proof,digest);
  assert.throws(()=>compareCaptures(trial,recorded,[a,b],1000),/candidate/);
});

test("a repeated display error fails even if every measured reply was within the limit",async()=>{
  const trial=await fixExample(records,"trial",cases,proof,digest);
  const raw=await exampleTraces(archive,trial,proof,digest);
  const repeat=await Promise.all([fixture(raw[0],7),fixture(raw[1],8)]);
  const {summary:s}=compareCaptures(trial,raw,repeat,1000000);
  assert.equal(s.pass,false);assert.equal(s.display_pass,false);
  assert.equal(s.before.pass,true);assert.equal(s.after.pass,true);
  assert.equal(s.arrivals.wrong,78);
  assert.equal(s.first_issue.csv_line,257);assert.equal(s.first_issue.late_group,"neither");
});

test("a portable report contains relative times and hashed inline resources only",()=>{
  const output=compareCaptures(validation,recorded,[c,d],1000000);
  const html=comparisonHTML(output);
  for(const tag of ["style","script"]){
    const source=html.split("<"+tag+">")[1].split("</"+tag+">")[0];
    const hash=createHash("sha256").update(source.replace(/\r\n?/g,"\n")).digest("base64");
    assert.ok(html.includes(tag+"-src 'sha256-"+hash+"'"));
  }
  assert.match(html,/default-src 'none'/);
  assert.doesNotMatch(html,/unsafe-inline|unsafe-eval|https?:\/\/|<script src=|SYSTEM QNX|#include/);
  assert.doesNotMatch(html,/"log":|"sources":|"packets_csv":|"sender_pid":/);
  assert.ok(html.includes("1300949"));
});

test("CLI writes new reports for a recorded failure and rejects reused evidence without outputs",t=>{
  const build=fileURLToPath(new URL("../build",import.meta.url));
  mkdirSync(build,{recursive:true});
  const root=realpathSync(build);
  const tmp=mkdtempSync(join(root,"ecg-reply-compare-"));
  t.after(()=>{
    assert.equal(dirname(realpathSync(tmp)),root);
    rmSync(tmp,{recursive:true,force:true});
  });
  const file=join(tmp,"validation.json");
  writeFileSync(file,JSON.stringify(validation.example.data)+"\n");
  for(const [dir,runs]of [["one",recorded],["two",[c,d]]]){
    mkdirSync(join(tmp,dir));
    for(const [i,trace] of runs.entries())
      writeFileSync(join(tmp,dir,i?"trace-repeat.json":"trace.json"),JSON.stringify(trace.record)+"\n");
  }
  const program=fileURLToPath(new URL("../tools/compare_replies.mjs",import.meta.url));
  const run=(after,limit,...args)=>spawnSync(process.execPath,
    [program,"--input",file,"--before","one","--after",after,"--max-reply-us",limit,...args],
    {cwd:tmp,encoding:"utf8",timeout:60000});
  let proc=run("two","1000","--html","case.html","--csv","case.csv","--report","case.json");
  assert.equal(proc.status,1,proc.stderr);
  assert.match(proc.stdout,/CSV line 4956/);
  assert.equal(JSON.parse(readFileSync(join(tmp,"case.json"))).before.over_limit,1);
  assert.ok(existsSync(join(tmp,"case.html"))&&existsSync(join(tmp,"case.csv")));
  proc=run("two","1300.949");
  assert.equal(proc.status,0,proc.stderr);
  proc=run("one","1000","--html","reuse.html");
  assert.equal(proc.status,2);assert.match(proc.stderr,/distinct/);
  assert.equal(existsSync(join(tmp,"reuse.html")),false);
  proc=run("two","1000","--report","case.json","--csv","another.csv");
  assert.equal(proc.status,2);assert.match(proc.stderr,/exists/);
  assert.equal(existsSync(join(tmp,"another.csv")),false);
  assert.equal(run("two","0.0001").status,2);
});
