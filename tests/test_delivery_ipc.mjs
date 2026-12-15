import assert from "node:assert/strict";
import {test} from "node:test";
import {spawnSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {digest} from "../tools/watchdog_io.mjs";
import {loadProof} from "../tools/validation_files.mjs";
import {archive} from "../web/organ-order-kit.js";
import {reviewFile,readReviewExamples} from "../web/delivery-review.js";
import {fixFile,readFixExamples,fixExample} from "../web/delivery-validation-example.js";
import {ipcFile,ipcHash,probeHash,readExampleIPC,readReceiverIPC,matchIPC,ipcEvidence,exampleTraces,ipcHeader,
  ipcSummary,ipcDetail,ipcHTML,ipcPerfetto,ipcFiles} from "../web/delivery-ipc.js";

const root=fileURLToPath(new URL("../",import.meta.url));
const text=name=>readFileSync(join(root,name),"utf8").replaceAll("\r\n","\n");
const read=name=>text("evidence/"+name);
const proof=await loadProof();
const cases=await readReviewExamples(read(reviewFile),digest);
const records=await readFixExamples(read(fixFile),digest);
const raw=read(ipcFile),all=await readExampleIPC(raw,records,proof,digest);
const trial=await fixExample(records,"trial",cases,proof,digest);
const guard=await fixExample(records,"guard",cases,proof,digest);
const main=await exampleTraces(all,trial,proof,digest);
const corrected=await exampleTraces(all,guard,proof,digest);

test("81,028 QNX request echoes and displays agree with their direct test at both lengths",()=>{
  assert.equal(digest(raw),ipcHash);
  assert.equal(text("native/receiver_ipc.c"),all.probe);
  assert.equal(digest(all.probe),probeHash);
  const pids=new Set();
  let n=0;
  for(const [runs,result,count] of [[main,trial,20000],[corrected,guard,20000],[all.trial,trial,257],[all.guard,guard,257]]){
    for(const trace of runs){
      matchIPC(trace,result);
      const rows=trace.run.rows,t=trace.times;
      pids.add(trace.client);pids.add(trace.receiver);
      assert.equal(rows.length,count);n+=count;
      assert.equal(rows[255].seq,256);assert.equal(rows[255].shown,result===trial?255:256);
      assert.equal(trace.run.mismatches.length,result===guard?0:count===257?1:78);
      assert.equal(trace.record.sources["arrivals.h"],digest(ipcHeader(rows,100000)));
      for(const [i,sample] of t.entries()){
        const {send,receive,reply,returned,elapsed}=sample;
        assert.ok(send<returned&&send<=receive&&receive<=reply&&reply<=returned);
        assert.ok(!i||send>=t[i-1].returned);
        assert.equal(elapsed,returned-send);
      }
    }
  }
  assert.equal(n,81028);assert.equal(pids.size,16);
  assert.equal(ipcSummary(main[0]).first.csv_line,257);
  assert.equal(ipcSummary(main[0]).first.elapsed_ns,1451);
  assert.equal(ipcSummary(main[1]).first.elapsed_ns,1453);
  assert.equal(ipcSummary(corrected[0]).first,null);
  assert.equal(ipcSummary(corrected[0]).pass,true);
  assert.equal(ipcSummary(all.guard[0]).pass,true);
  assert.ok(all.guard[0].times[255].elapsed>all.trial[0].times[255].elapsed);
});

test("a paired replay covers both logs, with prefix inspection separate from a build check",()=>{
  const report=ipcEvidence(main,trial);
  assert.equal(report.packets,20000);
  assert.equal(report.complete,true);
  assert.equal(report.display_sha256,trial.example.data.full.candidate.receipt.qnx.csv_sha256);
  assert.deepEqual(report.logs,main.map(t=>({log_sha256:t.record.log_sha256,round_trip_ns:ipcSummary(t).round_trip_ns})));
  assert.equal(ipcEvidence(corrected,guard).logs.length,2);
  assert.equal(ipcEvidence([main[0]],trial).logs.length,1);
  assert.equal(ipcEvidence(all.trial,trial,{allowPrefix:true}).complete,false);
  for(const runs of [[],[...main,main[0]]])assert.throws(()=>ipcEvidence(runs,trial),/one QNX/);
  assert.throws(()=>ipcEvidence(all.guard,guard),/prefix/);
  assert.throws(()=>ipcEvidence([main[0],main[0]],trial),/identical/);
  assert.throws(()=>ipcEvidence([main[0],corrected[1]],trial),/candidate/);
  assert.throws(()=>ipcEvidence([main[0],all.trial[0]],trial,{allowPrefix:true}),/same arrivals/);
  const replaced={...main[1],record:{...main[1].record,program_sha256:"c".repeat(64)}};
  assert.throws(()=>ipcEvidence([main[0],replaced],trial),/different programs/);
});

test("the source kit, user-space spans and the selected message belong to one recording",async()=>{
  const t=main[0];
  const expected=ipcFiles(t,{...trial.example,probe:all.probe,focus:255});
  for(const [name,hash] of Object.entries(t.record.sources))assert.equal(digest(expected[name]),hash);
  const copy=await readReceiverIPC(expected["trace.json"],proof,digest);
  assert.deepEqual(ipcSummary(copy),ipcSummary(t));
  const events=JSON.parse(expected["trace.perfetto.json"]).traceEvents;
  assert.equal(events.length,40002);
  const client=events[512],server=events[513];
  assert.equal(client.pid,t.client);assert.equal(server.pid,t.receiver);
  assert.equal(client.args.sequence,256);assert.equal(server.args.displayed,255);
  assert.equal(client.dur,1.451);assert.equal(server.dur,.151);
  assert.equal(client.args.age_us,3000);assert.equal(client.args.match,false);
  assert.equal(expected["display.csv"],trial.example.data.full.candidate.qnx);
  assert.match(ipcDetail(t,255),/receiver got #256 and returned #255/);
  assert.match(ipcHTML(t),/default-src 'none'/);
  assert.doesNotMatch(ipcHTML(t),/<script|https?:|sequence,sent_us/);
  assert.match(ipcHTML(corrected[1],255),/PASS/);
  assert.match(ipcHTML(corrected[1],255),/Expected #256/);
});

test("a renamed trace, reordered timestamp, mixed candidate or changed display is caught",async()=>{
  await assert.rejects(readExampleIPC(raw.replace("channel","hidden"),records,proof,digest));
  const t=all.trial[0];
  assert.throws(()=>matchIPC(t,guard),/candidate/);
  assert.throws(()=>matchIPC(t,{...trial,platform:false}),/candidate/);
  assert.throws(()=>matchIPC({...t,csv:t.csv+" "},trial),/display differ/);
  const base=t.record;
  for(const change of [
    r=>r.log=r.log.replace("x86pc","x86_64"),
    r=>r.log=r.log.replace(" 5914648 "," 5918745 "),
    r=>r.log=r.log.replace("256 256 256000","256 255 256000"),
    r=>r.log=r.log.replace("702157 702900","702157 702000"),
    r=>r.log=r.log.replace("256 256 256000","255 256 256000"),
    r=>r.log=r.log.trimEnd(),
    r=>r.sources["receiver_ipc.c"]="0".repeat(64),
    r=>r.program_sha256="1".repeat(64),
    r=>r.unchecked="path"
  ]){
    const edit=structuredClone(base);change(edit);
    assert.notDeepEqual(edit,base);
    edit.log_sha256=digest(edit.log);
    await assert.rejects(readReceiverIPC(JSON.stringify(edit),proof,digest));
  }
  const altered=structuredClone(base);
  altered.log=altered.log.replace("259000 255 ","259000 256 ");
  altered.log_sha256=digest(altered.log);
  const modified=await readReceiverIPC(JSON.stringify(altered),proof,digest);
  assert.throws(()=>matchIPC(modified,trial),/display differ/);
  const malformed=structuredClone(all.packed);
  malformed[0].trial.intervals+="AAAA";
  await assert.rejects(exampleTraces({...all,packed:malformed},trial,proof,digest));
});

test("the CLI exports the same logs and kit, returns 1 on mismatch and 2 on invalid evidence",t=>{
  mkdirSync(join(root,"build"),{recursive:true});
  const cwd=mkdtempSync(join(root,"build/ipc-"));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const cmd=(...args)=>spawnSync(process.execPath,[join(root,"tools/check_receiver_ipc.mjs"),...args],
    {cwd,timeout:45000,encoding:"utf8",windowsHide:true});
  const run=cmd("--example","trial","--short","--zip","kit.zip","--html","trial.html");
  assert.equal(run.status,1,run.stderr);
  assert.match(run.stdout,/Received 256, expected 256, returned 255/);
  const kit=ipcFiles(all.trial[0],{...trial.example,probe:all.probe,focus:255});
  assert.deepEqual(readFileSync(join(cwd,"kit.zip")),Buffer.from(archive(kit)));
  assert.equal(readFileSync(join(cwd,"trial.html"),"utf8"),kit["trace.html"]);
  writeFileSync(join(cwd,"trace.json"),kit["trace.json"]);
  writeFileSync(join(cwd,"validation.json"),JSON.stringify(trial.example.data));
  assert.equal(cmd("--input","trace.json","--validation","validation.json").status,1);
  const fixed=cmd("--example","guard","--repeat","--csv","display.csv","--capture","repeat.json");
  assert.equal(fixed.status,0,fixed.stderr);
  assert.equal(readFileSync(join(cwd,"repeat.json"),"utf8"),JSON.stringify(corrected[1].record)+"\n");
  const capture=cmd("--example","trial","--capture","trial.json");
  assert.equal(capture.status,1,capture.stderr);
  assert.equal(cmd("--example","trial","--repeat","--capture","second.json").status,1);
  const fix=(...options)=>spawnSync(process.execPath,[join(root,"tools/check_fix.mjs"),"--input","validation.json",...options],
    {cwd,timeout:45000,encoding:"utf8",windowsHide:true});
  const paired=fix("--trace","trial.json","--repeat-trace","second.json","--report","checked.json");
  assert.equal(paired.status,1,paired.stderr);
  assert.match(paired.stdout,/2 × 20000 replies/);
  assert.deepEqual(JSON.parse(readFileSync(join(cwd,"checked.json"))).qnx_trace,ipcEvidence(main,trial));
  for(const options of [["--trace","trace.json"],["--repeat-trace","second.json"],
    ["--trace","trial.json","--repeat-trace","repeat.json"],["--trace","trial.json","--repeat-trace","trial.json"]]){
    const result=fix(...options,"--report","bad.json");
    assert.equal(result.status,2,result.stderr);
    assert.ok(!existsSync(join(cwd,"bad.json")));
  }
  assert.equal(readFileSync(join(cwd,"display.csv"),"utf8"),corrected[1].csv);
  const wrong=cmd("--example","guard","--validation","validation.json","--report","wrong.json");
  assert.equal(wrong.status,2);assert.equal(existsSync(join(cwd,"wrong.json")),false);
  for(const args of [[],["--example","other"],["--input","trace.json","--short"],["--input","trace.json","--capture","unsafe.json"],
    ["--input","trace.json","--repeat"],["--input","trace.json","--html","trial.html"],
    ["--input","trace.json","--zip","unsafe.zip"]])assert.equal(cmd(...args).status,2);
});
