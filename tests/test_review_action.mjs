import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,existsSync,symlinkSync,rmSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {digest} from "../tools/watchdog_io.mjs";
import {reviewResults,reviewHTML,reviewMarkdown,reviewReport} from "../web/delivery-review.js";

const script=fileURLToPath(new URL("../tools/review_action.mjs",import.meta.url));
const read=name=>readFileSync(new URL("../"+name,import.meta.url),"utf8").replaceAll("\r\n","\n");
const {counter}=JSON.parse(read("evidence/qnx-builds.json"));
const sample=JSON.parse(read("evidence/qnx-delivery.json"));

function runner(t){
  const dir=mkdtempSync(join(tmpdir(),"Build check "));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const work=join(dir,"Other repository");
  mkdirSync(work);
  const put=(name,value)=>writeFileSync(join(work,name),value);
  const receipt=(name,record,system=record.receipt.qnx_system)=>{
    const bytes=Buffer.from("\x7fELF\0never run: "+name);
    const json=JSON.stringify({...record.receipt,qnx_system:system,program_sha256:digest(bytes)});
    put(name,bytes);put(name+".json",json);put(name+".csv",record.csv);
    return [json,record.csv];
  };
  const old=receipt("old program",counter.fault),fixed=receipt("new program",counter.fixed);
  receipt("host",counter.fixed,null);receipt("wrong",counter.fault,null);
  put("source 5%,a.csv",counter.input);
  const run=opts=>{
    const out=mkdtempSync(join(dir,"job-")),output=join(out,"outputs"),summary=join(out,"summary");
    const result=spawnSync(process.execPath,[script],{cwd:work,timeout:18000,windowsHide:true,encoding:"utf8",
      env:{...process.env,GITHUB_WORKSPACE:work,GITHUB_OUTPUT:output,GITHUB_STEP_SUMMARY:summary,RUNNER_TEMP:out,
        ECG_VALIDATION:"",ECG_TRACE:"",ECG_REPEAT_TRACE:"",ECG_MAX_REPLY_US:"",ECG_ORIGINAL:"",ECG_CANDIDATE:"",ECG_CTEST:"",ECG_AFTER:"",ECG_INPUT:"",ECG_RECEIVER:"",ECG_OTHER:"",ECG_PROGRAM:"",ECG_REQUIRE:"",...opts}});
    assert.equal(result.stderr,"");assert.ok(existsSync(output),result.stdout);
    const fields=Object.fromEntries(readFileSync(output,"utf8").trimEnd().split("\n").map(s=>s.split(/=(.*)/s).slice(0,2)));
    return {...result,...fields,summary:existsSync(summary)?readFileSync(summary,"utf8"):""};
  };
  return {run,old,fixed,work,put};
}

const good={ECG_CTEST:"old program.json",ECG_AFTER:"new program.json",ECG_INPUT:"source 5%,a.csv",
  ECG_REQUIRE:"qnx",ECG_PROGRAM:"new program",ECG_OTHER:"old program"};

test("a passing build publishes the same summary and files without binaries or full CSVs",async t=>{
  const {run,old,fixed}=runner(t);
  const r=run(good);
  assert.equal(r.status,0,r.stdout);assert.equal(r.verdict,"pass");assert.equal(r.gate,"after");
  assert.equal(r.line,"");assert.equal(r.programs_matched,"2");
  const expected=await reviewResults([...old,...fixed],digest);
  for(const side of expected.sides)side.programDigest=side.result.program_sha256;
  assert.equal(r.summary,reviewMarkdown(expected));
  assert.match(r.summary,/4 fixed · 0 new/);
  assert.deepEqual(readdirSync(r.reports).sort(),["review.html","review.json","review.md"]);
  const report=name=>readFileSync(join(r.reports,"review."+name),"utf8");
  assert.equal(report("md"),r.summary);assert.equal(report("html"),reviewHTML(expected));
  assert.deepEqual(JSON.parse(report("json")),reviewReport(expected));
  assert.doesNotMatch(r.summary+report("html")+report("json"),/never run|old program|new program|sent_us/);
});

test("a bad target fails even alongside a good host and annotates the original input",t=>{
  const {run}=runner(t);
  const r=run({...good,ECG_AFTER:"host.json",ECG_REQUIRE:"host-qnx",ECG_PROGRAM:"old program",ECG_OTHER:"host"});
  assert.equal(r.status,1,r.stdout);assert.equal(r.verdict,"fail");assert.equal(r.gate,"both");
  assert.equal(r.line,"5");assert.equal(r.programs_matched,"2");
  assert.match(r.stdout,/::error file=source 5%25%2Ca.csv,line=5,/);
  assert.match(r.summary,/First difference at CSV line 5/);
  const same=run({ECG_CTEST:"wrong.json",ECG_AFTER:"old program.json",ECG_REQUIRE:"host-qnx"});
  assert.equal(same.status,1);assert.equal(same.line,"5");assert.match(same.summary,/differ on 0/);
});

test("missing platforms, swapped programs and malformed data never publish a pass",t=>{
  const {run,put,work}=runner(t);
  put("trick.json",'{"schema":"ecg-ctest/v1","key":"::error::SECRET"}');
  put("trick.csv",counter.fixed.csv);
  for(const opts of [{},{ECG_CTEST:"../SECRET.json"},{ECG_CTEST:join(work,"host.json")},
    {ECG_CTEST:"host.json",ECG_REQUIRE:"qnx"},{...good,ECG_REQUIRE:"host-qnx"},
    {...good,ECG_OTHER:"bad\n::error::SECRET"},{...good,ECG_PROGRAM:"old program"},
    {...good,ECG_RECEIVER:"host.json"},{...good,ECG_INPUT:"host.csv"},{ECG_CTEST:"trick.json"}]){
    const r=run(opts);
    assert.equal(r.status,2,r.stdout);assert.equal(r.verdict,"invalid");
    assert.equal(r.reports,undefined);assert.equal(r.summary,"");assert.doesNotMatch(r.stdout,/SECRET/);
  }
  const stale=run({...good,ECG_PROGRAM:"old program"});
  assert.match(stale.stdout,/matches Before/);
});

test("reject a receipt under a directory link outside the workspace",t=>{
  const {run,work,fixed}=runner(t);
  const outside=join(work,"..","elsewhere");
  mkdirSync(outside);
  writeFileSync(join(outside,"pass.json"),fixed[0]);writeFileSync(join(outside,"pass.csv"),fixed[1]);
  symlinkSync(outside,join(work,"link"),process.platform==="win32"?"junction":"dir");
  const r=run({ECG_CTEST:"link/pass.json"});
  assert.equal(r.status,2,r.stdout);assert.equal(r.reports,undefined);
});

test("receiver.json provides a host and a QNX observation without executing either",t=>{
  const {run,put}=runner(t);
  put("receiver.json",JSON.stringify(sample.platform.fixed));
  put("host.csv",read("examples/packet-timing/safe.csv"));
  put("qnx.csv",read("examples/packet-timing/safe.csv"));
  put("input.csv",read("examples/packet-timing/bug.csv"));
  const r=run({ECG_RECEIVER:"receiver.json",ECG_INPUT:"input.csv",ECG_REQUIRE:"host-qnx"});
  assert.equal(r.status,0,r.stdout);assert.equal(r.gate,"both");assert.equal(r.programs_matched,"0");
});

test("validate a candidate, annotate the full capture and refuse a stale header",async t=>{
  const {run,put}=runner(t);
  const {deliveryProof,deliveryFile}=await import("../web/delivery-data.js");
  const {readReviewExamples,reviewFile}=await import("../web/delivery-review.js");
  const {readFixExamples,fixFile,fixExample}=await import("../web/delivery-validation-example.js");
  const proof=await deliveryProof(read("evidence/"+deliveryFile),digest);
  const examples=await readReviewExamples(read("evidence/"+reviewFile),digest);
  const records=await readFixExamples(read("evidence/"+fixFile),digest);
  const trial=await fixExample(records,"trial",examples,proof,digest);
  const fixed=await fixExample(records,"guard",examples,proof,digest);
  put("before.h",trial.example.original);
  put("new.h",trial.example.trial.replaceAll("\n","\r\n"));
  put("fixed.h",fixed.example.candidate);
  put("trial.json",JSON.stringify(trial.example.data));
  put("guard.json",JSON.stringify(fixed.example.data));
  put("source%,.csv",trial.example.data.full.input);
  const {ipcFile,readExampleIPC,exampleTraces,ipcEvidence}=await import("../web/delivery-ipc.js");
  const bundle=await readExampleIPC(read("evidence/"+ipcFile),records,proof,digest);
  const pair=await exampleTraces(bundle,fixed,proof,digest);
  put("trace-a.json",JSON.stringify(pair[0].record));
  put("trace-b.json",JSON.stringify(pair[1].record));
  put("prefix.json",JSON.stringify(bundle.guard[0].record));
  put("malformed.json","::warning::private");
  const source={ECG_ORIGINAL:"before.h",ECG_CANDIDATE:"new.h",ECG_INPUT:"source%,.csv",
    ECG_REQUIRE:"host-qnx",ECG_VALIDATION:"trial.json"};
  const r=run(source);
  assert.equal(r.status,1,r.stdout);
  assert.equal(r.gate,"validation");
  assert.equal(r.headers_matched,"2");
  assert.equal(r.programs_matched,"0");
  assert.equal(r.line,"257");
  assert.match(r.stdout,/::error file=source%25%2C.csv,line=257,/);
  assert.match(r.summary,/original and candidate/);
  assert.doesNotMatch(r.summary,/slot-zero|static int|sequence,sent_us|source%,/);
  assert.match(readFileSync(join(r.reports,"review.xml"),"utf8"),/failures="1"/);
  const pass=run({...source,ECG_VALIDATION:"guard.json",ECG_CANDIDATE:"fixed.h"});
  assert.equal(pass.status,0,pass.stdout);
  assert.equal(pass.line,"");
  assert.equal(pass.headers_matched,"2");
  assert.match(pass.summary,/Separate capture file matched/);
  assert.equal(pass.traces_matched,"0");
  const validated={...source,ECG_VALIDATION:"guard.json",ECG_CANDIDATE:"fixed.h",ECG_TRACE:"trace-a.json"};
  const one=run(validated);
  assert.equal(one.status,0,one.stdout);assert.equal(one.traces_matched,"1");
  const both=run({...validated,ECG_REPEAT_TRACE:"trace-b.json"});
  assert.equal(both.status,0,both.stdout);assert.equal(both.traces_matched,"2");
  assert.match(both.summary,/20,000 replies per log/);
  assert.match(both.summary,/Run 2 · median/);
  assert.doesNotMatch(both.summary,/IPC 1 |trace-a\.json|sequence,sent_us/);
  const checked=JSON.parse(readFileSync(join(both.reports,"review.json")));
  assert.deepEqual(checked.qnx_trace,ipcEvidence(pair,fixed));
  assert.equal(both.replies_over_limit,"");
  const timed={...validated,ECG_REPEAT_TRACE:"trace-b.json",ECG_MAX_REPLY_US:"1000"};
  const late=run(timed);
  assert.equal(late.status,1,late.stdout);assert.equal(late.line,"4956");
  assert.equal(late.replies_over_limit,"1");assert.equal(late.first_late_line,"4956");
  assert.match(late.stdout,/::error file=source%25%2C.csv,line=4956,title=QNX reply limit::Run 2/);
  assert.match(late.summary,/Display tests passed\. The reply limit was exceeded/);
  assert.match(readFileSync(join(late.reports,"review.xml"),"utf8"),/tests="6" failures="1"/);
  assert.equal(readFileSync(join(late.reports,"replies.csv"),"utf8").trim().split("\n").length,20001);
  const enough=run({...timed,ECG_MAX_REPLY_US:"1300.949"});
  assert.equal(enough.status,0);assert.equal(enough.replies_over_limit,"0");
  assert.equal(enough.first_late_line,"");assert.equal(enough.line,"");
  for(const opts of [{...timed,ECG_MAX_REPLY_US:"1.0004"},{...timed,ECG_REPEAT_TRACE:""},
    {...good,ECG_MAX_REPLY_US:"1000"},{...timed,ECG_MAX_REPLY_US:"1\n::foo"}]){
    const bad=run(opts);
    assert.equal(bad.status,2,bad.stdout);assert.equal(bad.verdict,"invalid");
    assert.doesNotMatch(bad.stdout,/::foo/);
  }
  assert.doesNotMatch(JSON.stringify(checked),/SYSTEM QNX|IPC 1 |"client":|"log":/);
  for(const opts of [{...validated,ECG_REPEAT_TRACE:"trace-a.json"},{...source,ECG_TRACE:"trace-b.json"},
    {...good,ECG_TRACE:"trace-a.json"},{...source,ECG_REPEAT_TRACE:"trace-b.json"},
    {...validated,ECG_TRACE:"prefix.json"},{...validated,ECG_TRACE:"../trace.json"},
    {...validated,ECG_TRACE:"malformed.json"}]){
    const bad=run(opts);
    assert.equal(bad.status,2,bad.stdout);assert.equal(bad.verdict,"invalid");
    assert.equal(bad.reports,undefined);assert.equal(bad.summary,"");
    assert.doesNotMatch(bad.stdout,/::warning|private|\.json,|trace-a/);
  }
  const stale=run({...source,ECG_VALIDATION:"guard.json"});
  assert.equal(stale.status,2);
  assert.match(stale.stdout,/candidate header differs/);
  for(const opts of [{...source,ECG_INPUT:"wrong.csv"},{...source,ECG_CANDIDATE:"../file.h"},
    {...source,ECG_PROGRAM:"old program"},{...source,ECG_CTEST:"host.json"},
    {...good,ECG_CANDIDATE:"new.h"},{...source,ECG_REQUIRE:"unrecognized"}]){
    const r=run(opts);
    assert.equal(r.status,2);assert.equal(r.verdict,"invalid");assert.equal(r.reports,undefined);
    assert.equal(r.summary,"");
  }
});
