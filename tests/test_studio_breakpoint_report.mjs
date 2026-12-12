import test from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {prepareStudio, selectLiveStudio, selectStudio} from "../web/studio-data.js";
import {evidenceChecksum} from "../web/studio-pair-point.js";
import {makeBreakpointReport, openBreakpointReport} from "../web/studio-breakpoint-report.js";

const read = name => JSON.parse(readFileSync(new URL("../evidence/" + name + ".json", import.meta.url)));
const data = prepareStudio(read("qnx-timing-profile"), {heart:read("qnx-loadstep"), brain:read("qnx-cerebral")});
const view = selectStudio(data);
const cursor = {timeMs:480, camera:"section", plane:11};
const rule = {direction:"absolute", thresholdMmhg:6, holdMs:20};
const report = makeBreakpointReport(data, view, cursor, rule);
const noHits = makeBreakpointReport(data, view, cursor, {...rule, thresholdMmhg:300});
const cli = fileURLToPath(new URL("../tools/studio_breakpoint.mjs", import.meta.url));

function reseal(value) {
  const {crc32, ...body} = value;
  return {...body, crc32:evidenceChecksum(body)};
}
function reverseKeys(value) {
  if (Array.isArray(value)) return value.map(reverseKeys);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).reverse().map(([k,v]) => [k,reverseKeys(v)]));
}

test("portable report reopens every window, both native receipts and the original cursor", () => {
  const expected = {beat:8, startMs:460, triggerMs:480, endMs:492, peakMs:476,
    peakDeltaMmhg:-6.16142015, triggerDeltaMmhg:-6.14715104};
  assert.equal(report.hits.length, 20);
  assert.deepEqual(report.hits.find(h => h.beat===8 && h.triggerMs===480), expected);
  const {point, result} = openBreakpointReport(data,reverseKeys(JSON.parse(JSON.stringify(report))));
  assert.deepEqual(result.hits,report.hits);
  assert.deepEqual(result.rule,rule);
  assert.deepEqual([point.run,point.beat,point.timeMs,point.plane,point.camera],[9,8,480,11,"section"]);
  assert.deepEqual(point.view.receipts,view.receipts);
  assert.deepEqual(makeBreakpointReport(data,point.view,cursor,result.rule),report);
  assert.deepEqual(openBreakpointReport(data,noHits).result.hits,[]);
});

test("independent QNX capture restores its own three timing receipts and matched trigger windows", () => {
  const captured = selectLiveStudio(data, read("qnx-circulation-live"),80,3);
  const saved = makeBreakpointReport(data,captured,{...cursor,timeMs:840},rule);
  const reopened = openBreakpointReport(data, saved);
  assert.equal(reopened.point.run,null);
  assert.equal(saved.point.provenance,"capture");
  assert.equal(reopened.point.timeMs,840);
  assert.deepEqual(reopened.point.view.receipts,captured.receipts);
  assert.deepEqual(reopened.result.hits,report.hits);
  const changed=structuredClone(saved);
  changed.point.receipts.low.worker_pid+=1;
  assert.throws(()=>openBreakpointReport(data,reseal(changed)), /checksum/);
});

test("whole-list replay rejects omitted, additional, reordered and edited windows even with fresh outer CRC", () => {
  const changes=[
    copy=>copy.hits.shift(), copy=>copy.hits.push(copy.hits[0]), copy=>copy.hits.reverse(),
    copy=>{copy.hits[0]=copy.hits[1];}, copy=>{copy.hits[3].extra=9;},
    ...Object.keys(report.hits[0]).map(key => copy=>{copy.hits.at(-1)[key]+=1;})
  ];
  for (const change of changes) {
    const altered = structuredClone(report);
    change(altered);
    assert.throws(()=>openBreakpointReport(data,reseal(altered)),/trigger count|Trigger \d+/);
  }
  const other=structuredClone(report);
  other.rule.direction="below";
  assert.throws(()=>openBreakpointReport(data,reseal(other)),/trigger count/);
});

test("file verification covers empty scans, position, source and malformed rules", () => {
  // Rules can legitimately have identical event lists. A stale file checksum detects the edit.
  assert.throws(()=>openBreakpointReport(data,{...noHits, rule:{...noHits.rule,thresholdMmhg:299}}),/checksum/);
  for (const point of [{...report.point,run:2},{...report.point,source_waveform_sha256:"a".repeat(64)},
    {...report.point, sample:{...report.point.sample,index:17}}]) {
    assert.throws(()=>openBreakpointReport(data,reseal({...report,point})));
  }
  for (const value of [[],null,{...report,schema:"wrong"},{...report,extra:{}},{...report,hits:null},
    {...report,crc32:"00"},{...report,point:null},{...report,rule:{direction:"absolute"}},
    {...report,rule:{...rule,extra:1}},{...report,rule:{...rule,holdMs:-4}}]) {
    assert.throws(()=>openBreakpointReport(data,value));
  }
});

test("offline CLI returns verified, hit gate, and invalid input exit codes", () => {
  const dir=mkdtempSync(join(tmpdir(),"ecg-trigger-report-"));
  const file=join(dir,"report.json");
  const run=(value,...flags)=>{
    writeFileSync(file,JSON.stringify(value));
    return spawnSync(process.execPath,[cli,file,...flags],{encoding:"utf8"});
  };
  try {
    const verified=run(report);
    assert.equal(verified.status,0,verified.stderr);
    assert.match(verified.stdout,/Profile run 9 · 20 trigger windows/);
    assert.match(verified.stdout,/8\t460\t480\t492\t476\t-6\.14715104\t-6\.16142015/);
    const gated=run(report,"--fail-on-hit");
    assert.equal(gated.status,1);assert.match(gated.stdout,/Hit gate failed/);
    const clean=run(noHits,"--fail-on-hit");
    assert.equal(clean.status,0);assert.match(clean.stdout,/0 trigger windows/);
    const rejected=run({...report,hits:[]},"--fail-on-hit");
    assert.equal(rejected.status,2);assert.equal(rejected.stdout,"");
    assert.match(rejected.stderr,/trigger count/);
    assert.equal(run(report,"--invalid").status,2);
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
});
