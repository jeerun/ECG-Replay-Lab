import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {openNativeCheck,nativeCheckFile} from "../web/studio-native-check.js";
import {prepareStudio} from "../web/studio-data.js";

const fixture=name=>new URL("../evidence/"+name+".json",import.meta.url);
const read=name=>JSON.parse(readFileSync(fixture(name),"utf8"));
const file=read("studio-native-breakpoint-proof");
const archive=read("qnx-breakpoint-worker");
const data=prepareStudio(read("qnx-timing-profile"),{heart:read("qnx-loadstep"),brain:read("qnx-cerebral")});

test("portable guest cross-check restores the saved stop and its independent scanner execution",async()=>{
  const opened=await openNativeCheck(data,file,archive);
  assert.equal(opened.point.beat,8);assert.equal(opened.point.timeMs,480);
  assert.equal(opened.point.run,9);
  assert.equal(opened.check.matched,true);assert.equal(opened.check.mismatches,0);
  assert.equal(opened.check.sampleCount,2743);assert.equal(opened.check.hitCount,20);
  assert.deepEqual(opened.proof.hits,opened.result.hits);
  assert.equal(opened.proof.mode,"live");assert.notEqual(opened.proof.receipt.worker_pid,opened.proof.receipt.caller_pid);
  assert.deepEqual(nativeCheckFile(file.report,file.proof),file);
});

test("a rule, guest output or pressure stream from a different computation fails even in a repacked file",async()=>{
  const altered=structuredClone(file);altered.proof.receipt.compute_ns++;
  await assert.rejects(openNativeCheck(data,altered,archive),/checksum/i);
  await assert.rejects(openNativeCheck(data,nativeCheckFile(altered.report,altered.proof),archive),/clock|interval/i);
  const oppositeLoad=archive.cases.find(c=>c.step_pct===75);
  await assert.rejects(openNativeCheck(data,nativeCheckFile(file.report,oppositeLoad),archive),/load|rule/i);
  const otherRule=archive.cases.find(c=>c.rule.direction==="below");
  await assert.rejects(openNativeCheck(data,nativeCheckFile(file.report,otherRule),archive),/load|rule/i);
  const reversed=structuredClone(file.proof);
  [reversed.waveforms.low,reversed.waveforms.high]=[reversed.waveforms.high,reversed.waveforms.low];
  await assert.rejects(openNativeCheck(data,nativeCheckFile(file.report,reversed),archive),/waveform/i);
});

test("source CLI verifies both calculations and reports the configured hit gate separately",()=>{
  const cli=fileURLToPath(new URL("../tools/studio_breakpoint.mjs",import.meta.url));
  const args=[cli,fileURLToPath(fixture("studio-native-breakpoint-proof"))];
  const pass=spawnSync(process.execPath,args,{encoding:"utf8"});
  assert.equal(pass.status,0,pass.stderr);assert.match(pass.stdout,/QNX cross-check matched 2743 pressure pairs/);
  const csv=spawnSync(process.execPath,[...args,"--scope-csv"],{encoding:"utf8"});
  assert.equal(csv.status,0,csv.stderr);
  const lines=csv.stdout.trimEnd().split("\n");
  // Beat 10 confirms at 76 ms, so its sweep starts one sample later than −80 ms.
  assert.equal(lines.length,1+19*41+40);
  assert.ok(lines.some(line=>line.startsWith("14,10,76,-76,0,")));
  assert.ok(!lines.some(line=>line.startsWith("14,10,76,-80,")));
  assert.match(lines[0],/^event,beat,trigger_ms,relative_ms,beat_ms,delta_mmhg,/);
  assert.ok(lines.some(line=>line.includes(",8,480,0,480,-6.14715104,0,1,0,0,")));
  const gate=spawnSync(process.execPath,[...args,"--fail-on-hit"],{encoding:"utf8"});
  assert.equal(gate.status,1,gate.stderr);assert.match(gate.stdout,/Hit gate failed/);
});
