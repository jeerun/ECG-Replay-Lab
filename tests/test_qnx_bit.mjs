import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import test from "node:test";
import {decodeRecordings} from "../web/organ-data.js";
import {verifyBitCapture,compareBitRuns,sourceDiff,bitJUnit,captureName,maxCaptureBytes,variants} from "../web/organ-bit-data.js";

const read=name=>readFile(new URL("../evidence/"+name,import.meta.url),"utf8");
const hash=s=>createHash("sha256").update(s).digest("hex");
const reference=(await decodeRecordings(read,hash)).ventilation.obstructed.receipt;
const raw=(await read(captureName)).replace(/\r\n/g,"\n");
const verified=await verifyBitCapture(raw,reference,true,hash);
const altered=(transform)=>{
  const input=JSON.parse(raw);
  transform(input,input.runs.changed);
  return JSON.stringify(input,null,2)+"\n";
};
function editHeader(run,pattern,replacement){
  run.stdout=run.stdout.replace(pattern,replacement);
  run.stdout_sha256=hash(run.stdout);
}

test("one-bit source edits identify the exact ASCII character, location and bit",()=>{
  const {baseline,changed,comment,restored}=verified.runs;
  assert.equal(changed.edit.line,10);
  assert.equal(changed.edit.before.binary,"00110011");
  assert.equal(changed.edit.after.binary,"00110001");
  assert.equal(changed.edit.mask,2);
  assert.equal(comment.edit.mask,32);
  assert.equal(comment.edit.line,1);
  assert.equal(comment.edit.offset,2);
  assert.equal(restored.edit.mask,0);
  assert.equal(baseline.sourceHash,restored.sourceHash);
  assert.equal(new Set([baseline,changed,comment,restored].map(r=>r.pid)).size,4);
  assert.throws(()=>sourceDiff("abc","Abe"),/one changed bit/);
  assert.throws(()=>sourceDiff("32","42"),/one changed bit/);
  assert.throws(()=>sourceDiff("32","32!"),/length/);
});

test("the right channels hide the left change at all 251 samples",()=>{
  const r=compareBitRuns(verified,"changed");
  assert.equal(r.count,251);
  assert.equal(r.failed,2);
  assert.deepEqual(Object.values(r.checks).map(c=>c.changed),[0,251,0,251,0]);
  const {peak,gaps}=r.checks.left_ml;
  assert.equal(peak,35);
  assert.equal(r.last.samples[peak].time_ms,700);
  assert.equal(gaps[peak].toFixed(6),"112.564190");
  assert.equal(r.first.samples[peak].left_ml,171.361361);
  assert.equal(r.last.samples[peak].left_ml,283.925551);
  assert.equal(r.last.samples[peak].right_ml,321.270563);
  assert.throws(()=>compareBitRuns(verified,"constructor"));
});

test("behavioral JUnit gates only fail the edited constant",()=>{
  for(const name of variants){
    const result=compareBitRuns(verified,name);
    const xml=bitJUnit(result);
    const count=name==="changed"?2:0;
    assert.equal((xml.match(/<testcase /g)||[]).length,5);
    assert.equal((xml.match(/<failure /g)||[]).length,count);
    assert.ok(xml.includes('tests="5" failures="'+count+'"'));
    assert.ok(xml.includes(result.last.sourceHash));
    assert.ok(xml.includes(result.last.waveform));
    assert.equal(result.first.waveform===result.last.waveform,name!=="changed");
    assert.equal(result.first.sourceHash===result.last.sourceHash,name==="restored");
  }
});

test("local transcripts may have other PIDs but cannot be labeled as the bundled capture",async()=>{
  const fresh=altered((_,run)=>editHeader(run,/obstructed \d+/,"obstructed 101"));
  await assert.rejects(verifyBitCapture(fresh,reference,true,hash),/Unexpected one-bit/);
  const local=await verifyBitCapture(fresh,reference,false,hash);
  assert.equal(local.runs.changed.pid,101);
  assert.equal(local.bundled,false);
  assert.equal((await verifyBitCapture(raw.replace(/\n/g,"\r\n"),reference,true,hash)).text,raw);
});

test("re-hashing a forged row, digest, binary or process does not verify it",async()=>{
  for(const change of [
    (_,r)=>editHeader(r,"283.925551","283.925552"),
    (_,r)=>editHeader(r,"QNX 8.0.0","Linux"),
    (_,r)=>editHeader(r,/INTERPRETER \w+/,"INTERPRETER "+hash("different")),
    (_,r)=>editHeader(r,/SOURCE \w+/,"SOURCE "+reference.source_sha256),
    (_,r)=>editHeader(r,/obstructed \d+/,"obstructed "+verified.runs.baseline.pid),
    (_,r)=>editHeader(r,/obstructed \d+/,"obstructed 2147483648"),
    (a,r)=>a.runs.restored=r,
    (a,r)=>r.stdout_sha256="f".repeat(64),
    a=>a.reference_source+=" ",
    a=>a.passed=true, a=>delete a.runs.comment, a=>a.runs=[]
  ])await assert.rejects(verifyBitCapture(altered(change),reference,false,hash));
  for(const invalid of ["",null,".".repeat(maxCaptureBytes+1),"{}",'{"schema":"bad"}',raw.replace("{",'{"schema":"a",')])
    await assert.rejects(verifyBitCapture(invalid,reference,false,hash));
});

test("offline experiment restores the exact source comparison and selected sample",async()=>{
  const {packageExperiment,unpackExperiment}=await import("../web/organ-experiment.js");
  const template='<html data-offline-start=""><script id="experiment" type="application/octet-stream" data-digest=""></script>';
  const data={ventilation:{obstructed:{receipt:reference}}};
  const view={test:"bit",edit:"changed",at:700,signal:"left_ml"};
  const document=await packageExperiment(template,verified,view,hash);
  const [,digest,encoded]=/data-digest="(.*?)">(.*?)<\/script>/.exec(document);
  const loaded=await unpackExperiment(data,encoded,digest,hash);
  assert.deepEqual(loaded.view,view);
  assert.equal(loaded.study.text,raw);
  await assert.rejects(packageExperiment(template,verified,{...view,at:721},hash));
  await assert.rejects(packageExperiment(template,verified,{...view,signal:"__proto__"},hash));
  await assert.rejects(packageExperiment(template,verified,{...view,edit:"old"},hash));
});
