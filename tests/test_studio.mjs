import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {loadStudio, prepareStudio, selectStudio, selectLiveStudio, sampleStudio, tourFrame,
  TOUR_CHAPTERS, TOUR_DURATION_MS} from "../web/studio-data.js";
import {recordedStudy} from "../web/circulation-data.js";
import {restoreProfileRun} from "../web/qnx-profile-data.js";

const read = key => JSON.parse(readFileSync(new URL("../evidence/"+key+".json", import.meta.url)));
const profile = read("qnx-timing-profile");
const archives = {heart:read("qnx-loadstep"), brain:read("qnx-cerebral")};
const data = prepareStudio(profile, archives), view = selectStudio(data);

test("Studio opens three local verified resources and selects the genuine slowest measurement", async () => {
  const resources = new Map([["/api/timing/profile",profile],["/api/loadstep/archive",archives.heart],
    ["/api/brain/archive",archives.brain]]);
  const requested = [];
  const loaded = await loadStudio(async (path, options) => {
    requested.push(path);
    assert.equal(options.cache, "no-store");
    assert.ok(resources.has(path));
    return {ok:true, json:async()=>resources.get(path)};
  });
  assert.deepEqual(requested, [...resources.keys()]);
  assert.equal(loaded.defaultRun, data.analysis.max.run);
  assert.deepEqual([view.run,view.arm,view.beat,view.complianceMilli], [9,"high",8,320]);
  assert.ok(view.isSlowestRun && view.isSlowestCall);
  assert.equal(view.receipts.high.roundtrip_ns, 9880158);
  await assert.rejects(loadStudio(async()=>({ok:false,status:503})), /503/);
  const bad = structuredClone(profile);
  bad.runs[2].heart.waveform_sha256 = "0".repeat(64);
  assert.throws(()=>prepareStudio(bad,archives));
});

test("all twelve runs and both arms select their own proofs and the unchanged time-matched native samples", () => {
  const ref = recordedStudy(archives,profile.step_pct);
  for (const [i, run] of profile.runs.entries()) for (const arm of ["low","high"]) {
    const s = selectStudio(data,i+1,arm==="low"?80:320);
    assert.deepEqual(s.receipts, run);
    assert.equal(s.runCount,12);
    assert.equal(s.isSlowestRun,i+1===data.defaultRun);
    assert.equal(s.isSlowestCall,i+1===data.defaultRun && arm==="high");
    assert.strictEqual(s.heartBeat,ref.heart.beats[7]);
    assert.strictEqual(s.brainBeat,ref[arm].beats[7]);
    for (const t of [0,257,404,636,840]) {
      const row = sampleStudio(s,t);
      assert.strictEqual(row.heart,s.heartBeat.samples[row.index]);
      assert.strictEqual(row.brain,s.brainBeat.samples[row.index]);
      assert.equal(row.timeMs,row.brain.time_ms);
      assert.equal(row.heart.ao_mmhg,row.brain.ao_mmhg);
    }
  }
  assert.deepEqual([view.landmarks.openMs,view.landmarks.openSampleMs,view.landmarks.aoPeakMs,
    view.landmarks.closeMs,view.landmarks.closeSampleMs,view.landmarks.bedPeakMs],[254.25,256,404,481.75,484,636]);
  assert.equal(selectStudio(data,1,80).landmarks.bedPeakMs,496);
});

test("the four camera chapters follow the measured beat and hold a fixed coronal frame", () => {
  const [overview,cardiac,cerebral,section] = TOUR_CHAPTERS;
  assert.deepEqual(TOUR_CHAPTERS.map(c=>c.key),["overview","cardiac","cerebral","section"]);
  assert.equal(TOUR_DURATION_MS,18000);
  for (const [chapter, start] of [[overview,0],[cardiac,256],[cerebral,404],[section,636]]) {
    const f = tourFrame(view,chapter.startMs);
    assert.equal(f.chapter,chapter.key);
    assert.equal(f.chapterProgress,0);
    assert.equal(f.timeMs,start);
    let previous = -1;
    for (let ms=0;ms<chapter.durationMs;ms+=101) {
      const row=tourFrame(view,chapter.startMs+ms);
      assert.ok(row.timeMs>=previous && row.timeMs%4===0);
      assert.equal(row.brain.ao_mmhg,row.heart.ao_mmhg);
      previous=row.timeMs;
    }
  }
  assert.equal(tourFrame(view,cardiac.endMs-1).timeMs,404);
  assert.equal(tourFrame(view,cerebral.endMs-1).timeMs,636);
  assert.equal(tourFrame(view,section.endMs-1).heart.aortic_ml_s,0);
  const end = tourFrame(view,TOUR_DURATION_MS+9000);
  assert.ok(end.finished);
  assert.deepEqual([end.timeMs,end.progress,end.chapterProgress],[636,1,1]);
  assert.equal(tourFrame(view,-3).elapsedMs,0);
  assert.equal(tourFrame(view,TOUR_DURATION_MS,{loop:true}).chapter,"overview");
  assert.equal(tourFrame(view,TOUR_DURATION_MS+7,{loop:true}).elapsedMs,7);
  assert.equal(tourFrame(view,3*TOUR_DURATION_MS,{loop:true}).finished,false);
});

test("transition beats preserve a negative within-beat peak offset; out-of-range and invalid clocks are explicit", () => {
  const beforeRoot = Array.from({length:13},(_,i)=>selectStudio(data,1,320,i+1)).find(s=>s.landmarks.peakLagMs<0);
  assert.ok(beforeRoot);
  const chapter = TOUR_CHAPTERS[2], actual = beforeRoot.landmarks.bedPeakMs;
  assert.equal(tourFrame(beforeRoot,chapter.startMs).timeMs,0);
  assert.equal(tourFrame(beforeRoot,chapter.endMs-1).timeMs,actual);
  assert.equal(sampleStudio(view,-500).timeMs,0);
  assert.equal(sampleStudio(view,9999).timeMs,view.periodMs);
  for (const t of [NaN,Infinity,"320"]) {
    assert.throws(()=>sampleStudio(view,t));assert.throws(()=>tourFrame(view,t));
  }
  for (const args of [[0,80,8],[13,320,8],[1,200,8],[1,80,0],[1,320,14]]) assert.throws(()=>selectStudio(data,...args));
});

test("an independently captured live study retains its own PIDs and cannot reuse the displayed profile", () => {
  const live = read("qnx-circulation-live");
  const fresh = selectLiveStudio(data,live,80,7);
  assert.equal(fresh.run,null);
  assert.equal(fresh.isSlowestRun,false);
  assert.equal(fresh.isSlowestCall,false);
  assert.deepEqual(fresh.receipts.low,live.low.receipt);
  assert.strictEqual(fresh.brainBeat,live.low.beats[6]);
  assert.throws(()=>selectLiveStudio(data,recordedStudy(archives,profile.step_pct)),/fresh/);
  assert.throws(()=>selectLiveStudio(data,restoreProfileRun(profile,1,archives)),/saved profile/);
  const changed = structuredClone(live);
  changed.low.beats[1].samples[2].ao_mmhg += .01;
  assert.throws(()=>selectLiveStudio(data,changed));
});
