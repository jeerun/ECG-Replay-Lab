import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {mkdtemp,readFile,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

import {decodeRecordings} from "../web/organ-data.js";
import {hostCache} from "../web/organ-trace.js";
import {attachComparison,compareBuilds,comparisonXML,exampleBuilds,initialView,oneRequest,readComparison,replayRequest} from "../web/organ-compare-data.js";

const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");
const hash=s=>createHash("sha256").update(s).digest("hex");
const data=await decodeRecordings(read,hash);
const fixture=async stem=>JSON.parse(await read("organ-"+stem+".json"));
const before=await fixture("readouts"),partial=await fixture("patch-a"),fixed=await fixture("patch-b");
const xml=comparisonXML;
const compare=(a,b)=>compareBuilds(data,a,b);
const lab='<html data-offline-start=""><script id="build-pair" type="application/octet-stream" data-digest=""></script></html>';

test("three independent UI exports match the requested examples without embedded verdicts",()=>{
  assert.deepEqual(exampleBuilds(data,"a"),[before,partial]);
  assert.deepEqual(exampleBuilds(data,"b"),[before,fixed]);
  assert.throws(()=>exampleBuilds(data,"c"));
  for(const sample of [before,partial,fixed]){
    assert.deepEqual(sample.observations.map(o=>o.text),["130.5","299.1","86.2"]);
    assert.deepEqual(sample.observations.map(o=>o.requested_ms),[404,540,404]);
  }
});

test("identical scores, labels and requests still contain a new failure",()=>{
  const r=compare(before,partial);
  assert.equal(r.sameText,3);
  assert.equal(r.passed,false);
  assert.deepEqual(r.issues,[0,1]);
  assert.deepEqual(r.totals,{fixed:1,regressed:1,failing:0,passing:1});
  assert.deepEqual(r.before.failures,[0]);
  assert.deepEqual(r.after.failures,[1]);
  assert.deepEqual(r.rows[1].after.mismatches,["pid","waveform"]);
  assert.equal(r.rows[1].after.shown.value,r.rows[1].before.shown.value);
  assert.match(xml(r),/tests="3" failures="1" errors="0"/);
  assert.match(xml(r),/name="lungs.obstructed.2"><failure type="NewFailure" message="New failure. pid, waveform"/);
  assert.deepEqual(initialView(r),{index:0,side:"before"});
});

test("existing failures block a build, repaired ones do not",()=>{
  const pending=compare(before,before),done=compare(before,fixed),clean=compare(fixed,fixed);
  assert.equal(pending.passed,false);
  assert.match(xml(pending),/type="ExistingFailure"/);
  assert.equal(pending.totals.failing,1);
  assert.equal(done.passed,true);
  assert.deepEqual(done.totals,{fixed:1,regressed:0,failing:0,passing:2});
  assert.doesNotMatch(xml(done),/<failure /);
  assert.deepEqual(initialView(clean),{index:0,side:"after"});
  assert.deepEqual(initialView(compare(fixed,partial)),{index:1,side:"after"});
  assert.deepEqual(compare(partial,before).after.failures,[0]);
});

test("pair request ordinals rather than sorting or dropping duplicate keys",()=>{
  const list=(...items)=>({schema:before.schema,observations:items.map(x=>x.observations[0])});
  const r=compare(list(before,fixed,before),list(fixed,before,before));
  assert.deepEqual(r.rows.map(row=>row.change),["fixed","regressed","failing"]);
  assert.throws(()=>compare(list(before),list(fixed,before)),/counts/);
  const reordered=structuredClone(fixed);
  reordered.observations.reverse();
  assert.throws(()=>compare(before,reordered),/Request 1 differs/);
  const other=structuredClone(fixed);
  other.observations[2].requested_ms=408;
  assert.throws(()=>compare(before,other),/Request 3 differs/);
  const broken=structuredClone(fixed);
  broken.observations[0].shown.index=-1;
  assert.throws(()=>compare(broken,fixed),/Before file.*1/);
  assert.throws(()=>compare(fixed,broken),/After file.*1/);
  assert.throws(()=>compare(null,fixed),/Before file/);
  assert.throws(()=>compare(before,{...fixed,passed:true}),/After file/);
});

test("changed text on a correct row fails the candidate independently of trace identity",()=>{
  const changed=structuredClone(fixed);
  changed.observations[2].text="86.3";
  const r=compare(fixed,changed);
  assert.equal(r.sameText,2);
  assert.deepEqual(r.rows[2].after.mismatches,["text"]);
  assert.deepEqual(r.after.failures,[2]);
  changed.observations[2].text="bad <text>";
  assert.throws(()=>compare(fixed,changed));
});

test("48 real host requests separate a partial cache fix from a clean build",()=>{
  const [one,two,three]=["text","time","identity"].map(k=>hostCache(data,k));
  const first=compare(one,two),second=compare(two,three);
  assert.deepEqual(first.totals,{passing:45,fixed:2,regressed:0,failing:1});
  assert.deepEqual(second.totals,{passing:47,fixed:1,regressed:0,failing:0});
  assert.deepEqual(second.issues,[22]);
  assert.equal(first.passed,false);
  assert.equal(second.passed,true);
  assert.equal(second.sameText,48);
});

test("portable comparisons bind both observations, selected build, request and XML",async()=>{
  const r=compare(before,partial),view={index:1,side:"after"};
  const html=await attachComparison(lab,r,view,hash);
  const [,digest,body]=html.match(/data-digest="([a-f0-9]{64})">([^<]+)</);
  const check=(b,h=hash(b))=>readComparison(data,b,h,hash);
  const restored=await check(body,digest);
  assert.equal(restored.index,1);
  assert.equal(restored.side,"after");
  assert.deepEqual(restored.report,r);
  await assert.rejects(()=>check(body.substring(1),digest));
  await assert.rejects(()=>attachComparison(lab+lab,r,view,hash));
  await assert.rejects(()=>attachComparison(lab,r,{index:3,side:"before"},hash));
  for(const change of [p=>p.index=4,p=>p.side="toString",p=>p.xml="none",
    p=>p.before.observations[0].shown.value=0,p=>p.after.observations[1].shown.pid=7]){
    const changed=JSON.parse(atob(body));change(changed);
    await assert.rejects(()=>check(btoa(JSON.stringify(changed))));
  }
});

test("the last of 10,000 requests keeps its original ordinal and both sides",async()=>{
  const a=Array(10000).fill(fixed.observations[0]),b=a.slice();
  b[9999]=before.observations[0];
  const r=compare({...fixed,observations:a},{...fixed,observations:b});
  assert.deepEqual(r.issues,[9999]);
  assert.equal(r.totals.regressed,1);
  const html=await attachComparison(lab,r,initialView(r),hash);
  const [,digest,body]=html.match(/data-digest="([a-f0-9]{64})">([^<]+)</);
  const saved=await readComparison(data,body,digest,hash);
  assert.equal(saved.index,9999);
  assert.equal(saved.report.rows[9999].after.shown.index,100);
  const file=oneRequest(saved.report,9999);
  assert.ok(file.length<1024);
  assert.deepEqual(replayRequest(data,JSON.parse(file)).rows,[r.rows[9999]]);
});

test("single-request exports contain no unrelated rows or expected result",()=>{
  const r=compare(before,partial);
  const file=JSON.parse(oneRequest(r,1));
  assert.deepEqual(file,{schema:"ecg-readout-pair/v1",before:before.observations[1],after:partial.observations[1]});
  assert.equal(replayRequest(data,file).passed,false);
  assert.equal(replayRequest(data,JSON.parse(oneRequest(r,0))).passed,true);
  assert.throws(()=>oneRequest(r,-1));
  assert.throws(()=>oneRequest(r,3));
  assert.throws(()=>replayRequest(data,{...file,after:partial.observations[0]}),/differs/);
  assert.throws(()=>replayRequest(data,{...file,passed:true}));
  assert.throws(()=>replayRequest(data,{...file,schema:"other"}));
  assert.throws(()=>replayRequest(data,null));
});

test("the CLI reproduces JUnit and HTML, rejects unpaired files and never overwrites",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"organ pair "));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const cli=fileURLToPath(new URL("../tools/check_organ_replay.mjs",import.meta.url));
  const run=(...args)=>spawnSync(process.execPath,[cli,"--compare",...args],{cwd:dir,encoding:"utf8"});
  const a="before.json",b="after.json",c="fixed.json";
  for(const [name,trace] of [[a,before],[b,partial],[c,fixed]])await writeFile(join(dir,name),"\ufeff"+JSON.stringify(trace));
  await writeFile(join(dir,"lab.html"),lab);
  const bad=run(a,b,"--html","diff.html","--template","lab.html","--junit","report.xml","--first-failure","request.json");
  assert.equal(bad.status,1,bad.stderr);
  assert.match(bad.stdout,/2\/3 before -> 2\/3 after/);
  assert.match(bad.stdout,/#2 lungs\/obstructed · New failure/);
  assert.equal(await readFile(join(dir,"report.xml"),"utf8"),xml(compare(before,partial)));
  assert.equal(await readFile(join(dir,"diff.html"),"utf8"),await attachComparison(lab,compare(before,partial)));
  assert.equal(await readFile(join(dir,"request.json"),"utf8"),oneRequest(compare(before,partial),1));
  const repro=spawnSync(process.execPath,[cli,"--repro","request.json","--junit","single.xml"],{cwd:dir,encoding:"utf8"});
  assert.equal(repro.status,1,repro.stderr);
  assert.match(repro.stdout,/One request only/);
  assert.match(repro.stdout,/New failure/);
  assert.equal(run(a,c,"--first-failure","unused.json").status,0);
  await assert.rejects(()=>readFile(join(dir,"unused.json")),{code:"ENOENT"});
  await writeFile(join(dir,"short.json"),JSON.stringify({...fixed,observations:fixed.observations.slice(1)}));
  for(const opts of [[a],[a,"short.json"],[a,c,"--template","lab.html"],[a,b,"--junit","report.xml"],
    [a,b,"--html","diff.html"],[a,c,"--first-failure","request.json"],
    [a,b,"--junit","new","--first-failure","./new"],[a,c,"--junit","new","--html","./new"],["--scan",a]]){
    assert.equal(run(...opts).status,2,opts.join(" "));
  }
  assert.equal(await readFile(join(dir,"report.xml"),"utf8"),xml(compare(before,partial)));
});
