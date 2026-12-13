import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,writeFileSync,rmSync,existsSync} from "node:fs";
import {join,resolve} from "node:path";
import {tmpdir} from "node:os";
import {spawnSync} from "node:child_process";
import {digest} from "../tools/watchdog_io.mjs";
import {parseWatchdog,verifyRepeat,bundledWatchdog,gradeWatchdog,inspectTrial,chooseDeadline,
  budgets,sweep,deadlineProof,compareWatchdog,watchdogSource,recordLimit} from "../web/watchdog-data.js";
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

test("compare aligned requests on their own MsgReceive clocks, with exact pulse references",()=>{
  const delta=compareWatchdog(b,c,"separate",36);
  assert.equal(delta.schema,"ecg-watchdog-comparison/v1");
  assert.equal(delta.baseline.recording_sha256,b.hash);
  assert.equal(delta.candidate.recording_sha256,c.hash);
  assert.equal(delta.pairs.length,64);
  assert.deepEqual([delta.regressed,delta.recovered,delta.unchanged],[4,0,60]);
  assert.deepEqual(delta.pairs.filter(p=>p.change==="regressed").map(p=>p.id),[31,32,35,38]);
  const w=delta.pairs[34];
  assert.deepEqual([w.run,w.hold_ms,w.before.closed_ns,w.after.closed_ns,w.closed_delta_ns],
    [9,25,25675126,106350885,80675759]);
  assert.equal(w.after.checked_ns,106342180);
  assert.equal(w.check_delta_ns,w.after.checked_ns-w.before.checked_ns);
  assert.deepEqual([w.before.status,w.after.status],["quiet","extra"]);
  assert.deepEqual([w.before.pulse_line,w.after.pulse_line],[313,313]);
  const reversed=compareWatchdog(c,b,"separate",36);
  assert.equal(reversed.recovered,4);assert.equal(reversed.pairs[34].closed_delta_ns,-80675759);
  for(const lane of ["shared","separate"])for(const deadline of budgets){
    const pairs=compareWatchdog(b,c,lane,deadline);
    assert.equal(pairs.regressed-pairs.recovered,
      gradeWatchdog(b,lane,deadline).passed-gradeWatchdog(c,lane,deadline).passed);
    for(const {before,after} of pairs.pairs)for(const [row,capture] of [[before,b],[after,c]]){
      const zero=BigInt(capture.lines[row.case_line-1].split(" ")[11]);
      const pulse=capture.lines[row.pulse_line-1].split(" ");
      assert.equal(pulse[1],String(deadline));
      const index=lane==="shared"?3:6;
      assert.equal(row.pulse_received_ns,Number(BigInt(pulse[index])-zero));
      assert.equal(row.checked_ns,Number(BigInt(pulse[index+1])-zero));
      assert.equal(row.alarm,pulse[index+2]==="1");
    }
  }
});

test("pairing is by workload, never by line offset, position or wall clock",()=>{
  const plain={...parseWatchdog(rawC.split("\n").slice(2).join("\n")),id:"Local"};
  plain.cases.reverse();
  const result=compareWatchdog(b,plain,"separate",36);
  assert.equal(result.candidate.recording_sha256,null);
  assert.equal(result.candidate.elf_sha256,null);
  assert.equal(result.pairs[34].after.pulse_line,311);
  assert.equal(result.pairs[34].after.checked_ns,106342180);
  assert.equal(compareWatchdog(b,b,"shared",24).unchanged,64);
  const rows=plain.cases;
  const bad=cases=>assert.throws(()=>compareWatchdog(b,{...plain,cases},"separate",36));
  bad(rows.slice(1));bad([...rows.slice(1),rows[3]]);
  bad([{...rows[0],id:2},...rows.slice(1)]);
  bad([{...rows[0],hold:42},...rows.slice(1)]);
  assert.throws(()=>compareWatchdog(b,c,"unknown",36));
  assert.throws(()=>compareWatchdog(b,c,"separate",33));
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
    const run=cli("--capture","C","--auto","--diagnostics","--proof","why.json","--compare-b","delta.json","--sarif","c.sarif","--trace","run.json");
    assert.equal(run.status,1,run.stderr);
    assert.equal(run.stderr.match(/\[ECG213\]/g).length,4);
    assert.equal(JSON.parse(readFileSync(join(root,"why.json"))).elapsed.witness.length,2);
    assert.match(run.stdout,/B to C \| 4 new failures/);
    assert.deepEqual(JSON.parse(readFileSync(join(root,"delta.json"))),compareWatchdog(b,c,"separate",36));
    assert.equal(cli("--compare-b","no.json").status,2);
    assert.equal(cli("--capture","B","--compare-b","no.json").status,2);
    assert.equal(existsSync(join(root,"no.json")),false);
    assert.equal(cli("--trace","two.json").status,2);
    assert.equal(cli("--auto","--deadline","36").status,2);
    assert.equal(cli("--lane","separate","--lane","shared").status,2);
    assert.equal(cli("--capture","A","--input","x").status,2);
    assert.equal(cli("--capture","C","--junit","new.xml","--trace","run.json").status,2);
    assert.equal(existsSync(join(root,"new.xml")),false);
    writeFileSync(join(root,"my data.txt"),a.lines.slice(2).join("\n"));
    assert.equal(cli("--input","my data.txt","--auto").status,0);
    assert.equal(cli("--input","my data.txt","--deadline","36","--compare-b","local.json").status,0);
    const own=JSON.parse(readFileSync(join(root,"local.json")));
    assert.equal(own.candidate.id,"Local");assert.equal(own.candidate.recording_sha256,null);
    assert.equal(own.pairs[0].after.case_line,2);
    assert.equal(cli("--input","my data.txt","--lane","shared").status,1);
    assert.equal(cli("--input","my data.txt","--json","my data.txt").status,2);
  }finally{rmSync(root,{recursive:true,force:true});}
});

test("the startup scan is registered to the brain, lungs and heart in millimetres",async()=>{
  const {gunzipSync}=await import("node:zlib");
  const {scanPoints}=await import("../web/signal-scan.js");
  const packed=readFileSync(new URL("../web/signal-scan.bin",import.meta.url));
  const source=Uint8Array.from(gunzipSync(packed));
  assert.ok(read("web/signal-scan.js").includes('const digest="'+digest(source)+'"'));
  const data=scanPoints(source.buffer),layers=Array.from({length:8},()=>[0,Infinity,-Infinity]);
  for(let i=0;i<data.length;i+=4){
    const height=data[i+1]/2,tissue=layers[data[i+3]];
    tissue[0]++;
    tissue[1]=Math.min(tissue[1],height);
    tissue[2]=Math.max(tissue[2],height);
  }
  assert.deepEqual(layers.map(a=>a[0]),[122000,70080,14996,31952,18337,3712,20323,22648]);
  assert.deepEqual([layers[3],layers[4],layers[6]].map(a=>a.slice(1)),[[-81,81],[-393,-204],[-393,-219]]);
  assert.throws(()=>scanPoints(source.buffer.slice(1)),/Unsupported/);
  assert.throws(()=>scanPoints(source.buffer.slice(0,-2)));
  const tail=new Uint8Array(source.byteLength+1);
  tail.set(source);
  assert.throws(()=>scanPoints(tail.buffer),/extra data/);
  const bounds=source.slice();
  bounds.fill(255,9,13);
  assert.throws(()=>scanPoints(bounds.buffer),/Invalid scan/);
});

test("two scenes share surface downloads, retry after failure and never share mutable bytes",async t=>{
  const {surfaceBytes}=await import("../web/organ-assets.js");
  const seen=[];
  t.mock.method(globalThis,"fetch",async url=>{
    seen.push(url.href);
    if(seen.length===1)return new Response("",{status:503});
    return new Response(new Uint8Array([3,5,8]));
  });
  await Promise.all([assert.rejects(surfaceBytes("atlas.bin")),assert.rejects(surfaceBytes("./atlas.bin"))]);
  assert.equal(seen.length,1);
  const [first,second]=await Promise.all([surfaceBytes("atlas.bin"),surfaceBytes("./atlas.bin")]);
  assert.equal(seen.length,2);
  new Uint8Array(first)[1]=99;
  assert.deepEqual([...new Uint8Array(second)],[3,5,8]);
  assert.deepEqual([...new Uint8Array(await surfaceBytes("./atlas.bin"))],[3,5,8]);
  assert.equal(seen.length,2);
});

test("the entry plots use the original three guest clocks and a shared scale",async()=>{
  const {arrivalStats}=await import("../web/organ-arrival.js");
  const guests=[a,b,c];
  const {requests,pulses,plots}=arrivalStats(guests);
  assert.equal(requests,192);
  assert.equal(pulses,3072);
  assert.deepEqual(plots.map(p=>[p.id,p.peak]),[["A","91.31"],["B","85.97"],["C","106.35"]]);
  const maximum=Math.max(...guests.flatMap(g=>g.cases.map(r=>r.closed)));
  for(const [i,g] of guests.entries()){
    const bars=Array.from(plots[i].d.matchAll(/M(\d+) 24V([\d.]+)/g));
    assert.equal(bars.length,64);
    for(const [j,row] of g.cases.entries()){
      assert.equal(Number(bars[j][1]),1+4*j);
      assert.ok(Math.abs(Number(bars[j][2])-(24-23*row.closed/maximum))<=.00501);
    }
  }
});

test("the timing inspector aligns all 3,072 recorded checks without rounding or conflating origins",async()=>{
  const {pulseWindow,frameState}=await import("../web/organ-timing.js");
  const guests=[a,b,c];
  let count=0;
  for(const lane of ["shared","separate"])for(const budget of budgets){
    for(const guest of guests)for(const trial of guest.cases){
      const {rows,row,start,end,span}=pulseWindow(guests,trial.id,guest.id,lane,budget);
      const pulse=trial.pulses[budgets.indexOf(budget)][lane];
      assert.equal(row.trial,trial);
      assert.equal(row.pulse,pulse);
      assert.equal(row.lead,trial.closed-pulse.checked);
      assert.ok(start>=0&&end<=span&&start<end);
      assert.ok(start<=Math.min(pulse.checked,trial.closed)&&end>=Math.max(pulse.checked,trial.closed));
      assert.ok(rows.every(r=>r.pulse.checked<=span&&r.trial.closed<=span));
      assert.equal(frameState(row,pulse.checked-1).alert,false);
      assert.equal(frameState(row,pulse.checked).alert,pulse.alarm&&pulse.checked<trial.closed);
      assert.equal(frameState(row,trial.closed).alert,false);
      assert.equal(frameState(row,trial.returned-1).packet,"00279");
      assert.equal(frameState(row,trial.returned).packet,"00280");
      count++;
    }
  }
  assert.equal(count,3072);
  const {row}=pulseWindow(guests,35,"C","separate",36);
  assert.equal(row.pair.line,313);
  assert.equal(row.lead,8705);
  assert.equal(row.guest.resolution,1000000);
  assert.equal(frameState(row,106342179).alert,false);
  assert.equal(frameState(row,106342180).phase,"Alert raised");
  assert.equal(frameState(row,106350884).alert,true);
  assert.equal(frameState(row,106350885).phase,"Closed");
  assert.throws(()=>pulseWindow(guests,0,"B","shared",12),/Invalid/);
  assert.throws(()=>pulseWindow(guests,1,"Local","shared",12),/Unknown/);
  assert.throws(()=>pulseWindow(guests,2,"A","shared",33),/Invalid/);
  assert.throws(()=>pulseWindow([a,{...b,cases:[b.cases[1]]},c],1,"A","shared",12),/Unmatched/);
});
