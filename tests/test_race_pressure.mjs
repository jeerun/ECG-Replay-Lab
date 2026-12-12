import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createReceiverClock} from "../web/receiver-clock-data.js";
import {createFrameBudget,verifyFrameBudgetTarget} from "../web/frame-budget-data.js";
import {inspectReceiptRace} from "../web/receipt-race-data.js";
import {racePressureWindow,pressureWindowCsv} from "../web/race-pressure-data.js";
import {recordedStudy,checkCirculationStudy} from "../web/circulation-data.js";
const read=name=>JSON.parse(readFileSync(new URL("../evidence/"+name+".json",import.meta.url)));
const archives={heart:read("qnx-loadstep"),brain:read("qnx-cerebral")};
const clock=await createReceiverClock(archives.heart,read("refresh-target"),read("display-clock"));
const sweep=createFrameBudget(clock), verified=await verifyFrameBudgetTarget(sweep,read("frame-budget-target"));
const opts={runId:"reference",policy:"latest",beat:4,costUs:19000};
const report=inspectReceiptRace(sweep,opts,verified);
const study=checkCirculationStudy(recordedStudy(archives,75),archives);

test("cardiac and cerebral pressure come from the solver row of each completed paint",()=>{
  const t=519959089,w=racePressureWindow(report,study,t-1,t+1);
  assert.deepEqual(w.rows.map(row=>row.ns),[t-1,t,t+1]);
  const old=w.at(t-1), now=w.at(t);
  assert.equal(old.original.slot,old.adjusted.slot);
  assert.deepEqual(now.original,{slot:31,ms:500,aorta:106.718671,brain:78.59480205});
  assert.deepEqual(now.adjusted,{slot:30,ms:484,aorta:108.19818,brain:78.46049012});
  assert.deepEqual(now.source,{ms:516,aorta:105.374704,brain:78.69106185});
  assert.ok(w.rows.every(row=>w.at(row.ns).source.ms===row.source.ms));
  assert.ok(pressureWindowCsv(report,w).includes("519959089,516,31,500,30,484,105.374704"));
});

test("CSV emits the blank monitor at origin and includes the final 840 ms source sample",()=>{
  const w=racePressureWindow(report,study,0,840000000);
  assert.equal(w.rows[0].original,null);assert.equal(w.rows[0].adjusted,null);
  assert.equal(w.rows.at(-1).source.ms,840);
  assert.ok(w.rows.every((row,i)=>!i||row.ns>w.rows[i-1].ns));
  assert.ok(pressureWindowCsv(report,w).split("\n")[1].includes(",0,0,,,,,"));
  assert.throws(()=>racePressureWindow({...report,cardiacSha256:["wrong"]},study,1,10));
});

test("unchanged read shows equal held pressure across the full beat at both resistances",()=>{
  const original=inspectReceiptRace(sweep,{...opts,atNs:500629695},verified);
  for(const load of [75,145]) {
    const w=racePressureWindow(original,recordedStudy(archives,load),0,original.beatEndNs);
    assert.ok(w.rows.every(row=>row.original?.aorta===row.adjusted?.aorta && row.original?.brain===row.adjusted?.brain));
  }
});
