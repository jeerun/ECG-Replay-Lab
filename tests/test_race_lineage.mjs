import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createReceiverClock} from "../web/receiver-clock-data.js";
import {createFrameBudget,verifyFrameBudgetTarget} from "../web/frame-budget-data.js";
import {inspectReceiptRace} from "../web/receipt-race-data.js";
import {verifyLineageProof} from "../web/race-lineage-proof.js";
import {createRaceLineage,lineageRecord} from "../web/race-lineage-data.js";

const path = name => fileURLToPath(new URL("../"+name,import.meta.url));
const evidence = name => JSON.parse(readFileSync(path("evidence/"+name+".json")));
const clock = await createReceiverClock(evidence("qnx-loadstep"),evidence("refresh-target"),evidence("display-clock"));
const sweep = createFrameBudget(clock), audit = await verifyFrameBudgetTarget(sweep,evidence("frame-budget-target"));
const selection = {runId:"reference",policy:"latest",beat:4,costUs:19000};
const report = inspectReceiptRace(sweep,selection,audit);
const lineage = createRaceLineage(clock,report);
const cli = (...args) => spawnSync(process.execPath,[path("tools/receipt_race.mjs"),...args],{encoding:"utf8"});

test("at the witness the two paints start together but different reads displace the opposite frames",()=>{
  const {original,adjusted,originNs} = lineage.at(519959089);
  const a = original.held, b = adjusted.held;
  assert.deepEqual([a.slot,a.sourceMs,a.readKind,a.readNs,a.waitNs],[31,500,"recorded",500629695,329394]);
  assert.deepEqual([b.slot,b.sourceMs,b.readKind,b.readNs,b.waitNs],[30,484,"recorded",484836877,16122212]);
  for (const frame of [a,b]) {
    assert.equal(BigInt(frame.recordedAbsoluteNs),BigInt(originNs)+BigInt(frame.recordedReadNs));
    assert.deepEqual([frame.startNs,frame.finishNs,frame.heldUntilNs,frame.state],[500959089,519959089,538959089,"held"]);
  }
  const oa = original.counterpart, ca = adjusted.counterpart;
  assert.deepEqual([oa.slot,oa.bySlot,oa.replacedNs,oa.waitNs,oa.state],[30,31,500629695,15792818,"replaced"]);
  assert.deepEqual([ca.slot,ca.bySlot,ca.replacedNs,ca.waitNs,ca.state],[31,32,516818762,15859673,"replaced"]);
  assert.deepEqual([ca.readKind,ca.readNs,ca.recordedReadNs,ca.finishNs],["retimed",500959089,500629695,null]);
});

test("a presentation takes effect on its exact tick and each screen is blank until its first paint",()=>{
  assert.equal(lineage.at(0).original.held,null);
  const first = report.baseline.frames[0];
  assert.deepEqual(lineage.at(first.finishNs-1).adjusted,{held:null,counterpart:null});
  assert.equal(lineage.at(first.finishNs).original.held.slot,first.slot);
  assert.equal(lineage.at(519959088).original.held.slot,29);
  assert.equal(lineage.at(519959088).adjusted.held.slot,29);
  assert.equal(lineage.at(538959088).adjusted.held.slot,30);
  assert.equal(lineage.at(538959089).adjusted.held.slot,32);
  assert.equal(lineage.at(538959089).original.counterpart,null);
  assert.equal(lineage.at(report.beatEndNs).adjusted.held.state,"held");
});

test("FIFO distinguishes a late incoming read, service in progress and a formerly displayed frame",()=>{
  const fifo = inspectReceiptRace(sweep,{...selection,policy:"fifo",costUs:250,atNs:516818762},audit);
  const view = createRaceLineage(clock,fifo);
  const first = view.at(500879695);
  assert.equal(first.adjusted.counterpart.state,"upcoming");
  assert.equal(first.original.counterpart.state,"superseded");
  assert.equal(first.original.counterpart.heldUntilNs,500879695);
  const arrived = view.at(fifo.atNs);
  assert.equal(arrived.adjusted.counterpart.slot,31);
  assert.equal(arrived.adjusted.counterpart.state,"painting");
  assert.equal(arrived.adjusted.counterpart.replacedNs,null);
  const painted = view.at(fifo.atNs+250000);
  assert.equal(painted.adjusted.held.slot,31);
  assert.equal(painted.adjusted.held.readKind,"retimed");
  assert.equal(painted.adjusted.held.waitNs,0);
});

test("lineage rejects an incoherent displayed timeline and out-of-beat or fractional cursors",()=>{
  const bad = structuredClone(report);
  bad.candidate.frames[0].finishNs++;
  assert.throws(()=>createRaceLineage(clock,bad),/displayed frames/);
  assert.throws(()=>createRaceLineage(clock,{...report,clockSha256:"bad"}),/receiver clock/);
  for(const t of [-1,report.beatEndNs+1,0.5,"500959089"]) assert.throws(()=>lineage.at(t),/integer nanoseconds/);
});

test("CLI uses the witness by default and resolves the native lines for both formerly missing frames",()=>{
  const result = cli("--lineage","--proof",path("evidence/receipt-race-target.json"));
  assert.equal(result.status,0,result.stderr);
  const data = JSON.parse(result.stdout), raw = evidence("receipt-race-target");
  assert.equal(data.cursorNs,report.witness.cursorNs);
  assert.equal(data.nativeProofSha256,raw.stdout_sha256);
  for (const lane of [data.original,data.adjusted]) {
    assert.equal(lane.native.held.slot,lane.held.slot);
    assert.equal(lane.native.counterpart.bySlot,lane.counterpart.bySlot);
    for (const row of [lane.native.held,lane.native.counterpart])
      assert.equal(row.text,raw.stdout.split("\n")[row.lineNumber-1]);
  }
  assert.notEqual(data.original.native.inputSha256,data.adjusted.native.inputSha256);
  assert.equal(JSON.parse(cli("--lineage","--cursor-ns","0").stdout).original.held,null);
  for(const args of [["--cursor-ns","2"],["--lineage","--pressure-csv"],["--lineage","--cursor-ns","840000001"]]) {
    const invalid = cli(...args);
    assert.equal(invalid.status,2);
    assert.equal(invalid.stdout,"");
  }
});

test("a burst on a 64-bit guest clock preserves receipt order through the final hold",()=>{
  const origin = 18000000000000000000n, readNs = 550000000;
  const run = {id:"burst",pid:5,originNs:String(origin),stall:null,
    receipts:[29,30,31].map((slot,index)=>({index:index+1,slot,deadlineMs:4+16*slot,receiveNs:String(origin+BigInt(readNs))}))};
  function build(receipts) {
    const source = {...clock,runs:[{...run,receipts}]};
    const work = createFrameBudget(source);
    const race = inspectReceiptRace(work,{runId:"burst",beat:4,policy:"fifo",costUs:250},audit);
    return {source,race};
  }
  const {source,race} = build(run.receipts);
  const view = createRaceLineage(source,race);
  const hold = view.at(readNs+750000);
  assert.equal(hold.original.held.slot,31);
  assert.equal(hold.original.held.heldUntilNs,null);
  assert.equal(hold.original.held.waitNs,500000);
  assert.equal(hold.original.held.recordedAbsoluteNs,String(origin+BigInt(readNs)));
  const before = view.at(readNs+750000-1);
  assert.equal(before.original.held.slot,30);
  const last = build(run.receipts.slice(0,2));
  assert.equal(last.race.candidate,null);
  assert.throws(()=>createRaceLineage(last.source,last.race),/candidate/);
});

test("shared JSON export attaches only exact guest trials and rejects stale or inconsistent frames",async()=>{
  const proof = await verifyLineageProof(clock,evidence("receipt-race-target"),report);
  const cursorNs = 519959089, view = lineage.at(cursorNs);
  const verified = lineageRecord(view,report,proof);
  assert.deepEqual(JSON.parse(cli("--lineage","--proof",path("evidence/receipt-race-target.json")).stdout),verified);
  assert.equal(view.original.native,undefined);
  assert.equal(view.adjusted.native,undefined);
  assert.equal(lineageRecord(view,report).nativeProofSha256,undefined);
  assert.throws(()=>lineageRecord(view,{...report,atNs:report.atNs+1},proof),/another race/);
  const fifo = inspectReceiptRace(sweep,{...selection,policy:"fifo"},audit);
  assert.throws(()=>lineageRecord(createRaceLineage(clock,fifo).at(cursorNs),fifo,proof),/another clock or renderer/);
  const tampered = structuredClone(view);
  tampered.original.counterpart.bySlot = 32;
  assert.throws(()=>lineageRecord(tampered,report,proof),/differ from the display/);
  for(const offset of [-1,2]) {
    const alternate = inspectReceiptRace(sweep,{...selection,atNs:report.atNs+offset},audit);
    const alternateView = createRaceLineage(clock,alternate).at(cursorNs);
    const record = lineageRecord(alternateView,alternate,proof);
    assert.ok(record.original.native);
    assert.equal(Boolean(record.adjusted.native),offset===-1);
    const output = cli("--lineage","--at-ns",String(alternate.atNs),"--cursor-ns",String(cursorNs),
      "--proof",path("evidence/receipt-race-target.json"));
    if(offset === -1) {
      assert.equal(output.status,0,output.stderr);
      assert.deepEqual(JSON.parse(output.stdout),record);
    } else {
      assert.equal(output.status,2);
      assert.equal(output.stdout,"");
      assert.match(output.stderr,/cover both selected trial inputs/);
    }
  }
});
