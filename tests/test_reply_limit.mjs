import assert from "node:assert/strict";
import {test} from "node:test";
import {mkdtempSync,rmSync,readFileSync,writeFileSync,existsSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {digest} from "../tools/watchdog_io.mjs";
import {loadProof} from "../tools/validation_files.mjs";
import {reviewFile,readReviewExamples} from "../web/delivery-review.js";
import {fixFile,readFixExamples,fixExample} from "../web/delivery-validation-example.js";
import {ipcFile,readExampleIPC,exampleTraces} from "../web/delivery-ipc.js";
import {fixReport,fixMarkdown,fixHTML,fixJUnit} from "../web/delivery-validation.js";
import {replyLimitNS,replyLimitUS,replyPoint,verifiedReplies,checkReplies,applyReplyLimit,replyCSV} from "../web/reply-limit.js";

const read=name=>readFileSync(new URL("../evidence/"+name,import.meta.url),"utf8").replaceAll("\r\n","\n");
const proof=await loadProof(),cases=await readReviewExamples(read(reviewFile),digest);
const records=await readFixExamples(read(fixFile),digest);
const all=await readExampleIPC(read(ipcFile),records,proof,digest);
async function recording(variant){
  const result=await fixExample(records,variant,cases,proof,digest);
  const runs=await exampleTraces(all,result,proof,digest);
  return {result,runs,pair:verifiedReplies(result,runs)};
}
const guard=await recording("guard"),trial=await recording("trial");

test("microsecond limits accept integer nanoseconds, reject rounding and malformed input",()=>{
  for(const s of ["0.001","10","0.012","1.451","1.453","9999.909","60000000","59999999.999"])
    assert.equal(replyLimitUS(replyLimitNS(s)),s);
  assert.equal(replyLimitNS("1000.000"),1000000);
  for(const s of ["",0,1,true,undefined,null," 1","1e2","001","1,000","-1","1.0000","0","0.000","1.","1\n","60000000.001","999999999999999","∞"])
    assert.throws(()=>replyLimitNS(s));
  for(const n of [0,1.2,NaN,Infinity,-1,60000000001])assert.throws(()=>checkReplies(guard.pair,n));
});

test("one late reply in two correct runs, with time in the receive interval",()=>{
  const {pair,result}=guard;
  const check=checkReplies(pair,1000000),r=check.summary;
  assert.equal(r.pass,false);
  assert.equal(r.over_limit,1);assert.equal(r.replies,40000);
  assert.deepEqual(check.either,[4954]);assert.deepEqual(check.both,[]);
  assert.deepEqual(check.late,[[],[4954]]);
  assert.deepEqual(r.runs.map(v=>v.pass),[true,false]);
  assert.equal(r.runs[0].slowest.elapsed_ns,567809);
  assert.deepEqual(r.first_late,{run:2,arrival:4955,csv_line:4956,sequence:4955,expected:4955,displayed:4955,
    display_pass:true,elapsed_ns:1300949,over_ns:300949,crossed:"to_receive",
    to_receive_ns:1299017,in_receiver_ns:121,to_return_ns:1811});
  assert.equal(replyPoint(guard.runs[0],4954,1000000).elapsed_ns,1804);
  const gated=applyReplyLimit(result,pair,check),report=fixReport(gated);
  assert.equal(report.pass,false);assert.equal(report.display_pass,true);
  assert.equal(report.first_failure.scope,"reply");assert.equal(report.first_failure.run,2);
  assert.equal(report.first_failure.csv_line,4956);
  assert.equal(fixReport(result).pass,true);
  assert.equal(fixReport(result).reply_check,undefined);
  assert.match(fixJUnit(gated),/tests="6" failures="1"/);
  for(const fn of [fixMarkdown,fixHTML,fixJUnit]){assert.match(fn(gated),/1300.949 µs/);assert.doesNotMatch(fn(gated),/Timing does not affect/);}
  assert.equal(checkReplies(pair,1300948).summary.first_late.over_ns,1);
  assert.equal(checkReplies(pair,1300949).summary.pass,true);
  assert.equal(checkReplies(pair,1300950).summary.pass,true);
});

test("a fast but wrong display fails with or without a time limit",()=>{
  const {pair,result}=trial;
  const check=checkReplies(pair,1000000),scored=applyReplyLimit(result,pair,check);
  assert.equal(check.summary.pass,true);assert.equal(fixReport(scored).pass,false);
  assert.equal(fixReport(scored).first_failure.csv_line,257);
  assert.equal(fixReport(scored).display_pass,false);
  const early=checkReplies(pair,1),report=fixReport(applyReplyLimit(result,pair,early));
  assert.equal(report.first_failure.csv_line,2);
  assert.equal(early.summary.over_both_runs,20000);
  assert.equal(early.summary.over_limit,40000);
  assert.deepEqual(early.summary.runs.map(r=>r.late_and_wrong),[78,78]);
  assert.equal(checkReplies(pair,2500).summary.runs[1].late_and_wrong,1);
  assert.equal(checkReplies(pair,10000).both.length,1);
  assert.match(fixJUnit(applyReplyLimit(result,pair,early)),/tests="6" failures="3"/);
});

test("equality is on time at every boundary, including repeated zero timestamps",()=>{
  const t={run:{rows:[{seq:0,shown:0,expected:0,wrong:false}]},times:[{send:400,receive:405,reply:408,returned:412}]};
  for(const [ns,expected] of [[4,"to_receive"],[5,"in_receiver"],[7,"in_receiver"],[8,"to_return"],[12,null]]){
    const p=replyPoint(t,0,ns);assert.equal(p.crossed,expected);
    assert.equal(p.displayed,0);assert.equal(p.over_ns,Math.max(0,12-ns));
  }
  t.times[0]={send:900,receive:900,reply:900,returned:900};
  assert.equal(replyPoint(t,0,1).crossed,null);
});

test("the optional check rejects partial, reused or different programs",()=>{
  const {result,runs}=guard;
  for(const pair of [[],[runs[0]],all.guard,[runs[0],runs[0]],trial.runs,[runs[0],trial.runs[1]]])
    assert.throws(()=>verifiedReplies(result,pair));
});

test("the exported CSV agrees with independent subtraction for every row",()=>{
  const {pair,runs}=guard,check=checkReplies(pair,1000000);
  const rows=replyCSV(pair,check).trimEnd().split("\n");
  assert.equal(rows.length,20001);
  assert.match(rows[0],/run_2_crossed$/);
  for(let i=0;i<20000;i++){
    const r=runs[0].run.rows[i];
    const want=[i+1,i+2,r.seq,r.expected,r.shown,!r.wrong,1000000];
    for(const t of runs){
      const v=t.times[i],duration=v.returned-v.send;
      want.push(v.receive-v.send,v.reply-v.receive,v.returned-v.reply,duration,Math.max(0,duration-1000000),
        duration>1000000?"to_receive":"");
    }
    assert.equal(rows[i+1],want.join(","));
  }
});

test("CLI distinguishes a timing failure from missing evidence and round trips a real pair",t=>{
  const dir=mkdtempSync(join(tmpdir(),"reply-check-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const cli=fileURLToPath(new URL("../tools/check_fix.mjs",import.meta.url));
  const run=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:"utf8",cwd:dir,timeout:23000,windowsHide:true});
  const sample=["--example","guard","--max-reply-us","1000"];
  const cold=run(...sample,"--report","check.json","--junit","check.xml","--reply-csv","times.csv");
  assert.equal(cold.status,1,cold.stderr);assert.match(cold.stdout,/CSV line 4956/);
  const json=name=>JSON.parse(readFileSync(join(dir,name),"utf8"));
  assert.deepEqual(json("check.json").reply_check,checkReplies(guard.pair,1000000).summary);
  assert.match(readFileSync(join(dir,"check.xml"),"utf8"),/tests="6" failures="1"/);
  assert.equal(readFileSync(join(dir,"times.csv"),"utf8").split("\n").length,20002);
  const input=["--input","validation.json","--trace","one.json"];
  for(const [name,data] of [["validation",guard.result.example.data],["one",guard.runs[0].record],["two",guard.runs[1].record]])
    writeFileSync(join(dir,name+".json"),JSON.stringify(data)+"\n");
  for(const opts of [[...input,"--max-reply-us","1000"],[...input,"--repeat-trace","one.json","--max-reply-us","1000"],
    ["--example","guard","--max-reply-us","1.0001"],["--example","guard","--reply-csv","no.csv"]]){
    assert.equal(run(...opts,"--junit","invalid.xml").status,2);
    assert.ok(!existsSync(join(dir,"invalid.xml")));
  }
  const valid=run(...input,"--repeat-trace","two.json","--max-reply-us","1300.949","--report","valid.json");
  assert.equal(valid.status,0,valid.stderr);
  assert.equal(json("valid.json").pass,true);
  assert.equal(json("valid.json").reply_check.over_limit,0);
});
