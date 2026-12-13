import assert from "node:assert/strict";
import {test} from "node:test";
import {spawnSync} from "node:child_process";
import {readFile,mkdtemp,writeFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {digest} from "../tools/probe_files.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {orderFiles,readOrder,confirmOrders} from "../web/organ-order.js";
import {readRolloverProof,rolloverFile} from "../web/organ-order-wrap-proof.js";
import {counterSource} from "../web/organ-order-wrap-c.js";
import {parseGuard,guardTable,rolloverRules,rollover,inspectRollover,readCounterDump,
  counterDump,pairCheck,distance} from "../web/organ-order-wrap.js";
import {counterSelection,selectedCounter,counterJUnit,counterKit,counterReport} from "../web/organ-order-wrap-tools.js";
import {packageOrder,unpackOrder} from "../web/organ-order-report.js";

const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");
const data=await decodeRecordings(read,digest);
const runs=confirmOrders(...await Promise.all(orderFiles.map(async ([name,hash])=>readOrder(data,await read(name),hash,digest))));
const raw=await read(rolloverFile),proof=await readRolloverProof(runs,raw,digest);
const first=runs[0],{plain,half,changed,next,inclusive}=proof.proofs[0];
const viewOf=r=>({tab:"wrap",policy:"versioned",driver:"c",filter:"stale",against:"versioned",step:6,trial:36,
  start:255,...counterSelection(r)});

test("the condition grammar is bounded and only emits its own comparison tokens",()=>{
  assert.equal(parseGuard(" (( delta>0u && delta<128U )) ").rule,"half");
  const condition="!(delta == 0 || delta >= 128)";
  const parsed=parseGuard(condition);
  for(let i=0;i<65536;i++){
    const a=i>>8,b=i&255,d=(b-a)&255;
    assert.equal(distance(a,b),d);
    assert.equal(parsed.test(a,b),d>0&&d<128);
  }
  assert.deepEqual(guardTable(condition).table,half.result.table);
  for(const invalid of ["",null," ","delta = 1","delta > 255u;","delta < 256","delta < -1",
    "current == current","delta < 01","x < 1","delta ++","delta>0\n","!delta > 0","(delta > 1",
    "delta < 1) || 1", "delta > 0 // comment", "current > 0 && process.exit(0)","____","delta || 0",
    "delta > 1 ; return 1","delta > "+("0".repeat(200)),"(".repeat(9)+"delta>0"+")".repeat(9),
    Array(9).fill("delta>1").join("&&")]){
    assert.throws(()=>parseGuard(invalid),String(invalid));
  }
  assert.throws(()=>counterSource(first,"incoming > 0;\n}"));
  assert.throws(()=>counterSource({...first,hash:"bad"},"delta>0"));
});

test("all ten QNX C runs verify across both captures and the reference half-range rule",async()=>{
  for(const map of proof.proofs){
    for(const [key,{row,result:r}] of Object.entries(map)){
      assert.equal(r.passed,key==="half");
      assert.equal(row.dump_sha256,digest(counterDump(r)));
      assert.equal(row.source_sha256,digest(counterSource(r.study,rolloverRules[key])));
      assert.equal(r.starts.length,256);
      assert.equal(r.pairs.length,256);
      assert.equal(r.failed,r.starts.reduce((s,m)=>s+m.bad,0));
      assert.equal(r.unsafe,r.pairs.reduce((s,m)=>s+m.bad,0));
    }
  }
  assert.equal(plain.result.failed,720);assert.equal(plain.result.wrong,1260);
  assert.equal(plain.result.unsafe,16384);assert.equal(plain.result.first.current,255);
  assert.equal(changed.result.failed,92160);assert.equal(next.result.failed,0);
  assert.equal(next.result.unsafe,32256);assert.equal(inclusive.result.unsafe,256);
  assert.equal(inclusive.result.counts.ambiguous,256);
  assert.equal(half.result.unsafe+half.result.failed,0);
  await assert.rejects(readRolloverProof(runs,raw+" ",digest));
  await assert.rejects(readRolloverProof([...runs].reverse(),raw,digest));
});

test("replay 36 freezes at the fifth reply, with every adjacent and non-adjacent ID still testable",()=>{
  const c=inspectRollover(plain.result,255,36);
  assert.deepEqual(c.steps.map(s=>s.pass),[true,true,true,true,false,false]);
  assert.equal(c.steps[4].display,255);assert.equal(c.steps[4].expected,0);
  for(const [to,delta,kind,accept] of [[255,0,"duplicate",false],[0,1,"newer",true],[126,127,"newer",true],
    [127,128,"ambiguous",false],[128,129,"older",false]]){
    const p=pairCheck(half.result,255,to);
    assert.deepEqual([p.delta,p.kind,p.actual,p.pass],[delta,kind,accept,true]);
  }
  for(const [a,b] of [[-1,1],[255,0],[255,721],[256,36],[1.1,5]])assert.throws(()=>inspectRollover(half.result,a,b));
  assert.match(counterJUnit(half.result),/tests="512" failures="0"/);
  assert.match(counterJUnit(next.result),/failures="256"/);
});

test("import binds the hash, 65,536 decisions and every native screen to one capture",()=>{
  const text=counterDump(plain.result),parts=text.split("\n");
  const decoded=readCounterDump(runs,text.replaceAll("\n","\r\n"));
  assert.equal(decoded.rule,"imported");
  assert.equal(counterDump(decoded),text);
  assert.throws(()=>readCounterDump([runs[1]],text));
  assert.throws(()=>readCounterDump(runs,text.slice(0,-1)));
  assert.throws(()=>readCounterDump(runs,text+"x"));
  for(const i of [0,1,2,257]){
    const rows=parts.slice();
    rows[i]=(i===1?"g":rows[i][0]==="0"?"1":"0")+rows[i].slice(1);
    assert.throws(()=>readCounterDump(runs,rows.join("\n")));
  }
});

test("offline reports recompute preset, custom and imported tables and reject altered state",async()=>{
  const template='<body data-offline-start=""><script id="order-report" type="application/octet-stream" data-digest=""></script>';
  for(const r of [plain.result,rollover(first,"delta>=1 && delta<=127"),readCounterDump(runs,counterDump(half.result))]){
    const view=viewOf(r);
    assert.equal(counterDump(selectedCounter(first,view,proof)),counterDump(r));
    const html=await packageOrder(template,first,view,null,digest);
    const [,hash,payload]=html.match(/data-digest="([0-9a-f]+)">([^<]+)</);
    const reopened=await unpackOrder(data,payload,hash,runs,digest);
    assert.deepEqual(reopened.view,view);
    const report=JSON.parse(await counterReport(r,view,digest));
    assert.equal(report.pass,r.passed);
    assert.equal(report.dump_sha256,digest(counterDump(r)));
    assert.deepEqual(await counterKit(r,view,proof,digest),await counterKit(r,view,proof,digest));
    for(const change of [{start:256},{step:0},{driver:"node"},{candidate:"()"}]){
      await assert.rejects(packageOrder(template,first,{...view,...change},null,digest));
    }
  }
});

test("the host CLI grades all cases even when the selected example passes",async()=>{
  const cwd=await mkdtemp(join(tmpdir(),"rollover-"));
  const cli=fileURLToPath(new URL("../tools/check_rollover.mjs",import.meta.url));
  const run=(status,...args)=>{
    const r=spawnSync(process.execPath,[cli,...args],{cwd,encoding:"utf8",timeout:30000});
    assert.equal(r.status,status,r.stderr+r.stdout);
  };
  try{
    run(1,"--start","0","--rule","plain","--dump","bad.txt","--junit","bad.xml");
    run(1,"--observed","bad.txt");
    run(1,"--rule","next","--run","2","--kit","next.zip");
    run(0,"--expr","delta >= 1 && delta <= 127","--dump","ok.txt","--c-test","counter.c");
    run(0,"--observed","ok.txt");
    const path=join(cwd,"bad.txt");
    assert.equal(await readFile(path,"utf8"),counterDump(plain.result));
    run(2,"--rule","half","--dump","bad.txt");
    await writeFile(path,"wrong\n");
    for(const args of [["--observed","bad.txt"],["--expr","delta = 4"],["--from","1"],
      ["--run","2","--observed","ok.txt"],["--rule","plain","--expr","delta>0"],["--order","01"],
      ["--start","256"],["--rule","constructor"],["--json","bad.txt"]])run(2,...args);
  }finally{await rm(cwd,{recursive:true,force:true});}
});
