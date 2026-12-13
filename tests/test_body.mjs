import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile,mkdtemp,writeFile,rm} from "node:fs/promises";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {decodeRecordings} from "../web/organ-data.js";
import {bodyDefaults,bodyFrame,bodyPosition,bodyParams,bodySample,clockFile,clockRows,clocks,
  gradeClocks,readClockProof,spanMs} from "../web/organ-body-data.js";
import {clockJUnit,clockKit,maxClockError} from "../web/organ-body-tools.js";
import {digest} from "../tools/probe_files.mjs";

const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");
const data=await decodeRecordings(read,digest);
const source=await readFile(new URL("../native/clock_replay.c",import.meta.url),"utf8");
const raw=await read(clockFile);
const proof=await readClockProof(raw,source,digest);
const grade={first:null,wrong:0,firstLocked:5000,lockedWrong:25000,total:26250};

test("QNX recordings, original source and every index of both producer runs agree",async()=>{
  assert.deepEqual(proof.grade,grade);
  assert.equal(proof.runs.length,2);
  assert.ok(proof.runs.every(r=>r.messages===31500&&r.elapsed>0));
  assert.equal(new Set(proof.runs.flatMap(r=>[r.parent,r.pulse,r.lung])).size,6);
  assert.equal(proof.hash,digest(clockRows()));
  assert.equal((await readClockProof(proof.text.replaceAll("\n","\r\n"),source,digest)).hash,proof.hash);
  await assert.rejects(readClockProof(raw+" ",source,digest));
  await assert.rejects(readClockProof(raw,source+" ",digest));
  const edited=JSON.parse(raw);
  edited.runs[0].rows_sha256="0".repeat(64);
  await assert.rejects(readClockProof(JSON.stringify(edited),source,digest));
});

test("the compositor uses the last published respiratory sample through each half-open cycle",()=>{
  const both=[];
  for(let t=0;t<spanMs;t+=4){
    const c=clocks(t);
    assert.equal(c.beat,4*(t/4%210));
    assert.equal(c.breath,20*(Math.floor(t/20)%250));
    if(!c.beat&&!c.breath&&!(t%20))both.push(t);
  }
  assert.deepEqual(both,[0]);
  assert.deepEqual(clocks(4996),{beat:796,breath:4980,locked:4980});
  assert.deepEqual(clocks(5000),{beat:800,breath:0,locked:4980});
  assert.deepEqual(clocks(5040),{beat:0,breath:40,locked:0});
  for(const n of [1,105000,-4,NaN,1.1,"4"])assert.throws(()=>clocks(n));
});

test("a six-beat reset changes only ventilation and the export names the actual QNX rows",()=>{
  const correct=bodyFrame(data,bodyDefaults),bad={...bodyDefaults,mode:"locked",lens:"chest"};
  const fault=bodyFrame(data,bad),sample=JSON.parse(bodySample(data,bad,proof));
  assert.equal(correct.heart,fault.heart);assert.equal(correct.brain,fault.brain);
  assert.equal(fault.heart.time_ms,404);assert.equal(fault.brain.time_ms,404);
  assert.equal(correct.lung.left_ml.toFixed(1),"235.7");assert.equal(fault.lung.left_ml.toFixed(1),"116.5");
  assert.equal(sample.match,false);assert.equal(sample.panels[2].index,20);
  assert.equal(sample.expected_breath_ms,1200);assert.equal(sample.shown_breath_ms,400);
  assert.equal(sample.panels[0].sample.ao_mmhg,fault.heart.ao_mmhg);
  assert.equal(sample.panels[1].worker,data.pulse.high.receipt.worker_pid);
  assert.equal(maxClockError(data,"obstructed"),100800);
  assert.deepEqual(bodyPosition(bodyParams(bad)),bad);
  for(const param of ["ms=-1","ms=2","ms=105000","ms=04","depth=51","depth=-46","arm=foo","camera=no","lens=brain","mode=bad","flow=true"]){
    assert.throws(()=>bodyPosition(new URLSearchParams(param)),param);
  }
});

test("a local dump may change the candidate, never the times or the two reference columns",async()=>{
  const text=clockRows();
  assert.deepEqual(gradeClocks(text.replaceAll("\n","\r\n")),grade);
  const one=text.replace(/^0 0 0 0 0\n/,"0 0 0 0 1\n");
  assert.deepEqual(gradeClocks(one),{...grade,wrong:1,first:0});
  assert.match(clockJUnit(gradeClocks(one)),/1 wrong frames\. First at 0 ms/);
  assert.match(clockJUnit(grade,true),/25000 wrong frames\. First at 5000 ms/);
  for(const s of [text.slice(1),text.slice(0,-1),text+"\n","0 0",...[
    "0 0 0 0 250","0 0 0 0 -1","0 0 0 0 00","0 1 0 0 0","0 0 1 0 0","0 0 0 1 0","4 0 0 0 0"
  ].map(row=>text.replace(/^0 0 0 0 0/,row))])assert.throws(()=>gradeClocks(s));
  assert.deepEqual(await clockKit(data,bodyDefaults,proof,digest),await clockKit(data,bodyDefaults,proof,digest));
});

test("the clocks CLI returns distinct clean, regression and malformed statuses and never overwrites",async()=>{
  const cwd=await mkdtemp(join(tmpdir(),"clock-"));
  const script=fileURLToPath(new URL("../tools/check_clocks.mjs",import.meta.url));
  const run=(status,...args)=>{
    const r=spawnSync(process.execPath,[script,...args],{cwd,encoding:"utf8",timeout:20000});
    assert.equal(r.status,status,r.stderr+r.stdout);
  };
  try{
    run(0,"--ms","100800","--sample","clean.json","--kit","clocks.zip");
    run(1,"--locked","--sample","bad.json","--junit","bad.xml");
    assert.match(await readFile(join(cwd,"bad.xml"),"utf8"),/25000 wrong/);
    run(2,"--ms","5","--kit","bad.zip");
    run(2,"--locked","--locked");
    run(2,"--sample","bad.json");
    const before=await readFile(join(cwd,"bad.json"),"utf8");
    assert.equal(JSON.parse(before).match,false);
    await writeFile(join(cwd,"observed.txt"),clockRows());
    run(0,"--observed","observed.txt");
    run(2,"--observed","observed.txt","--locked");
    run(2,"--observed","bad.json");
  }finally{await rm(cwd,{recursive:true,force:true});}
});
