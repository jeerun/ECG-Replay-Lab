import {test} from "node:test";
import assert from "node:assert/strict";
import {assessSweepBudget} from "../web/rule-sweep-budget.js";
const thresholds=[3,4,5,6],holds=[8,12,20,40];
const cells=thresholds.flatMap((thresholdMmhg,r)=>holds.map((holdMs,c)=>({thresholdMmhg,holdMs,unequal:r*4+c})));
const grid={thresholds,holds,cells,sampleCount:2743};
test("inclusive budget over neighboring sampled settings, including irregular hold spacing",()=>{
  const r=assessSweepBudget(grid,4,20,10);
  assert.deepEqual([r.tested,r.failed,r.worstUnequal,r.thresholdMin,r.thresholdMax,r.holdMin,r.holdMax],[9,1,11,3,5,12,40]);
  assert.equal(r.worst,cells[11]);assert.equal(r.pass,false);
  assert.equal(assessSweepBudget(grid,4,20,11).pass,true);
});
test("boundary settings use existing cells only and limits must be valid native sample counts",()=>{
  const r=assessSweepBudget(grid,6,40,15);assert.equal(r.tested,4);assert.equal(r.worst,cells[15]);
  assert.equal(assessSweepBudget(grid,3,12,2743).tested,6);
  for(const n of [-1,2744,0.5,NaN])assert.throws(()=>assessSweepBudget(grid,4,20,n),/budget/);
  assert.throws(()=>assessSweepBudget(grid,4,17,80),/grid/);
});
