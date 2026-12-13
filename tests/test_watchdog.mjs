import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,writeFileSync,rmSync,existsSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
import {digest} from "../tools/watchdog_io.mjs";
import {parseWatchdog,verifyRepeat,bundledWatchdog,gradeWatchdog,inspectTrial,chooseDeadline,
  budgets,sweep,deadlineProof,watchdogSource,recordLimit} from "../web/watchdog-data.js";
import {watchdogTrace,watchdogJUnit,watchdogFindings,watchdogSarif} from "../web/watchdog-report.js";
import {sensorTables,reference} from "../web/organ-sensor-data.js";
import {decodeRecordings} from "../web/organ-data.js";
import {nameTimerFields,scanTimers} from "../web/timer-check.js";

const read=name=>readFileSync(new URL("../"+name,import.meta.url),"utf8").replaceAll("\r\n","\n");
const [rawA,rawB,rawC]=["a","b","c"].map(id=>read("evidence/watchdog-"+id+".txt"));
const [a,b]=await bundledWatchdog([rawA,rawB],digest);
const c=await verifyRepeat(rawC,digest);

test("all three raw captures use the same QNX probe and the actual synthetic wrist rows",async()=>{
  const code=read("native/watchdog.c");
  assert.equal(digest(code),watchdogSource);
  assert.deepEqual(scanTimers(code).issues,[]);
  const models=await decodeRecordings(f=>read("evidence/"+f),digest);
  const tables=sensorTables(models);
  for(const [ms,seq,row,q] of [[3348,279,195,10915131300],[3360,280,198,10859856500]]){
    const p=reference(tables,ms,4);
    assert.deepEqual([p.seq,p.row,p.q],[seq,row,q]);
    assert.ok(code.includes(`{${seq}, ${row}, INT64_C(${q})}`));
  }
  for(const guest of [a,b,c]){
    assert.equal(guest.cases.length,64);
    assert.equal(guest.binary,a.binary);
    assert.equal(guest.lines.length,579);
    assert.equal(guest.cases.reduce((n,t)=>n+t.pulses.length*2,0),1024);
    for(const t of guest.cases)for(const pair of t.pulses){
      assert.equal(pair.shared.alarm,false);
      assert.ok(pair.shared.wake>=t.replied);
      assert.equal(pair.due,pair.budget*1e6);
      for(const event of [pair.shared,pair.separate]){
        assert.equal(event.alarm,event.checked>=pair.due&&event.checked<t.closed);
      }
    }
  }
  await assert.rejects(bundledWatchdog([rawB,rawA],digest),/verification/);
  await assert.rejects(verifyRepeat(rawA,digest),/verification/);
});

test("tune only on guest A and retain all misses and unwanted alarms",()=>{
  const first=chooseDeadline(a,"separate");
  assert.equal(first,36);
  for(const [i,g] of [a,b,c].entries()){
    assert.equal(chooseDeadline(g,"shared"),null);
    assert.deepEqual(sweep(g,"shared").map(row=>row.counts.miss),Array(8).fill(16));
    assert.equal(gradeWatchdog(g,"separate",24).counts.extra,[29,32,32][i]);
    const target=gradeWatchdog(g,"separate",first);
    assert.equal(target.passed,[64,64,60][i]);
    assert.equal(target.counts.extra,[0,0,4][i]);
    assert.equal(target.worst,[46159499,47424234,44477470][i]);
    const late=gradeWatchdog(g,"separate",72);
    assert.equal(late.counts.late,[9,6,6][i]);
    assert.equal(late.counts.miss,0);
  }
});

test("the repeat reduces to one request, or a provably minimal pair under the duration rule",()=>{
  const single=deadlineProof(c,"separate"),pair=deadlineProof(c,"separate","elapsed");
  assert.deepEqual(single.witness.map(w=>[w.id,w.line,w.closed_ns,w.rejected]),[[35,310,106350885,255]]);
  assert.deepEqual(pair.witness.map(w=>[w.id,w.line,w.rejected]),[[2,13,3],[35,310,254]]);
  assert.deepEqual(pair.possible,[]);
  for(const row of pair.witness){
    assert.ok(row.checks.some(check=>check.ok));
    assert.ok(row.checks.every(check=>c.lines[check.line-1].startsWith("PULSE "+check.deadline_ms+" ")));
  }
  // Independent exhaustive lower bound. No single request blocks all timers.
  const masks=c.cases.map(t=>budgets.map((budget,k)=>{
    const {alarm,checked}=t.pulses[k].separate;
    return t.closed>=84e6?alarm&&checked<=t.closed-12e6:!alarm;
  }));
  assert.ok(masks.every(m=>m.some(Boolean)));
  assert.ok(masks[1].every((ok,i)=>!ok||!masks[34][i]));
  assert.deepEqual(deadlineProof(a,"separate").possible,[36,48,60]);
  assert.equal(deadlineProof(b,"separate").witness.length,0);
  assert.equal(deadlineProof(a,"shared").witness.length,1);
});

test("12 ms lead is inclusive and a recorded sub-threshold alert is distinct from a miss",()=>{
  const t=structuredClone(a.cases.find(t=>t.hold===84)),event=t.pulses[2].separate;
  event.checked=t.closed-12e6;
  assert.equal(inspectTrial(t,"separate",36).status,"warn");
  event.checked++;
  assert.equal(inspectTrial(t,"separate",36).status,"late");
  event.alarm=false;
  assert.equal(inspectTrial(t,"separate",36).status,"miss");
  assert.throws(()=>inspectTrial(t,"anything",12));
  assert.throws(()=>inspectTrial(t,"shared",13));
});

test("raw transcripts keep exact nanoseconds after 104 days and reject structural and timing edits",()=>{
  const bare=a.lines.slice(2).join("\r\n");
  assert.equal(parseWatchdog(bare).cases[0].line,2);
  const shifted=bare.split("\r\n").map(s=>{
    const fields=s.split(" ");
    for(const i of fields[0]==="CASE"?[10,11,12,13,14,15,16]:fields[0]==="PULSE"?[2,3,4,6,7]:[]){
      fields[i]=String(BigInt(fields[i])+10_000_000_000_000_000n);
    }
    return fields.join(" ");
  }).join("\r\n");
  assert.equal(parseWatchdog(shifted).cases[0].origin,"10125902736211356");
  assert.equal(gradeWatchdog(parseWatchdog(shifted),"separate",36).worst,46159499);
  function edit(line,field,value){
    const rows=a.lines.slice(),columns=rows[line-1].split(" ");
    columns[field]=value;rows[line-1]=columns.join(" ");
    return rows.join("\n");
  }
  for(const invalid of [""," ".repeat(recordLimit+1),rawA+"\n",rawA.slice(0,-10),
      edit(4,4,278),edit(4,1,"01"),edit(4,2,3),edit(4,3,25),edit(4,12,2),
      edit(4,13,"18446744073709551616"),edit(4,16,"0"),edit(5,2,"125902748211357"),
      edit(5,3,"0"),edit(5,8,1),edit(5,4,"1"),edit(3,3,2),edit(3,5,2),
      edit(2,1,"unspecified"),edit(31,11,"4"),edit(32,5,"2")]){
    assert.throws(()=>parseWatchdog(invalid));
  }
});

test("one event stream maps diagnostics back to the original PULSE line",()=>{
  const g=gradeWatchdog(c,"separate",36),issues=watchdogFindings(g);
  assert.equal(issues.length,4);
  assert.ok(issues.every(v=>v.rule==="ECG213"&&c.lines[v.line-1].startsWith("PULSE 36 ")));
  const result=watchdogSarif([g],["repeat.txt"]).runs[0].results;
  assert.deepEqual(result.map(r=>r.locations[0].physicalLocation.region.startLine),issues.map(i=>i.line));
  assert.match(watchdogJUnit([g]),/tests="64" failures="4"/);
  const {traceEvents}=watchdogTrace(g,35);
  const events=traceEvents.filter(e=>e.ph!=="M");
  assert.equal(events.length,11);
  const row=c.cases[34],pulse=row.pulses[2];
  const warn=events.find(e=>e.name==="Alert");
  assert.equal(warn.tid,c.observer);assert.equal(warn.args.relative_ns,pulse.separate.checked);
  assert.equal(warn.ts,(pulse.separate.checked-row.sent)/1000);
  assert.ok(events.every(e=>e.ts>=0&&e.args.received_ns===row.origin));
  assert.equal(watchdogTrace(g).traceEvents.length,5+11*64);
});

test("the Linux and QNX binaries each compiled the exact same timer pair",()=>{
  const src=read("native/timer_layout.c"),sources=[src,nameTimerFields(src,"linux")];
  const systems=["Linux","QNX"],results=[["armed","armed"],["off","armed"]];
  for(const [i,path] of ["qnx-timer-linux.json","qnx-timer-layout.json"].entries()){
    const doc=JSON.parse(read("evidence/"+path));
    for(const [j,item] of doc.runs.entries()){
      assert.equal(digest(sources[j]),item.source_sha256);
      assert.equal(digest(item.stdout),item.stdout_sha256);
      const row=item.stdout.split("\n")[2].split(" ");
      assert.equal(row[1],systems[i]);assert.equal(row[8],"0");
      assert.deepEqual(row.slice(4,6),i?["0","16"]:["16","0"]);
      assert.equal(Number(row[9])>0?"armed":"off",results[i][j]);
    }
  }
});

test("CLI returns independent failure and error codes and never overwrites outputs",()=>{
  const root=mkdtempSync(join(tmpdir(),"wrist pulse "));
  const cli=(...args)=>spawnSync(process.execPath,[resolve("tools/check_watchdog.mjs"),...args],{cwd:root,encoding:"utf8"});
  try{
    const pass=cli("--auto","--junit","pair.xml","--json","pass.json");
    assert.equal(pass.status,0,pass.stderr);
    assert.match(readFileSync(join(root,"pair.xml"),"utf8"),/tests="128" failures="0"/);
    assert.equal(JSON.parse(readFileSync(join(root,"pass.json"))).deadline_ms,36);
    const run=cli("--capture","C","--auto","--diagnostics","--proof","why.json","--sarif","c.sarif","--trace","run.json");
    assert.equal(run.status,1,run.stderr);
    assert.equal(run.stderr.match(/\[ECG213\]/g).length,4);
    assert.equal(JSON.parse(readFileSync(join(root,"why.json"))).elapsed.witness.length,2);
    assert.equal(cli("--trace","two.json").status,2);
    assert.equal(cli("--auto","--deadline","36").status,2);
    assert.equal(cli("--lane","separate","--lane","shared").status,2);
    assert.equal(cli("--capture","A","--input","x").status,2);
    assert.equal(cli("--capture","C","--junit","new.xml","--trace","run.json").status,2);
    assert.equal(existsSync(join(root,"new.xml")),false);
    writeFileSync(join(root,"my data.txt"),a.lines.slice(2).join("\n"));
    assert.equal(cli("--input","my data.txt","--auto").status,0);
    assert.equal(cli("--input","my data.txt","--lane","shared").status,1);
    assert.equal(cli("--input","my data.txt","--json","my data.txt").status,2);
  }finally{rmSync(root,{recursive:true,force:true});}
});
