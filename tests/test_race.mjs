import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,mkdirSync,mkdtempSync,rmSync,existsSync,writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {digest} from "../tools/watchdog_io.mjs";
import {raceOrders,raceGuards,raceFiles,verifyRace,raceSteps,swapsFrom,raceReport,raceJUnit,
  raceProgram,raceOutput,raceSource,parseRaceRun,localRaceSteps} from "../web/pulse-race.js";

const root=fileURLToPath(new URL("../",import.meta.url));
const read=file=>readFileSync(file,"utf8").replace(/\r\n/g,"\n");
const parts=Object.fromEntries(Object.entries(raceFiles).map(([k,n])=>[k,read(join(root,n))]));
const study=await verifyRace(parts,digest);

test("22 legal FIFO orders from the 7! permutations, with each exchange reversible",()=>{
  const legal=new Set();
  function visit(word,rest){
    if(!rest){
      if(word.replace(/[DKNT]/g,"")==="COF"&&word.replace(/[COF]/g,"")==="DKNT"&&
         word.indexOf("O")<word.indexOf("N"))legal.add(word);
      return;
    }
    for(const c of rest)visit(word+c,rest.replace(c,""));
  }
  visit("","CDFKNOT");
  assert.equal(legal.size,22);
  assert.equal(raceOrders.length,22);
  assert.deepEqual(new Set(raceOrders),legal);
  for(const [index,word] of raceOrders.entries()){
    for(const {order,left} of swapsFrom(index+1)){
      const next=[...word];
      [next[left-1],next[left]]=[next[left],next[left-1]];
      assert.equal(next.join(""),raceOrders[order-1]);
      assert.ok(swapsFrom(order).some(s=>s.left===left&&s.order===index+1));
    }
  }
});

test("a held pulse can outlive its request, while a second alert must still fire",()=>{
  assert.equal(raceOrders[15],"DCOKNTF");
  assert.equal(raceOrders[18],"DCKONTF");
  const steps=raceSteps(16,"pending"),fixed=raceSteps(16,"both");
  assert.deepEqual([steps[3].held,...steps[3].queue],[41,42]);
  assert.deepEqual([steps[4].pulse,steps[4].active,steps[4].pending,steps[4].expected],[41,42,true,false]);
  assert.equal(steps[4].ok,false);
  assert.equal(fixed[4].warn,false);
  assert.ok(steps[6].warn&&fixed[6].warn&&fixed[6].ok);
  assert.ok(raceSteps(19,"pending").every(s=>s.ok));
  assert.deepEqual(raceReport(study,"pending",16).shortest_flip,[16,19]);
  steps[1].answer.pending=true;
  steps[3].queue.pop();
  assert.deepEqual(raceSteps(16,"pending")[3].queue,[42]);
  assert.equal(raceSteps(16,"pending")[1].answer.pending,false);
});

test("all guard scores, alerts and shortest paths agree with pairwise inversion counts",()=>{
  function distance(a,b){
    let n=0;
    for(let i=0;i<a.length;i++)for(let j=i+1;j<a.length;j++)n+=+(b.indexOf(a[i])>b.indexOf(a[j]));
    return n;
  }
  for(const [guard,passed,extra] of [["pending",13,9],["ticket",4,22],["always",1,35],["both",22,0]]){
    for(const [j,word] of raceOrders.entries()){
      const report=raceReport(study,guard,j+1);
      assert.deepEqual([report.passed,report.extra,report.kept,report.required],[passed,extra,9,9]);
      const orders=report.orders,path=report.shortest_flip;
      const candidates=orders.filter(r=>r.pass!==orders[j].pass);
      if(!candidates.length){assert.deepEqual(path,[]);continue;}
      assert.equal(path[0],j+1);
      assert.equal(path.length-1,Math.min(...candidates.map(r=>distance(word,r.word))));
      for(let k=1;k<path.length;k++)assert.equal(distance(orders[path[k-1]-1].word,orders[path[k]-1].word),1);
      assert.notEqual(orders[path.at(-1)-1].pass,orders[j].pass);
    }
    const xml=raceJUnit(raceReport(study,guard));
    assert.equal(xml.match(/<testcase /g).length,22);
    assert.equal(xml.match(/<failure /g)?.length??0,22-passed);
  }
});

test("every focused C export matches source and three output hashes, including expected failures",()=>{
  assert.equal(study.programs.length,89);
  const sourceHashes=new Set([digest(study.source)]);
  for(const id of raceOrders.keys())for(const guard of Object.keys(raceGuards)){
    const entry=raceProgram(study,id+1,guard);
    const source=raceSource(study.source,id+1,guard);
    assert.equal(entry.source,digest(source));
    sourceHashes.add(entry.source);
    assert.equal(entry.exit,Number(raceSteps(id+1,guard).some(s=>!s.ok)));
    for(const [cpu,key] of ["host","single","dual"].entries()){
      const out=raceOutput(study,id+1,guard,cpu);
      assert.equal(digest(out),entry[key]);
      assert.ok(out.includes("\nORDER "+(id+1)+" "+raceOrders[id]+"\n"));
      assert.ok(out.endsWith("RESULT 1 "+entry.exit+"\n"));
      assert.throws(()=>parseRaceRun(out),/--all/);
    }
  }
  assert.equal(sourceHashes.size,89);
});

test("fail closed on source, recording, build list, channel and untrusted parameter changes",async()=>{
  for(const name of Object.keys(raceFiles))await assert.rejects(verifyRace({...parts,[name]:parts[name]+" "},digest));
  await assert.rejects(verifyRace({...parts,raceTwo:parts.raceTwo.replace(/RACE1 QNX 2 .+/,"RACE1 QNX 2 5 5 7")},digest));
  for(const [n,g] of [[0,"pending"],[23,"both"],[4.5,"ticket"],["2","always"],[2,"__proto__"],[1,"both;"]]){
    assert.throws(()=>raceSource(study.source,n,g));
    assert.throws(()=>raceSteps(n,g));
  }
  assert.throws(()=>raceSource(study.source+"focus_order = 0;",1,"both"));
  assert.throws(()=>raceOutput(study,1,"both",3));
});

test("local runs are explicitly unverified, with line numbers in their own text",()=>{
  for(const raw of [parts.raceHost,parts.raceOne,parts.raceTwo.split("\n").slice(2).join("\n")]){
    const run=parseRaceRun(raw.replace(/\n/g,"\r\n"));
    assert.equal(run.text,raw);
    const report=raceReport(study,"pending",16,run);
    assert.equal(report.verified,false);
    assert.equal(report.guard,"local");
    assert.equal(report.passed,22);
    assert.equal(report.selected,undefined);
    const c=localRaceSteps(run,16)[4];
    assert.match(raw.split("\n")[c.line-1],/^STEP K 42 1 41 /);
  }
  const missing=raceOrders.filter(w=>w.indexOf("K")<w.indexOf("C")||w.indexOf("T")<w.indexOf("F")).length;
  const muted=parts.raceHost.replace(/ 1$/gm," 0").replace("RESULT 22 0","RESULT 22 "+missing);
  const report=raceReport(study,"both",16,parseRaceRun(muted));
  assert.deepEqual([report.passed,report.extra,report.kept,report.required],[22-missing,0,0,9]);
  assert.equal(report.orders[15].checks[1].ok,false);
});

test("reject partial runs, oversized files and changes outside the final two decision bits per order",()=>{
  const raw=parts.raceOne;
  for(const input of [
    raw.slice(0,57),raw+"\n","\ufeff"+raw," ".repeat(16385),raw.replace("ELF ","ELF -"),
    raw.replace(/RACE1 QNX 1 .+/,"RACE1 QNX 1 1 1 3"),raw.replace("ORDER 2 ","ORDER 3 "),
    raw.replace("STEP C 41","STEP C 42"),raw.replace(/(STEP D .+)0\n/,"$11\n"),
    raw.replace(/(STEP K .+)0\n/,"$12\n"),raw.replace("RESULT 22 0","RESULT 22 1"),
    raw.replace(/\nSTEP K[^\n]+/,"\n<script>1</script>")
  ]){
    assert.notEqual(input,raw);
    assert.throws(()=>parseRaceRun(input));
  }
});

test("CLI writes stand-alone source, raw QNX output, diagnostics, JSON and JUnit for the entire run",t=>{
  mkdirSync(join(root,"build"),{recursive:true});
  const cwd=mkdtempSync(join(root,"build","race test "));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const run=(code,...args)=>{
    const r=spawnSync(process.execPath,[join(root,"tools/check_race.mjs"),...args],{cwd,encoding:"utf8",timeout:15000});
    assert.equal(r.status,code,r.stderr);
    return r;
  };
  const files=["--emit","test.c","--expected","expected.txt","--json","report.json","--junit","result.xml"];
  const result=run(1,"--guard","pending","--order","16","--diagnostics","--cpu","2",...files);
  assert.match(result.stdout,/13\/22 orders pass/);
  assert.match(result.stdout,/16 -> 19/);
  assert.match(result.stderr,/pulse-race-2.txt:128:1: error: Order 16 step 4/);
  assert.equal(result.stderr.match(/ECG221/g).length,9);
  assert.equal(read(join(cwd,"test.c")),raceSource(study.source,16,"pending"));
  assert.equal(read(join(cwd,"expected.txt")),raceOutput(study,16,"pending",2));
  const report=raceReport(study,"pending");
  assert.deepEqual(JSON.parse(read(join(cwd,"report.json"))),report);
  assert.equal(read(join(cwd,"result.xml")),raceJUnit(report));
  assert.match(run(1,"--guard","pending","--order","19").stdout,/DCKONTF \| PASS/);
  assert.match(run(0,"--diagnostics").stdout,/22\/22 orders pass/);
  run(2,"--emit","test.c","--json","new.json");
  run(2,"--emit","new.json","--json","new.json");
  assert.equal(existsSync(join(cwd,"new.json")),false);
  writeFileSync(join(cwd,"run.txt"),parts.raceHost);
  assert.match(run(0,"--input","run.txt").stdout,/unverified/);
  for(const args of [["--order","016"],["--cpu","3"],["--guard","constructor"],["--input","expected.txt"],
    ["--input","run.txt","--guard","both"],["--input","run.txt","--emit","try.c"]])run(2,...args);
  assert.equal(existsSync(join(cwd,"try.c")),false);
});
