import assert from "node:assert/strict";
import {test} from "node:test";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {readFile,writeFile,mkdtemp,mkdir,unlink,rmdir} from "node:fs/promises";
import {join} from "node:path";
import {digest} from "../tools/probe_files.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {sensorTables,human,sensorFile} from "../web/organ-sensor-data.js";
import {alternateFile,alternateMonitor,monitorRecord,compareReplies,compareMonitors,monitorJUnit,monitorKit,
  replyIndex,replyDiagnostics,replySarif} from "../web/organ-monitor.js";
import {sensorProof} from "../web/organ-sensor-tools.js";
import {readUnit,strict} from "../web/organ-sensor-policy.js";
import {wristFile,wristSample,wristBuild,wristKit,wristTime,wristFixtures,verifyWrist,
  wristVariants,guardName,parseGuard,step,breakAt,count,from,until} from "../web/organ-wrist-data.js";

const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");
const tables=sensorTables(await decodeRecordings(read,digest));
const code=await readFile(new URL("../native/sensor_guard.c",import.meta.url),"utf8");
const proof=await sensorProof(tables,await read(sensorFile),code,digest);
const report=proof.runs[0].report,raw=await read(wristFile);
const verified=await verifyWrist(tables,report,raw,digest);

test("the split view exposes all 140 wrist publications, including the lung swap",()=>{
  assert.deepEqual([from,breakAt,until,count,step],[2520,3360,4200,140,12]);
  for(const mode of ["faults","clean"]){
    for(let at=from;at<until;at+=step){
      const s=wristSample(tables,proof,at,mode);
      const late=mode==="faults"&&at>=3360;
      assert.equal(s.expected.seq,at/12);
      assert.equal(s.lag,late?840:0);
      assert.equal(s.seen.seq,at/12-(late?70:0));
      assert.equal(s.seen.q,s.expected.q);
      assert.deepEqual(s.packets.map(p=>p.mask),mode==="faults"&&at<2580?[0,0,34,34,0,0]:[0,0,0,0,late?8:0,0]);
      if(late)assert.deepEqual(s.seen,wristSample(tables,proof,at-840,mode).seen);
    }
  }
  assert.equal(human(wristSample(tables,proof,breakAt,"faults").seen.q),"108.6");
});

test("the cursor rejects unrecorded times and local packet files",()=>{
  for(const at of [2519,2524,3356,"3360",4192,4200,NaN,Infinity]){
    assert.equal(wristTime(at),false);
    assert.throws(()=>wristSample(tables,proof,at,"clean"));
  }
  for(const mode of ["unknown",{},null,[]])assert.throws(()=>wristSample(tables,proof,3360,mode));
  const run={...proof.runs[0],report:{...report,mask:report.mask.slice()}};
  run.report.mask[6*840+4]=0;
  assert.throws(()=>wristSample(tables,{runs:[run]},3360,"faults"));
});

test("1,680 unique C programs cover 2,240 selections with exact Windows and QNX transcripts",()=>{
  const seen=new Set(),flags=wristVariants(verified.fitted);
  assert.deepEqual(flags,[40,42,44,46,56,58,60,62]);
  for(const mode of ["faults","clean"])for(let ms=from;ms<until;ms+=step){
    const s=wristSample(tables,proof,ms,mode);
    for(const bits of flags){
      const {receipt,log,source,missed,shared}=wristBuild(tables,s,verified,bits);
      assert.equal(guardName(parseGuard(guardName(bits))),guardName(bits));
      assert.equal(parseGuard(guardName(bits)),bits);
      assert.equal(readUnit(tables,mode,source).bits,bits);
      const missing=["channel","pid","row"].filter((name,i)=>!(bits&[2,4,16][i]));
      assert.deepEqual(missed,missing);
      assert.equal(shared,ms<breakAt);
      assert.equal(receipt.source_sha256,digest(source));
      assert.equal(receipt.host_stdout_sha256,digest(log.host));
      assert.equal(receipt.qnx_stdout_sha256,digest(log.qnx));
      assert.deepEqual(receipt.exit,[0,Number(bits!==strict),0]);
      assert.equal(log.qnx,"SYSTEM QNX 8.0.0 x86pc\nELF "+receipt.elf_sha256+"\n"+log.host);
      assert.equal(log.host.split("FAIL ").length,missing.length+1);
      seen.add(receipt.source_sha256);
    }
  }
  assert.equal(seen.size,1680);
  assert.equal(wristFixtures(tables,report).length,1680);
  for(const name of ["", "fitted++pid", "fitted+channel+channel", "fitted+payload", "strict+row","FITTED"]){
    assert.throws(()=>parseGuard(name));
  }
});

test("the public pin, source and output each reject damaged evidence",async()=>{
  const text=raw.replaceAll("\r\n","\n"),doc=JSON.parse(text);
  assert.equal((await verifyWrist(tables,report,text.replaceAll("\n","\r\n"),digest)).text,text);
  await assert.rejects(verifyWrist(tables,report,text+" ",digest));
  for(const field of ["ms","slot","mode","bits","exit","source_sha256","elf_sha256","host_stdout_sha256","qnx_stdout_sha256"]){
    const bad=structuredClone(doc);
    bad.runs[0][field]=field==="exit"?[0,0,0]:field.endsWith("sha256")?"a".repeat(64):null;
    const copy=JSON.stringify(bad);
    // Bypass the outer pin in this test only to exercise the independent rebuild.
    await assert.rejects(verifyWrist(tables,report,copy,s=>digest(s===copy?text:s)));
  }
  const changed=structuredClone(tables);
  changed.heart.pid++;
  await assert.rejects(verifyWrist(changed,report,text,digest));
});

function contents(bytes){
  const files=new Map(),b=Buffer.from(bytes);
  let p=0;
  while(b.readUInt32LE(p)===0x04034b50){
    const size=b.readUInt32LE(p+18),n=b.readUInt16LE(p+26);
    assert.equal(b.readUInt16LE(p+8),0);
    assert.equal(b.readUInt16LE(p+28),0);
    const key=b.toString("utf8",p+30,p+30+n);
    assert.match(key,/^[\w.-]+$/);assert.equal(files.has(key),false);
    p+=30+n;files.set(key,b.toString("utf8",p,p+size));p+=size;
  }
  assert.equal(b.readUInt32LE(p),0x02014b50);
  return files;
}

test("a saved comparison includes the edited C source, JUnit, verified logs and the incident",async()=>{
  for(const [mode,ms,choice] of [["faults",3360,46],["clean",4188,62],["clean",2520,40]]){
    const sample=wristSample(tables,proof,ms,mode);
    const files=contents(await wristKit(tables,proof,sample,verified,choice,digest));
    const receipt=JSON.parse(files.get("builds.json"));
    assert.equal(receipt.selected,guardName(choice));
    assert.equal(receipt.shared_wrist_source,ms<3360);
    assert.equal(files.has("candidate.c"),choice===46);
    const panel=JSON.parse(files.get("sample.json")).panels[4];
    assert.equal(panel.mask,sample.mask);
    for(const [i,r] of receipt.runs.entries()){
      const name=["fitted","strict","candidate"][i];
      assert.equal(digest(files.get(name+".c")),r.source_sha256);
      assert.equal(digest(files.get(name+"-windows.txt")),r.host_stdout_sha256);
      assert.equal(digest(files.get(name+"-qnx.txt")),r.qnx_stdout_sha256);
      assert.match(files.get(name+".xml"),new RegExp('failures="'+[3,0,1][i]+'"'));
    }
    const lines=files.get("SHA256SUMS").trimEnd().split("\n");
    assert.equal(lines.length,files.size-1);
    for(const line of lines){
      const [sha,k]=line.split("  ");
      assert.equal(digest(files.get(k)),sha);
    }
  }
});

test("CLI verifies the full matrix and grades one guard with conventional build status",async()=>{
  const root=fileURLToPath(new URL("../",import.meta.url));
  await mkdir(join(root,"build"),{recursive:true});
  const dir=await mkdtemp(join(root,"build","wrist-test-"));
  const cli=(...args)=>spawnSync(process.execPath,[join(root,"tools/check_wrist.mjs"),...args],{cwd:dir,encoding:"utf8"});
  try{
    const rc=cli();
    assert.equal(rc.status,0,rc.stderr);assert.match(rc.stdout,/28,560 verdicts/);
    const trial=cli("--guard","fitted+channel+pid","--junit","red.xml","--kit","trial.zip");
    assert.equal(trial.status,1,trial.stderr);
    assert.match(trial.stdout,/7\/8 missed row/);
    const saved=await readFile(join(dir,"trial.zip"));
    assert.equal(digest(saved),digest(await wristKit(tables,proof,wristSample(tables,proof,3360,"faults"),verified,46,digest)));
    assert.equal(cli("--mode","clean","--ms","4188","--guard","strict","--junit","green.xml").status,0);
    assert.equal(cli("--kit","trial.zip").status,2);
    assert.equal(cli("--guard","strict","--ms","3364").status,2);
    assert.equal(cli("--mode","local").status,2);
    assert.equal(cli("--guard","fitted+payload").status,2);
    assert.equal(cli("--junit","unselected.xml").status,2);
  }finally{
    for(const f of ["trial.zip","red.xml","green.xml"])await unlink(join(dir,f)).catch(()=>{});
    await rmdir(dir);
  }
});

const second=await alternateMonitor(proof,await read(alternateFile),digest);

test("the one-line change affects two channels on QNX, including a completely silent wrist failure",async()=>{
  assert.equal(proof.code.split("\n").filter((s,i)=>s!==second.code.split("\n")[i]).length,1);
  assert.notEqual(proof.doc.executable_sha256,second.doc.executable_sha256);
  assert.equal(second.sweeps.reduce((n,r)=>n+r.report.wrong,0),5*157500);
  assert.equal(second.sweeps.find(r=>r.mode==="sequence").report.wrong,0);
  const diff=compareMonitors(proof,second,"faults");
  assert.deepEqual([diff.prior,diff.wrong,diff.changed,diff.cleared,diff.added],[535,325,230,210,0]);
  assert.deepEqual(diff.channels.map(c=>c.changed),[0,20,0,0,210,0]);
  assert.deepEqual(diff.first,{ms:1244,slot:1,prior:56,now:48});
  assert.deepEqual(diff.firstCleared,{ms:3360,slot:4,prior:8,now:0});
  assert.match(monitorJUnit(diff),/failures="2"/);
  assert.equal(compareMonitors(proof,second,"clean").changed,0);
  assert.throws(()=>compareMonitors(proof,second,"local"));
  await assert.rejects(alternateMonitor(proof,proof.text,digest));
  await assert.rejects(alternateMonitor({...proof,code:second.code},second.text,digest));
});

test("a new monitor run can match the full local ledger without inheriting provenance",()=>{
  for(const [recording,changed] of [[proof,0],[second,230]]){
    const text=monitorRecord(recording,"faults");
    const rows=text.slice(text.indexOf("\n")+1);
    const inputs=[text,rows,rows.trimEnd(),text.replaceAll("\n","\r\n"),"GUARD1 faults 77 78 0 26250 100 120\n"+rows];
    for(const raw of inputs){
      const result=compareReplies(proof,"faults",raw);
      assert.equal(result.changed,changed);
      assert.equal(result.local,true);
      assert.equal(result.format,raw.startsWith("GUARD1 ")?"record":"dump");
      assert.equal(result.server,undefined);
    }
  }
  const clean=monitorRecord(proof,"clean");
  const single=clean.replace("\n3360 0 0 0 0 0 0\n","\n3360 0 0 0 0 8 0\n");
  const diff=compareReplies(proof,"clean",single);
  assert.deepEqual([diff.added,diff.changed,diff.cleared,diff.wrong],[1,1,0,1]);
  assert.deepEqual(diff.first,{ms:3360,slot:4,prior:0,now:8});
  assert.match(monitorJUnit(diff),/Expected 0, got 8/);
});

test("reply parser rejects malformed headers, tokens, ordering, sizes, mixed profiles and incomplete runs",()=>{
  const text=monitorRecord(proof,"clean");
  const rows=text.slice(text.indexOf("\n")+1);
  const bad=[null,{},"",text+"\n",text+text,text.slice(0,-18),"a".repeat(1048577),monitorRecord(second,"faults"),
    rows.replace("\n4 ","\n0 "),rows.replace("\n4 ","\n04 "),rows.replace("\n4 ","\n4  "),rows.replace("\n4 ","\n"),
    ...["01","3","-2","4.0","1e1","64","0x10","+8","-0","NaN","8\r9","<svg>"].map(m=>rows.replace("0 0","0 "+m)),
    ...["1 1 1 26250 1 2","2 1 1 26250 3 2","-1 2 3 26250 1 3","2 1 1 26249 1 3","1 2 3 26250 1 3 0"]
      .map(h=>"GUARD1 clean "+h+"\n"+rows)];
  for(const input of bad)assert.throws(()=>compareReplies(proof,"clean",input));
});

test("IPC export binds each C source to a digest, proves every mask and preserves the exact selected line",async()=>{
  for(const mode of ["faults","clean"]){
    const sample=wristSample(tables,proof,3360,mode),files=contents(await monitorKit(tables,proof,second,sample,digest));
    for(const [name,src,rec] of [["reference","monitor",proof],["without-sequence","without-sequence",second]]){
      assert.equal(digest(files.get(src+".c")),rec.doc.source_sha256);
      assert.equal(files.get(name+".json"),rec.text);
      const record=files.get(name+".txt");
      const rows=record.slice(record.indexOf("\n")+1);
      assert.equal(digest(rows),rec.doc.runs[mode==="clean"?1:0].rows_sha256);
      assert.equal(rows.split("\n")[840],"3360 0 0 0 0 "+(mode==="faults"&&rec===proof?8:0)+" 0");
    }
    assert.equal(files.get("difference.xml"),monitorJUnit(compareMonitors(proof,second,mode)));
    for(const row of files.get("SHA256SUMS").trimEnd().split("\n")){
      const [hash,k]=row.split("  ");assert.equal(digest(files.get(k)),hash);
    }
  }
});

test("a monitor comparison in CI returns 1 for changed replies even when fewer are flagged",async()=>{
  const root=fileURLToPath(new URL("../",import.meta.url));
  const base=join(root,"build");
  await mkdir(base,{recursive:true});
  const dir=await mkdtemp(join(base,"reply-test-"));
  const cli=(...args)=>spawnSync(process.execPath,[join(root,"tools/check_wrist.mjs"),...args],{cwd:dir,encoding:"utf8"});
  try{
    await writeFile(join(dir,"rerun.txt"),monitorRecord(second,"faults"));
    const diff=cli("--replies","rerun.txt","--junit","diff.xml","--sarif","diff.sarif","--diagnostics");
    assert.equal(diff.status,1,diff.stderr);assert.match(diff.stdout,/230\/157500 changed masks, 210 cleared/);
    assert.match(diff.stderr,/rerun\.txt:313:8: error: Aortic .*\[ECG101\]/);
    assert.match(diff.stderr,/rerun\.txt:842:14: error: Left wrist .*\[ECG101\]/);
    assert.equal(diff.stderr.trim().split("\n").length,2);
    const diagnostic=JSON.parse(await readFile(join(dir,"diff.sarif"),"utf8"));
    assert.equal(diagnostic.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri,"rerun.txt");
    assert.equal(cli("--replies","rerun.txt","--sarif","diff.sarif").status,2);
    assert.equal(cli("--diagnostics").status,2);
    assert.equal(cli("--replies","rerun.txt","--diagnostics","--diagnostics").status,2);
    assert.equal(cli("--sarif","invalid.sarif").status,2);
    assert.equal(cli("--replies","rerun.txt","--sarif","bad.xml").status,2);
    assert.equal(cli("--mode","clean","--replies","rerun.txt").status,2);
    assert.equal(cli("--guard","strict","--replies","rerun.txt").status,2);
    assert.equal(cli("--ipc-kit","candidate.zip","--replies","rerun.txt").status,2);
    assert.equal(cli("--ipc-kit","candidate.zip").status,1);
    assert.equal(cli("--mode","clean","--ipc-kit","clean.zip").status,0);
    const files=contents(await readFile(join(dir,"candidate.zip")));
    assert.equal(files.get("difference.xml"),await readFile(join(dir,"diff.xml"),"utf8"));
    assert.equal(files.get("difference.sarif"),replySarif(
      replyIndex(proof,"faults",compareMonitors(proof,second,"faults")),"without-sequence.txt"));
  }finally{
    for(const f of ["rerun.txt","diff.xml","diff.sarif","candidate.zip","clean.zip"])await unlink(join(dir,f)).catch(()=>{});
    await rmdir(dir);
  }
});

test("every changed reply points to the correct ASCII token in a record or headerless CRLF dump",()=>{
  const record=monitorRecord(second,"faults");
  for(const raw of [record,record.slice(record.indexOf("\n")+1).replaceAll("\n","\r\n")]){
    const rows=raw.trimEnd().split(/\r?\n/);
    const result=compareReplies(proof,"faults",raw);
    const index=replyIndex(proof,"faults",result);
    assert.deepEqual(index.summaries.map(s=>[s.slot,s.column,s.changed]),[[1,8,20],[4,14,210]]);
    assert.equal(index.at(4,0).line,result.format==="record"?842:841);
    for(const [slot,list] of index.changes.entries())for(let i=0;i<list.length;i++){
      const d=index.at(slot,i);
      assert.equal(rows[d.line-1],d.row);
      assert.equal(d.row.slice(d.column-1,d.end-1),String(d.now));
      assert.equal(d.row.split(" ")[slot+1],String(d.now));
      assert.notEqual(d.prior,d.now);
      assert.equal(d.first,0);assert.equal(d.last,list.length-1);
    }
    assert.equal(index.at(1,19).ms,1320);assert.equal(index.at(4,209).ms,4196);
    assert.throws(()=>index.at(0,0));assert.throws(()=>index.at(4,-1));
    assert.throws(()=>index.at(4,210));assert.throws(()=>index.at(6,0));
    assert.equal(replyDiagnostics(index,"run\nother").split("\n").length,3);
    const out=JSON.parse(replySarif(index,"file%20name.txt")).runs[0];
    assert.deepEqual(out.results.map(x=>x.properties.actual_mask),[48,0]);
    assert.deepEqual(out.results.map(x=>x.properties.changed_ranges),[1,1]);
  }
});

test("a local reply map handles same-tick changes, gaps and changing masks on one channel",()=>{
  const clean=monitorRecord(proof,"clean").split("\n").slice(1);
  clean[0]="0 0 0 0 0 0 1";
  clean[1]="4 0 62 8 0 0 1";
  clean[2]="8 0 62 0 0 0 2";
  clean[4]="16 0 62 0 0 0 0";
  const result=compareReplies(proof,"clean",clean.join("\n"));
  const index=replyIndex(proof,"clean",result);
  assert.deepEqual(index.summaries.map(s=>s.slot),[5,1,2]);
  assert.deepEqual(index.spans[1],[0,2]);
  assert.deepEqual(index.spans[5],[0,2]);
  assert.equal(index.at(5,0).last,1);
  assert.equal(index.at(2,0).column,8);
  assert.equal(index.at(1,2).last,2);
  assert.equal(index.at(1,2).first,2);
  assert.equal(index.at(1,2).ms,16);
  assert.equal(index.at(1,2).span,1);
  const same=replyIndex(proof,"clean",compareMonitors(proof,second,"clean"));
  assert.equal(replyDiagnostics(same,"none.txt"),"");
  assert.deepEqual(JSON.parse(replySarif(same)).runs[0].results,[]);
});
