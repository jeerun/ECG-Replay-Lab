import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {gunzipSync} from "node:zlib";
import {recordedStudy} from "../web/circulation-data.js";
import {compareStudioPair} from "../web/studio-pair-data.js";
import {DEFAULT_BREAKPOINT_RULE, scanBreakpoints, validateBreakpointRule} from "../web/studio-breakpoint-data.js";

const read = name => readFileSync(new URL("../evidence/"+name, import.meta.url));
const archives = {heart:JSON.parse(read("qnx-loadstep.json")),brain:JSON.parse(read("qnx-cerebral.json"))};
const transcript = JSON.parse(gunzipSync(read("qnx-cerebral-transcripts.json.gz")));
const rule = (direction="absolute", thresholdMmhg=6, holdMs=20) => ({direction,thresholdMmhg,holdMs});

function rawPressure(step,compliance) {
  const run = transcript.runs.find(row => row.step_pct===step && row.compliance_milli===compliance);
  const beats=[];
  for(const line of run.qnx.split("\n")){
    const [time,inlet,bed] = line.trim().split(" ");
    if(time==="B") beats.push([]);
    if(/^\d+$/.test(time)) beats.at(-1).push({time:Number(time),inlet,bed:BigInt(bed.replace(".",""))});
  }
  return beats;
}

const abs=value => value < 0n ? -value : value;
function rawHits(step, direction) {
  const low=rawPressure(step,80),high=rawPressure(step,320), result=[];
  for(const [i,rows] of low.entries()){
    const diffs=rows.map((a,j)=>{
      const b=high[i][j];assert.equal(a.time,b.time);assert.equal(a.inlet,b.inlet);
      return b.bed-a.bed;
    });
    const mask=diffs.map(v=> (direction==="absolute"?abs(v):direction==="above"?v:-v)>=600000000n?"1":"0").join("");
    for(const group of mask.matchAll(/1+/g)){
      const start=group.index,end=start+group[0].length-1;
      const trigger=rows.findIndex((r,j)=>j>=start && r.time>=rows[start].time+20);
      if(trigger===-1 || trigger>end) continue;
      const interval=diffs.slice(start,end+1);
      const peakValue=interval.reduce((best,value)=>abs(value)>abs(best)?value:best);
      result.push({beat:i+1,startMs:rows[start].time,triggerMs:rows[trigger].time,endMs:rows[end].time,
        peakMs:rows[start+interval.indexOf(peakValue)].time,peakDeltaMmhg:Number(peakValue)/1e8,
        triggerDeltaMmhg:Number(diffs[trigger])/1e8});
    }
  }
  return result;
}

for(const step of [75,145]) test("all three breakpoint directions reproduce original QNX text at "+step+"% afterload",()=>{
  const pair=compareStudioPair(recordedStudy(archives,step));
  for(const [i,direction] of ["absolute","above","below"].entries()){
    const result=scanBreakpoints(pair,rule(direction));
    assert.deepEqual(result.hits,rawHits(step,direction));
    assert.equal(result.hits.length,(step===145?[20,9,11]:[25,12,13])[i]);
  }
  if(step===145) assert.deepEqual(scanBreakpoints(pair,DEFAULT_BREAKPOINT_RULE).hits.filter(h=>h.beat===8),[
    {beat:8,startMs:460,triggerMs:480,endMs:492,peakMs:476,peakDeltaMmhg:-6.16142015,triggerDeltaMmhg:-6.14715104}
  ]);
});

function flat(){
  const pair=compareStudioPair(recordedStudy(archives,145));
  for(const entry of pair.beats)for(const row of entry.samples)row.deltaMmhg=0;
  return pair;
}
const summary = hits => hits.map(h=>[h.beat,h.startMs,h.triggerMs,h.endMs,h.peakMs]);
test("inclusive thresholds, elapsed hold and earliest peak on a tie use the native grid",()=>{
  const pair=flat();
  const samples=pair.beats[0].samples;
  const values=[5.99999999,6,7,-7,6,5.99999999,-6,0];
  for (const [i,v] of values.entries()) samples[i].deltaMmhg=v;
  assert.deepEqual(summary(scanBreakpoints(pair,rule("absolute",6,0)).hits),[[1,4,4,16,8],[1,24,24,24,24]]);
  assert.deepEqual(summary(scanBreakpoints(pair,rule("absolute",6,1)).hits),[[1,4,8,16,8]]);
  assert.deepEqual(summary(scanBreakpoints(pair,rule("absolute",6,9)).hits),[[1,4,16,16,8]]);
  assert.deepEqual(scanBreakpoints(pair,rule("absolute",6,13)).hits,[]);
  assert.deepEqual(summary(scanBreakpoints(pair,rule("below",6,0)).hits),[[1,12,12,12,12],[1,24,24,24,24]]);
  assert.deepEqual(summary(scanBreakpoints(pair,rule("above",6,0)).hits),[[1,4,4,8,8],[1,16,16,16,16]]);
  assert.deepEqual(scanBreakpoints(pair,rule("absolute",300,0)).hits,[]);
});

test("holds restart at a beat boundary and may confirm at either native endpoint",()=>{
  const pair=flat();
  for(const entry of pair.beats.slice(0,2)){
    for(const row of entry.samples) if(entry.beat===1?row.timeMs>=832:row.timeMs<=8) row.deltaMmhg=6;
  }
  assert.deepEqual(scanBreakpoints(pair,rule("absolute",6,12)).hits,[]);
  assert.deepEqual(summary(scanBreakpoints(pair,rule("absolute",6,8)).hits),[[1,832,840,840,832],[2,0,8,8,0]]);
  for(const row of pair.beats[12].samples)row.deltaMmhg=-6;
  assert.deepEqual(summary(scanBreakpoints(pair,rule("below",6,840)).hits),[[13,0,840,840,0]]);
  assert.equal(scanBreakpoints(pair,rule("below",6,0)).hits[0].triggerMs,0);
});

test("malformed rules and gaps in the native clock fail before results are returned",()=>{
  for(const bad of [null,{},rule("other"),rule("above","6"),rule("below",Infinity),rule("above",0),
    rule("above",-1),rule("above",301),rule("above",6,-1),rule("above",6,841),rule("above",6,2.5),
    {...rule(),unexpected:true}])assert.throws(()=>validateBreakpointRule(bad));
  assert.deepEqual(validateBreakpointRule(rule("below",0.00000001,-0)),rule("below",0.00000001,0));
  for(const edit of [
    p=>p.beats.pop(),p=>p.receipts.high.cerebral_step_ms=5,p=>p.beats[0].samples.pop(),
    p=>p.beats[1].beat=1,p=>p.beats[1].samples[6].timeMs=4,p=>p.beats[12].samples[210].deltaMmhg=NaN
  ]){
    // Receipts are shared with the archive, so keep each corrupt fixture isolated.
    const pair=structuredClone(flat());edit(pair);
    assert.throws(()=>scanBreakpoints(pair,DEFAULT_BREAKPOINT_RULE));
  }
});

