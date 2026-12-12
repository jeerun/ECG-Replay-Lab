import test from "node:test";
import assert from "node:assert/strict";
import {raceExposure} from "../web/race-exposure.js";
const source={samples:[
  {open75:true,open145:true}, {open75:true,open145:false}, {open75:false,open145:false}
]};
const job=(finishNs,sourceMs)=>({finishNs,sourceMs});

test("counts only intervals with two held frames and merges adjacent divergent samples",()=>{
  const a=[job(2,0),job(9,4),job(18,8)], b=[job(6,8),job(12,8),job(21,0)];
  const exposure=raceExposure(a,b,source,4,20);
  assert.deepEqual(exposure[75],{durationNs:12,intervals:[{startNs:6,endNs:18}]});
  assert.deepEqual(exposure[145],{durationNs:3,intervals:[{startNs:6,endNs:9}]});
});
test("preserves a single nanosecond, merges simultaneous completions, excludes the endpoint",()=>{
  const a=[job(0,0),job(10,8),job(12,0)], b=[job(0,0),job(11,8)];
  const result=raceExposure(a,b,source,4,12);
  assert.deepEqual(result[145].intervals,[{startNs:10,endNs:11}]);
  assert.equal(result[75].durationNs,1);
  assert.deepEqual(raceExposure(a,a,source,4,12)[75],{durationNs:0,intervals:[]});
  assert.deepEqual(raceExposure(a,[],source,4,12)[145].intervals,[]);
});
