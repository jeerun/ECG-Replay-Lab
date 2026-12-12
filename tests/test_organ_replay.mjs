import assert from "node:assert/strict";
import test from "node:test";
import {readFile,mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {
  checkPresentation,decodeRecordings,defaults,example,makeCase,parsePosition,readFrame,
  checkObservations,lungRouting,scanCSV,scanFrames,validState,verifyCase
} from "../web/organ-data.js";

const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");
const hash=s=>createHash("sha256").update(s).digest("hex");
const data=await decodeRecordings(read,hash);

test("the two cerebral workers have exactly the same inlet and distinct model peak times",()=>{
  const {marks,pulse}=data;
  assert.equal(marks.high.aoPeakMs,404);
  assert.equal(marks.low.aoPeakMs,404);
  assert.equal(marks.low.peakLagMs,92);
  assert.equal(marks.high.peakLagMs,232);
  assert.equal(marks.high.openMs,254.25);
  assert.equal(marks.low.openSampleMs,256);
  assert.equal(marks.volumeGap,540);
  for(const arm of ["low","high"]){
    assert.equal(pulse[arm].source_waveform_sha256,pulse.heart.receipt.waveform_sha256);
    assert.deepEqual(pulse[arm].beats[7].samples.map(s=>s.ao_mmhg),pulse.heart.beats[7].samples.map(s=>s.ao_mmhg));
  }
});

test("different clock domains never seek or substitute each other's samples",()=>{
  const original=readFrame(data,defaults);
  const end=readFrame(data,{...defaults,breath:5000});
  assert.equal(end.lungs.shown.time_ms,5000);
  assert.equal(end.heart.shown,original.heart.shown);
  assert.equal(end.brain.shown,original.brain.shown);
  const aligned=readFrame(data,{...defaults,beat:840,preset:"symmetric"});
  assert.equal(aligned.brain.shown.time_ms,840);
  assert.equal(aligned.heart.shown.time_ms,840);
  assert.equal(aligned.lungs.shown.time_ms,540);
  assert.equal(aligned.lungs.shown.left_ml,original.lungs.shown.right_ml);
  assert.equal(original.lungs.shown.left_ml,143.92872);
});

for(const [channel,ms,delay,rounded] of [["heart",404,4,"130.5"],["lungs",1760,20,"349.3"],["brain",636,4,"89.0"]]){
  test(channel+" example detects a previous row hidden by one-decimal rounding",()=>{
    const report=makeCase(data,example(data,defaults,channel));
    const c=report.checks[channel];
    assert.equal(report.passed,false);
    assert.equal(c.expected.time_ms,ms);
    assert.equal(c.shown.time_ms,ms-delay);
    assert.equal(c.age_ms,delay);
    assert.equal(c.sameDisplay,true);
    assert.equal(c.expected.value.toFixed(1),rounded);
    assert.notEqual(c.shown.value,c.expected.value);
    assert.equal(Object.values(report.checks).filter(r=>!r.passed).length,1);
    assert.deepEqual(verifyCase(data,JSON.parse(JSON.stringify(report))),report);
    const restored=makeCase(data,{...report.position,fault:null});
    assert.ok(restored.passed);
    assert.deepEqual(restored.checks[channel].shown,c.expected);
    assert.equal(restored.checks[channel].age_ms,0);
  });
}

test("the checker also catches substitutions with numerically identical samples",()=>{
  const row=makeCase(data,defaults).checks.heart.shown;
  for(const key of ["pid","waveform","time_ms","index"]){
    const result=checkPresentation(row,{...row,[key]:key==="waveform"?"0".repeat(64):row[key]+1});
    assert.equal(result.passed,false);
    assert.equal(result.sameDisplay,true);
  }
});

test("changing worker settings keeps the same sampled fault and a valid link",()=>{
  const other={...defaults,arm:"low",preset:"symmetric"};
  for(const channel of ["heart","lungs","brain"]){
    const pos=example(data,other,channel);
    assert.deepEqual(parsePosition(new URLSearchParams(pos).toString()),pos);
    const report=makeCase(data,pos);
    assert.equal(report.checks[channel].sameDisplay,true);
    if(channel==="brain")assert.equal(report.checks[channel].shown.time_ms,492);
  }
});

test("invalid links, unaligned rows and underflow cannot select unrecorded frames",()=>{
  for(const query of ["?beat=3","?beat=844","?arm=prototype","?breath=-20","?breath=NaN","?preset=air","?fault=__proto__","?beat=0&fault=brain","?breath=0&fault=lungs"]){
    assert.deepEqual(parsePosition(query),defaults);
  }
  assert.equal(validState({...defaults,beat:"404"}),false);
  assert.throws(()=>makeCase(data,{...defaults,fault:"lungs",breath:0}),/position/);
});

test("editing metadata, verdicts, source IDs, row values or extra keys invalidates the file",()=>{
  for(const change of [
    r=>r.passed=true,r=>r.position.fault="brain",r=>r.checks.heart.age_ms=0,
    r=>r.checks.heart.shown.pid++,r=>r.checks.lungs.expected.value+=.000001,
    r=>r.checks.brain.shown.waveform="changed",r=>r.sources.pulse.sha256="0".repeat(64),
    r=>r.position.override=true,r=>r.checks.extra={}
  ]){
    const copy=structuredClone(makeCase(data,example(data,defaults,"heart")));
    change(copy);
    assert.throws(()=>verifyCase(data,copy));
  }
});

test("the recording digest tolerates CRLF but rejects edits before rendering",async()=>{
  const crlf=await decodeRecordings(async name=>(await read(name)).replace(/\r?\n/g,"\r\n"),hash);
  assert.deepEqual(crlf.marks,data.marks);
  for(const word of ["ventilation","circulation"]){
    await assert.rejects(decodeRecordings(async name=>(await read(name))+(name.includes(word)?" ":""),hash),/recording/);
  }
});

test("the CLI differentiates stale frames, a clean replay and invalid evidence",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"ecg-organ-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,"case.json"),xml=join(dir,"result.xml");
  const tool=fileURLToPath(new URL("../tools/check_organ_replay.mjs",import.meta.url));
  const run=(...args)=>spawnSync(process.execPath,[tool,...args],{cwd:dir,encoding:"utf8"});
  const report=makeCase(data,example(data,defaults,"lungs"));
  await writeFile(file,JSON.stringify(report));
  const bad=run(file,"--junit",xml);
  assert.equal(bad.status,1,bad.stderr);
  assert.match(bad.stdout,/20 ms old/);
  const text=await readFile(xml,"utf8");
  assert.match(text,/tests="3" failures="1"/);
  assert.match(text,/type="StaleFrame"/);
  assert.equal(run(file,"--junit",xml).status,2);
  assert.equal(await readFile(xml,"utf8"),text);
  assert.equal(run("--demo","matched").status,0);
  assert.equal(run("--demo","heart").status,1);
  assert.equal(run("--demo","not-a-model").status,2);
  await writeFile(file,JSON.stringify({...report,passed:true}));
  assert.equal(run(file).status,2);
});

test("the exhaustive scan tests every adjacent pair and its clean control in each recorded window",()=>{
  const scan=scanFrames(data);
  assert.equal(scan.passed,true);
  assert.equal(scan.count,1130);
  assert.equal(scan.detected,1130);
  assert.equal(scan.clean,1130);
  assert.equal(scan.missed,272);
  assert.equal(scan.twoDecimals,86);
  assert.deepEqual(scan.runs.map(r=>[r.pid,r.pairs.length,r.missed]),[
    [29540387,210,6],[29618211,210,19],[29696035,210,99],[42598504,250,74],[42717288,250,74]
  ]);
  const csv=scanCSV(scan).trim().split("\n");
  assert.equal(csv.length,1131);
  assert.equal(csv.filter(s=>s.split(",")[9]==="true").length,272);
  assert.equal(new Set(csv.map(s=>s.split(",").length)).size,1);
  for(const r of scan.runs)for(const [i,p] of r.pairs.entries()){
    assert.equal(p.shown.index,i);
    assert.equal(p.expected.index,i+1);
    assert.notEqual(p.shown.value,p.expected.value);
    assert.equal(p.correct,true);
    assert.equal(p.age_ms,r.channel==="lungs"?20:4);
  }
});

function observed(ms=404){
  return {signal:"heart",requested_ms:ms,text:"130.5",shown:{
    pid:29540387,index:101,time_ms:404,value:130.511639,waveform:data.pulse.heart.receipt.waveform_sha256
  }};
}
const trace=(...observations)=>({schema:"ecg-organ-observations/v1",observations});

test("the observation verifier accepts real presentation tuples without trusting an injection flag",()=>{
  const clean=observed();
  assert.equal(checkObservations(data,trace(clean)).passed,true);
  const older=observed(400); // A newer frame also has to fail, despite the same rounded text.
  const result=checkObservations(data,trace(clean,older,{...clean,text:"130.4"}));
  assert.equal(result.passed,false);
  assert.deepEqual(result.results.map(r=>r.mismatches),[[],["index","time_ms","value"],["text"]]);
  for(const key of ["pid","waveform","index","time_ms","value"]){
    const wrong=observed();
    wrong.shown[key]=key==="waveform"?"0".repeat(64):wrong.shown[key]+1;
    assert.deepEqual(checkObservations(data,trace(wrong)).results[0].mismatches,[key]);
  }
  for(const invalid of [trace(),{...trace(clean),passed:true},trace({...clean,fault:"heart"}),
    trace({...clean,signal:"toString"}),trace(observed(405)),trace(observed(-4)),trace(observed(844)),
    trace({...clean,text:"<script>"}),trace({...clean,shown:{}}),trace({...clean,shown:{...clean.shown,pid:"1"}})]){
    assert.throws(()=>checkObservations(data,invalid));
  }
});

test("the observation contract checks all five settings, including equal volumes from different workers",()=>{
  const observations=[];
  for(const name of ["heart","brain/low","brain/high","lungs/symmetric","lungs/obstructed"]){
    const [key,setting]=name.split("/");
    const position={...defaults,...(key==="brain"?{arm:setting}:key==="lungs"?{preset:setting}:{})};
    const {expected}=makeCase(data,position).checks[key];
    observations.push({signal:name,requested_ms:expected.time_ms,text:expected.value.toFixed(1),shown:expected});
  }
  assert.equal(checkObservations(data,trace(...observations)).passed,true);
  observations[3].shown=observations[4].shown;
  const {results}=checkObservations(data,trace(...observations));
  assert.deepEqual(results[3].mismatches,["pid","waveform"]);
});

test("the README capture is a real three-panel observation with one hidden heart mismatch",async()=>{
  const trace=JSON.parse(await read("organ-readouts.json"));
  const report=checkObservations(data,trace);
  assert.equal(report.passed,false);
  assert.equal(report.results.length,3);
  assert.deepEqual(report.results.map(r=>r.mismatches),[["index","time_ms","value"],[],[]]);
  assert.equal(report.results[0].text,"130.5");
});

test("the CLI produces JUnit from independent readouts and from the full scan",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"ecg-organ-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,"readouts.json"),xml=join(dir,"observed.xml"),scan=join(dir,"scan.xml");
  const tool=fileURLToPath(new URL("../tools/check_organ_replay.mjs",import.meta.url));
  const run=(...args)=>spawnSync(process.execPath,[tool,...args],{cwd:dir,encoding:"utf8"});
  await writeFile(file,JSON.stringify(trace(observed())));
  assert.equal(run("--observed",file).status,0);
  await writeFile(file,JSON.stringify(trace(observed(),observed(400))));
  const result=run("--observed",file,"--junit",xml);
  assert.equal(result.status,1);
  assert.match(result.stdout,/1 mismatch\./);
  assert.match(await readFile(xml,"utf8"),/tests="2" failures="1"/);
  assert.equal(run("--observed",file,"--junit",xml).status,2);
  assert.equal(run("--scan","--junit",scan).status,0);
  assert.match(await readFile(scan,"utf8"),/tests="5" failures="0"/);
  assert.equal(run("--scan","--junit",scan).status,2);
  assert.equal(run("--observed").status,2);
});

test("wrong lung worker holds time, index and exact value constant across a full breath",()=>{
  const audit=lungRouting(data);
  assert.equal(audit.passed,true);
  for(const key of ["count","identical","different","detected","clean"])assert.equal(audit[key],251);
  for(const [i,readout] of audit.swapped.results.entries()){
    const clean=audit.matched.results[i];
    assert.equal(clean.passed,true);
    assert.deepEqual(readout.mismatches,["pid","waveform"]);
    assert.equal(readout.shown.pid,42598504);
    assert.equal(readout.expected.pid,42717288);
    assert.equal(readout.shown.time_ms,20*i);
    assert.equal(readout.shown.value,clean.shown.value);
    assert.equal(readout.text,clean.text);
  }
  assert.equal(audit.matched.results[27].shown.value,299.126057);
  assert.equal(data.ventilation.obstructed.samples[27].left_ml,143.92872);
  assert.equal(data.ventilation.symmetric.samples[27].left_ml,299.126057);
});

test("a changed value, missing identity distinction or absent left response invalidates the routing experiment",()=>{
  for(const field of ["right_ml","left_ml","worker_pid","waveform_sha256"]){
    const clones=structuredClone(data.ventilation),{obstructed,symmetric}=clones;
    if(field==="right_ml")symmetric.samples[17].right_ml+=.000001;
    else if(field==="left_ml")symmetric.samples[1].left_ml=obstructed.samples[1].left_ml;
    else symmetric.receipt[field]=obstructed.receipt[field];
    const test=lungRouting({...data,ventilation:clones});
    assert.equal(test.passed,false,field);
  }
});

test("routing campaign and single readout have distinct JUnit verdicts",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"routing-lab-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const tool=fileURLToPath(new URL("../tools/check_organ_replay.mjs",import.meta.url));
  const run=(...args)=>spawnSync(process.execPath,[tool,...args],{cwd:dir,encoding:"utf8"});
  const xml=join(dir,"routing.xml"),file=join(dir,"routing.json");
  const job=run("--routing","--junit",xml);
  assert.equal(job.status,0);
  assert.match(job.stdout,/251\/251 wrong workers detected/);
  assert.match(await readFile(xml,"utf8"),/name="Lung routing" tests="2" failures="0"/);
  assert.equal(run("--routing","--junit",xml).status,2);
  assert.equal(run("--routing","--demo","matched").status,2);
  const audit=lungRouting(data);
  await writeFile(file,JSON.stringify(trace(audit.swapped.trace.observations[27])));
  const bad=run("--observed",file);
  assert.equal(bad.status,1);
  assert.match(bad.stdout,/mismatch in pid, waveform/);
  await writeFile(file,JSON.stringify(audit.matched.trace));
  assert.equal(run("--observed",file).status,0);
});
