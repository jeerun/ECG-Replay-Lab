import assert from "node:assert/strict";
import test from "node:test";
import {readFile,mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import {replayLocation} from "../web/organ-location.js";
import {circulationCSV} from "../web/organ-circuit.js";
import {
  checkPresentation,decodeRecordings,defaults,example,makeCase,parsePosition,readFrame,
  checkObservations,lungRouting,scanCSV,scanFrames,validState,valveInterval,verifyCase
} from "../web/organ-data.js";

import {attachTrace,explainRow,hostCache,inspectTrace,observedXML,readTrace} from "../web/organ-trace.js";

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

test("the three cache keys change the bound source without changing any request or text",()=>{
  const runs=["text","time","identity"].map(mode=>inspectTrace(data,hostCache(data,mode)));
  assert.deepEqual(runs.map(r=>r.failures),[[9,22,43],[22],[]]);
  assert.deepEqual(runs.map(r=>r.hidden),[3,1,0]);
  assert.deepEqual(runs.map(r=>r.passed),[false,false,true]);
  const intents=r=>r.trace.observations.map(({signal,requested_ms,text})=>[signal,requested_ms,text]);
  for(const r of runs){
    assert.deepEqual(intents(r),intents(runs[0]));
    assert.equal(r.results.length,48);
    assert.ok(r.results.every(x=>explainRow(data,x).action));
    assert.ok(observedXML(r).includes(`tests="48" failures="${r.failures.length}"`));
  }
  assert.throws(()=>hostCache(data,"unexpected"));
  for(const i of runs[0].failures){
    const r=runs[0].results[i],{key,action}=explainRow(data,r);
    if(i===22){
      assert.deepEqual(action,{routing:540});
      assert.deepEqual(lungRouting(data).swapped.results[27],r);
    }else{
      const c=makeCase(data,action.position).checks[key];
      assert.deepEqual(c.expected,r.expected);
      assert.deepEqual(c.shown,r.shown);
      assert.equal(c.shown.value.toFixed(1),r.text);
    }
  }
});

test("a matching source and time never justify an approximate or mislabelled replay",()=>{
  const normal=observed(),row=hostCache(data,"text").observations[9];
  const explain=o=>explainRow(data,inspectTrace(data,trace(o)).results[0]);
  assert.ok(explain(normal).action);
  for(const o of [{...normal,text:"130.50"},{...normal,requested_ms:400},{...row,requested_ms:408},
    {...row,shown:{...row.shown,pid:1}},{...row,shown:{...row.shown,waveform:row.shown.waveform.slice(0,-1)+(row.shown.waveform.endsWith("a")?"b":"a")}},
    {...row,shown:{...row.shown,index:99999}},{...row,shown:{...row.shown,time_ms:404}},
    {...row,shown:{...row.shown,value:row.shown.value+.000001}}]){
    assert.equal(explain(o).action,null);
  }
  const wrong=hostCache(data,"text").observations[22];
  assert.equal(explain({...wrong,requested_ms:560}).action,null);
  const reversed={...wrong,signal:"lungs/symmetric",shown:lungRouting(data).matched.results[27].shown};
  assert.equal(explain(reversed).action,null);
});

test("every adjacent stale frame and clean control round trips with its exact five-field binding",()=>{
  const pairs=scanFrames(data).runs;
  for(const run of pairs){
    const signal=run.channel==="heart"?"heart":run.channel+"/"+(run.options.preset||run.options.arm);
    for(const pair of run.pairs)for(const shown of [pair.expected,pair.shown]){
      const item={signal,requested_ms:pair.expected.time_ms,shown,text:shown.value.toFixed(1)};
      const r=inspectTrace(data,trace(item)).results[0];
      const {action,key}=explainRow(data,r);
      const replica=makeCase(data,action.position).checks[key];
      assert.deepEqual(replica.shown,shown);
      assert.deepEqual(replica.expected,pair.expected);
      assert.equal(replica.passed,r.passed);
    }
  }
});

test("the last failure in ten thousand records remains addressable",()=>{
  const rows=Array(9999).fill(observed());
  rows.push(observed(400));
  const r=inspectTrace(data,trace(...rows));
  assert.deepEqual(r.failures,[9999]);
  assert.match(observedXML(r),/name="heart.10000"><failure/);
  assert.throws(()=>inspectTrace(data,trace(...rows,observed())));
});

const template='<html data-offline-start=""><script id="host-trace" type="application/octet-stream" data-digest=""></script></html>';
const unpack=doc=>doc.match(/data-digest="([0-9a-f]{64})">([A-Za-z0-9+/=]+)<\/script>/).slice(1);

test("a portable trace binds exact selection, observations and recomputed JUnit",async()=>{
  const r=inspectTrace(data,hostCache(data,"text"));
  const doc=await attachTrace(template,r,22,hash);
  const [digest,payload]=unpack(doc);
  const {report,index}=await readTrace(data,payload,digest,hash);
  assert.deepEqual(report,r);
  assert.equal(index,22);
  assert.equal(hash(payload),digest);
  await assert.rejects(attachTrace(doc,r,1,hash));
  await assert.rejects(attachTrace(template,r,-1,hash));
  await assert.rejects(attachTrace(template,r,48,hash));
  await assert.rejects(readTrace(data,payload+"A",digest,hash));
  const raw=JSON.parse(atob(payload));
  for(const change of [{index:48},{index:1.5},{xml:"a".repeat(64)},{trace:hostCache(data,"identity")}]){
    const next=btoa(JSON.stringify({...raw,...change}));
    await assert.rejects(readTrace(data,next,hash(next),hash));
  }
});

test("the CLI never overwrites a report or hides a failed readout behind a successful export",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"ecg-trace-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,"readouts.json"),xml=join(dir,"result.xml"),lab=join(dir,"lab.html"),html=join(dir,"trace.html");
  const tool=fileURLToPath(new URL("../tools/check_organ_replay.mjs",import.meta.url));
  const run=(...args)=>spawnSync(process.execPath,[tool,...args],{cwd:dir,encoding:"utf8"});
  const input=hostCache(data,"text");
  await writeFile(file,"\uFEFF"+JSON.stringify(input));
  await writeFile(lab,template);
  const args=["--observed",file,"--html",html,"--template",lab];
  assert.equal(run(...args,"--junit",xml).status,1);
  const [digest,payload]=unpack(await readFile(html,"utf8"));
  const {report,index}=await readTrace(data,payload,digest,hash);
  assert.equal(index,9);
  assert.deepEqual(report.trace,input);
  assert.equal(await readFile(xml,"utf8"),observedXML(report));
  const out=join(dir,"extra.xml");
  assert.equal(run(...args,"--junit",out).status,2);
  await assert.rejects(readFile(out));
  for(const options of [["--template",lab],["--html"],["--html",out,"--junit",out],
    ["--html",out,"--template",html],["--junit",out,"--junit",xml]]){
    assert.equal(run("--observed",file,...options).status,2);
  }
  assert.equal(run("--scan","--html",out).status,2);
  await assert.rejects(readFile(out));
  await writeFile(file,JSON.stringify(hostCache(data,"identity")));
  assert.equal(run("--observed",file,"--template",lab,"--html",out).status,0);
  const [ok,p]=unpack(await readFile(out,"utf8"));
  assert.equal((await readTrace(data,p,ok,hash)).report.passed,true);
});

// Exercise the browser rate limit deterministically, including queued navigations.
function locationFixture({offline=false,frame=false}={}){
  const location=new URL(frame?"about:srcdoc":offline?"file:///demo.html":"https://example.org/organ-lab");
  const writes=[],events={},timers=new Map();
  let now=0,serial=0;
  const view={
    location,performance:{now:()=>now},
    history:{replaceState(_state,_title,target){
      location.href=new URL(target,location).href;
      writes.push(location.href);
    }},
    addEventListener(key,callback){events[key]=callback;},
    setTimeout(fn,delay){timers.set(++serial,{fn,time:now+delay});return serial;},
    clearTimeout(id){timers.delete(id);}
  };
  function advance(ms){
    const end=now+ms;
    while(timers.size){
      const [id,next]=[...timers][0];
      if(next.time>end)break;
      now=next.time;timers.delete(id);next.fn();
    }
    now=end;
  }
  const replace=replayLocation(offline,view);
  const set=query=>replace(new URL("https://example.org/organ-lab?"+query));
  return {location,view,events,timers,writes,advance,set};
}

test("sustained scrubbing shares the selected sample and keeps at most one pending write",()=>{
  const f=locationFixture();
  f.set("beat=404");f.set("beat=404");
  assert.equal(f.location.search,"?beat=404");
  assert.equal(f.writes.length,1);
  for(let i=0;i<3000;i++){
    f.set("beat="+(i%211)*4);
    assert.ok(f.timers.size<=1);
    f.advance(10);
  }
  assert.ok(f.writes.length<100);
  f.set("beat=824");
  f.advance(500);
  assert.equal(f.location.search,"?beat=824");
  assert.equal(f.timers.size,0);
});

test("a newer experiment supersedes a queued sample and an offline navigation supersedes both",()=>{
  for(const navigate of [true,false]){
    const f=locationFixture({offline:true});
    for(let i=0;i<150;i++)f.set("beat="+i*4);
    f.set("test=order&scenario=hold&tab=diff");
    assert.equal(f.timers.size,1);
    if(navigate)f.location.hash="#test=priority";
    f.advance(500);
    assert.equal(f.location.hash,navigate?"#test=priority":"#test=order&scenario=hold&tab=diff");
    assert.equal(f.location.pathname,"/demo.html");
    assert.equal(f.timers.size,0);
  }
});

test("temporary history limits do not interrupt verification or reinstate a discarded reply",()=>{
  const f=locationFixture(),write=f.view.history.replaceState;
  let calls=0;
  f.view.history.replaceState=(...args)=>{
    if(++calls<3)throw new DOMException("History quota","SecurityError");
    write(...args);
  };
  f.set("test=order&step=4");
  f.advance(300);f.set("test=order&step=5");f.advance(1000);
  assert.equal(calls,3);
  assert.equal(f.writes.length,1);
  assert.equal(f.location.search,"?test=order&step=5");
  f.view.history.replaceState=()=>{throw new TypeError("bad history adapter");};
  assert.throws(()=>f.set("beat=0"),/bad history adapter/);
});

test("history retries are finite and do not outlive the tab",()=>{
  for(const leave of [true,false]){
    const f=locationFixture();
    let attempts=0;
    f.view.history.replaceState=()=>{attempts++;throw new DOMException("Denied","SecurityError");};
    f.set("test=order");
    if(leave)f.events.pagehide();
    f.advance(60000);
    assert.equal(attempts,leave?1:5);
    assert.equal(f.timers.size,0);
  }
});

test("an embedded offline replay leaves the containing page in control of navigation",()=>{
  const f=locationFixture({offline:true,frame:true});
  f.set("test=order&tab=diff");
  f.advance(1000);
  assert.equal(f.location.href,"about:srcdoc");
  assert.equal(f.writes.length,0);
});

test("range drags and keyboard repeats publish the last sample on release, with an idle fallback",()=>{
  for(const finish of ["pointerup","keyup","pointercancel",null]){
    const f=locationFixture();
    f.set("beat=0");
    for(let i=1;i<=206;i++){
      f.events.input({target:{type:"range"}});
      f.set("beat="+i*4);
      f.advance(8);
    }
    assert.equal(f.writes.length,1);
    if(finish)f.events[finish]();else f.advance(150);
    assert.equal(f.location.search,"?beat=824");
    assert.equal(f.writes.length,2);
    f.set("test=order&run=2&step=4");
    assert.equal(f.location.search,"?test=order&run=2&step=4");
    assert.equal(f.timers.size,0);
  }
});

test("ordinary clicks stay synchronous through a busy investigation",()=>{
  const f=locationFixture({offline:true});
  for(let i=1;i<=30;i++){
    f.events.click();
    f.set("test=order&trial="+i);
    assert.equal(f.location.hash,"#test=order&trial="+i);
  }
  f.events.input({target:{type:"range"}});
  f.set("beat=404");
  f.events.pagehide();
  f.advance(300);
  assert.equal(f.location.hash,"#test=order&trial=30");
});

test("valve edges sit between published samples on the native quarter-millisecond clock",()=>{
  const beat=data.pulse.heart.beats[7];
  const open=valveInterval(beat,"open"),close=valveInterval(beat,"close");
  assert.deepEqual([open.index,open.at,open.offset,open.before.time_ms,open.after.time_ms],[64,254.25,1.75,252,256]);
  assert.deepEqual([close.index,close.at,close.offset,close.before.time_ms,close.after.time_ms],[121,481.75,2.25,480,484]);
  assert.equal(open.before,beat.samples[63]);
  assert.equal(close.after,beat.samples[121]);
  assert.deepEqual([open.before,open.after,close.before,close.after].map(r=>r.aortic_ml_s),[0,26.277909,9.261633,0]);
  const exact=structuredClone(beat);
  exact.events.find(e=>e.kind==="aortic_open").time_ms=256;
  assert.equal(valveInterval(exact,"open").offset,0);
  assert.equal(valveInterval(exact,"open").index,64);
});

test("an event without one verified transition cannot be replayed as a pair",()=>{
  const beat=data.pulse.heart.beats[7];
  assert.throws(()=>valveInterval(beat,"other"));
  for(const change of [
    b=>b.events=b.events.filter(e=>e.kind!=="aortic_open"),
    b=>b.events.push(b.events.find(e=>e.kind==="aortic_open")),
    b=>b.events.find(e=>e.kind==="aortic_open").time_ms=254.3,
    b=>b.events.find(e=>e.kind==="aortic_open").time_ms=0,
    b=>b.events.find(e=>e.kind==="aortic_open").time_ms=844,
    b=>b.samples[64].aortic_open=false,
    b=>b.samples[63].aortic_open=true,
    b=>b.samples[63].time_ms=253,
    b=>b.samples[64].aortic_ml_s=NaN
  ]){
    const altered=structuredClone(beat);change(altered);
    assert.throws(()=>valveInterval(altered,"open"),/valve/i);
  }
});

test("the downloadable curves bind each event to its first published row",()=>{
  const csv=circulationCSV(data),lines=csv.trimEnd().split("\n");
  assert.equal(lines.length,212);
  assert.equal(lines[0].split(",").length,13);
  const rows=lines.slice(1).map(line=>line.split(","));
  const {heart,low,high}=data.pulse;
  for(const [i,row] of rows.entries()){
    const sample=heart.beats[7].samples[i];
    assert.deepEqual(row.slice(0,10),[8,i*4,sample.ao_mmhg,low.beats[7].samples[i].bed_mmhg,
      high.beats[7].samples[i].bed_mmhg,heart.receipt.worker_pid,low.receipt.worker_pid,
      high.receipt.worker_pid,sample.aortic_open,sample.aortic_ml_s].map(String));
    const event=i===64?["aortic_open","254.25","1.75"]:i===121?["aortic_close","481.75","2.25"]:["","",""];
    assert.deepEqual(row.slice(10),event);
  }
});

test("curves CLI checks native events independently and links every failed sample back to the lab",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"recorded curves "));
  try{
    const tool=fileURLToPath(new URL("../tools/check_organ_replay.mjs",import.meta.url));
    const csv=join(dir,"test curves.csv"),xml=join(dir,"report.xml");
    const run=(...args)=>spawnSync(process.execPath,[tool,"--curves",csv,...args],{cwd:dir,encoding:"utf8"});
    const original=circulationCSV(data);
    await writeFile(csv,"\uFEFF"+original.replaceAll("\n","\r\n"));
    const pass=run("--junit",xml);
    assert.equal(pass.status,0,pass.stderr);
    assert.match(pass.stdout,/211\/211/);
    assert.match(await readFile(xml,"utf8"),/tests="211" failures="0"/);
    const moved=original.split("\n").map(line=>line.split(","));
    const previous=moved[64],first=moved[65];
    previous.splice(10,3,...first.slice(10));
    first.splice(10,3,"","","");
    moved[122][12]="2";
    moved[87][6]=moved[87][7];
    await writeFile(csv,moved.map(r=>r.join(",")).join("\n"));
    assert.equal(run("--junit",xml).status,2);
    assert.match(await readFile(xml,"utf8"),/failures="0"/);
    const bad=run("--junit","failed.xml");
    assert.equal(bad.status,1,bad.stderr);
    assert.match(bad.stdout,/207\/211/);
    assert.match(bad.stdout,/row 63 \(252 ms\).*aortic_event/);
    assert.match(bad.stdout,/row 64 \(256 ms\).*event_ms/);
    assert.match(bad.stdout,/camera=brain&beat=344&arm=low/);
    assert.match(bad.stdout,/camera=valve&beat=484&edge=close/);
    const report=await readFile(join(dir,"failed.xml"),"utf8");
    assert.match(report,/tests="211" failures="4"/);
    assert.equal(report.match(/<failure /g).length,4);
    assert.match(report,/camera=valve&amp;beat=256/);
    for(const invalid of [original.replace("aortic_open,254.25","<field>,254.25"),
      original.replace("aortic_close,481.75","aortic_close,NaN"),original.repeat(10),
      original.split("\n").slice(0,-2).join("\n")]){
      await writeFile(csv,invalid);
      assert.equal(run("--junit","invalid.xml").status,2);
      await assert.rejects(readFile(join(dir,"invalid.xml")),{code:"ENOENT"});
    }
  }finally{await rm(dir,{recursive:true,force:true});}
});
