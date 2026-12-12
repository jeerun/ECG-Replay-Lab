import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {prepareStudio, selectStudio, selectLiveStudio} from "../web/studio-data.js";
import {readLoadLink,loadSampleUrl,loadMapUrl} from "../web/studio-load-link.js";
import {savePairPoint, openPairPoint} from "../web/studio-pair-point.js";

const read = key => JSON.parse(readFileSync(new URL("../evidence/"+key+".json", import.meta.url)));
const profile = read("qnx-timing-profile");
const archives = {heart:read("qnx-loadstep"), brain:read("qnx-cerebral")};
const data = prepareStudio(profile, archives);
const cursor = {timeMs:404, camera:"section", plane:11};
const defaultView = selectStudio(data);
const point = savePairPoint(data, defaultView, cursor);

function reversedKeys(value) {
  if (Array.isArray(value)) return value.map(reversedKeys);
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reversedKeys(v)]));
  return value;
}

function checkRoundTrip(source, opts) {
  const saved = savePairPoint(data, source, opts);
  const bytes = JSON.stringify(saved);
  assert.ok(bytes.length < 4096);
  assert.ok(!bytes.includes('"beats":'));
  assert.ok(!bytes.includes('"samples":'));
  const reopened = openPairPoint(data, reversedKeys(JSON.parse(bytes)));
  assert.deepEqual([reopened.run, reopened.beat, reopened.complianceMilli, reopened.timeMs, reopened.camera, reopened.plane],
    [source.run, source.beat, source.complianceMilli, opts.timeMs, opts.camera, opts.plane]);
  assert.deepEqual(reopened.study.position, saved.position);
  assert.deepEqual(reopened.view.receipts, source.receipts);
  assert.deepEqual(savePairPoint(data, reopened.view, opts), saved);
  const i = saved.sample.index, b = source.beat-1, h = source.study.heart.beats[b].samples[i];
  const lo = source.study.low.beats[b].samples[i], hi = source.study.high.beats[b].samples[i];
  assert.deepEqual([h.time_ms, lo.time_ms, hi.time_ms, saved.sample.time_ms],
    Array(4).fill(opts.timeMs));
  assert.deepEqual([saved.sample.inlet_mmhg, saved.sample.low_mmhg, saved.sample.high_mmhg],
    [h.ao_mmhg, lo.bed_mmhg, hi.bed_mmhg]);
  assert.equal(saved.sample.high_minus_low_mmhg, +(hi.bed_mmhg-lo.bed_mmhg).toFixed(8));
  assert.equal(saved.source_waveform_sha256, source.study.low.source_waveform_sha256);
  return saved;
}

test("load map handoffs retain exact archived source, rule and sample in Studio and portable points",()=>{
  const rule={direction:"below",thresholdMmhg:6.25,holdMs:21};
  for(const load of [75,145]){
    for(const makeUrl of [loadMapUrl,loadSampleUrl]){
      const url=new URL(makeUrl(load,4,128,rule),"http://localhost");
      assert.deepEqual(readLoadLink(url.search),{stepPct:load,beat:4,timeMs:128,rule});
      assert.throws(()=>readLoadLink(url.search+"&ms=128"),/ambiguous/);
      url.searchParams.set("ms",127);assert.throws(()=>readLoadLink(url.search),/exact native sample/);
    }
    const saved=checkRoundTrip(selectStudio(data,"archive-"+load,320,4),{timeMs:128,camera:"brain",plane:0});
    assert.equal(saved.provenance,"recording");assert.equal(saved.step_pct,load);
    assert.equal(saved.sample.high_minus_low_mmhg,load===75?6.07524109:5.24858872);
    const altered=structuredClone(saved);altered.receipts.low.worker_pid++;
    assert.throws(()=>openPairPoint(data,altered),/receipts/);
    altered.run=9;assert.throws(()=>openPairPoint(data,altered),/point/);
  }
  assert.equal(readLoadLink(""),null);
});

test("portable points reproduce profile identity, original publication precision, camera and native endpoints", () => {
  for (const opts of [{run:1, arm:80, beat:1,timeMs:0,camera:"both",plane:-30},
                      {run:9, arm:320,beat:8,...cursor},
                      {run:12,arm:80,beat:13,timeMs:840,camera:"brain",plane:30}]) {
    const saved = checkRoundTrip(selectStudio(data,opts.run,opts.arm,opts.beat), opts);
    assert.equal(saved.provenance, "profile");
    assert.deepEqual(saved.receipts, profile.runs[opts.run-1]);
  }
});

test("a previous independent QNX capture reopens offline with all three original receipts", () => {
  const live = read("qnx-circulation-live"), fresh = selectLiveStudio(data, live, 80, 5);
  const saved = checkRoundTrip(fresh, {timeMs:632, camera:"heart", plane:-11});
  assert.equal(saved.provenance, "capture");
  assert.equal(saved.run, null);
  assert.deepEqual(saved.receipts.heart, live.heart.receipt);
  const altered = structuredClone(saved);
  altered.receipts.low.caller_pid += 1;
  assert.throws(()=>openPairPoint(data,altered), /checksum/);
  altered.receipts.low = profile.runs[0].low;
  assert.throws(()=>openPairPoint(data,altered));

  const overlap = structuredClone(saved);
  overlap.receipts.high.send_ns = saved.receipts.low.send_ns;
  assert.throws(()=>openPairPoint(data,overlap));
});

test("changing profile provenance, any of the three receipts or the recomputed signal fails verification", () => {
  const changes = [
    p=>{p.receipts.heart.caller_pid+=1;}, p=>{p.receipts.low.guest_elf_sha256="0".repeat(64);},
    p=>{p.receipts.high.receive_ns=p.receipts.high.send_ns;}, p=>{p.receipts.heart=profile.runs[0].heart;},
    p=>{p.step_pct=75;}, p=>{p.run=1;}, p=>{p.provenance="capture";},
    p=>{p.run=null;p.provenance="capture";}, p=>{p.source_waveform_sha256="f".repeat(64);},
    ...Object.keys(point.sample).map(key=>p=>{p.sample[key]+=1;}),
    p=>{p.position.beat=5;}, p=>{p.position.time_ms=408;}, p=>{p.sample.extra=0;},
    p=>{p.plane_mm=12;}, p=>{p.position.compliance_milli=80;}, p=>{p.crc32="";},
  ];
  for (const change of changes) {
    const altered=structuredClone(point); change(altered);
    assert.throws(()=>openPairPoint(data,altered));
  }
});

test("import and export require a native sample, supported view, and finite integer plane", () => {
  for (const opts of [{timeMs:402},{timeMs:-4},{timeMs:844},{timeMs:"404"},{timeMs:NaN},
                      {camera:"arbitrary"},{plane:30.5},{plane:-31},{plane:31},{plane:"11"}]) {
    assert.throws(()=>savePairPoint(data,defaultView,{...cursor,...opts}));
    const bad=structuredClone(point);
    if ("timeMs" in opts)bad.position.time_ms=opts.timeMs;
    if ("camera" in opts)bad.camera=opts.camera;
    if ("plane" in opts)bad.plane_mm=opts.plane;
    assert.throws(()=>openPairPoint(data,bad));
  }
  for (const bad of [null,1,"{}",[],{...point,extra:"x"},{...point,run:undefined},
        {...point,schema:"ecg-studio-pair-point/v0"},{...point,position:{...point.position,beat:1.5}}])
    assert.throws(()=>openPairPoint(data,bad));
  const changedStudy=structuredClone(defaultView);
  changedStudy.study.low.beats[7].samples[101].bed_mmhg+=1;
  assert.throws(()=>savePairPoint(data,changedStudy,cursor));
});


test("negative zero reopens at the canonical origin; nested extras and timing overflow are rejected", () => {
  const origin = savePairPoint(data, defaultView, {timeMs:0,camera:"section",plane:0});
  const zero = structuredClone(origin);
  zero.position.time_ms = -0;
  zero.plane_mm = -0;
  zero.sample.index = -0;
  const restored = openPairPoint(data,zero);
  assert.equal(restored.timeMs, 0);
  assert.equal(restored.study.position.time_ms, 0);
  assert.equal(restored.plane, 0);
  for (const obj of ["position","sample","receipts","heart","low","high"]) {
    const altered = structuredClone(point);
    (Object.hasOwn(altered,obj) ? altered[obj] : altered.receipts[obj]).extra = true;
    assert.throws(()=>openPairPoint(data,altered));
  }
  const fresh = selectLiveStudio(data, read("qnx-circulation-live"));
  const overflow = savePairPoint(data, fresh, cursor);
  for (const receipt of Object.values(overflow.receipts)) {
    for (const field of ["send_ns","receive_ns","done_ns","reply_ns"]) {
      receipt[field] = ((1n << 64n) + BigInt(receipt[field])).toString();
    }
  }
  assert.throws(()=>openPairPoint(data,overflow), /64-bit/);
  for (const badClock of ["0"+fresh.receipts.high.send_ns, 1, "1.0", "-123"]) {
    const bad = savePairPoint(data, fresh, cursor);
    bad.receipts.high.send_ns = badClock;
    assert.throws(()=>openPairPoint(data,bad));
  }
});

