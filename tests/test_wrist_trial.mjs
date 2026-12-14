import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {digest} from "../tools/watchdog_io.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {sensorTables} from "../web/organ-sensor-data.js";
import {MATCH,PREROLL,linkFile,verifyLinks} from "../web/signal-link-data.js";
import {trialFile,trialHash,patchHash,verifyPatch,patchFile,trialModes,rules,wasm,warm,verifyTrial,runWristTrial,
  wristSource,referenceVote,verdictAt,trialReport,trialJUnit,pinTrial,trialLink,checkCandidate,embedCandidate} from "../web/wrist-trial.js";
import {trialParams,trialPosition} from "../web/simulation-trial.js";

const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8").replaceAll("\r\n","\n");
const file=p=>read("evidence/"+p);
const proof=await verifyLinks(file(linkFile),read("native/sensor_guard.c"),
  sensorTables(await decodeRecordings(file,digest)),{digest});
const raw=file(trialFile);
const record=JSON.parse(raw);
const trial=await verifyTrial(raw,proof,{digest});
const at=(r,t,m="faults")=>verdictAt(proof,trial,m,t,r);

test("the browser decision build has no imports or host calls",()=>{
  const bytes=Buffer.from(wasm,"base64");
  assert.equal(digest(bytes),"cdb3c37797bf833fc26f4e96f8c01e9e79a290931b607ea6026f6db8eee37506");
  const mod=new WebAssembly.Module(bytes);
  assert.deepEqual(WebAssembly.Module.imports(mod),[]);
  assert.deepEqual(WebAssembly.Module.exports(mod).filter(x=>x.kind==="function").map(x=>x.name),["wrist_tick"]);
  assert.equal(trial.engine,"wasm");
  assert.equal(trial.hash,trialHash);
  assert.equal(trial.code,wristSource(proof,read("native/wrist_trial.c")));
  assert.equal(digest(trial.code),record.program_sha256);
  assert.equal(trial.headers.faults.server,trial.headers.clean.server);
  assert.notEqual(trial.headers.faults.bus,trial.headers.clean.bus);
});

test("every combination of packet quality, ID and wrist validity works across a publication boundary",()=>{
  const {wrist_tick:call}=new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(wasm,"base64"))).exports;
  for(const present of [-1,0,1])for(const saved of [-1,0,1])for(const tag of [490,560,561])
    for(const valid of [0,1]){
      const want=captured=>saved===-1?warm:!valid?0:1+(captured?2:0)+
        (tag===560?4:0)+(tag===560&&saved===1?8:0);
      assert.equal(call(1,valid,tag,560,saved),want(saved===1&&tag===560));
      for(let i=1;i<21;i++)assert.equal(call(0,valid,tag,561,present),want(present===1&&tag===561));
    }
});

test("all 4,200 C decisions agree with the timestamp oracle and the separate QNX trial",()=>{
  const votes=record.stdout.split("\n").filter(s=>s.startsWith("VOTES ")).map(s=>s.slice(6));
  assert.equal(votes.length,2);
  for(const [k,profile] of trialModes.entries()){
    const rows=proof.runs[profile].rows;
    assert.equal(votes[k].length,2100);
    for(const [index,row] of rows.entries()){
      const mask=trial.runs[profile].votes[index];
      assert.equal(mask,referenceVote(rows,index));
      assert.equal(mask,votes[k].charCodeAt(index)-65);
      assert.equal(mask===warm,row.results[4]===PREROLL);
      assert.equal(Boolean(mask&8),row.results[4]===MATCH);
    }
  }
  assert.equal(trial.scored,4158);
  assert.equal(trial.waiting,42);
  assert.deepEqual(trial.summaries.map(s=>[s.rule,s.shown,s.hidden,s.first?.ms]),[
    ["packet",252,0,1344],["latest",0,3294,96],["sample",21,0,1344],["linked",0,0,undefined]
  ]);
  assert.deepEqual(trialModes.map(m=>trial.runs[m].counts[1].hidden),[1512,1782]);
});

test("a 12 ms change breaks latest-ID but leaves a captured ID valid for the next 18 ticks",()=>{
  for(let n=0;n<21;n++){
    const t=6720+4*n,stale=at("packet",t),good=at("latest",t,"clean");
    assert.equal(stale.sample.ms,6720);
    assert.equal(stale.current.o.wristId,490);
    assert.equal(stale.sample.seen[4].seq,560);
    assert.ok(stale.actual&&!stale.expected);
    assert.equal(good.current.seen[4].seq,560+Math.floor(n/3));
    assert.equal(good.actual,n<3);
    assert.equal(good.expected,true);
    assert.ok(at("linked",t,"clean").actual&&!at("linked",t).actual);
    assert.ok(at("sample",1344+4*n).mismatch);
    assert.ok(!at("linked",1344+4*n).actual);
  }
  assert.ok(at("linked",6804).actual);
  assert.ok(at("latest",0).waiting);
  for(const r of rules){
    assert.equal(at(r,7560).actual,false);
    assert.equal(at(r,7812).actual,true);
  }
});

test("the independent fallback keeps all the QNX checks when WebAssembly is unavailable",async()=>{
  const api=globalThis.WebAssembly;
  try{
    globalThis.WebAssembly=undefined;
    const fallback=runWristTrial(proof);
    assert.equal(fallback.engine,"lookup");
    assert.deepEqual(fallback.runs,trial.runs);
    assert.deepEqual(fallback.summaries,trial.summaries);
  }finally{globalThis.WebAssembly=api;}
});

test("recomputed hashes cannot disguise changed decisions, channel identity, clock order or source",async()=>{
  const mutate=async fn=>{
    const r=structuredClone(record);
    fn(r);
    r.stdout_sha256=digest(r.stdout);
    r.source_sha256=digest(r.source);
    assert.notEqual(JSON.stringify(record),JSON.stringify(r));
    await assert.rejects(verifyTrial(JSON.stringify(r),proof,{digest,bundled:false}),/verify/);
  };
  await mutate(r=>{r.stdout=r.stdout.replace(/VOTES ./,"VOTES B");});
  await mutate(r=>{r.stdout=r.stdout.replace(/QQQPPP|PPPBBB|Q+P/,v=>v.slice(-1)+v.slice(0,-1));});
  await mutate(r=>{r.stdout=r.stdout.replace("RULE latest 0 1512","RULE latest 0 0");});
  await mutate(r=>{r.stdout=r.stdout.replace(trial.headers.clean.bus,trial.headers.faults.bus);});
  await mutate(r=>{r.stdout=r.stdout.replace(trial.headers.clean.start,trial.headers.faults.start);});
  await mutate(r=>{r.stdout=r.stdout.replace("SYSTEM QNX 8.0.0","SYSTEM QNX 7.1.0");});
  await mutate(r=>{r.stdout+="END\n";});
  await mutate(r=>{r.source=r.source.replace("tag == captured_id","tag != captured_id");});
  await mutate(r=>{r.elf_sha256="0".repeat(64);});
  await mutate(r=>{r.reference_sha256="1".repeat(64);});
  await mutate(r=>{r.program_sha256="2".repeat(64);});
  await mutate(r=>{r.custom="unknown";});
  await assert.rejects(verifyTrial(raw+" ",proof,{digest}),/verify/);
  await assert.rejects(verifyTrial(" ".repeat(32001),proof,{digest,bundled:false}),/verify/);
});

test("every tick, profile and rule round-trips in replay links, with bounded defaults",()=>{
  for(const mode of trialModes)for(let ms=0;ms<8400;ms+=4)for(const choice of rules.keys()){
    const state={mode,ms,choice};
    assert.deepEqual(trialPosition(trialParams(state)),state);
  }
  const selected={choice:3,mode:"faults",ms:1344};
  const link=trialParams(selected,true);
  assert.deepEqual(trialPosition(link),selected);
  assert.equal(link.get("compare"),"code");
  assert.equal(trialParams(selected).has("compare"),false);
  for(const ms of ["NaN","-4","4.2","8e1","8400","9",""]){
    assert.deepEqual(trialPosition(new URLSearchParams({rule:"latest",ms,mode:"faults"})),
      {choice:1,ms:6732,mode:"clean"});
  }
  assert.deepEqual(trialPosition(new URLSearchParams("rule=constructor")),{choice:0,ms:6720,mode:"faults"});
  assert.throws(()=>at("latest",11));
  assert.throws(()=>at("linked",-4));
  assert.throws(()=>trialLink("x","faults",0));
  assert.throws(()=>trialLink("linked","missing",0));
  assert.throws(()=>trialLink("linked","clean",8400));
});

test("off-line CI artifacts preserve the first real regression and reject other templates",()=>{
  const template='data-offline-start=""<meta name="signal-links-record" content="'+record.reference_sha256+
    '"><meta name="wrist-patch-record" content="'+patchHash+'"><meta name="wrist-trial-record" content="'+trialHash+
    '"><script id="links-import" type="application/octet-stream" data-digest=""></script>';
  for(const [i,rule] of rules.entries()){
    const r=trialReport(trial,rule),xml=trialJUnit(r);
    assert.ok(xml.includes('tests="2" failures="'+[1,2,1,0][i]+'"'));
    assert.equal(r.pass,i===3);
    const page=pinTrial(template,r);
    const query=new URLSearchParams(decodeURIComponent(/data-offline-start="([^"]+)"/.exec(page)[1]));
    assert.equal(query.get("panel"),"trial");
    assert.deepEqual(trialPosition(query),{mode:"faults",choice:i,ms:r.first?.ms??6720});
    assert.throws(()=>pinTrial(page,r));
    assert.throws(()=>pinTrial(template.replace(trialHash,"stale"),r));
    assert.throws(()=>pinTrial(template+template,r));
  }
  assert.throws(()=>trialReport(trial,"constructor"));
});

test("the before and after logs belong to different QNX binaries that differ by one checked predicate",async()=>{
  const payload=file(patchFile);
  const patch=await verifyPatch(payload,trial,{digest});
  assert.equal(patch.hash,patchHash);
  assert.equal(digest(patch.baseline),patch.before.program_sha256);
  assert.equal(digest(trial.code),patch.after.program_sha256);
  assert.equal(patch.before.exit,1);
  assert.equal(patch.after.exit,0);
  assert.notEqual(patch.before.elf_sha256,patch.after.elf_sha256);
  assert.equal(patch.baseline.replace("if (tag == captured_id) result |= LINKED;",
    "if (captured_ok == 1 && tag == captured_id) result |= LINKED;"),trial.code);
  const reject=async change=>{
    const d=JSON.parse(payload);
    change(d);
    for(const key of ["before","after"])d[key].stdout_sha256=digest(d[key].stdout);
    assert.notDeepEqual(d,JSON.parse(payload));
    await assert.rejects(verifyPatch(JSON.stringify(d),trial,{digest,bundled:false}),/verify/);
  };
  await reject(d=>{d.after.exit=1;});
  await reject(d=>{d.before.stdout=d.before.stdout.replace("RULE linked 21 0","RULE linked 0 0");});
  await reject(d=>{d.before.program_sha256=d.after.program_sha256;});
  await reject(d=>{d.before.stdout=d.before.stdout.replace(d.before.elf_sha256,d.after.elf_sha256);d.before.elf_sha256=d.after.elf_sha256;});
  await reject(d=>{d.after.stdout=d.after.stdout.replace(patch.after.headers.faults.start,"1");});
  await reject(d=>{d.before=structuredClone(d.after);});
});

test("a locally compiled build can change the display bit but must preserve the recorded controls",async()=>{
  const native=record.stdout.split("\n").slice(2).join("\n");
  const own=await checkCandidate(native,trial,proof,{digest});
  assert.equal(own.report.format,"qnx");
  assert.equal(own.report.pass,true);
  assert.equal(own.report.candidate_sha256,digest(native));
  assert.equal(own.report.program_sha256,undefined);
  const host=native.replace(/^LINKS 1 (\w+) .*$/gm,"HOST 1 $1");
  const win=await checkCandidate("\uFEFF"+host.replaceAll("\n","\r\n"),trial,proof,{digest});
  assert.equal(win.report.format,"host");
  assert.equal(win.hash,digest(host));
  assert.equal(win.report.scored,4158);
  const first=host.indexOf("VOTES ")+6+21;
  const changed=host.slice(0,first)+String.fromCharCode(host.charCodeAt(first)-8)+host.slice(first+1);
  const output=changed.replace("RULE linked 0 0","RULE linked 0 1");
  const r=await checkCandidate(output,trial,proof,{digest});
  assert.deepEqual(r.report.first,{mode:"faults",ms:84,type:"hidden",line:25});
  assert.equal(r.report.hidden,1);
  assert.equal(r.report.shown,0);
  assert.match(trialJUnit(r.report),/wrist\.candidate.*failures="1"/);
  const opts=trialParams({choice:4,mode:"faults",ms:84});
  assert.equal(opts.get("rule"),"candidate");
  assert.equal(trialPosition(opts,true).choice,4);
  assert.equal(trialPosition(opts).choice,0);
  assert.equal(verdictAt(proof,r,"faults",84,"linked").mismatch,true);
  assert.equal(at("linked",84).mismatch,false);
  for(const x of [host.slice(1),host+"\n",changed,output.replace("VOTES Q","VOTES A"),output.replace("HOST 1","HOST 2"),
    output.replace("RULE sample 21 0","RULE sample 0 0"),native.replace(/LINKS 1 faults \d+/,"LINKS 1 faults -1"),
    host.slice(0,first)+"N"+host.slice(first+1),host.replace("END","<script>"),"x".repeat(7001)]){
    await assert.rejects(checkCandidate(x,trial,proof,{digest}),/full|complete/);
  }
  const marker='<script id="wrist-import" type="application/octet-stream" data-digest=""></script>';
  const page=embedCandidate(marker,r);
  assert.ok(page.includes(r.hash)&&page.includes(btoa(output)));
  assert.throws(()=>embedCandidate(page,r));
  assert.throws(()=>embedCandidate(marker+marker,r));
});
