import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createEchoImager, beamPoint, ECHO_WIDTH, ECHO_HEIGHT, ECHO_HALF_ANGLE } from "../web/echo-imaging.js";

const run = JSON.parse(readFileSync(new URL("../evidence/qnx-loadstep.json", import.meta.url))).cases[0];
const beat = run.beats[3];
const imager = createEchoImager();
const maxFlow = key => beat.samples.reduce((best, sample) => best[key] > sample[key] ? best : sample);

test("the recorded volume field moves tissue and reproduces the same frame on revisit", () => {
  const low = beat.samples.reduce((best, s) => best.lv_ml < s.lv_ml ? best : s);
  const high = beat.samples.reduce((best, s) => best.lv_ml > s.lv_ml ? best : s);
  const a = imager.frame(low);
  // Keep the valve state fixed to exercise wall and scatterer displacement independently.
  const b = imager.frame({...low, lv_ml: high.lv_ml});
  assert.equal(a.width, ECHO_WIDTH);
  assert.equal(a.height, ECHO_HEIGHT);
  let moved = 0;
  for (let p = 0; p < a.data.length; p += 4) if (Math.abs(a.data[p]-b.data[p]) > 16) moved++;
  assert.ok(moved > 10000);
  assert.deepEqual(a, imager.frame(low));
});

test("valve-gated native flows produce oppositely directed color jets", () => {
  for (const [key, toward] of [["mitral_ml_s", true], ["aortic_ml_s", false]]) {
    const peak = maxFlow(key);
    const frame = imager.frame(peak, {color: true});
    let tint = 0;
    for (let p = 0; p < frame.data.length; p += 4) {
      const difference = frame.data[p] - frame.data[p+2];
      if (Math.abs(difference) > 12) {
        assert.equal(difference > 0, toward);
        tint++;
      }
    }
    assert.ok(tint > 200);
    const closed = {...peak, aortic_open: false, mitral_open: false};
    assert.deepEqual(imager.frame(closed, {color:true}), imager.frame(closed));
  }
});

test("M-mode reproduces grayscale B-mode pixels for every native sample and beam depth", () => {
  for (const angle of [-ECHO_HALF_ANGLE, -10, 13, ECHO_HALF_ANGLE]) {
    const gain = angle < 0 ? 0.82 : 1.17;
    const m = imager.mMode(beat, angle, {gain});
    assert.equal(m.width, beat.samples.length);
    for (let column = 0; column < m.width; column++) {
      const b = imager.frame(beat.samples[column], {gain});
      for (let y = 0; y < m.height; y++) {
        const p = beamPoint(angle, y/(m.height-1));
        const i = Math.floor(p.y*b.height)*b.width + Math.floor(p.x*b.width);
        assert.equal(m.data[(y*m.width+column)*4], b.data[i*4]);
      }
    }
  }
});

