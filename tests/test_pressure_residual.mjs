import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {createReceiverClock} from "../web/receiver-clock-data.js";
import {createFrameBudget,verifyFrameBudgetTarget} from "../web/frame-budget-data.js";
import {inspectReceiptRace} from "../web/receipt-race-data.js";
import {verifyLineageProof} from "../web/race-lineage-proof.js";
import {recordedStudy,checkCirculationStudy} from "../web/circulation-data.js";
import {racePressureWindow} from "../web/race-pressure-data.js";
import {pressureResidual,pressureUnits,formatPressure,sampleUnits,residualGate,verifyPressureStudies} from "../web/pressure-residual-data.js";

const path = name => fileURLToPath(new URL("../"+name,import.meta.url));
const evidence = name => JSON.parse(readFileSync(path("evidence/"+name+".json")));
const archives = {heart:evidence("qnx-loadstep"),brain:evidence("qnx-cerebral")};
const studies = await verifyPressureStudies(Object.fromEntries([75,145].map(load =>
  [load,checkCirculationStudy(recordedStudy(archives,load),archives)])));
const clock = await createReceiverClock(archives.heart,evidence("refresh-target"),evidence("display-clock"));
const sweep = createFrameBudget(clock), audit = await verifyFrameBudgetTarget(sweep,evidence("frame-budget-target"));
const settings = {runId:"reference",beat:4,policy:"latest",costUs:19000};
const report = inspectReceiptRace(sweep,settings,audit);
const proof = await verifyLineageProof(clock,evidence("receipt-race-target"),report);
const scan = pressureResidual(clock,report,studies,proof);
const cli = (...flags) => spawnSync(process.execPath,[path("tools/receipt_race.mjs"),...flags],{encoding:"utf8"});

test("same-state residual excludes all opposite-valve intervals and resolves both recovery peaks",()=>{
  assert.deepEqual([scan.cellCount,scan.channels.aorta.affectedCells,scan.channels.brain.affectedCells],[26,21,21]);
  const common = {beat:9,startNs:519959089,endNs:538959089,open:false,originalSlot:31,adjustedSlot:30,originalMs:500,adjustedMs:484};
  assert.deepEqual(scan.channels.aorta.peak,{...common,load:145,originalUnits:11627030400,adjustedUnits:11740680800,
    deltaUnits:113650400,absUnits:113650400});
  assert.deepEqual(scan.channels.brain.peak,{...common,load:75,originalUnits:7492009051,adjustedUnits:7459268502,
    deltaUnits:-32740549,absUnits:32740549});
  for (const c of scan.cells) {
    const opposite = c.load === 75 && c.beat >= 4 && c.beat <= 8;
    assert.equal(c.matchedNs,scan.comparedNs-(opposite?19000000:0));
    for (const result of Object.values(c.channels)) {
      assert.equal(result.nonzeroNs,opposite?0:19000000);
      if (opposite) assert.equal(result.peak.absUnits,0);
    }
  }
  assert.equal(scan.channels.aorta.nonzeroNs,21*19000000);
  assert.equal(scan.native.adjusted.atNs,report.atNs);
});

test("the independent pressure scope reconstructs signed differences and exact comparison durations",()=>{
  for (const config of [{...settings,runId:"stall"},{...settings,policy:"fifo",costUs:250,atNs:516818762}]) {
    const race = inspectReceiptRace(sweep,config,audit);
    for (const c of pressureResidual(clock,race,studies).cells) {
      const points = racePressureWindow({...race,beat:c.beat},studies[c.load],0,race.beatEndNs).rows;
      let matchedNs=0;
      const expected={aorta:{peak:0,nonzero:0},brain:{peak:0,nonzero:0}};
      for (let i=0; i+1<points.length; i++) {
        const {original,adjusted,ns}=points[i];
        if (!original || !adjusted) continue;
        const valve = frame => clock.beats[c.beat-1].samples[frame.ms/clock.stepMs]["open"+c.load];
        if (valve(original) !== valve(adjusted)) continue;
        const duration=points[i+1].ns-ns;
        matchedNs += duration;
        for(const channel of ["aorta","brain"]) {
          const units = value => Number(value.toFixed(8).replace(".",""));
          const difference=units(adjusted[channel])-units(original[channel]);
          if (difference) expected[channel].nonzero+=duration;
          expected[channel].peak=Math.max(expected[channel].peak,Math.abs(difference));
        }
      }
      assert.equal(c.matchedNs,matchedNs);
      for(const channel of ["aorta","brain"]) {
        assert.equal(c.channels[channel].peak?.absUnits ?? null,matchedNs?expected[channel].peak:null);
        assert.equal(c.channels[channel].nonzeroNs,expected[channel].nonzero);
      }
    }
  }
});

test("identical displays yield a usable zero peak, and missing evidence cannot pass a budget",()=>{
  const same = inspectReceiptRace(sweep,{...settings,atNs:report.challenger.readNs},audit);
  const zero = pressureResidual(clock,same,studies,proof);
  const result = zero.channels.brain;
  assert.deepEqual([result.affectedCells,result.scoredCells,result.nonzeroNs],[0,26,0]);
  assert.deepEqual([result.peak.startNs,result.peak.beat,result.peak.load,result.peak.absUnits],[zero.firstComparedNs,1,75,0]);
  assert.equal(residualGate(zero,"brain",0),0);
  const partial={...scan,channels:{brain:{...scan.channels.brain,scoredCells:25}}};
  assert.equal(residualGate(partial,"brain",32740549),2);
  assert.equal(residualGate(partial,"brain",32740548),1);
  assert.equal(residualGate({...scan,channels:{brain:{peak:null,scoredCells:0}}},"brain",0),2);
  const delayed={...clock,runs:clock.runs.map(run=>({...run,receipts:run.receipts.map(r=>({...r,receiveNs:String(BigInt(r.receiveNs)+1000000000n)}))}))};
  assert.throws(()=>pressureResidual(delayed,inspectReceiptRace(createFrameBudget(delayed),settings,audit),studies),/positive interval/);
});

test("pressure limits use decimal units over the entire supported safe range",()=>{
  for(const n of [0,1,32740548,32740549,100000000,Number.MAX_SAFE_INTEGER])
    assert.equal(pressureUnits(formatPressure(n)),n);
  assert.equal(formatPressure(-32740549),"-0.32740549");
  assert.equal(sampleUnits(74.59268502),7459268502);
  assert.throws(()=>sampleUnits(.000000001),/precision/);
  for(const bad of ["1.000000001","-1","1e2","1.2mmHg","",{}, "90071992.54740992"])
    assert.throws(()=>pressureUnits(bad));
});

test("source binding rejects another compliance, body changes, swapped arms and rehashed rows",async()=>{
  const altered=structuredClone(studies);
  altered[75].high.beats[8].samples[125].bed_mmhg+=.01;
  await assert.rejects(verifyPressureStudies(altered),/native waveform digest/);
  altered[75].high.receipt.waveform_sha256="f".repeat(64);
  await assert.rejects(verifyPressureStudies(altered),/recorded high-compliance/);
  assert.throws(()=>pressureResidual(clock,report,{75:studies[145],145:studies[75]}),/matching cardiac/);
  assert.throws(()=>pressureResidual(clock,report,{...studies,75:{...studies[75],high:studies[75].low}}),/matching cardiac/);
  const mismatch=structuredClone(studies);
  mismatch[75].heart.beats[0].samples[0].aortic_open=true;
  assert.throws(()=>pressureResidual(clock,report,mismatch),/valve states/);
  const fifo = inspectReceiptRace(sweep,{...settings,policy:"fifo"},audit);
  assert.throws(()=>pressureResidual(clock,fifo,studies,proof),/another clock/);
  assert.throws(()=>pressureResidual(clock,inspectReceiptRace(sweep,{...settings,atNs:report.atNs+2},audit),studies,proof),/both selected/);
});

test("CLI emits the same proof-bound report for inclusive and one-unit-lower budgets",()=>{
  const args=["--pressure-residual","--proof",path("evidence/receipt-race-target.json")];
  const expected=JSON.stringify(scan)+"\n";
  for (const [channel,limits] of [["aorta",["1.136504","1.13650399"]],["brain",["0.32740549","0.32740548"]]]) {
    for(const [status,limit] of limits.entries()){
      const r=cli(...args,"--channel",channel,"--max-delta-mmhg",limit);
      assert.equal(r.status,status,r.stderr);assert.equal(r.stdout,expected);
    }
  }
  assert.equal(cli(...args).stdout,expected);
  assert.equal(JSON.parse(cli("--pressure-residual").stdout).native,undefined);
  const early=cli(...args,"--at-ns","500959088","--channel","brain","--max-delta-mmhg","0");
  assert.equal(early.status,0,early.stderr);
  assert.equal(JSON.parse(early.stdout).channels.brain.affectedCells,0);
});

test("invalid threshold/selection combinations stop before exporting",()=>{
  for (const flags of [["--max-delta-mmhg","1"],["--channel","brain"],["--pressure-residual","--channel","brain"],
    ["--pressure-residual","--beat-scan"],["--pressure-residual","--beat","2"],
    ["--pressure-residual","--max-delta-mmhg","1","--channel","valve"],
    ["--pressure-residual","--max-delta-mmhg","1.000000001","--channel","aorta"]]) {
    const r=cli(...flags); assert.equal(r.status,2,r.stderr);assert.equal(r.stdout,"");
  }
});
