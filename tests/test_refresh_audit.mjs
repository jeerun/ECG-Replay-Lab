import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createRefreshAudit,inspectRefresh,refreshCsv,verifyRefreshTarget} from "../web/refresh-data.js";

const read = name => JSON.parse(readFileSync(new URL("../evidence/"+name+".json",import.meta.url)));
const cardiac = read("qnx-loadstep"), evidence = read("refresh-target");
const [low,high] = [75,145].map(load => cardiac.cases.find(c => c.step_pct === load));
const audit = createRefreshAudit(low,high);

test("refreshing the same beat at different phases changes whether the sampled valve split is shown", () => {
  const missed = inspectRefresh(audit,4,16,0,484);
  assert.deepEqual([missed.frameMs,missed.nextFrameMs,missed.ageMs,missed.status],[480,496,4,"missed"]);
  assert.deepEqual(missed.gapTimes,[484]);assert.deepEqual(missed.visibleTimes,[]);
  assert.deepEqual(missed.actual,{timeMs:484,open75:true,open145:false,pressure75:108.19818,pressure145:119.393608});
  assert.deepEqual(missed.held,{timeMs:480,open75:true,open145:true,pressure75:109.390888,pressure145:119.994946});
  const recovered = inspectRefresh(audit,4,16,4,484);
  assert.equal(recovered.status,"observed");assert.deepEqual(recovered.actual,recovered.held);assert.deepEqual(recovered.visibleTimes,[484]);
  const later = inspectRefresh(audit,4,16,4,488);
  assert.equal(later.frameMs,484);assert.equal(later.held.open75,true);assert.equal(later.actual.open75,false);
  assert.deepEqual(audit.beats.filter(b => b.gapTimes.length).map(b => b.beat),[4,5,6,7,8]);
});

test("policies reset at beat boundaries; the endpoint and both exact frame/window edges remain inspectable", () => {
  assert.equal(inspectRefresh(audit,3,16,0,840).status,"no-gap");
  const first = inspectRefresh(audit,4,16,4,0);
  assert.equal(first.held,null);assert.equal(first.frameMs,null);assert.equal(first.nextFrameMs,4);
  const last = inspectRefresh(audit,4,16,8,840);
  assert.equal(last.frameMs,840);assert.equal(last.nextFrameMs,null);
  // Two exact endpoints qualify by sample flags. A disagreement prior to the close window must be ignored.
  const a = structuredClone(low), b = structuredClone(high);
  const changeClose = (arm,ms) => {arm.beats[3].events.find(e => e.kind === "aortic_close").time_ms=ms;};
  changeClose(a,476);changeClose(b,484);
  for (const t of [468,476,480,484]) {
    a.beats[3].samples[t/4].aortic_open=true;b.beats[3].samples[t/4].aortic_open=false;
  }
  const row = createRefreshAudit(a,b).beats[3];
  assert.deepEqual(row.gapTimes,[476,480,484]);assert.equal(row.periods.find(p=>p.periodMs===16).mask,11);
});

test("an independent frame loop checks every CSV row including inconclusive no-gap beats", () => {
  const csv = refreshCsv(audit).trimEnd().split("\n");
  assert.equal(csv.length,508);
  assert.equal(csv[0],"beat,close_75_ms,close_145_ms,period_ms,phase_ms,status,native_gap_samples,observed_gap_samples,native_gap_times_ms,observed_gap_times_ms");
  let observed=0,missed=0,none=0;
  for (const line of csv.slice(1)) {
    const [beat,closeLow,closeHigh,ms,offset,status,nativeN,seenN,nativeList,seenList]=line.split(",");
    const a=low.beats[Number(beat)-1],b=high.beats[Number(beat)-1];
    const t0=a.events.find(e=>e.kind==="aortic_close").time_ms,t1=b.events.find(e=>e.kind==="aortic_close").time_ms;
    const differs = t => t>=Math.min(t0,t1) && t<=Math.max(t0,t1) &&
      a.samples[t/4].aortic_open!==b.samples[t/4].aortic_open;
    const native=a.samples.filter(s=>differs(s.time_ms)).map(s=>s.time_ms), frames=[];
    for (let t=Number(offset);t<=840;t+=Number(ms)) if(differs(t)) frames.push(t);
    assert.deepEqual([Number(closeLow),Number(closeHigh),Number(nativeN),Number(seenN)],[t0,t1,native.length,frames.length]);
    assert.equal(nativeList,native.join(" "));assert.equal(seenList,frames.join(" "));
    assert.equal(status,!native.length?"no-gap":frames.length?"observed":"missed");
    if (status==="observed") observed++;else if (status==="missed") missed++;else none++;
  }
  assert.deepEqual([observed,missed,none],[40,155,312]);
});

test("source binding checks original solver bytes, both new transactions and the complete guest enumeration", async () => {
  const result = await verifyRefreshTarget(audit,evidence);
  assert.equal(result.policies,507);
  assert.equal(result.stdoutSha256,evidence.stdout_sha256);
  assert.deepEqual(result.runs.map(r => r.load),[75,145]);
  const edited=(mutate)=>{const e=structuredClone(evidence);mutate(e);return verifyRefreshTarget(audit,e);};
  for (const mutate of [
    e=>{e.beats[3].phases[3].mask=4;},e=>{e.beats[3].closingSamplesMs[0]=480;},
    e=>{e.auditor_sha256="f".repeat(64);},e=>{e.runs.reverse();},
    e=>{e.runs[1].stdout_sha256="e".repeat(64);},e=>{e.periods_ms.pop();},e=>{e.stdout+="\n";},
    e=>{e.runs[0].header=e.runs[0].header.replace(/^LOADSTEP1 qnx \d+/, "LOADSTEP1 qnx 0");}
  ]) await assert.rejects(()=>edited(mutate));
  const drift=structuredClone(high);
  drift.beats[0].samples[12].ao_mmhg+=.1;
  await assert.rejects(()=>verifyRefreshTarget(createRefreshAudit(low,drift),evidence),/solver bytes/);
});

test("source order, clocks, ambiguous aortic events and unsupported policies are rejected", () => {
  assert.throws(()=>createRefreshAudit(high,low));
  for (const change of [b=>{b.samples.pop();},b=>{b.events.push(b.events[2]);},b=>{b.events[2].time_ms=null;},
    b=>{b.samples[3].time_ms++;},b=>{b.samples[0].aortic_open=1;}]) {
    const arm=structuredClone(low);change(arm.beats[0]);assert.throws(()=>createRefreshAudit(arm,high));
  }
  for(const args of [[0,16,0,484],[1,10,0,484],[1,4,4,484],[4,16,2,484],[4,16,-4,0],[4,16,0,485]]) {
    assert.throws(()=>inspectRefresh(audit,...args));
  }
});

test("the CI gate separates missed, observed and unassessable beats and matches the browser CSV", () => {
  const cli=fileURLToPath(new URL("../tools/refresh_audit.mjs",import.meta.url));
  const run=args=>spawnSync(process.execPath,[cli,...args],{encoding:"utf8"});
  const missed=run(["--require-visible"]);
  assert.equal(missed.status,1,missed.stderr);assert.equal(JSON.parse(missed.stdout).status,"missed");
  assert.equal(run(["--require-visible","--phase","4"]).status,0);
  const noGap=run(["--beat","1","--require-visible"]);assert.equal(noGap.status,2);assert.equal(JSON.parse(noGap.stdout).status,"no-gap");
  assert.equal(run(["--beat","1"]).status,0);assert.equal(run(["--phase","16"]).status,2);
  const csv=run(["--csv"]);assert.equal(csv.status,0,csv.stderr);assert.equal(csv.stdout,refreshCsv(audit));
  assert.equal(run(["--csv","--beat","4"]).status,2);
  const tmp=mkdtempSync(join(tmpdir(),"refresh-case-"));
  try{
    const altered=structuredClone(evidence);altered.beats[3].close75Ms+=.25;
    const path=join(tmp,"altered.json");writeFileSync(path,JSON.stringify(altered));
    const invalid=run(["--target",path,"--require-visible"]);
    assert.equal(invalid.status,2);assert.equal(invalid.stdout,"");assert.match(invalid.stderr,/closing sample/);
  }finally{rmSync(tmp,{recursive:true,force:true});}
});
