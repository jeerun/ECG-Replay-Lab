import assert from "node:assert/strict";
import {test} from "node:test";
import {readFileSync} from "node:fs";
import {digest} from "../tools/watchdog_io.mjs";
import {loadProof} from "../tools/validation_files.mjs";
import {reviewFile,readReviewExamples} from "../web/delivery-review.js";
import {fixFile,readFixExamples,fixExample} from "../web/delivery-validation-example.js";
import {ipcFile,readExampleIPC,exampleTraces} from "../web/delivery-ipc.js";
import {nearestReply,timingPair,timingCSV} from "../web/delivery-timing-ui.js";

const read=name=>readFileSync(new URL("../evidence/"+name,import.meta.url),"utf8").replaceAll("\r\n","\n");
const proof=await loadProof(),cases=await readReviewExamples(read(reviewFile),digest);
const records=await readFixExamples(read(fixFile),digest);
const all=await readExampleIPC(read(ipcFile),records,proof,digest);
const builds=async name=>exampleTraces(all,await fixExample(records,name,cases,proof,digest),proof,digest);
const trial=await builds("trial"),guard=await builds("guard");

test("the slowest reply in either recording was correct despite the 78 trial display errors",()=>{
  for(const i of [0,1]){
    const pair=timingPair(trial[i],guard[i],true);
    const [a,b]=pair.lanes;
    assert.equal(a.trace.run.mismatches.length,78);
    assert.equal(b.trace.run.mismatches.length,0);
    assert.equal(a.trace.run.rows[255].shown,255);
    assert.equal(b.trace.run.rows[255].shown,256);
    assert.equal(a.trace.times[255].elapsed,[1451,1453][i]);
    assert.equal(a.peak,[9334,9528][i]);
    assert.equal(b.peak,[14963,4954][i]);
    for(const [j,lane] of pair.lanes.entries()){
      const values=lane.trace.times.map(t=>t.elapsed).sort((x,y)=>x-y);
      assert.deepEqual(lane.stats,{p50:values[9999],p95:values[18999],max:values[19999]});
      assert.equal(lane.trace.run.rows[lane.peak].wrong,false);
      assert.ok(10**pair.lo<=values[0]&&10**pair.hi>=values[19999]);
      const x=39+480*lane.peak/19999,y=8+(pair.hi-Math.log10(lane.stats.max))/(pair.hi-pair.lo)*120;
      assert.equal(nearestReply(pair,j,528,141,x,y),lane.peak);
      assert.equal(nearestReply(pair,j,528,141,0,60),0);
      assert.equal(nearestReply(pair,j,528,141,528,60),19999);
      assert.equal(nearestReply(pair,j,48,141,39,60),0);
    }
  }
});

test("export all paired intervals as integer nanoseconds in arrival order with no process identifiers",()=>{
  for(const [x,y,examples] of [[trial[0],guard[0],true],[trial[1],guard[1],true],[...trial,false],[...guard,false]]){
    const csv=timingCSV(timingPair(x,y,examples));
    const rows=csv.trimEnd().split("\n");
    const labels=examples?["trial","corrected"]:["run_1","run_2"];
    assert.equal(rows.shift(),["arrival","sequence","input_age_us","expected",...labels.map(l=>l+"_display"),
      ...labels.flatMap(l=>[l+"_receive_ns",l+"_process_ns",l+"_return_ns"])].join(","));
    const raw=[x,y].map(t=>t.record.log.trimEnd().split("\n").slice(3));
    assert.equal(rows.length,20000);
    for(const [i,row] of rows.entries()){
      const [a,b]=raw.map(r=>r[i].split(" ").map(Number));
      const phases=t=>[t[6]-t[5],t[7]-t[6],t[8]-t[7]];
      assert.equal(row,[i+1,a[1],a[3]-a[2],guard[0].run.rows[i].shown,a[4],b[4],...phases(a),...phases(b)].join(","));
    }
  }
});

test("a different arrival stream, length or age budget cannot be compared by position",()=>{
  const a=trial[0],b=guard[0];
  for(const mismatch of [null,{...b,input:a.input+" "},{...b,run:{...b.run,rows:b.run.rows.slice(1)}},
    {...b,run:{...b.run,budget:99}},all.guard[0]]){
    assert.throws(()=>timingPair(a,mismatch,true),/same input/);
  }
});

test("a single blank reply and a zero interval remain distinct from sequence zero",()=>{
  const one=(shown,elapsed)=>({...trial[0],input:"one",times:[{send:0,receive:0,reply:0,returned:elapsed,elapsed}],
    run:{rows:[{seq:0,age:0,expected:null,shown}],mismatches:[]}});
  const blank=one(null,0),pair=timingPair(blank,one(0,0),true);
  assert.equal(pair.zero,true);
  assert.equal(pair.hi-pair.lo,1);
  assert.equal(nearestReply(pair,0,400,100,20,20),0);
  assert.equal(timingCSV(pair).split("\n")[1],"1,0,0,-,-,0,0,0,0,0,0,0");
  const mixed=timingPair(blank,one(0,1000),true);
  assert.ok(mixed.zero&&Number.isFinite(mixed.lo)&&mixed.hi>mixed.lo);
});
