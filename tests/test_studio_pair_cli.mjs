import {test} from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {readFileSync, writeFileSync, mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

const cli=fileURLToPath(new URL("../tools/studio_pair.mjs",import.meta.url));
const fixture=fileURLToPath(new URL("../evidence/studio-pair-point.json",import.meta.url));
const run=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:"utf8"});

test("CLI reopens the shipped point and exports the full native beat with one marked sample",()=>{
  const text=run(fixture);
  assert.equal(text.status,0,text.stderr);
  assert.match(text.stdout,/Profile run 9 · beat 8 · 476 ms/);
  const csv=run(fixture,"--csv");
  assert.equal(csv.status,0,csv.stderr);
  const [header,...rows]=csv.stdout.trimEnd().split("\n");
  assert.equal(header,"beat,time_ms,inlet_mmhg,low_mmhg,high_mmhg,high_minus_low_mmhg,selected");
  assert.equal(rows.length,211);
  assert.deepEqual(rows.filter(row=>row.endsWith(",1")),["8,476,125.333840,94.10274625,87.94132610,-6.16142015,1"]);
  assert.equal(rows[0].split(",")[1],"0");
  assert.equal(rows.at(-1).split(",")[1],"840");
});

test("CLI rejects altered sample data before emitting CSV",()=>{
  const dir=mkdtempSync(join(tmpdir(),"ecg-studio-point-"));
  try{
    const point=JSON.parse(readFileSync(fixture,"utf8"));point.sample.high_mmhg=0;
    const path=join(dir,"changed.json");writeFileSync(path,JSON.stringify(point));
    const bad=run(path,"--csv");assert.equal(bad.status,2);assert.equal(bad.stdout,"");
    assert.match(bad.stderr,/Pair point check failed/);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
