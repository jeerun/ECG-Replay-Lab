import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createReceiverClock} from "../web/receiver-clock-data.js";
import {createFrameBudget,verifyFrameBudgetTarget} from "../web/frame-budget-data.js";
import {inspectReceiptRace,heldRaceFrame} from "../web/receipt-race-data.js";

const path = name => fileURLToPath(new URL("../"+name,import.meta.url));
const evidence = name => JSON.parse(readFileSync(path("evidence/"+name+".json")));
const capture = evidence("display-clock"), guest = evidence("frame-budget-target");
const clock = await createReceiverClock(evidence("qnx-loadstep"),evidence("refresh-target"),capture);
const sweep = createFrameBudget(clock), audit = await verifyFrameBudgetTarget(sweep,guest);
const base = {runId:"reference",beat:4,policy:"latest",costUs:19000};
const run = options => inspectReceiptRace(sweep,{...base,...options},audit);
const cli = (...args) => spawnSync(process.execPath,[path("tools/receipt_race.mjs"),...args],{encoding:"utf8"});

test("one read at the promotion boundary restores the tagged valve frame for exactly 19 ms", () => {
  const unchanged = JSON.stringify(clock.runs), r=run();
  assert.deepEqual(r.bounds,{minNs:500000000,maxNs:516818762});
  assert.equal(r.challenger.readNs,500629695);assert.equal(r.challenger.slot,31);
  assert.equal(r.atNs,500959089);assert.equal(r.deltaNs,329394);
  assert.deepEqual(r.minimumFlip,{readNs:r.atNs,deltaNs:r.deltaNs});
  assert.equal(r.baseline.status,"replaced");assert.equal(r.candidate.status,"presented");
  assert.deepEqual(r.probes.map(p=>[p.readNs,p.outcome.status]),[[500959088,"replaced"],[500959089,"presented"],[500959090,"presented"]]);
  assert.equal(r.flip,true);
  assert.deepEqual([r.witness.cursorNs,r.witness.load,r.witness.baseline.slot,r.witness.candidate.slot],
    [519959089,75,31,30]);
  assert.equal(heldRaceFrame(r.candidate.frames,519959088).slot,29);
  assert.equal(heldRaceFrame(r.candidate.frames,519959089).slot,30);
  assert.deepEqual(r.exposure[75],{durationNs:19000000,intervals:[{startNs:519959089,endNs:538959089}]});
  assert.deepEqual(r.exposure[145],{durationNs:0,intervals:[]});
  assert.equal(JSON.stringify(clock.runs),unchanged);
});

test("observed input reproduces its own schedule and invalid read times are rejected", () => {
  const observed = run({atNs:500629695});
  assert.deepEqual(observed.candidate,observed.baseline);
  assert.equal(observed.exposure[75].durationNs,0);
  assert.equal(observed.flip,false); assert.equal(observed.witness,null);
  for (const atNs of [499999999,516818763,500629695.5,"500959089"]) assert.throws(()=>run({atNs}),/integer read time/);
  assert.throws(()=>run({costUs:19251}));
  assert.throws(()=>inspectReceiptRace(sweep,base,{...audit,clockSha256:"wrong"}),/budget audit/);
  const noGap = run({beat:1});
  assert.equal(noGap.baseline.visible,null);assert.equal(noGap.flip,null);assert.equal(noGap.minimumFlip,null);
});

test("FIFO preserves waiting slots and a cut beyond the editable window does not imply a flip", () => {
  const fifo=run({policy:"fifo"});
  assert.equal(fifo.flip,false);assert.equal(fifo.minimumFlip,null);
  assert.equal(fifo.baseline.finishNs,fifo.candidate.finishNs);
  const late=run({runId:"stall",policy:"fifo",costUs:27000});
  assert.equal(late.baseline.status,"late");assert.equal(late.candidate.status,"late");
  assert.ok(late.promotionNs>late.bounds.maxNs);
  assert.equal(late.atNs,late.bounds.maxNs);assert.ok(late.probes.every(probe=>!probe.feasible));
});

function fixture(rows, options={}) {
  const origin = options.origin ?? 18000000000000000000n;
  const run = {id:"fixture",pid:8,originNs:String(origin),stall:options.stall ? {
    startNs:String(origin+BigInt(options.stall[0])),endNs:String(origin+BigInt(options.stall[1]))
  } : null,receipts:rows.map(([slot,ns],i)=>({slot,index:i+1,receiveNs:String(origin+BigInt(ns)),deadlineMs:4+16*slot}))};
  const runs = [run];
  if (options.nextStart) runs.push({...run,id:"second",originNs:String(origin+BigInt(options.nextStart)),receipts:[]});
  const work = createFrameBudget({...clock,runs});
  return inspectReceiptRace(work,{...base,runId:"fixture",costUs:250,atNs:options.atNs},audit);
}

test("the actual reordered successor can be the stall trigger and inbound equal ticks preserve sequence", () => {
  const ns=520000000;
  const r=fixture([[29,ns],[30,ns],[28,ns],[31,ns+50000000]],{stall:[ns+250000,ns+48250000]});
  assert.equal(r.challenger.slot,28);assert.deepEqual(r.bounds,{minNs:ns,maxNs:ns+250000});
  assert.equal(r.baseline.bySlot,28);assert.equal(r.promotionNs,ns+250000);
  assert.equal(r.candidate.startNs,r.promotionNs);
  assert.equal(r.probes[2].feasible,false);
  assert.throws(()=>fixture([[29,ns],[30,ns],[28,ns],[31,ns+50000000]],
    {stall:[ns+250000,ns+48250000],atNs:ns+250001}));
});

test("a final tag has no challenger; a final challenger respects sequential-run, uint64 and exact-arithmetic ceilings", () => {
  const terminal=fixture([[29,500000000],[30,500000001]]);
  assert.equal(terminal.challenger,null);assert.equal(terminal.candidate,null);assert.equal(terminal.exposure,null);
  assert.throws(()=>fixture([[30,500000000]],{atNs:500000000}),/last receiver/);
  const last=[[29,500000000],[30,500000100],[31,500000110]];
  assert.equal(fixture(last,{nextStart:500000120}).bounds.maxNs,500000119);
  assert.equal(fixture(last,{origin:(1n<<64n)-1n-500000150n}).bounds.maxNs,500000150);
  assert.equal(fixture(last,{origin:10n}).bounds.maxNs,Number.MAX_SAFE_INTEGER-64*40000000);
});

test("CLI, browser, independent QNX proof and CI gate agree for the archive and reopened studies", () => {
  const proof=path("evidence/receipt-race-target.json");
  const canonical=cli("--require-flip","--proof",proof);assert.equal(canonical.status,0,canonical.stderr);
  assert.equal(canonical.stdout,JSON.stringify(run())+"\n");
  const home=mkdtempSync(join(tmpdir(),"receipt-race-"));
  try{
    const study=join(home,"study.json");writeFileSync(study,JSON.stringify({schema:"ecg-frame-budget-study/v1",clock:capture,audit:guest}));
    const saved=cli("--study",study,"--at-ns","500959089","--proof",proof);
    assert.equal(saved.status,0,saved.stderr);assert.equal(saved.stdout,canonical.stdout);
    assert.equal(cli("--at-ns","500959088","--require-flip").status,1);
    assert.equal(cli("--policy","fifo","--require-flip").status,1);
    assert.equal(cli("--beat","1","--require-flip").status,2);
    for(const opts of [["--at-ns","500959088","--proof",proof],["--at-ns","0"],["--cost-us","nan"],["--at-ns","1e2"]]){
      const bad=cli(...opts);assert.equal(bad.status,2,bad.stderr);assert.equal(bad.stdout,"");
    }
  }finally{rmSync(home,{recursive:true,force:true});}
});
