import assert from "node:assert/strict";
import {test} from "node:test";
import {mkdirSync,mkdtempSync,readFileSync,rmSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {digest} from "../tools/watchdog_io.mjs";
import {archive} from "../web/organ-order-kit.js";
import {deliveryFile,deliveryProof} from "../web/delivery-data.js";
import {reviewFile,reviewResults,readReviewExamples,checkReviewInput} from "../web/delivery-review.js";
import {chooseRows,isolationFile,isolationHash,readIsolation,isolationFiles} from "../web/delivery-isolation.js";

const root=fileURLToPath(new URL("../",import.meta.url));
const read=name=>readFileSync(join(root,name),"utf8").replaceAll("\r\n","\n");
const raw=read("evidence/"+isolationFile);
const proof=await deliveryProof(read("evidence/"+deliveryFile),digest);
const examples=await readReviewExamples(read("evidence/"+reviewFile),digest);
const data=await readIsolation(raw,examples,proof,digest);
const command=(cwd,...args)=>spawnSync(process.execPath,[join(root,"tools/check_isolation.mjs"),...args],
  {cwd,encoding:"utf8",timeout:30000,windowsHide:true});

test("four probes, seven order-preserving inputs and one application mismatch",()=>{
  assert.equal(digest(raw),isolationHash);
  assert.deepEqual(data.probes,[4,6,7,5]);
  assert.deepEqual(data.lines,[19999,20000,20001]);
  assert.deepEqual(data.rows.map(r=>[r.seq,r.age]),[[19999,2000],[19998,4000],[20000,3000]]);
  assert.equal(data.header.original,read("examples/packet-timing/stuck-on-target.h"));
  assert.equal(data.guard,read("native/delivery.c"));
  assert.equal(data.byMask.size,7);
  const checks=Array.from(data.byMask.values()).flatMap(r=>[...r.original.sides,...r.control.sides]);
  assert.equal(checks.length,28);
  assert.equal(checks.filter(s=>s.run.pass).length,27);
  const last=data.byMask.get(7).original;
  assert.equal(last.parity.first,2);
  assert.deepEqual(last.sides.map(s=>s.run.rows.map(r=>r.shown)),[[19999,19999,20000],[19999,19999,19999]]);
  assert.equal(data.byMask.get(6).original.sides[0].run.rows[0].shown,19998);
  for(const k of [0,8,7.1,"2",NaN,null])assert.throws(()=>chooseRows(data.lines,k));
  assert.throws(()=>isolationFiles(data,2,"false"));
});

test("each C test includes the selected input, header and two complete verified outputs",async()=>{
  for(const [mask,row] of data.byMask){
    for(const fixed of [false,true]){
      const kit=isolationFiles(data,mask,fixed),source=JSON.parse(kit["source-lines.json"]);
      const run=await reviewResults([kit["qnx.csv"],kit["receiver.json"],kit["host.csv"]],digest);
      assert.equal(run.platform,true);
      assert.equal(run.records[0].pass,fixed||mask!==7);
      assert.equal(await checkReviewInput(run,kit["packets.csv"],digest),row.input);
      assert.deepEqual(source.original_lines,chooseRows(data.lines,mask));
      assert.equal(kit["receiver.h"],kit[fixed?"corrected.h":"stuck-on-target.h"]);
      for(const [k,sha] of Object.entries(run.records[0].sources))assert.equal(digest(kit[k]),sha);
      assert.equal(kit["packets.csv"].includes("displayed_sequence"),false);
      assert.ok(Object.keys(kit).every(k=>!/[\\/]/.test(k)&&!k.includes("..")));
    }
  }
});

test("reject tampering even when a replacement record is pinned for the test",async()=>{
  await assert.rejects(readIsolation(raw.replace("19999","19989"),examples,proof,digest));
  const corrupt=change=>{
    const c=JSON.parse(raw);change(c);
    const fake=JSON.stringify(c);
    return readIsolation(fake,examples,proof,s=>s===fake?isolationHash:digest(s));
  };
  for(const mutate of [
    x=>x.cases.pop(),
    x=>{x.cases[6].original.qnx=x.cases[6].original.host;},
    x=>{x.cases[1].mask=1;},
    x=>{x.cases[0].control=x.cases[0].original;},
    x=>{x.search[2].line_ranges=[[19998,20001]];},
    x=>{x.first.displayed=19998;},
    x=>{x.source.input_sha256="0".repeat(64);},
    x=>{x.cases[0].original.receipt.sources["test_receiver.c"]="f".repeat(64);}
  ])await assert.rejects(corrupt(mutate));
});

test("standalone command exports exactly the browser ZIP and cannot replace it",t=>{
  mkdirSync(join(root,"build"),{recursive:true});
  const dir=mkdtempSync(join(root,"build","isolate-"));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const out=join(dir,"kit.zip");
  const first=command(dir,"--zip",out,"--fixed","--mask","5");
  assert.equal(first.status,0,first.stderr);
  assert.match(first.stdout,/28 recorded results verified/);
  const expected=Buffer.from(archive(isolationFiles(data,5,true)));
  assert.deepEqual(readFileSync(out),expected);
  const again=command(dir,"--zip",out);
  assert.equal(again.status,2);
  assert.match(again.stderr,/exists/);
  assert.deepEqual(readFileSync(out),expected);
  for(const argv of [["--fixed"],["--mask","1"],["--zip","x.zip","--mask","0"],["--zip","x.zip","--mask","1.5"]])
    assert.equal(command(dir,...argv).status,2);
});
