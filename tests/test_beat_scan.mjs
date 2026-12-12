import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createReceiverClock} from "../web/receiver-clock-data.js";
import {createFrameBudget,verifyFrameBudgetTarget} from "../web/frame-budget-data.js";
import {inspectReceiptRace} from "../web/receipt-race-data.js";
import {verifyLineageProof} from "../web/race-lineage-proof.js";
import {scanBeats,beatScanJUnit} from "../web/beat-scan-data.js";

const path = name => fileURLToPath(new URL("../"+name,import.meta.url));
const evidence = name => JSON.parse(readFileSync(path("evidence/"+name+".json")));
const clock = await createReceiverClock(evidence("qnx-loadstep"),evidence("refresh-target"),evidence("display-clock"));
const sweep = createFrameBudget(clock), audit = await verifyFrameBudgetTarget(sweep,evidence("frame-budget-target"));
const selection = {runId:"reference",policy:"latest",costUs:19000,beat:4};
const report = inspectReceiptRace(sweep,selection,audit);
const proof = await verifyLineageProof(clock,evidence("receipt-race-target"),report);
const cli = (...args) => spawnSync(process.execPath,[path("tools/receipt_race.mjs"),...args],{encoding:"utf8"});

test("five of the 26 cells disagree on the same signed interval",()=>{
  const scan=scanBeats(clock,report,proof);
  assert.equal(scan.beatCount,13);
  assert.deepEqual([scan.cellCount,scan.affectedCells,scan.firstComparedNs,scan.comparedNs],[26,5,25959089,814040911]);
  const affected=scan.cells.filter(c=>c.totalNs>0);
  assert.deepEqual(affected.map(c=>[c.beat,c.load]),[[4,75],[5,75],[6,75],[7,75],[8,75]]);
  assert.equal(scan.peakNs,19000000);
  assert.equal(scan.longestNs,19000000);
  for (const cell of affected) {
    assert.equal(cell.totalNs,19000000);
    assert.equal(cell.longestNs,19000000);
    assert.deepEqual(cell.intervals,[{startNs:519959089,endNs:538959089,originalOpen:false,adjustedOpen:true}]);
    assert.deepEqual(cell.witness,{cursorNs:519959089,originalSlot:31,adjustedSlot:30,originalOpen:false,adjustedOpen:true});
  }
  assert.deepEqual(scan.first,{beat:4,load:75,...affected[0].witness});
  assert.deepEqual(scan.first,scan.peak);
  assert.deepEqual(scanBeats(clock,inspectReceiptRace(sweep,{...selection,beat:1},audit),proof),scan);
});

test("each cell agrees with its single-beat exposure for multiple clock and renderer choices",()=>{
  for (const options of [selection,{...selection,runId:"stall"},{...selection,policy:"fifo",costUs:250,atNs:516818762}]) {
    const race=inspectReceiptRace(sweep,options,audit);
    const scan=scanBeats(clock,race);
    for (const beat of clock.beats) {
      const expected=inspectReceiptRace(sweep,{...options,beat:beat.beat},audit);
      for (const load of [75,145]) {
        const cell=scan.cells.find(c => c.beat === beat.beat && c.load === load);
        assert.equal(cell.totalNs,expected.exposure[load].durationNs);
        assert.equal(cell.intervals.reduce((ns,span)=>ns+span.endNs-span.startNs,0),cell.totalNs);
        assert.equal(cell.witness?.cursorNs ?? null,expected.exposure[load].intervals[0]?.startNs ?? null);
      }
    }
  }
});

test("simultaneous completions can reverse the sign of an ongoing disagreement",()=>{
  // Isolate queue boundaries by making the native sample at 500 ms closed and
  // its two neighbours open. Both painters advance on the same tick at 517068762.
  const mixed={...clock,beats:clock.beats.map(b=>({...b,samples:b.samples.map(s=>({...s,open75:s.timeMs!==500}))}))};
  const race=inspectReceiptRace(sweep,{...selection,policy:"fifo",costUs:250,atNs:516818762},audit);
  const cell=scanBeats(mixed,race).cells[0];
  assert.deepEqual(cell.intervals,[
    {startNs:500879695,endNs:517068762,originalOpen:false,adjustedOpen:true},
    {startNs:517068762,endNs:517318762,originalOpen:true,adjustedOpen:false}]);
  assert.deepEqual([cell.totalNs,cell.longestNs],[16439067,16189067]);
});

test("an empty common display window is unscorable and stale evidence is rejected",()=>{
  const late={...clock,runs:clock.runs.map(run=>({...run,
    receipts:run.receipts.map(r=>({...r,receiveNs:String(BigInt(r.receiveNs)+1000000000n)}))}))};
  const empty=inspectReceiptRace(createFrameBudget(late),selection,audit);
  assert.throws(()=>scanBeats(late,empty),/positive interval/);
  assert.throws(()=>scanBeats(clock,{...report,candidate:null}),/candidate/);
  assert.throws(()=>scanBeats({...clock,beats:clock.beats.slice(1)},report),/13-beat/);
  assert.throws(()=>scanBeats(clock,{...report,cardiacSha256:["a","b"]}),/recordings/);
  const fifo=inspectReceiptRace(sweep,{...selection,policy:"fifo"},audit);
  assert.throws(()=>scanBeats(clock,fifo,proof),/another clock or renderer/);
  const tampered=structuredClone(report);
  tampered.candidate.frames[1].sourceMs+=4;
  assert.throws(()=>scanBeats(clock,tampered),/displayed frames/);
  assert.throws(()=>scanBeats(clock,inspectReceiptRace(sweep,{...selection,atNs:report.atNs+2},audit),proof),/both selected/);
});

test("JSON and JUnit from the CLI match the browser at inclusive and failing budgets",()=>{
  const scan=scanBeats(clock,report,proof), args=["--beat-scan","--proof",path("evidence/receipt-race-target.json")];
  for (const [budget,code] of [[19000000,0],[18999999,1]]) {
    const options=[...args,"--max-disagreement-ns",String(budget)];
    const json=cli(...options),xml=cli(...options,"--junit");
    assert.equal(json.status,code,json.stderr);
    assert.equal(xml.status,code,xml.stderr);
    assert.equal(json.stdout,JSON.stringify(scan)+"\n");
    assert.equal(xml.stdout,beatScanJUnit(scan,budget));
    assert.equal((xml.stdout.match(/<testcase /g)??[]).length,26);
    assert.equal((xml.stdout.match(/<failure /g)??[]).length,code?5:0);
    assert.ok(xml.stdout.includes(scan.native.stdoutSha256));
    if(code) assert.match(xml.stdout,/\[519959089, 538959089\) ns.*tag #31 \(closed\).*tag #30 \(open\)/);
  }
  assert.match(beatScanJUnit({...scan,runId:'x&"<z>'},0),/value="x&amp;&quot;&lt;z&gt;"/);
  const early=cli(...args,"--at-ns","500959088","--max-disagreement-ns","0");
  assert.equal(early.status,0,early.stderr);
  const same=JSON.parse(early.stdout);
  assert.deepEqual([same.first,same.peak,same.peakNs,same.affectedCells],[null,null,0,0]);
  assert.ok(same.native.adjusted.inputSha256);
  assert.equal(cli("--beat-scan","--max-disagreement-ns","0").status,1);
  assert.equal(JSON.parse(cli("--beat-scan").stdout).native,undefined);
});

test("invalid gate settings, excluded modes and uncovered trials fail before emitting a report",()=>{
  for (const args of [["--max-disagreement-ns","0"],["--beat-scan","--max-disagreement-ns","-1"],
    ["--beat-scan","--max-disagreement-ns","19.5"],["--beat-scan","--max-disagreement-ns","9007199254740992"],
    ["--beat-scan","--junit"],["--beat-scan","--lineage"],["--beat-scan","--pressure-csv"],
    ["--beat-scan","--require-flip"],["--beat-scan","--beat","4"],["--beat-scan","--at-ns","500959091","--proof",path("evidence/receipt-race-target.json")]]) {
    const result=cli(...args);
    assert.equal(result.status,2,result.stderr);
    assert.equal(result.stdout,"");
  }
});

