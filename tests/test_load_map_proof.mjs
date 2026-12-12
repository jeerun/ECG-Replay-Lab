import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync, mkdtempSync, writeFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {computeLoadMap, prepareLoadMap, loadMapCsv} from "../web/load-map-data.js";
import {createLoadMapEvidence, openLoadMapEvidence} from "../web/load-map-evidence.js";

const fixture = name => JSON.parse(readFileSync(new URL("../evidence/" + name + ".json",import.meta.url)));
const sources = prepareLoadMap({heart:fixture("qnx-loadstep"),brain:fixture("qnx-cerebral")});
const map = computeLoadMap(sources);
const archive = fixture("qnx-breakpoint-worker");
const proofs = [75,145].map(load => archive.cases.find(p => p.step_pct===load &&
  p.rule.direction==="absolute" && p.rule.thresholdMmhg===6 && p.rule.holdMs===20));
const sha = text => createHash("sha256").update(text,"utf8").digest("hex");
const complete = () => createLoadMapEvidence(map, proofs, archive);

test("reopen independently acquired archived checks and bind the exact UTF-8 CSV", async () => {
  const file = await complete();
  assert.equal(file.csv_sha256, sha(loadMapCsv(map)));
  assert.equal(file.mode,"recorded");
  assert.equal(file.sample_count,2743);
  assert.deepEqual(file.counts,[1627,474,151,491]);
  const opened = await openLoadMapEvidence(sources,JSON.parse(JSON.stringify(file)),archive);
  assert.deepEqual(opened.proofs,proofs);
  assert.equal(loadMapCsv(opened.map),loadMapCsv(map));
});

test("reject altered density, mixed loads, missing scanner, wrong rule or a relabeled archived receipt", async () => {
  const file = await complete();
  for (const [mutate, message] of [
    [f => f.csv_sha256 = "a".repeat(64), /CSV SHA-256/],
    [f => f.counts.reverse(), /occupancy counts/],
    [f => f.sample_count--, /occupancy counts/],
    [f => f.rule.holdMs++, /load or breakpoint rule/],
    [f => f.proofs.reverse(), /75% scanner.*load or breakpoint rule/],
    [f => f.proofs.pop(), /both QNX replies/],
    [f => f.mode = "live", /acquisition mode/],
    [f => f.proofs[0].mode = "live", /acquisition mode/],
    [f => f.proofs.forEach(p => p.mode = "live"), /earlier guest transaction/],
    [f => f.proofs[1].hits[0].triggerMs += 4, /145% scanner.*differs from the raw QNX reply/],
    [f => f.proofs[0].stdout += "\n", /75% scanner.*SHA-256/]
  ]) {
    const altered = structuredClone(file);
    mutate(altered);
    await assert.rejects(openLoadMapEvidence(sources,altered,archive),message);
  }
});

test("report the first divergent field of a locally scanned window", async () => {
  const altered = computeLoadMap(sources);
  const first = altered.loads[75].scan.hits[0];
  first.peakMs += 4;
  await assert.rejects(createLoadMapEvidence(altered, proofs, archive), /75% scanner.*Stop 1.*peakMs/);
});

// Synthetic guest clock positions let us isolate cross-transaction ordering
// while preserving each recording's internally valid elapsed times and stdout.
function simulatedClock(proof, sendNs, caller, worker) {
  const p = structuredClone(proof);
  const r = p.receipt;
  const offset = BigInt(sendNs) - BigInt(r.send_ns);
  const fields = ["send_ns","receive_ns","done_ns","reply_ns"];
  for (const field of fields) r[field] = String(BigInt(r[field]) + offset);
  r.caller_pid = caller; r.worker_pid = worker; p.mode = "live";
  const lines = p.stdout.split("\n"), header = lines[0].split(" ");
  header.splice(2,6,String(caller),String(worker),...fields.map(field=>r[field]));
  lines[0] = header.join(" "); p.stdout = lines.join("\n"); p.stdout_sha256 = sha(p.stdout);
  return p;
}

test("paired live mode requires distinct sequential transactions", async () => {
  const a = simulatedClock(proofs[0],1000000000,10,11);
  const b = simulatedClock(proofs[1],a.receipt.reply_ns,12,13);
  const file = await createLoadMapEvidence(map,[a,b],archive);
  assert.equal(file.mode,"live");
  assert.deepEqual((await openLoadMapEvidence(sources,file,archive)).proofs,[a,b]);
  const overlap = simulatedClock(proofs[1],BigInt(a.receipt.reply_ns)-1n,12,13);
  await assert.rejects(createLoadMapEvidence(map,[a,overlap],archive), /finish before/);
  const reused = simulatedClock(proofs[1],a.receipt.send_ns,10,11);
  await assert.rejects(createLoadMapEvidence(map,[a,reused],archive), /earlier guest transaction/);
});

test("offline CLI prints the selected occupancy or a clean CSV and returns 2 for invalid evidence", async () => {
  const cli = fileURLToPath(new URL("../tools/load_map.mjs", import.meta.url));
  const run = args => spawnSync(process.execPath,[cli,...args],{encoding:"utf8"});
  const root = mkdtempSync(join(tmpdir(),"ecg-load-map-test-"));
  try {
    const path = join(root,"proof.json"), file = await complete();
    writeFileSync(path,JSON.stringify(file));
    const summary = run(["--proof",path]);
    assert.equal(summary.status,0,summary.stderr);
    assert.match(summary.stdout,/Verified recorded QNX replies/);
    assert.match(summary.stdout,/beat 4 · 128 ms/);
    const equal = run(["--proof",path,"--max-unequal","625"]);
    assert.equal(equal.status,0,equal.stderr);
    assert.match(equal.stdout,/Occupancy gate PASS · 625 unequal samples · maximum 625/);
    const over = run(["--max-unequal","624"]);
    assert.equal(over.status,1,over.stderr);
    assert.match(over.stdout,/Occupancy gate FAIL · 625 unequal samples · maximum 624/);
    assert.equal(run(["--proof",path,"--max-unequal","0"]).status,1);
    assert.equal(run(["--max-unequal","2743"]).status,0);
    assert.equal(run(["--threshold","300","--max-unequal","0"]).status,0);
    for (const value of ["","-1","1.5","3e2","2744"," 2"]) {
      assert.equal(run(["--max-unequal="+value]).status,2,value);
    }
    assert.equal(run(["--csv","--max-unequal","17"]).status,2);
    const csv = run(["--proof",path,"--csv"]);
    assert.equal(csv.status,0,csv.stderr);
    assert.equal(csv.stdout,loadMapCsv(map));
    const custom = run(["--direction","below","--threshold","6.25","--hold","21","--csv"]);
    assert.equal(custom.status,0,custom.stderr);
    assert.equal(custom.stdout,loadMapCsv(computeLoadMap(sources,{direction:"below",thresholdMmhg:6.25,holdMs:21})));
    const zero = run(["--threshold","300"]);
    assert.equal(zero.status,0,zero.stderr);assert.match(zero.stdout,/No occupancy differences/);
    assert.equal(run(["--proof",path,"--hold","3"]).status,2);
    file.csv_sha256 = "0".repeat(64);writeFileSync(path,JSON.stringify(file));
    const damaged = run(["--proof",path,"--csv"]);
    assert.equal(damaged.status,2);
    assert.equal(damaged.stdout,"");
    assert.match(damaged.stderr,/CSV SHA-256/);
    const invalidGate = run(["--proof",path,"--max-unequal","0"]);
    assert.equal(invalidGate.status,2);
    assert.equal(invalidGate.stdout,"");
    assert.match(invalidGate.stderr,/CSV SHA-256/);
  } finally {
    rmSync(root,{recursive:true,force:true});
  }
});
