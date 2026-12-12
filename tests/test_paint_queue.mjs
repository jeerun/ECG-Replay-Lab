import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createReceiverClock} from "../web/receiver-clock-data.js";
import {projectPaintQueue,inspectPaintQueue,paintJobState,paintQueueCsv,verifyPaintTarget,PAINT_COSTS,PAINT_POLICIES} from "../web/paint-queue-data.js";

const file = p => new URL("../"+p,import.meta.url);
const evidence = name => JSON.parse(readFileSync(file("evidence/"+name+".json")));
const raw = evidence("display-clock"), audit = evidence("paint-queue-target");
const clock = await createReceiverClock(evidence("qnx-loadstep"),evidence("refresh-target"),raw);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const cli = (...args) => spawnSync(process.execPath,[fileURLToPath(file("tools/paint_queue.mjs")),...args],{encoding:"utf8"});

test("guest auditor source, stdout and all 1,024 timing decisions match the raw clock input", async () => {
  const verified = await verifyPaintTarget(clock,audit);
  const script = readFileSync(file("native/paint_queue.awk"),"utf8").replaceAll("\r\n","\n");
  assert.equal(verified.auditorSha256,hash(script));
  assert.deepEqual([verified.schedules,verified.jobs],[16,1024]);
  assert.equal(verified.stdoutSha256,hash(audit.stdout));
  assert.equal(verified.clockSha256,raw.stdout_sha256);
  for (const edit of [
    p => p.clock_sha256 = "a".repeat(64), p => p.auditor_sha256 = "b".repeat(64),
    p => p.stdout_sha256 = "0".repeat(64), p => p.pid++, p => p.extra = 1,
    p => {p.stdout = p.stdout.replace(/J 30 \d+ \d+/,"J 30 0 8000000");p.stdout_sha256 = hash(p.stdout);},
    p => p.stdout = p.stdout.replace("POLICY fifo 4","POLICY latest 4")
  ]) {
    const copy = structuredClone(audit); edit(copy);
    await assert.rejects(verifyPaintTarget(clock,copy));
  }
});

test("stalled FIFO preserves the closing sample after resumption while latest replaces the waiter and recovers one paint earlier", () => {
  const fifo = projectPaintQueue(clock,"stall",4,8,"fifo");
  const latest = projectPaintQueue(clock,"stall",4,8,"latest");
  assert.deepEqual(fifo.coverage.first,{sourceMs:484,shownMs:517.227947,lagMs:33.227947,slot:30});
  assert.deepEqual(latest.coverage,{status:"missed",sourceTimes:[484],visibleTimes:[],first:null});
  const f = inspectPaintQueue(fifo,520), l = inspectPaintQueue(latest,520);
  assert.deepEqual([f.job.slot, f.heldMs, f.ageMs, f.actual.open75, f.held.open75, f.held.open145],[30,484,36,false,true,false]);
  assert.deepEqual([l.job.slot,l.heldMs,l.ageMs,l.held.open75,l.held.open145],[31,500,20,false,false]);
  assert.deepEqual(f.recovery[75],{sinceMs:488,atMs:525.227947});assert.equal(l.recovery[75],null);
  assert.equal(inspectPaintQueue(fifo,525.227946).recovery[75].atMs,525.227947);
  assert.equal(inspectPaintQueue(fifo,525.227947).recovery[75],null);
  assert.equal(latest.jobs[30].replacedMs,501.228703);assert.equal(latest.jobs[30].bySlot,31);
  assert.deepEqual([fifo,latest].map(p=>p.summary),[
    {received:53,presented:52,replaced:0,peakPending:2},{received:53,presented:51,replaced:1,peakPending:1}
  ]);
  assert.equal(projectPaintQueue(clock,"stall",1,8,"latest").coverage.status,"no-source-gap");
});

test("at a coincident finish an existing waiter starts before newly received tags, including tied reads in non-tag order", () => {
  const origin = 10n ** 17n, arrivals = [[0,36],[2,37],[1,44],[4,84],[3,84],[5,84],[6,832]];
  const run = {id:"test",originNs:String(origin),receipts:arrivals.map(([slot,ms],i) =>
    ({index:i+1,slot,deadlineMs:slot*16+4,receiveNs:String(origin + BigInt(ms)*1_000_000n + 13n)}))};
  // Keep the last completion exactly at 840 to test the closed endpoint of the beat.
  run.receipts.at(-1).receiveNs=String(origin + 832_000_000n);
  const study = projectPaintQueue({...clock,runs:[run]},"test",4,8,"latest");
  const p = t => inspectPaintQueue(study,t);
  assert.equal(p(44.000012).held,null);assert.equal(p(44.000013).job.slot,0);
  assert.equal(p(44.000013).painting.slot,2);assert.deepEqual(p(44.000013).pending.map(j => j.slot),[1]);
  assert.equal(p(52.000013).held.timeMs,36);assert.equal(p(60.000013).held.timeMs,20);
  assert.equal(p(84.000013).painting.slot,4);assert.equal(p(84.000013).pending[0].slot,5);
  const dropped = study.jobs.find(j=>j.slot===3);
  assert.equal(dropped.bySlot,5);assert.equal(paintJobState(dropped,84.000012),"upcoming");
  assert.equal(paintJobState(dropped,84.000013),"replaced");
  assert.equal(p(839.999999).painting.slot,6);assert.equal(p(840).job.slot,6);
  assert.equal(study.summary.presented,6);
  assert.throws(()=>p(841));assert.throws(()=>p(-1));assert.throws(()=>p(NaN));
  for (const args of [["test",0,8,"latest"],["test",4,3,"fifo"],["test",4,4,"unstated"]]) {
    assert.throws(()=>projectPaintQueue({...clock,runs:[run]},...args));
  }
});

test("ledger spans the full raw run, clips in-beat presentation and accounts for every nonpreemptive paint or displaced job", () => {
  for (const run of clock.runs) for (const cost of PAINT_COSTS) for (const policy of PAINT_POLICIES) {
    const p = projectPaintQueue(clock,run.id,4,cost,policy);
    const {completed,jobs} = p;
    const csv = paintQueueCsv(p).trimEnd().split("\n");
    assert.equal(csv.length,65);assert.equal(jobs.length,64);
    assert.ok(completed.at(-1).finishMs > p.beatMs);
    assert.equal(completed.length+jobs.filter(j=>j.replacedMs!==null).length,64);
    for (const [i,j] of jobs.entries()) {
      assert.equal(j.slot,run.receipts[i].slot);
      const r = raw.runs.find(row=>row.pid===run.pid);
      const origin = BigInt(r.origin_ns), frame = r.frames[i];
      assert.equal(j.sourceMs,Number(BigInt(frame.deadline_ns)-origin)/1e6);
      assert.equal(j.receiveNs,Number(BigInt(frame.receive_ns)-origin));
      assert.ok(j.startNs===null || j.startNs>=j.receiveNs);
      if (j.startNs===null) {
        assert.equal(policy,"latest");assert.notEqual(j.replacedNs,null);assert.equal(j.finishNs,null);
        assert.equal(jobs.find(row=>row.slot===j.bySlot).receiveNs,j.replacedNs);
      } else {
        assert.equal(j.finishNs-j.startNs,cost*1e6);assert.equal(j.replacedNs,null);
      }
      const fields = csv[i+1].split(",");
      assert.equal(fields[12],String(Number(j.finishMs!==null && j.finishMs<=p.beatMs)));
      assert.equal(fields[13],j.sourceMs>840?"":String(Number(p.source.samples[j.sourceMs/4].open75)));
    }
    for (const [i,j] of completed.entries()) if (i) assert.ok(j.startNs>=completed[i-1].finishNs);
  }
});

test("offline CLI reproduces the UI ledger, archives and studies, optional host-only replay, and the three gate outcomes", () => {
  const observed = cli("--policy","fifo","--require-gap");
  assert.equal(observed.status,0,observed.stderr);
  assert.equal(JSON.parse(observed.stdout).guestAudit.jobs,1024);
  assert.equal(cli("--policy","latest","--require-gap").status,1);
  const none = cli("--beat","1","--require-gap");assert.equal(none.status,2);
  assert.equal(JSON.parse(none.stdout).coverage.status,"no-source-gap");
  const projection = projectPaintQueue(clock,"reference",8,16,"latest");
  const csv = cli("--run","reference","--beat","8","--cost","16","--policy","latest","--csv");
  assert.equal(csv.status,0,csv.stderr);assert.equal(csv.stdout,paintQueueCsv(projection));
  const dir = mkdtempSync(join(tmpdir(),"paint-queue-cli-"));
  try {
    const filename=join(dir,"study.json"), fixture = fileURLToPath(file("evidence/display-clock.json"));
    writeFileSync(filename,JSON.stringify({schema:"ecg-paint-queue-study/v1",clock:raw,audit}));
    const restored=cli("--study",filename,"--require-gap");
    assert.equal(restored.status,0,restored.stderr);assert.equal(restored.stdout,observed.stdout);
    const host=cli("--capture",fixture);assert.equal(host.status,0);assert.equal(JSON.parse(host.stdout).guestAudit,null);
    writeFileSync(filename,"null");
    for (const args of [["--proof",filename],["--study",filename],["--time","1e1"],["--beat","4.5"],
      ["--csv","--require-gap"],["--study",filename,"--capture",fixture],["--policy","bad"]]) {
      const result=cli(...args);assert.equal(result.status,2,args);assert.equal(result.stdout,"");
    }
  } finally {rmSync(dir,{recursive:true,force:true});}
});

test("the two-policy trace export matches the shared builder and rejects one-policy or cursor-only flags", async () => {
  const {paintQueueTrace} = await import("../web/paint-queue-trace.js");
  const guest = await verifyPaintTarget(clock,audit);
  const cases = [
    {args:["--trace"],options:{runId:"stall",beat:4,costMs:8,audit:guest}},
    {args:["--trace","--run","reference","--cost","4","--beat","7","--capture",fileURLToPath(file("evidence/display-clock.json"))],
      options:{runId:"reference",beat:7,costMs:4,audit:null}}
  ];
  for (const {args,options} of cases) {
    const result = cli(...args);
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stdout,JSON.stringify(paintQueueTrace(clock,options))+"\n");
  }
  for (const conflict of [["--policy","fifo"],["--time","520"],["--require-gap"],["--csv"]]) {
    const res = cli("--trace",...conflict);
    assert.equal(res.status,2);assert.equal(res.stdout,"");
  }
});
