import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {prepareLoadMap,computeLoadMap} from "../web/load-map-data.js";
import {createLoadMapEvidence} from "../web/load-map-evidence.js";
import {verifySweepWitness} from "../web/rule-sweep-witness-data.js";
import {computeRuleSweep,ruleSweepCsv,verifyRuleSweep} from "../web/rule-sweep-data.js";

const fixture = name => new URL("../evidence/" + name + ".json",import.meta.url);
const read = name => JSON.parse(readFileSync(fixture(name),"utf8"));
const sources = prepareLoadMap({heart:read("qnx-loadstep"),brain:read("qnx-cerebral")});
const archive = read("qnx-breakpoint-worker");
const captured = read("rule-sweep-absolute");

for (const direction of ["absolute","above","below"]) {
  test(direction + " sweep reproduces every occupancy bit and stop count from 18 raw QNX transcripts",async()=>{
    const file = direction === "absolute" ? captured : read("rule-sweep-" + direction);
    const result = await verifyRuleSweep(sources,file,archive);
    assert.equal(result.cells.length,99);assert.equal(result.proofCount,18);assert.equal(result.sampleCount,2743);
    assert.equal(result.direction,direction);
    for (const [i,cell] of result.cells.entries()) {
      const row = Math.floor(i/11), hold = [0,4,8,12,16,20,24,32,40,60,80][i%11];
      assert.equal(cell.thresholdMmhg,row+2);assert.equal(cell.holdMs,hold);
      const occupancy = new Uint8Array(2743);
      for (const [offset, load] of [75,145].entries()) {
        const proof = file.proofs[row*2+offset];
        let stops = 0;
        for (const line of proof.stdout.trimEnd().split("\n").slice(1)) {
          const [,beat,start,trigger,end] = line.split(" ").map(Number);
          assert.equal(start,trigger);
          if (end-start < hold) continue;
          stops++;
          for(let t=start;t<=end;t+=4)occupancy[(beat-1)*211+t/4] |= 1<<offset;
        }
        assert.equal(cell["stops"+load],stops);
      }
      const counts=[0,0,0,0];
      for(const mask of occupancy)counts[mask]++;
      const first=occupancy.findIndex(mask=>mask===1 || mask===2);
      assert.deepEqual(cell.counts,counts);
      assert.equal(cell.unequal,counts[1]+counts[2]);
      assert.deepEqual(cell.firstDifference,first<0?null:{beat:Math.floor(first/211)+1,timeMs:(first%211)*4,mask:occupancy[first]});
    }
    const local = computeRuleSweep(sources,direction);
    assert.equal(local.proofCount,0);assert.deepEqual(result.cells,local.cells);
  });
}

test("sweep validation rejects altered guest output, missing or unordered scans and reused acquisition periods",async()=>{
  for (const [mutate,pattern] of [
    [file=>{file.proofs.pop();},/18 original/],
    [file=>{file.proofs.push(file.proofs[0]);},/18 original/],
    [file=>{file.cells=[];},/rule-sweep proof/],
    [file=>{file.direction="below";},/different load or breakpoint rule/],
    [file=>{[file.proofs[0],file.proofs[1]]=[file.proofs[1],file.proofs[0]];},/different load or breakpoint rule/],
    [file=>{file.proofs[1].mode="recorded";},/fresh acquisition/],
    [file=>{file.proofs[0].hits[0].peakMs+=4;},/Stop 1|window boundaries/],
    [file=>{file.proofs[0].stdout+="\n";},/SHA-256/],
    [file=>{file.proofs[0].receipt.guest_elf_sha256="f".repeat(64);},/binary/],
    [file=>{
      const proof=file.proofs[1], receipt=proof.receipt;
      const shift=BigInt(file.proofs[0].receipt.send_ns)-BigInt(receipt.send_ns);
      const fields=["send_ns","receive_ns","done_ns","reply_ns"];
      for (const field of fields) receipt[field]=String(BigInt(receipt[field])+shift);
      const lines=proof.stdout.trimEnd().split("\n"), header=lines[0].split(" ");
      header.splice(4,4,...fields.map(field=>receipt[field]));lines[0]=header.join(" ");
      proof.stdout=lines.join("\n")+"\n";proof.stdout_sha256=createHash("sha256").update(proof.stdout).digest("hex");
    },/previous guest reply/]
  ]) {
    const file=structuredClone(captured);mutate(file);
    await assert.rejects(verifyRuleSweep(sources,file,archive),pattern);
  }
});

test("a direct guest run independently witnesses the complete sweep cell",async()=>{
  const grid=await verifyRuleSweep(sources,captured,archive);
  const direct=read("load-map-proof");
  const {cell,map,proofs}=await verifySweepWitness(sources,captured,grid,direct,archive);
  assert.deepEqual([cell.thresholdMmhg,cell.holdMs,cell.stops75,cell.stops145,cell.unequal],[6,20,25,20,625]);
  assert.deepEqual(map.counts,cell.counts);
  assert.deepEqual(cell.firstDifference,{beat:4,timeMs:128,mask:1});
  assert.deepEqual(proofs.map(p=>p.receipt.worker_pid),direct.proofs.map(p=>p.receipt.worker_pid));

  const opposite=structuredClone(direct);opposite.rule.direction="below";
  await assert.rejects(verifySweepWitness(sources,captured,grid,opposite,archive),/direction/);
  const offGrid=structuredClone(direct);offGrid.rule.holdMs=21;
  await assert.rejects(verifySweepWitness(sources,captured,grid,offGrid,archive),/outside/);
  const edited=structuredClone(direct);edited.csv_sha256="0".repeat(64);
  await assert.rejects(verifySweepWitness(sources,captured,grid,edited,archive),/CSV SHA-256/);
  const stale=structuredClone(grid);stale.transcriptHashes[17]="0".repeat(64);
  await assert.rejects(verifySweepWitness(sources,captured,stale,direct,archive),/different guest transcripts/);
  const alteredGrid=structuredClone(grid);
  alteredGrid.cells.find(c=>c.thresholdMmhg===6 && c.holdMs===20).firstDifference.timeMs=124;
  await assert.rejects(verifySweepWitness(sources,captured,alteredGrid,direct,archive),/first unequal/);

  const baselines=captured.proofs.filter(p=>p.rule.thresholdMmhg===6);
  const zeroMap=computeLoadMap(sources,baselines[0].rule);
  const reused=await createLoadMapEvidence(zeroMap,baselines,archive);
  await assert.rejects(verifySweepWitness(sources,captured,grid,reused,archive),/earlier guest transaction/);
});

test("CSV and CLI export the 99 verified settings and gate on the whole neighborhood",async()=>{
  const grid=await verifyRuleSweep(sources,captured,archive);
  const csv=ruleSweepCsv(grid), lines=csv.trimEnd().split("\n");
  assert.equal(lines.length,100);
  assert.ok(lines.includes("absolute,6,20,25,20,1627,474,151,491,625,4,128,1"));
  assert.ok(lines.includes("absolute,10,80,0,0,2743,0,0,0,0,,,"));
  const cli=fileURLToPath(new URL("../tools/rule_sweep.mjs",import.meta.url));
  const run=args=>spawnSync(process.execPath,[cli,...args],{encoding:"utf8"});
  const table=run(["--proof",fileURLToPath(fixture("rule-sweep-absolute")),"--csv"]);
  assert.equal(table.status,0,table.stderr);assert.equal(table.stdout,csv);
  const witness=fileURLToPath(fixture("load-map-proof"));
  const witnessed=run(["--witness",witness,"--max-unequal","625"]);
  assert.equal(witnessed.status,0,witnessed.stderr);
  assert.match(witnessed.stdout,/Independent direct-cell witness matched both window lists/);
  const csvWithWitness=run(["--witness",witness,"--csv"]);
  assert.equal(csvWithWitness.status,0,csvWithWitness.stderr);assert.equal(csvWithWitness.stdout,csv);
  const wrongCenter=run(["--witness",witness,"--hold","24","--max-unequal","625"]);
  assert.equal(wrongCenter.status,2);assert.equal(wrongCenter.stdout,"");
  const pass=run(["--max-unequal","625"]);assert.equal(pass.status,0,pass.stderr);
  assert.match(pass.stdout,/PASS · 0\/9 settings exceeded 625 · worst 625/);
  const fail=run(["--max-unequal","624"]);assert.equal(fail.status,1,fail.stderr);
  assert.match(fail.stdout,/FAIL · 2\/9 settings exceeded 624/);
  const edge=run(["--threshold","10","--hold","80","--max-unequal","2743"]);assert.equal(edge.status,0,edge.stderr);
  assert.match(edge.stdout,/PASS · 0\/4 settings/);
  for(const args of [["--max-unequal","2744"],["--max-unequal","0","--hold","21"],
      ["--max-unequal","0","--threshold","1"],["--max-unequal","1.5"],["--csv","--max-unequal","0"],["--hold","0"]]){
    const rejected=run(args);assert.equal(rejected.status,2,args.join(" "));assert.equal(rejected.stdout,"");
  }
});
