import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {compareWindowHolds} from "../web/policy-window-anatomy.js";
import {inspectPolicyWindow, policyWindowDecision} from "../web/policy-window-data.js";

const path = name => fileURLToPath(new URL("../" + name, import.meta.url));
const json = name => JSON.parse(readFileSync(path("evidence/" + name + ".json"), "utf8"));
const file = json("policy-window");
const archives = {heart:json("qnx-loadstep"), brain:json("qnx-cerebral"), refresh:json("refresh-target")};
const window = await inspectPolicyWindow(file, archives);
const decide = (pressure, age) => policyWindowDecision(window, "brain", pressure, age);

test("all costs share the two inputs and receiver, each with its own verified native jobs and coverage", () => {
  assert.deepEqual(window.points.map(point => point.costUs), [18500,18750,19000,19250,19500]);
  assert.deepEqual(window.points[2].file, json("policy-trial-case"));
  const decision = decide(30000000, 60000000);
  const receipts = new Set();
  for (const [i, {costUs, file:single, trial}] of window.points.entries()) {
    const row = decision.rows[i];
    assert.equal(row.costUs, costUs);
    assert.equal(row.startNs, 25459089 + i * 250000);
    assert.equal(row.endNs, 840000000);
    for (const policy of ["fifo","latest"]) {
      const lane = row.policies[policy], proof = single.proofs[policy];
      receipts.add(lane.proofSha256);
      assert.equal(proof.stdout_sha256, lane.proofSha256);
      for (const [readNs, digest] of [[file.atNs,decision.inputSha256],[decision.observedNs,decision.observedInputSha256]]) {
        assert.ok(proof.stdout.split("\n").includes("TRIAL " + readNs + " " + digest));
      }
      assert.equal(lane.inputSha256, decision.inputSha256);
      assert.equal(lane.observedInputSha256, decision.observedInputSha256);
      const atAge = trial.at(lane.age.cursorNs, 9, 75)[policy];
      assert.equal(atAge.ageNs, lane.ageNs);
      assert.equal(atAge.text, proof.stdout.split("\n")[atAge.lineNumber - 1]);
      const atPeak = trial.at(lane.peak.startNs, lane.peak.beat, lane.peak.load)[policy];
      assert.equal(atPeak.open, atPeak.original.open);
      assert.equal(atPeak.brainUnits - atPeak.original.brainUnits, lane.peak.deltaUnits);
    }
  }
  assert.equal(receipts.size, 10);
  assert.notEqual(decision.inputSha256, decision.observedInputSha256);
});

test("a failed interior sample splits the two passing runs, even when both endpoints pass", () => {
  const decision = decide(30000000, 60000000);
  assert.deepEqual(decision.rows.map(r => r.eligible), [["latest"],["latest"],[],["latest"],["latest"]]);
  assert.deepEqual(decision.policies.latest, {passedCount:4, firstFailedCostUs:19000,
    passingRuns:[{firstCostUs:18500,lastCostUs:18750,count:2},{firstCostUs:19250,lastCostUs:19500,count:2}]});
  assert.deepEqual(decision.policies.fifo, {passedCount:0, firstFailedCostUs:18500, passingRuns:[]});
  assert.deepEqual(decision.eligible, []);
  const everyRowHasAPolicy = decide(30000000, 163999999);
  assert.ok(everyRowHasAPolicy.rows.every(r => r.eligible.length > 0));
  assert.deepEqual(everyRowHasAPolicy.eligible, []);
});

test("inclusive pressure and age thresholds retain the controlling cost on each axis", () => {
  const passLatest = decide(32740549, 56459088);
  assert.deepEqual(passLatest.eligible, ["latest"]);
  assert.deepEqual(passLatest.policies.latest, {passedCount:5, firstFailedCostUs:null,
    passingRuns:[{firstCostUs:18500,lastCostUs:19500,count:5}]});
  assert.equal(decide(32740549, 56459087).policies.latest.firstFailedCostUs, 18500);
  assert.equal(decide(32740548, 56459088).policies.latest.firstFailedCostUs, 19000);
  assert.deepEqual(decide(0, 181959088).eligible, ["fifo"]);
  assert.deepEqual(decide(0, 181959087).eligible, []);
  assert.deepEqual(decide(32740549, 181959088).eligible, ["fifo","latest"]);
  assert.deepEqual(policyWindowDecision(window, "aorta", 113650400, 56459088).eligible, ["latest"]);
  assert.deepEqual(policyWindowDecision(window, "aorta", 113650399, 56459088).eligible, []);
});

test("the verifier accepts consecutive subwindows and rejects incomplete, reordered or mismatched evidence", async () => {
  const two = await inspectPolicyWindow({...file, points:file.points.slice(-2)}, archives);
  assert.deepEqual(two.points.map(p => p.costUs), [19250,19500]);
  for (const points of [[], file.points.slice(0,1), [file.points[0],file.points[2]],
    [...file.points].reverse(), [...file.points,file.points.at(-1)], [file.points[0],file.points[0]],
    [{...file.points[0],costUs:18499},file.points[1]]]) {
    await assert.rejects(inspectPolicyWindow({...file,points}, archives));
  }
  const mixed = structuredClone(file);
  mixed.points[3].proofs.latest = mixed.points[1].proofs.latest;
  const altered = structuredClone(file), proof = altered.points.at(-1).proofs.fifo;
  proof.stdout = proof.stdout.replace(/^J 0 (\d+) (\d+) /m, "J 0 $1 0 ");
  proof.stdout_sha256 = createHash("sha256").update(proof.stdout).digest("hex");
  for (const invalid of [mixed, altered, {...file,atNs:file.atNs-1}, {...file,run:"stall"}]) {
    await assert.rejects(inspectPolicyWindow(invalid, archives));
  }
});

test("the CLI emits the browser decision bytes and distinguishes unmet budgets from invalid input", () => {
  function run(...args) {
    return spawnSync(process.execPath, [path("tools/policy_window.mjs"), path("evidence/policy-window.json"), ...args],
      {encoding:"utf8"});
  }
  for (const [limit, units, age, exit] of [["0.3",30000000,60000000,1],["0.32740549",32740549,56459088,0]]) {
    const proc = run("--channel","brain","--max-delta-mmhg",limit,"--max-age-ns",String(age));
    assert.equal(proc.status, exit, proc.stderr);
    assert.equal(proc.stdout, JSON.stringify(decide(units,age)) + "\n");
  }
  for (const args of [[], ["--channel","brain","--max-age-ns","22"],
    ["--channel","brain","--channel","aorta","--max-delta-mmhg","0","--max-age-ns","1"],
    ["--channel","aorta","--max-delta-mmhg","0.000000001","--max-age-ns","22"],
    ["--channel","aorta","--max-delta-mmhg","0","--max-age-ns","9007199254740992"]]) {
    const proc = run(...args);
    assert.equal(proc.status, 2);
    assert.equal(proc.stdout, "");
  }
});

test("the first valve difference merges internal completion edges and stops at the first equality", () => {
  function trial(startNs, samples) {
    const holds = samples.map(([startNs]) => ({startNs}));
    return {report:{startNs, endNs:20, policies:{latest:{holds}}},
      at(t) {
        const row = samples.findLast(([begin]) => begin <= t);
        assert.ok(t >= startNs && t < 20);
        return {latest:{open:row[1]}};
      }};
  }
  const a = trial(3, [[3,false],[6,true],[9,true],[14,false],[18,true]]);
  const b = trial(5, [[5,false],[7,false],[10,true],[15,true]]);
  assert.deepEqual(compareWindowHolds(a,b,"latest",1,75),
    {startNs:5,endNs:20,first:{startNs:6,endNs:10}});
  assert.deepEqual(compareWindowHolds(a,a,"latest",1,75), {startNs:3,endNs:20,first:null});
  const c = trial(5, [[5,false],[18,true]]);
  const d = trial(4, [[4,false],[17,false],[19,false]]);
  assert.deepEqual(compareWindowHolds(c,d,"latest",1,75).first,{startNs:18,endNs:20});

  const left = window.points[2].trial, right = window.points[1].trial;
  const {first} = compareWindowHolds(left, right, "latest", 9, 75);
  assert.deepEqual(first, {startNs:250709089,endNs:253959089});
  for (const [cursor,states] of [[first.startNs-1,[false,false]],[first.startNs,[false,true]],
    [first.endNs-1,[false,true]],[first.endNs,[true,true]]]) {
    assert.deepEqual([left,right].map(t => t.at(cursor,9,75).latest.open), states);
  }
});
