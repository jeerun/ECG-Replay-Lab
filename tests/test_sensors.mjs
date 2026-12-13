import assert from "node:assert/strict";
import {test} from "node:test";
import {spawnSync} from "node:child_process";
import {readFile,writeFile,mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {digest} from "../tools/probe_files.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {sensorTables,reference,observe,inspectPacket,audit,packetText,parsePackets,sensorFile,probes,
  sensorPosition,sensorParams,sensorCode,human,full,reasonLabels,mutatePacket,sweepRows,sweeps} from "../web/organ-sensor-data.js";
import {sensorProof,sensorSample,sensorKit,sensorJUnit,sampleDetails} from "../web/organ-sensor-tools.js";
import {leastChecks,policyScore,witness,policyCases,unitSource,unitJUnit,policyFor,unitFile,
  verifyUnits,unitFixtures,readUnit} from "../web/organ-sensor-policy.js";
import {traceWindow} from "../web/organ-sensor-trace.js";
import {findings,compilerLog,sarif,diagnosticKit} from "../web/organ-sensor-diagnostics.js";
import {probeSeries,windowFor} from "../web/organ-sensor-plot.js";

const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");
const tables=sensorTables(await decodeRecordings(read,digest));
const code=await readFile(new URL("../native/sensor_guard.c",import.meta.url),"utf8");
const raw=await read(sensorFile),logs=await read(unitFile);
const proof=await sensorProof(tables,raw,code,digest);
const [faults,clean]=proof.runs.map(run=>run.report);
const initial=sensorPosition(new URLSearchParams());

test("the QNX monitor verifies every signed-off byte on two streams and six sweeps",async()=>{
  const all=[...proof.runs,...proof.sweeps];
  assert.equal(all.reduce((n,r)=>n+r.messages,0),210000);
  assert.equal(all.reduce((n,r)=>n+r.report.total,0),1260000);
  assert.equal(new Set(all.flatMap(r=>[r.server,r.client])).size,16);
  for(const [i,run] of all.entries()){
    assert.equal(proof.doc.runs[i].rows_sha256,digest(run.report.rows));
    if(i>=2)assert.equal(run.report.rows,sweepRows(sweeps[i-2]));
  }
  assert.equal(digest(sensorCode(code,tables)),proof.doc.source_sha256);
  await assert.rejects(sensorProof(tables,raw,code+" ",digest));
  await assert.rejects(sensorProof(tables,raw.replace("GUARD1","GUARD2"),code,digest));
  const altered=structuredClone(tables);altered.heart.values[100]++;
  await assert.rejects(sensorProof(altered,raw,code,digest));
  const actual=await verifyUnits(tables,faults,logs,digest);
  assert.equal(actual.runs.length,21);
  await assert.rejects(verifyUnits(tables,faults,logs+"\n",digest));
  await assert.rejects(verifyUnits(altered,faults,logs,digest));
  await assert.rejects(verifyUnits(tables,clean,logs,digest));
  for(const [i,item] of unitFixtures(tables,faults).entries()){
    assert.equal(actual.runs[i].source_sha256,digest(item.source));
    assert.deepEqual(actual.runs[i].exit,[Number(item.one.includes("FAIL")),Number(item.normal.includes("FAIL")),0]);
  }
});

test("one full phase period includes seven precise episodes and valid inter-sample holds",()=>{
  assert.equal(clean.wrong,0);assert.equal(clean.total,157500);assert.equal(clean.events.length,0);
  assert.deepEqual([faults.wrong,faults.ticks,faults.hidden,faults.missing,faults.wrongDisplayed],[535,420,239,35,296]);
  assert.deepEqual(Array.from(faults.counts),[20,20,115,135,210,35]);
  assert.deepEqual(faults.events.map(e=>[e.start,e.end,e.wrong,e.hidden]),[
    [344,424,20,1],[1244,1324,20,3],[2380,2580,100,0],[3360,4200,210,210],
    [4200,4340,35,0],[5000,5260,130,5],[6080,6160,20,20]]);
  for(const [k,p] of probes.entries()){
    let current;
    for(let t=0;t<105000;t+=4){
      const r=reference(tables,t,k);
      if(t%p.step)assert.deepEqual(r,current);else current=r;
      assert.equal(!!faults.mask[t/4*6+k],Boolean(faults.events.find(e=>e.start<=t&&t<e.end&&(e.slots&(1<<k)))));
    }
  }
  const r=reference(tables,3360,4),s=observe(tables,3360,"faults",4,r);
  assert.equal(r.seq,280);assert.equal(s.seq,210);assert.equal(s.q,r.q);
  assert.equal(full(s.q),"108.59856500");assert.equal(human(s.q),"108.6");
  assert.deepEqual(reasonLabels(inspectPacket(r,s)),["Sequence"]);
  assert.deepEqual(sampleDetails(tables,"faults",344,0).reasons,["Source PID","Payload"]);
  assert.match(sampleDetails(tables,"faults",344,0).observed.source_path,/^low\./);
  assert.equal(sampleDetails(tables,"faults",6080,3).observed.source_path,null);
  assert.equal(sampleDetails(tables,"faults",4200,5).observed,null);
  assert.equal(sampleDetails(tables,"faults",2380,2).observed.channel,"right");
});

test("every isolated change sets exactly the matching QNX flag without changing any other field",()=>{
  for(let t=0;t<105000;t+=4)for(let k=0;k<6;k++){
    const r=reference(tables,t,k);
    for(let i=0;i<6;i++){
      const m=mutatePacket(r,i);
      assert.equal(inspectPacket(r,m),1<<i);
      if(m)assert.equal(human(m.q),human(r.q));
    }
  }
});

test("replay-only fitting over 32 guards can miss three entire mutation classes",()=>{
  assert.equal(leastChecks(faults),40);
  assert.equal(leastChecks(clean),0);
  assert.equal(policyFor("payload,sequence",faults),40);
  assert.equal(policyFor("replay",faults),40);
  assert.equal(policyFor("strict",faults),62);
  assert.equal(policyFor("display",faults),0);
  for(const v of ["unknown","pid,pid","loss","seq","row,"])assert.throws(()=>policyFor(v,faults));
  for(const v of [1,-2,64,.5,"0"])assert.throws(()=>policyScore(faults,v));
  for(let bits=0;bits<=62;bits+=2){
    const evals=policyScore(faults,bits);
    assert.equal(evals.missed===0,(bits&40)===40);
    assert.equal(evals.mutationsMissed===0,bits===62);
    const first=witness(tables,initial,faults,bits);
    assert.equal(first===null,!evals.missed);
    if(first)assert.equal(policyCases(tables,{...initial,...first},bits)[1].pass,false);
  }
  assert.deepEqual(policyScore(faults,0),{bits:0,missed:239,caught:296,mutationsMissed:787500});
  assert.deepEqual(policyScore(faults,40),{bits:40,missed:0,caught:535,mutationsMissed:472500});
  for(const [bits,failed] of [[0,6],[40,3],[62,0]]){
    const cases=policyCases(tables,initial,bits);
    assert.equal(cases.filter(c=>!c.pass).length,failed);
    assert.ok(unitJUnit(cases).includes('failures="'+failed+'"'));
    assert.match(unitSource(tables,initial,bits),/10859856500LL/);
  }
});

test("a local packet file is strictly parsed and cannot acquire the target's provenance or a share URL",async()=>{
  const text=packetText(tables,"faults"),mode=parsePackets(text.replaceAll("\n","\r\n"));
  const local=audit(tables,mode);
  assert.equal(local.rows,faults.rows);
  assert.equal(local.events[0].id,"local");
  assert.equal(packetText(tables,mode),text);
  const state={...initial,mode};
  assert.throws(()=>sensorParams(state));
  assert.equal(JSON.parse(sensorSample(tables,state,proof)).qnx_rows_sha256,null);
  assert.deepEqual(sensorPosition(sensorParams(initial)),initial);
  for(const query of ["ms=2","ms=08","channel=arm","camera=skull","mode=local","ms=105000"])
    assert.throws(()=>sensorPosition(new URLSearchParams(query)));
  const row=text.slice(0,text.indexOf("\n"));
  for(const before of ["0 ","0 6:1:0:1:1 ","0 0:-1:0:1:1 ","0 0:1:0:1:1e2 ","0 0:1:0:1:1u ","0 0:1:0:250:1 ",
    "0 0:1:26250:0:1 ","4 0:1:0:0:1 ","0 0:1:0:0:1/* "])
    assert.throws(()=>parsePackets(before+text.slice(row.indexOf(" ",2)+1)));
  for(const invalid of [text.slice(0,-1),text+"\n",text.slice(1),new Uint8Array(1),"a".repeat(7200001)])
    assert.throws(()=>parsePackets(invalid));
  mode[840][4].seq="1;invalid";
  assert.throws(()=>unitSource(tables,state,0));
  const a=await sensorKit(tables,initial,proof,digest),b=await sensorKit(tables,initial,proof,digest);
  assert.deepEqual(a,b);
  assert.match(sensorJUnit(faults),/failures="6"/);assert.match(sensorJUnit(clean),/failures="0"/);
});

test("the plotted wrist series conceals a late cycle and the ankle series preserves real gaps",()=>{
  const series=probeSeries(tables,"faults",faults);
  assert.deepEqual(series[4].observed,series[4].expected);
  assert.equal(series[5].observed.filter(Number.isNaN).length,35);
  assert.equal(series[5].observed[4340/4],series[5].expected[4340/4]);
  assert.deepEqual(windowFor(0,840),{start:0,end:836});
  assert.deepEqual(windowFor(104996,840),{start:104160,end:104996});
});

test("portable diagnostics locate the exact wire field and stay bounded on pathological inputs",async()=>{
  const entries=findings(tables,"faults",faults),rows=packetText(tables,"faults").split("\n");
  const doc=JSON.parse(sarif(entries));
  assert.equal(doc.version,"2.1.0");
  const {results,properties}=doc.runs[0];
  assert.equal(properties.truncated,false);assert.equal(entries.total,9);
  assert.ok(results.every(r=>r.locations[0].physicalLocation.artifactLocation.uri==="packets.txt"));
  const values=results.map(r=>{
    const p=r.locations[0].physicalLocation.region;
    return rows[p.startLine-1].slice(p.startColumn-1,p.endColumn-1);
  });
  assert.deepEqual(values,["29618211","310","3","2","210","-","249","249","34260518201"]);
  assert.match(compilerLog(entries),/packets\.txt:841:133: error: Left wrist at 3360 ms, Sequence 210, expected 280/);
  assert.equal(compilerLog(findings(tables,"clean",clean)),"");
  const many=parsePackets(packetText(tables,"clean"));
  for(const [i,row] of many.entries())row[i%2]=null;
  const bad=findings(tables,many,audit(tables,many));
  assert.equal(bad.total,26250);assert.equal(bad.entries.length,500);
  assert.equal(JSON.parse(sarif(bad)).runs[0].properties.truncated,true);
  assert.deepEqual(await diagnosticKit(tables,"faults",faults,digest),
    await diagnosticKit(tables,"faults",faults,digest));
});

test("the sensor CLI distinguishes stream quality, guard quality, malformed inputs and output collisions",async()=>{
  const cwd=await mkdtemp(join(tmpdir(),"packets-"));
  const cli=fileURLToPath(new URL("../tools/check_sensors.mjs",import.meta.url));
  const run=(status,...args)=>{
    const r=spawnSync(process.execPath,[cli,...args],{cwd,encoding:"utf8",timeout:30000});
    assert.equal(r.status,status,r.stderr+r.stdout);
  };
  try{
    run(0,"--packets","clean.txt","--kit","clean.zip");
    run(0,"--observed","clean.txt");
    run(1,"--faults","--packets","faults.txt","--c-test","guard.c");
    run(1,"--observed","faults.txt","--sample","sample.json","--diagnostics","--sarif","report.sarif",
      "--diagnostic-kit","packet-issues.zip");
    assert.equal(await readFile(join(cwd,"report.sarif"),"utf8"),sarif(findings(tables,"faults",faults),"faults.txt"));
    run(2,"--diagnostics");run(2,"--sarif","no-file.sarif");
    assert.equal(JSON.parse(await readFile(join(cwd,"sample.json"),"utf8")).model_ms,344);
    run(1,"--faults","--guard","replay","--unit","packet.c","--junit","rules.xml");
    assert.match(await readFile(join(cwd,"rules.xml"),"utf8"),/failures="3"/);
    const original=await readFile(join(cwd,"packet.c"),"utf8");
    assert.equal(original,unitSource(tables,initial,40));
    run(1,"--faults","--check-c","packet.c","--diagnostics","--sarif","checks.sarif","--junit","findings.xml");
    const sarifDoc=JSON.parse(await readFile(join(cwd,"checks.sarif"),"utf8")).runs[0];
    assert.equal(sarifDoc.properties.uncheckedFields,3);
    assert.deepEqual(sarifDoc.results.map(r=>{
      const {region,artifactLocation}=r.locations[0].physicalLocation;
      assert.equal(artifactLocation.uri,"packet.c");
      assert.equal(original.split("\n")[region.startLine-1][region.startColumn-1],"0");
      return region.startLine;
    }),[15,16,18]);
    assert.equal(await readFile(join(cwd,"rules.xml"),"utf8"),await readFile(join(cwd,"findings.xml"),"utf8"));
    const fixed=original.replace(/(#define CHECK_\w+ )0/g,(_,prefix)=>prefix+"1");
    assert.equal(fixed,unitSource(tables,initial,62));
    await writeFile(join(cwd,"updated.c"),fixed.replaceAll("\n","\r\n"));
    run(0,"--faults","--check-c","updated.c","--diagnostics");
    run(2,"--check-c","updated.c");
    run(2,"--faults","--check-c","packet.c","--guard","strict");
    run(2,"--faults","--check-c","packet.c","--channel","heart");
    await writeFile(join(cwd,"arbitrary.c"),fixed+"\n");
    run(2,"--faults","--check-c","arbitrary.c");
    run(0,"--faults","--guard","strict");
    run(2,"--observed","faults.txt","--faults");run(2,"--guard","nope");
    run(2,"--ms","1");run(2,"--channel","head");
    run(2,"--unit","guard.c");run(2,"--unit","both.c","--c-test","both.c");
    const bad=join(cwd,"bad.txt");await writeFile(bad,"0 bad\n");run(2,"--observed",bad);
    await writeFile(bad,"0".repeat(7200001));run(2,"--observed",bad);
  }finally{await rm(cwd,{recursive:true,force:true});}
});

test("a trace window marks the exact SARIF token and finds a publication only on a full packet match",()=>{
  const text=packetText(tables,"faults"),records=text.trimEnd().split("\n");
  for(const issue of findings(tables,"faults",faults).entries){
    const view=traceWindow(tables,"faults",issue.ms,issue.slot);
    const {line,column,end}=issue;
    assert.equal(view.line,line);
    assert.equal(view.location.column,column);
    assert.equal(view.location.end,end);
    assert.equal(view.value,records[line-1].slice(column-1,end-1));
    for(const row of view.rows)assert.equal(records[row.line-1],[row.ms,...row.tokens].join(" "));
  }
  const wrist=traceWindow(tables,"faults",3360,4);
  assert.equal(wrist.value,"210");
  assert.equal(wrist.match,2520);
  assert.equal(traceWindow(tables,"faults",3368,4).match,2520);
  assert.equal(traceWindow(tables,"faults",1244,1).match,1240);
  assert.equal(traceWindow(tables,"faults",2380,2).match,null);
  assert.equal(traceWindow(tables,"faults",4200,5).value,"-");
  assert.equal(traceWindow(tables,"faults",6080,3).match,null);
  assert.equal(traceWindow(tables,"clean",0,4).rows[0].line,1);
  assert.equal(traceWindow(tables,"clean",104996,5).rows.at(-1).line,26250);
  const uploaded=parsePackets(text);
  uploaded[840][4].q++;
  assert.equal(traceWindow(tables,uploaded,3360,4).match,null);
  for(const [i,part] of records[840].split(" ")[5].split(":").entries()){
    assert.equal(traceWindow(tables,"faults",3360,4,i).value,part);
  }
  for(const args of [[-4,5],[1,2],[105000,0],[0,6],[0,0,5]]){
    assert.throws(()=>traceWindow(tables,"clean",...args));
  }
});

test("an edited C test admits only the five switches and preserves the requested observation",()=>{
  for(const [ms,slot] of [[0,1],[3360,4],[4212,5],[104996,2]]){
    for(let bits=0;bits<=62;bits+=2){
      const state={mode:"faults",ms,slot},source=unitSource(tables,state,bits);
      const result=readUnit(tables,"faults",source);
      assert.deepEqual(result.state,state);assert.equal(result.bits,bits);
      assert.deepEqual(result.settings.map(c=>c.enabled),[2,4,8,16,32].map(n=>!!(bits&n)));
    }
  }
  const source=unitSource(tables,initial,40);
  for(const text of ["",source+" ",source.replace("CHECK_PID 0","CHECK_PID 1 + 0"),
    source.replace("return 1;","return 0;"),source.replace("3360 ms","3361 ms"),source.repeat(10)]){
    assert.throws(()=>readUnit(tables,"faults",text));
  }
  assert.throws(()=>readUnit(tables,"clean",source));
});
