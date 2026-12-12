import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {acquireCirculation, arms, checkCirculationStudy, checkPressureLink, circulationLandmarks,
  defaultPosition, recordedStudy, rememberCirculation} from "../web/circulation-data.js";

const read=name=>JSON.parse(readFileSync(new URL("../evidence/"+name+".json",import.meta.url)));
const archives={heart:read("qnx-loadstep"),brain:read("qnx-cerebral")};
const recording=()=>structuredClone(recordedStudy(archives,145));
const clocks=["send_ns","receive_ns","done_ns","reply_ns"];

// Synthetic transaction identities let the tests exercise ordering and replay rejection offline.
function newReceipts(start) {
  const study=recording();
  for(const [index,arm] of arms.entries()){
    const run=study[arm],receipt=run.receipt;
    const previousSend=BigInt(receipt.send_ns);
    for(const key of clocks)receipt[key]=(BigInt(receipt[key])-previousSend+start+BigInt(index)*1000000000n).toString();
    receipt.caller_pid=2000+index*2;
    receipt.worker_pid=receipt.caller_pid+1;
    run.mode="live";
  }
  return study;
}
test("both native loads share the cardiac fingerprint and entire published aortic waveform",()=>{
  for(const step of [75,145]){
    const s=checkCirculationStudy(recordedStudy(archives,step),archives);
    assert.equal(s.heart.receipt.sample_count,2743);
    assert.equal(s.position.time_ms,320);
  }
  const p=recording();p.low.beats[7].samples[14].ao_mmhg+=.000001;
  assert.throws(()=>checkPressureLink(p.heart,p.low),/beat 8/);
  p.high.source_waveform_sha256="7".repeat(64);
  assert.throws(()=>checkPressureLink(p.heart,p.high),/different upstream/);
});
test("pressure peaks and exact valve events use the correct clock at each compliance",()=>{
  const {heart,low,high}=recording();
  const expected={openMs:254.25,closeMs:481.75,openSampleMs:256,aoPeakMs:404};
  assert.deepEqual(circulationLandmarks(heart.beats[7],low.beats[7]),{...expected,bedPeakMs:496,peakLagMs:92});
  assert.deepEqual(circulationLandmarks(heart.beats[7],high.beats[7]),{...expected,bedPeakMs:636,peakLagMs:232});
});
test("saved studies reject mixtures, exchanged arms, relabeled records, altered data and intersample positions",()=>{
  for(const alter of [s=>s.low=recordedStudy(archives,75).low,s=>s.high=s.low,s=>s.heart.mode="live",
    s=>delete s.high,s=>s.heart.beats[10].samples[2].aortic_open=true,
    s=>s.position.time_ms=13,s=>s.position.compliance_milli=1,s=>s.position.beat=true]){
    const s=recording();alter(s);assert.throws(()=>checkCirculationStudy(s,archives));
  }
  const other=recording();
  other.heart=read("qnx-loadstep-filmed");
  assert.throws(()=>checkCirculationStudy(other,archives));
});
test("three live replies must be distinct, correctly ordered transactions",()=>{
  const seq=newReceipts(9007199254741001n);
  assert.equal(checkCirculationStudy(seq,archives),seq);
  const ref=seq.heart.receipt;
  for(const key of clocks)ref[key]=(BigInt(ref[key])+3000000000n).toString();
  assert.throws(()=>checkCirculationStudy(seq,archives),/precedes/);
});
test("partial acquisitions cannot publish or silently reuse the successful first stage on retry",async()=>{
  const stale=newReceipts(9007199254741001n);
  const fresh=newReceipts(9007199259741001n);
  const seen=new Set(),order=[];
  const request=async arm=>{
    order.push(arm);
    if(arm==="low")throw Error("guest unavailable");
    return stale[arm];
  };
  await assert.rejects(acquireCirculation(archives,145,request,seen,()=>defaultPosition),/unavailable/);
  assert.deepEqual(order,["heart","low"]);
  await assert.rejects(acquireCirculation(archives,145,async arm=>stale[arm],seen,()=>defaultPosition),/already returned/);
  const retry=[];
  const result=await acquireCirculation(archives,145,async arm=>{retry.push(arm);return fresh[arm];},seen,()=>defaultPosition);
  assert.deepEqual(retry,arms);
  assert.equal(result.heart.mode,"live");
  const reopened=new Set();
  rememberCirculation(result,reopened);
  await assert.rejects(acquireCirculation(archives,145,async arm=>fresh[arm],reopened,()=>defaultPosition),/already returned/);
});
