import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {readFileSync} from "node:fs";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {inspectPolicyWindow} from "../web/policy-window-data.js";
import {verifyValveTrace} from "../web/policy-trace-import.js";

const path = name => fileURLToPath(new URL("../"+name, import.meta.url));
const json = name => JSON.parse(readFileSync(path("evidence/"+name+".json"),"utf8"));
const saved = json("valve-timeline.trace");
const window = await inspectPolicyWindow(json("policy-window"),{
  heart:json("qnx-loadstep"), brain:json("qnx-cerebral"), refresh:json("refresh-target")
});
const pair = ["--cost-us","19000","--neighbor-us","18750","--policy","latest","--beat","9","--load","75"];
function run(...args) {
  return spawnSync(process.execPath,[path("tools/policy_window.mjs"),path("evidence/policy-window.json"),...args],
    {encoding:"utf8",maxBuffer:2*1024*1024});
}

test("CLI and workstation reproduce the shipped trace, including a cursor exactly at presentation", () => {
  const output = run("--trace",...pair,"--cursor-ns","250709089");
  assert.equal(output.status,0,output.stderr);
  assert.equal(output.stdout,readFileSync(path("evidence/valve-timeline.trace.json"),"utf8"));
  const receipt = verifyValveTrace(window,saved);
  assert.equal(receipt.intervalCount,2);
  assert.equal(receipt.totalNs,10000000);
  assert.equal(receipt.replayCursorNs,250709089);
  const checked = run("--verify-trace",path("evidence/valve-timeline.trace.json"));
  assert.equal(checked.status,0,checked.stderr);
  assert.deepEqual(JSON.parse(checked.stdout),receipt);
});

test("a markerless trace opens at the first disagreement and reordered JSON fields retain their meaning", () => {
  const output = run("--trace",...pair);
  assert.equal(output.status,0,output.stderr);
  const trace = JSON.parse(output.stdout);
  trace.traceEvents = trace.traceEvents.map(row => Object.fromEntries(Object.entries(row).reverse()));
  const receipt = verifyValveTrace(window, trace);
  assert.equal(receipt.selection.cursorNs,null);
  assert.equal(receipt.replayCursorNs,250709089);
});

test("the trace importer verifies the complete event contents before restoring a saved selection", () => {
  for (const alter of [
    t => t.traceEvents.find(e => e.cat==="valve.disagreement").args.left_line++,
    t => t.traceEvents.find(e => e.cat==="replay.cursor").ts++,
    t => t.traceEvents.pop(),
    t => {t.otherData.leftProofSha256="0".repeat(64);},
    t => {t.otherData.selection.cursorNs=1;},
    t => {t.otherData.selection.rightCostUs=19500;}
  ]) {
    const t = structuredClone(saved);alter(t);
    assert.throws(() => verifyValveTrace(window,t));
  }
});

test("CI gates all disagreement time inclusively and rejects incompatible modes", () => {
  for (const [max,code] of [[10000000,0],[9999999,1]]) {
    const result=run("--intervals",...pair,"--max-disagreement-ns",String(max));
    assert.equal(result.status,code,result.stderr);
    const report=JSON.parse(result.stdout);
    assert.deepEqual(report.gate,{maxNs:max,pass:code===0});
    assert.equal(report.totalNs,10000000);
  }
  for (const args of [["--trace",...pair,"--intervals"],["--trace",...pair,"--max-disagreement-ns","1"],
    ["--intervals",...pair,"--cursor-ns","1"],["--trace",...pair,"--cursor-ns","840000000"],
    ["--verify-trace",path("evidence/policy-window.json")],["--trace",...pair,"--beat","9"]]) {
    const result=run(...args);
    assert.equal(result.status,2);
    assert.equal(result.stdout,"");
  }
});
