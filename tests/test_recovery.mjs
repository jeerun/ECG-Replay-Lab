import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile,mkdtemp,rm} from "node:fs/promises";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {resolve,join} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {sources} from "../web/organ-data.js";
import {verifyRecovery,hostRows,recoveryFile,recoveryTrace,recoverySummary,recoveryJUnit,sourceHashes,scenarios} from "../web/organ-recovery-data.js";

const root=fileURLToPath(new URL("..",import.meta.url));
const read=async file=>(await readFile(resolve(root,file),"utf8")).replace(/\r\n/g,"\n");
const hash=s=>createHash("sha256").update(s).digest("hex");
const heart=JSON.parse(await read("evidence/"+sources.pulse.file)).heart;
const raw=await read("evidence/"+recoveryFile);
const study=await verifyRecovery(raw,heart,true,hash);
const stats=recoverySummary(study);
const local=(edit,count=1)=>{
  const file=JSON.parse(raw);
  file.runs=file.runs.slice(0,count);
  const run=file.runs[0];
  run.stdout=edit(run.stdout);
  run.stdout_sha256=hash(run.stdout);
  return JSON.stringify(file,null,2)+"\n";
};

test("all QNX probe sources and capture records match the checked revision",async()=>{
  for(const [name,digest] of Object.entries(sourceHashes))assert.equal(hash(await read("native/"+name)),digest);
  assert.equal(study.runs.length,30);
  const pids=new Set();
  for(const run of study.runs){
    pids.add(run.caller);
    for(const key of scenarios)for(const call of run.cases[key])pids.add(call.worker);
  }
  assert.equal(pids.size,150);
  assert.equal(stats.requests,240);
  assert.equal(stats.errors,60);
  assert.equal(stats.retries,60);
  assert.equal(stats.held,60);
  assert.equal(stats.unavailable,60);
});

test("an exited worker is replaced, an expired reply is rejected, the same sample is retried",()=>{
  for(const run of study.runs){
    const {exit,timeout,clean}=run.cases;
    assert.equal(clean.length,2);
    assert.equal(clean[0].value,130.506193);
    assert.equal(clean[1].value,130.511639);
    assert.equal(exit[1].result,"ESRCH");
    assert.equal(exit[1].reply,"EXIT");
    assert.notEqual(exit[1].worker,exit[2].worker);
    assert.equal(timeout[1].result,"ETIMEDOUT");
    assert.equal(timeout[1].reply,"LATE_ESRCH");
    assert.ok(timeout[1].action>timeout[1].returned);
    assert.ok(timeout[1].returned-timeout[1].sent>=40000000n);
    assert.equal(timeout[1].worker,timeout[2].worker);
    for(const calls of [exit,timeout]){
      assert.equal(calls[1].value,null);
      assert.equal(calls[2].value,clean[1].value);
      const hold=hostRows(calls,"hold"),guard=hostRows(calls,"guard");
      assert.equal(hold[1].shown.time,400);
      assert.equal(hold[1].call.time,404);
      assert.ok(hold[1].stale && hold[1].sameText);
      assert.equal(guard[1].shown,null);
      assert.equal(guard[2].shown,calls[2]);
      assert.equal(guard[2].stale,false);
    }
  }
  assert.throws(()=>hostRows([],"invalid"));
  assert.equal(stats.timings.exit.median,.016093);
  assert.equal(stats.timings.timeout.p95,stats.timings.timeout.times.slice().sort((a,b)=>a-b)[28]);
});

test("every trace preserves integer guest start and duration differences on separate tracks",()=>{
  study.runs.forEach((run,i)=>{
    const trace=JSON.parse(recoveryTrace(study,i+1));
    const events=trace.traceEvents;
    assert.equal(events.filter(e=>e.ph==="M").length,5);
    assert.equal(events.filter(e=>e.ph==="i").length,10);
    assert.equal(events.filter(e=>e.ph==="X").length,16);
    assert.equal(trace.otherData.stdout_sha256,run.record.stdout_sha256);
    const send=events.filter(e=>e.ph==="X" && e.pid===run.caller);
    const calls=scenarios.flatMap(name=>run.cases[name]);
    for(const [k,c] of calls.entries()){
      const event=send[k];
      assert.equal(Math.round(event.dur*1e3),Number(c.returned-c.sent));
      assert.equal(Math.round(event.ts*1e3),Number(c.sent-calls[0].sent));
      assert.equal(event.args.result,c.result);
      assert.equal(event.args.pressure_mmhg,c.value??"no reply");
    }
  });
  assert.throws(()=>recoveryTrace(study,0));
  assert.throws(()=>recoveryTrace(study,31));
});

test("missing rows, snapshots across roles and rehashed but inconsistent clocks fail",async()=>{
  const exit=study.runs[0].cases.exit;
  const timeout=study.runs[0].cases.timeout[1];
  const edits=[
    ["RECOVERY1","RECOVERY0"],["QNX 8.0.0","Linux"],["40000000\n","40000001\n"],
    ["130.506193","130.511639"],["REPLY OK","REPLY ESRCH"],["EXIT ESRCH -","EXIT ESRCH 130.506193"],
    ["LATE_ESRCH","REPLY"],["ETIMEDOUT","ESRCH"],["42\nIPC exit 3","0\nIPC exit 3"],
    ["IPC clean 2 404","IPC clean 2 400"],["IPC timeout 3","IPC timeout 2"],
    [String(exit[2].worker),String(exit[0].worker)],
    [String(timeout.action),String(timeout.received)],
    [String(timeout.returned),String(timeout.sent+1000000n)],
    [String(timeout.received),String(timeout.sent-10n)],
    [String(exit[1].action),String(exit[1].returned+200n)]
  ];
  for(const [a,b] of edits){
    const altered=local(s=>{assert.ok(s.includes(a));return s.replace(a,b);});
    await assert.rejects(verifyRecovery(altered,heart,false,hash));
  }
  await assert.rejects(verifyRecovery(local(s=>s.replace(/IPC timeout 2.+\n/,"")),heart,false,hash));
  await assert.rejects(verifyRecovery(local(s=>s,2).replace(/"stdout_sha256": "./,'"stdout_sha256": "x'),heart,false,hash));
});

test("local captures remain distinct from pinned recordings and handle large guest clocks",async()=>{
  const fresh=local(s=>s.replace(/\b\d{12,18}\b/g,v=>String(BigInt(v)+9007199254740992n)));
  const imported=await verifyRecovery(fresh,heart,false,hash);
  assert.equal(imported.bundled,false);
  assert.equal(imported.runs.length,1);
  assert.equal(recoverySummary(imported).timings.exit.median,stats.timings.exit.times[0]);
  await assert.rejects(verifyRecovery(fresh,heart,true,hash));
  await assert.rejects(verifyRecovery(raw.replace('"runs":','"verdict":true,"runs":'),heart,false,hash));
  await assert.rejects(verifyRecovery(local(s=>s).replace(study.elf,hash("other")),heart,false,hash));
  await assert.rejects(verifyRecovery(local(s=>s).replace(sourceHashes["loadstep.h"],hash("other")),heart,false,hash));
  assert.equal((await verifyRecovery(raw.replace(/\n/g,"\r\n"),heart,true,hash)).text,raw);
});

test("CLI exports the same trace, distinguishes a policy failure and refuses overwrite",async()=>{
  const work=await mkdtemp(join(tmpdir(),"ecg-recovery-"));
  const invoke=(...args)=>spawnSync(process.execPath,["tools/check_recovery.mjs",...args],{cwd:root,encoding:"utf8"});
  try{
    for(const policy of ["hold","guard"]){
      const file=join(work,policy+".xml"),trace=join(work,policy+".trace.json");
      const result=invoke("--policy",policy,"--junit",file,"--trace",trace,"--run","30");
      assert.equal(result.status,Number(policy==="hold"),result.stderr);
      const report=recoveryJUnit(study,policy);
      assert.equal(report.tests,240);
      assert.equal(report.failures,policy==="hold"?60:0);
      assert.equal(await readFile(file,"utf8"),report.xml);
      assert.equal(await readFile(trace,"utf8"),recoveryTrace(study,30));
      assert.equal(invoke("--junit",file).status,2);
    }
    const invalid=join(work,"invalid.xml");
    for(const args of [["--run","0"],["--run","31","--trace",invalid],["--policy","maybe"],
        ["--verify","native/loadstep.h"],["--policy","guard","--policy","hold"],["--trace",invalid,"--junit",invalid]])
      assert.equal(invoke(...args).status,2);
    await assert.rejects(readFile(invalid));
  }finally{await rm(work,{recursive:true,force:true});}
});

test("offline reports bind the selected run, case, host policy and exports",async()=>{
  const {packageExperiment,unpackExperiment}=await import("../web/organ-experiment.js");
  const template='<html data-offline-start=""><script id="experiment" type="application/octet-stream" data-digest=""></script>';
  const data={pulse:{heart}};
  const view={test:"recovery",stage:2,scenario:"timeout",policy:"hold",run:3};
  const document=await packageExperiment(template,study,view,hash);
  const [,digest,encoded]=/data-digest="(.*?)">(.*?)<\/script>/.exec(document);
  const loaded=await unpackExperiment(data,encoded,digest,hash);
  assert.deepEqual(loaded.view,view);
  assert.equal(loaded.study.text,study.text);
  const changed=JSON.parse(atob(encoded));
  changed.view.policy="guard";
  const altered=btoa(JSON.stringify(changed));
  await assert.rejects(unpackExperiment(data,encoded,"a".repeat(64),hash));
  await assert.rejects(unpackExperiment(data,altered,hash(altered),hash));
  await assert.rejects(packageExperiment(document,study,view,hash));
  await assert.rejects(packageExperiment(template,study,{...view,scenario:"clean",stage:3},hash));
  await assert.rejects(packageExperiment(template,study,{...view,run:0},hash));
});
