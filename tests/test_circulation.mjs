import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {Vector3} from "../web/three.module.js";
import {leafletAssembly} from "../web/pump-heart.js";
import {valveFraming} from "../web/studio-scene.js";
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

test("the valve stays in frame during a field change and the return path retraces the zoom",()=>{
  for(const field of [194,498,680]){
    let previous=-1,alpha=-1;
    for(let i=0;i<=100;i++){
      const t=i/100;
      const {center,isolation}=valveFraming(t,field,35,0,true);
      const reverse=valveFraming(1-t,35,field,1,false);
      assert.ok(Math.abs(reverse.center+center-1)<1e-12);
      assert.ok(Math.abs(reverse.isolation-isolation)<1e-12);
      assert.ok(center>=previous && isolation>=alpha && isolation<=1);
      const size=field*Math.pow(35/field,t);
      // The projected target displacement shrinks with travel, even before
      // the camera rig adds its extra margin between anatomical regions.
      assert.ok((1-center)*field/size<=1-t+1e-12);
      if(t<.4)assert.equal(isolation,0);
      if(t>.95)assert.equal(isolation,1);
      previous=center;alpha=isolation;
      assert.deepEqual(valveFraming(t,498,194,0,false),{center:t,isolation:0});
    }
  }
  const halfway=valveFraming(.7,498,35,0,true).isolation;
  assert.ok(halfway>0 && halfway<1);
  assert.equal(valveFraming(0,95,194,halfway,false).isolation,halfway);
  assert.equal(valveFraming(0,95,35,halfway,true).isolation,halfway);
});

test("the detailed aortic cusps preserve the original boundaries at every coincident vertex",()=>{
  const make=detail=>leafletAssembly(new Vector3(),new Vector3(0,1,0),new Vector3(0,0,1),3,.108,.104,detail);
  const normal=make(false),close=make(true);
  const leaves=a=>a.group.children[0].children.slice(1).map(m=>m.geometry);
  const a=leaves(normal),b=leaves(close);
  assert.equal(a.length,3);
  assert.equal(b.length,3);
  for(const fraction of [0,.27,.56,.97,0]){
    normal.update(fraction);close.update(fraction);
    for(let k=0;k<a.length;k++){
      const coarse=a[k].attributes.position,fine=b[k].attributes.position;
      assert.ok(fine.count>coarse.count);
      assert.ok(fine.array.every(Number.isFinite));
      assert.ok(b[k].attributes.normal.array.every(Number.isFinite));
      assert.equal(b[k].attributes.color.count,fine.count);
      for(let j=0;j<=14;j++)for(const side of [0,1]){
        const base=new Vector3().fromBufferAttribute(coarse,j*6+side*5);
        const detailed=new Vector3().fromBufferAttribute(fine,j*3*23+side*22);
        assert.ok(base.distanceTo(detailed)<1e-7);
      }
    }
  }
});
