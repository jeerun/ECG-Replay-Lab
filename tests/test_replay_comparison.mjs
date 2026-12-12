import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {inspectBand} from "../web/paired-gate-inspector.js";
import {compareReplays, comparisonCsv} from "../web/replay-comparison.js";

const read = name => JSON.parse(readFileSync(new URL("../evidence/qnx-"+name+".json",import.meta.url)));
const equal = read("tolerance-change");
const options = {target:295, marginSamples:20, sampleMs:20, budgetTicks:3_000_000};
const meta = {side:"left",preset:"obstructed",previousStartMs:20,previousEndMs:100,nextStartMs:0,nextEndMs:80};

function signedGaps(proof) {
  function retained(preset) {
    const source = proof.cases.find(c => c.preset === preset).stdout;
    return source.trimEnd().split("\n").slice(6).map((line,i) => {
      const cols = line.split(" ");
      assert.equal(cols[0], String(i*20));
      assert.match(cols[4], /^\d+\.\d{8}$/);
      return Number(cols[4].replace(".",""));
    });
  }
  const ref = retained("symmetric");
  return retained("obstructed").map((g,i) => g-ref[i]);
}
const equalPrevious = signedGaps(equal.previous), equalNext = signedGaps(equal.next);
const native = compareReplays(equalPrevious,equalNext,options);

test("The two 80 ms QNX omissions exchange the lead between 5.82 and 5.84 s within the saved band", () => {
  assert.deepEqual(native.runs, [
    {start:0,end:1,leader:"tie"}, {start:2,end:291,leader:"next"}, {start:292,end:1000,leader:"previous"}
  ]);
  assert.deepEqual(native.switches, [{before:291,after:292,from:"next",to:"previous"}]);
  assert.deepEqual(native.counts, {previous:709,next:290,tie:2});
  assert.deepEqual(native.bandCounts, {previous:24,next:17,tie:0});
  assert.equal(native.bandStart,275); assert.equal(native.bandEnd,315);
  assert.equal(native.gainIndex,275); assert.equal(native.lossIndex,308);
  assert.equal(native.advantageTicks[275],1_713_327); assert.equal(native.advantageTicks[308],-1_523_804);
  assert.equal(native.advantageTicks[native.target],-353_832);
  assert.equal(native.previousTicks[308],5096); assert.equal(native.nextTicks[308],1_528_900);
});

test("The wider 140 ms omission helps at every saved 2.58 s band sample, with a later reversal", () => {
  const a=signedGaps(read("origin-window")), b=signedGaps(read("robust-window").proof);
  const result=compareReplays(a,b,{...options,target:129,marginSamples:5,budgetTicks:10_000_000});
  assert.deepEqual(result.switches,[{before:177,after:178,from:"next",to:"previous"}]);
  assert.deepEqual(result.bandCounts,{previous:0,next:11,tie:0});
  assert.equal(result.gainIndex,134); assert.equal(result.lossIndex,null);
});

test("Strict reversals bridge intervening equal samples and never split a same-leader tie plateau", () => {
  const a=[0,1,-1,2,-4,0,7,1,3], b=[0,-2,1,3,2,0,-7,4,-3];
  const c=compareReplays(a,b,{...options,target:4,marginSamples:4});
  assert.deepEqual(c.switches,[{before:3,after:4,from:"previous",to:"next"},{before:4,after:7,from:"next",to:"previous"}]);
  assert.deepEqual(c.runs.map(r=>[r.start,r.end,r.leader]), [
    [0,0,"tie"],[1,1,"previous"],[2,2,"tie"],[3,3,"previous"],[4,4,"next"],[5,6,"tie"],[7,7,"previous"],[8,8,"tie"]
  ]);
  assert.equal(c.gainIndex,4); assert.equal(c.lossIndex,7);
  const reversed=compareReplays(a.map(v=>-v),b.map(v=>-v),{...options,target:4,marginSamples:4});
  assert.deepEqual(reversed.switches,c.switches); assert.deepEqual(reversed.advantageTicks,c.advantageTicks);
  const tied=compareReplays([-3],[3],{...options,target:0,marginSamples:0});
  assert.deepEqual(tied.bandCounts,{previous:0,next:0,tie:1}); assert.deepEqual(tied.switches,[]);
  assert.equal(tied.gainIndex,null); assert.equal(tied.lossIndex,null);
  const repeated=compareReplays([2,2,0,0,0],[1,1,2,2,0],{...options,target:2,marginSamples:2});
  assert.equal(repeated.gainIndex,0); assert.equal(repeated.lossIndex,2);
});

test("CSV preserves signed integer precision, native threshold equality, inclusive band endpoints and reversal marks", () => {
  const csv=comparisonCsv(native,meta);
  assert.equal(createHash("sha256").update(csv).digest("hex"),
    "99ac311de75ab7ce029c9ffbb3041c01a8feca2a2ea08e632d19ce79637ee45c");
  const lines=csv.split("\n");
  assert.equal(lines.length,1003); assert.equal(lines.at(-1),""); assert.equal(lines[0].charCodeAt(0),114);
  assert.equal(lines[0],"readout_ms,target_ms,margin_ms,side,selected_preset,previous_start_ms,previous_end_ms,next_start_ms,next_end_ms,budget_u,previous_gap_u,next_gap_u,advantage_u,leader,previous_pass,next_pass,in_required_band,reversal");
  assert.equal(lines[276],"5500,5900,400,left,obstructed,20,100,0,80,0.03000000,-0.01813970,-0.00100643,0.01713327,next,1,1,1,0");
  assert.equal(lines[309],"6160,5900,400,left,obstructed,20,100,0,80,0.03000000,0.00005096,0.01528900,-0.01523804,previous,1,1,1,0");
  const rows=lines.slice(1,-1).map(r=>r.split(","));
  assert.deepEqual(rows.filter(row=>row.at(-1)==="1").map(row=>row[0]),["5840"]);
  assert.equal(rows.filter(row=>row.at(-2)==="1").length,41);
  const m=Number.MAX_SAFE_INTEGER;
  const sourceA=new Float64Array([-m]), sourceB=[m-1];
  const result=compareReplays(sourceA,sourceB,{...options,target:0,marginSamples:0,budgetTicks:m-1});
  sourceA[0]=0;sourceB[0]=0;
  assert.equal(comparisonCsv(result,meta).split("\n")[1],
    "0,0,0,left,obstructed,20,100,0,80,90071992.54740990,-90071992.54740991,90071992.54740990,0.00000001,next,0,1,1,0");
});

test("Invalid grid values, nonintegral ticks, incomplete bands and ambiguous export metadata fail", () => {
  for (const [a,b,overrides] of [
    [[],[],{}],[[0],[1,2],{}],[[0],[NaN],{}],[[1.1],[0],{}],[["1"],[0],{}],
    [[0],[0],{target:1}],[[0],[0],{target:-1}],[[0],[0],{marginSamples:1}],[[0],[0],{marginSamples:-1}],
    [[0],[0],{budgetTicks:-1}],[[0],[0],{sampleMs:0}],[[0,0,0],[0,0,0],{sampleMs:Number.MAX_SAFE_INTEGER}]
  ]) assert.throws(()=>compareReplays(a,b,{...options,target:0,marginSamples:0,...overrides}),RangeError);
  for (const overrides of [{side:"all"},{preset:"other"},{nextEndMs:-1},{previousEndMs:10},{nextStartMs:100}]) {
    assert.throws(()=>comparisonCsv(native,{...meta,...overrides}),RangeError);
  }
});

test("CI counts both assertions, includes equality and ranks the largest excess inside the band", () => {
  const c=compareReplays([0,-3,4,1,4,-2,0],[99,3,-5,3,4,2,99],
    {target:3,marginSamples:2,sampleMs:20,budgetTicks:3});
  const report=inspectBand(c);
  assert.deepEqual(report.samples,[
    {budgetPass:true,noWorsePass:true}, {budgetPass:false,noWorsePass:false},
    {budgetPass:true,noWorsePass:false}, {budgetPass:false,noWorsePass:true},
    {budgetPass:true,noWorsePass:true}
  ]);
  assert.deepEqual([report.first,report.worst,report.budgetFailures,report.worseFailures],[2,2,2,2]);
  const single=inspectBand(compareReplays([-3],[3],{target:0,marginSamples:0,sampleMs:20,budgetTicks:3}));
  assert.equal(single.first,null);assert.equal(single.worst,null);
});

test("Required-band CI resolves the recorded first failure to 5.84 seconds and the worst to 6.16", () => {
  const report=inspectBand(native);
  assert.equal(report.samples.length,41);
  assert.equal(report.budgetFailures,0);assert.equal(report.worseFailures,24);
  assert.equal(report.first*native.sampleMs,5840);assert.equal(report.worst*native.sampleMs,6160);
});
