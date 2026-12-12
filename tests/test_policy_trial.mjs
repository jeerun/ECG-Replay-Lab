import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {inspectPolicyTrial,policyTrialDecision} from "../web/policy-trial-data.js";

const path = relative => fileURLToPath(new URL("../"+relative,import.meta.url));
const json = name => JSON.parse(readFileSync(path("evidence/"+name+".json"),"utf8"));
const input = json("policy-trial-case");
const archives = {heart:json("qnx-loadstep"),brain:json("qnx-cerebral"),refresh:json("refresh-target")};
const trial = await inspectPolicyTrial(input,archives);
const {report} = trial;
const cli = (...args) => spawnSync(process.execPath,[path("tools/policy_trial.mjs"),...args],{encoding:"utf8"});
const casePath = path("evidence/policy-trial-case.json");

test("source age follows each native candidate J completion through the last ns of its hold",() => {
  assert.equal(report.startNs,25959089);
  assert.equal(report.endNs,840000000);
  assert.equal(report.cellCount,26);
  for (const name of ["fifo","latest"]) {
    const policy = report.policies[name], lines = input.proofs[name].stdout.split("\n");
    const start = lines.findIndex(line => line.startsWith("TRIAL "+input.atNs+" "));
    const end = lines.indexOf("ENDCALL",start);
    const jobs = lines.slice(start,end).filter(line => line.startsWith("J ")).map(line => {
      const [,slot,,finish] = line.split(" ");
      return {slot:Number(slot),finishNs:Number(finish)};
    }).filter(row => row.finishNs >= 0 && row.finishNs < report.endNs).sort((a,b) => a.finishNs-b.finishNs);
    const holds = jobs.map((job,i) => ({startNs:job.finishNs,endNs:jobs[i+1]?.finishNs ?? report.endNs,
      slot:job.slot,sourceMs:input.study.clock.phase_ms+job.slot*input.study.clock.period_ms}));
    assert.deepEqual(policy.holds,holds);
    const ages = holds.map(h => h.endNs-1-h.sourceMs*1_000_000);
    assert.equal(policy.age.maxNs,Math.max(...ages));
    assert.deepEqual(policy.age,{...holds[ages.indexOf(policy.age.maxNs)],
      cursorNs:holds[ages.indexOf(policy.age.maxNs)].endNs-1,maxNs:Math.max(...ages)});
    for (const h of holds) for (const cursorNs of [h.startNs,h.endNs-1]) {
      const cursor = trial.at(cursorNs,13,145)[name];
      assert.deepEqual([cursor.slot,cursor.sourceMs,cursor.ageNs],[h.slot,h.sourceMs,cursorNs-h.sourceMs*1_000_000]);
      assert.equal(cursor.text,lines[cursor.lineNumber-1]);
      assert.equal(cursor.original.text,lines[cursor.original.lineNumber-1]);
    }
  }
  assert.deepEqual([report.policies.fifo.age.maxNs,report.policies.latest.age.maxNs],[163999999,54959088]);
  for (const bad of [[report.startNs-1,1,75],[report.endNs,1,75],[report.startNs+.1,1,75],
    [report.startNs,0,75],[report.startNs,14,145],[report.startNs,1,80]]) assert.throws(() => trial.at(...bad));
});

test("worst pressure is a within-policy retimed-minus-original matched-valve sample",() => {
  const {fifo,latest} = report.policies;
  assert.equal(fifo.inputSha256,latest.inputSha256);
  assert.equal(fifo.observedInputSha256,latest.observedInputSha256);
  assert.notEqual(fifo.inputSha256,fifo.observedInputSha256);
  assert.deepEqual([fifo.pressure.aorta.peak.deltaUnits,fifo.pressure.brain.peak.deltaUnits],[0,0]);
  assert.equal(latest.pressure.aorta.peak.deltaUnits,113650400);
  assert.equal(latest.pressure.brain.peak.deltaUnits,-32740549);
  for (const name of ["fifo","latest"]) for (const channel of ["brain","aorta"]) {
    const {peak,scoredCells} = report.policies[name].pressure[channel];
    assert.equal(scoredCells,26);
    const point = trial.at(peak.startNs,peak.beat,peak.load)[name];
    assert.equal(point.open,point.original.open);
    assert.equal(point[channel+"Units"]-point.original[channel+"Units"],peak.deltaUnits);
    const heart = trial.studies[peak.load].heart.beats[peak.beat-1].samples.find(row => row.time_ms === point.sourceMs);
    const brain = trial.studies[peak.load].high.beats[peak.beat-1].samples.find(row => row.time_ms === point.sourceMs);
    assert.deepEqual([point.aortaUnits,point.brainUnits],[Math.round(heart.ao_mmhg*1e8),Math.round(brain.bed_mmhg*1e8)]);
  }
});

test("inclusive independent budgets distinguish all four eligible policy sets",() => {
  const brain = (delta,age) => policyTrialDecision(report,"brain",delta,age);
  assert.deepEqual(brain(32740549,163999999).eligible,["fifo","latest"]);
  assert.deepEqual(brain(0,163999999).eligible,["fifo"]);
  assert.deepEqual(brain(32740549,54959088).eligible,["latest"]);
  const rejected = brain(32740548,163999998);
  assert.deepEqual(rejected.eligible,[]);
  assert.equal(rejected.policies.fifo.pressurePass,true);
  assert.equal(rejected.policies.latest.agePass,true);
  assert.deepEqual(brain(32740549,54959087).eligible,[]);
  assert.deepEqual(policyTrialDecision(report,"aorta",113650399,54959088).eligible,[]);
  for (const bad of [[-1,2],[1,-1],[0.5,100],[NaN,Infinity]]) assert.throws(() => brain(...bad));
  assert.throws(() => policyTrialDecision(report,"other",0,0));
});

test("reject mixed receipts, wrong selectors, modified native jobs and substituted physiological samples",async() => {
  const bad = structuredClone(input);
  bad.proofs.fifo.stdout = bad.proofs.fifo.stdout.replace(/^J 0 (\d+) (\d+) /m,"J 0 $1 0 ");
  bad.proofs.fifo.stdout_sha256 = createHash("sha256").update(bad.proofs.fifo.stdout).digest("hex");
  const invalid = [bad,{...input,proofs:{fifo:input.proofs.latest,latest:input.proofs.fifo}},
    {...input,atNs:input.atNs-1},{...input,costUs:input.costUs+250},{...input,run:"stall"},
    {...input,proofs:{latest:input.proofs.latest}},
    {...input,study:{...input.study,audit:{...input.study.audit,clock_sha256:"0".repeat(64)}}}];
  for (const file of invalid) await assert.rejects(inspectPolicyTrial(file,archives));
  const alteredBrain = structuredClone(archives.brain);
  alteredBrain.cases.find(run => run.compliance_milli === 320).beats[0].samples[0].bed_mmhg += .1;
  await assert.rejects(inspectPolicyTrial(input,{...archives,brain:alteredBrain}));
  const alteredHeart = structuredClone(archives.heart);
  alteredHeart.cases[0].beats[0].samples[0].lv_ml += .001;
  await assert.rejects(inspectPolicyTrial(input,{...archives,heart:alteredHeart}));
});

test("CLI reproduces report, decision and cursor and sets the gate exit status",() => {
  const full = cli(casePath);
  assert.equal(full.status,0,full.stderr);
  assert.deepEqual(JSON.parse(full.stdout),report);
  const cursor = cli(casePath,"--cursor-ns","519959089","--beat","9","--load","75");
  assert.equal(cursor.status,0,cursor.stderr);
  assert.deepEqual(JSON.parse(cursor.stdout),trial.at(519959089,9,75));
  for (const [limit,ns,status] of [["0.32740549",54959088,0],["0.32740548",54959088,1]]) {
    const result = cli(casePath,"--channel","brain","--max-delta-mmhg",limit,"--max-age-ns",String(ns));
    assert.equal(result.status,status,result.stderr);
    assert.deepEqual(JSON.parse(result.stdout),policyTrialDecision(report,"brain",Math.round(Number(limit)*1e8),ns));
  }
  for (const args of [[],[casePath,"--max-age-ns","0"],[casePath,"--cursor-ns",String(report.endNs),"--beat","1","--load","75"],
    [casePath,"--channel","brain","--max-delta-mmhg","0.000000001","--max-age-ns","100"]]) {
    const result = cli(...args);
    assert.equal(result.status,2);
    assert.equal(result.stdout,"");
  }
});

