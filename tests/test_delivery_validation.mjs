import assert from "node:assert/strict";
import {test} from "node:test";
import {spawnSync} from "node:child_process";
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {digest} from "../tools/watchdog_io.mjs";
import {archive} from "../web/organ-order-kit.js";
import {deliveryFile,deliveryProof} from "../web/delivery-data.js";
import {reviewFile,readReviewExamples} from "../web/delivery-review.js";
import {fixFile,fixHash,readFixExamples,fixExample,prefixFiles} from "../web/delivery-validation-example.js";
import {readValidation,validateFix,fixReport,fixJUnit,fixHTML,fixMarkdown,fixChanges,fixMarks,maxValidationBytes,firstFixFailure,checkFixHeader,maxHeaderBytes}
  from "../web/delivery-validation.js";

const root=fileURLToPath(new URL("../",import.meta.url));
const text=name=>readFileSync(join(root,name),"utf8").replaceAll("\r\n","\n");
const read=name=>text("evidence/"+name);
const raw=read(fixFile);
const proof=await deliveryProof(read(deliveryFile),digest);
const cases=await readReviewExamples(read(reviewFile),digest);
const records=await readFixExamples(raw,digest);
const run=variant=>fixExample(records,variant,cases,proof,digest);
const trial=await run("trial"),guard=await run("guard");
const cli=(cwd,...args)=>spawnSync(process.execPath,[join(root,"tools/check_fix.mjs"),...args],
  {cwd,encoding:"utf8",windowsHide:true,timeout:45000});

test("a short pass hides 78 new target errors, the corrected guard passes both runs",async()=>{
  assert.equal(digest(raw),fixHash);
  assert.equal(records.header,text("examples/packet-timing/slot-zero.h"));
  assert.equal(trial.pass,false);
  assert.deepEqual(firstFixFailure(trial),{scope:"full",csv_line:257,sequence:256,expected:256});
  assert.equal(firstFixFailure(guard),null);
  const reduced={sides:[{candidate:trial.full.sides[1].original}]};
  const lines=Array.from({length:20000},(_,i)=>i+2);
  assert.equal(firstFixFailure({full:guard.full,reduced,lines}).scope,"reduced");
  assert.equal(await checkFixHeader(trial,"candidate",Buffer.from(records.header.replaceAll("\n","\r\n"))),
    digest(records.header));
  for(const bytes of [Buffer.from(records.header+" "),new Uint8Array(),new Uint8Array(maxHeaderBytes+1)])
    await assert.rejects(checkFixHeader(trial,"candidate",bytes));
  assert.equal(guard.pass,true);
  for(const result of [trial,guard]){
    assert.deepEqual(result.lines,[19999,20000,20001]);
    assert.equal(result.first,19999);
    assert.equal(result.reduced.pass,true);
    assert.equal(result.selected,1);
    assert.equal(result.platform,true);
    assert.equal(result.full.sides[0].candidate.pass,true);
    assert.deepEqual(result.full.sides[1].fixed,[19999]);
    assert.deepEqual(result.full.sides[1].remaining,[]);
    assert.deepEqual(result.reduced.sides[1].fixed,[2]);
    assert.equal(result.full.sides[1].candidate.rows[19999].shown,20000);
    assert.equal(result.full.sides[1].original.rows[19999].shown,19999);
  }
  const changed=trial.full.sides[1];
  assert.deepEqual(changed.added,Array.from({length:78},(_,i)=>(i+1)*256-1));
  assert.deepEqual(guard.full.sides[1].added,[]);
  assert.equal(changed.candidate.rows[255].shown,255);
  assert.equal(guard.full.sides[1].candidate.rows[255].shown,256);
  assert.deepEqual(fixReport(trial).full.sides[1].first,{csv_line:257,sequence:256,expected:256,displayed:255});
  const csv=fixChanges(trial).trim().split("\n");
  assert.equal(csv.length,81);
  assert.deepEqual(csv.slice(1,3),["reduced,QNX,4,20001,20000,20000,19999,20000,fixed",
    "full,QNX,257,257,256,256,256,255,new"]);
  assert.equal(csv.at(-1),"full,QNX,20001,20001,20000,20000,19999,20000,fixed");
  assert.match(fixJUnit(trial),/tests="4" failures="1"/);
  assert.match(fixJUnit(guard),/tests="4" failures="0"/);
  assert.match(fixMarkdown(trial),/Full \| QNX \| 20,000 \| 1 \| 1 \| 78 \| 0 \| FAIL/);
  const html=fixHTML(trial);
  assert.match(html,/first error at CSV line 257/i);
  assert.match(html,/default-src 'none'/);
  assert.doesNotMatch(html,/<script|https?:|sequence,sent_us/);
  assert.match(fixHTML(guard),/passes both tests/);
  assert.equal(fixMarks([0,1,2,19999],20000),"M1 1v18M999 1v18");
  assert.equal(fixMarks([0],1),"M1 1v18");
  assert.equal(fixMarks([],10),"");
});

test("six separate prefix builds match the full log, saved C code and selected fixture",()=>{
  for(const result of [trial,guard]){
    const e=result.example;
    for(const n of [255,256,257]){
      const kit=prefixFiles(result,n);
      const receipt=JSON.parse(kit["receiver.json"]);
      assert.equal(kit["receiver.h"],e.candidate);
      assert.equal(kit["slot-zero.h"],records.header);
      assert.equal(kit["corrected.h"],guard.example.candidate);
      assert.equal(kit["delivery.c"],text("native/delivery.c"));
      for(const [file,hash] of Object.entries(receipt.sources))assert.equal(digest(kit[file]),hash);
      assert.equal(digest(kit["packets.csv"]),receipt.input_sha256);
      assert.equal(digest(kit["host.csv"]),receipt.host.csv_sha256);
      assert.equal(digest(kit["qnx.csv"]),receipt.qnx.csv_sha256);
      assert.equal(receipt.pass,result===guard||n===255);
      assert.equal(receipt.qnx.display_mismatches,+(n>=256&&result===trial));
      assert.equal(receipt.packets,n);
    }
    assert.throws(()=>prefixFiles(result,258));
  }
  assert.throws(()=>prefixFiles({}));
});

test("reject duplicate keys, wrong roles, mixed headers, changed inputs and edited results",async()=>{
  await assert.rejects(readFixExamples(raw.replace("slot", "sloT"),digest));
  await assert.rejects(run("fixed"));
  const original=trial.example.data;
  const body=JSON.stringify(original);
  const readBack=await readValidation(body+"\r\n",proof,digest);
  assert.deepEqual(fixReport(readBack),fixReport(trial));
  assert.throws(()=>prefixFiles(readBack));
  for(const text of ['{"schema":"ecg-fix-validation/v1",'+body.slice(1),body+"{}",body.replace("256","0256"),
    " ".repeat(maxValidationBytes+1),"{}","null"])await assert.rejects(readValidation(text,proof,digest));
  for(const edit of [
    d=>{d.unsafe="path";},d=>{d.original_lines[1]=19999;},d=>{d.original_lines[0]=19998;},
    d=>{d.full.original.qnx=d.full.original.host;},
    d=>{const c=d.full.original;[c.host,c.qnx]=[c.qnx,c.host];},
    d=>{d.full.original.input="anything";},d=>{d.full.candidate.host=null;},
    d=>{d.full.candidate.receipt.qnx.display_mismatches=77;},
    d=>{d.full.candidate.receipt.sources["delivery.c"]="0".repeat(64);},
    d=>{d.full.input=d.full.input.replace("1000","1001");},
    d=>{d.reduced.candidate=guard.example.data.reduced.candidate;},
    d=>{d.full.original=d.full.candidate;d.reduced.original=d.reduced.candidate;}
  ]){
    const copy=structuredClone(original);
    edit(copy);
    await assert.rejects(validateFix(copy,proof,digest),undefined,String(edit));
  }
});

test("the CLI rescans receipts, exports deterministic evidence and distinguishes a regression from setup failure",t=>{
  mkdirSync(join(root,"build"),{recursive:true});
  const cwd=mkdtempSync(join(root,"build/fix-"));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const read=name=>readFileSync(join(cwd,name),"utf8");
  const command=(...args)=>cli(cwd,...args);
  const bad=command("--example","trial","--require-qnx","--html","trial.html","--report","summary.json",
    "--capture","validation.json","--changes","changes.csv","--zip","trial.zip","--junit","ci.xml","--markdown","note.md");
  assert.equal(bad.status,1,bad.stderr);
  assert.match(bad.stdout,/1 fixed, 78 new/);
  assert.deepEqual(JSON.parse(read("summary.json")),fixReport(trial));
  assert.equal(read("trial.html"),fixHTML(trial));
  assert.equal(read("ci.xml"),fixJUnit(trial));
  assert.equal(read("note.md"),fixMarkdown(trial));
  assert.equal(read("changes.csv"),fixChanges(trial));
  assert.deepEqual(readFileSync(join(cwd,"trial.zip")),Buffer.from(archive(prefixFiles(trial))));
  assert.equal(command("--input","validation.json","--require-qnx").status,1);
  writeFileSync(join(cwd,"candidate.h"),records.header);
  const matched=command("--input","validation.json","--candidate","candidate.h","--report","matched.json");
  assert.equal(matched.status,1,matched.stderr);
  assert.deepEqual(JSON.parse(read("matched.json")).header_files_matched,["candidate"]);
  writeFileSync(join(cwd,"candidate.h"),records.header+" /* changed */");
  assert.equal(command("--input","validation.json","--candidate","candidate.h").status,2);
  const ok=command("--example","guard","--require-qnx","--zip","guard.zip","--prefix","257");
  assert.equal(ok.status,0,ok.stderr);
  assert.deepEqual(readFileSync(join(cwd,"guard.zip")),Buffer.from(archive(prefixFiles(guard,257))));
  writeFileSync(join(cwd,"broken.json"),'{"name":"bad"}');
  for(const args of [["--input","broken.json"],["--input","validation.json","--zip","x"],
    ["--example","trial","--input","validation.json"],["--example","trial","--prefix","255"],
    ["--example","trial","--zip","x","--prefix","254"],["--example","unknown"],[],
    ["--input","validation.json","--report","fresh.json","--junit","ci.xml"]]){
    assert.equal(command(...args).status,2,args.join(" "));
  }
  assert.equal(existsSync(join(cwd,"fresh.json")),false);
  assert.equal(read("ci.xml"),fixJUnit(trial));
});
