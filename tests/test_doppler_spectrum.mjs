import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const moduleSource = await readFile(new URL("../web/doppler-spectrum.js", import.meta.url));
const {decodeIQ, signedSpectrum} = await import("data:text/javascript;base64," + moduleSource.toString("base64"));
function tone(hz, prf) {
  const length = prf/4 + 1, bytes = Buffer.alloc(4 * length);
  for (let sample = 0; sample < length; sample++) {
    const phase = 2 * Math.PI * hz * sample/prf;
    bytes.writeInt16LE(Math.round(29000*Math.cos(phase)),sample*4);
    bytes.writeInt16LE(Math.round(29000*Math.sin(phase)),sample*4+2);
  }
  return decodeIQ(bytes.toString("base64"), length);
}
function peakBin(spectrum, col = Math.floor(spectrum.width/2)) {
  let peak = -1, row = 0;
  for (let y = 0; y < spectrum.height; y++) {
    const p = spectrum.intensity[y*spectrum.width+col];
    if (p > peak) {peak=p;row=y;}
  }
  return spectrum.height/2-1-row;
}
test("Wire samples preserve signed I, Q and little-endian order", () => {
  const raw = Buffer.from([0xff,0xff,0x34,0x12,0,0x80,0xff,0x7f]).toString("base64");
  assert.deepEqual([...decodeIQ(raw,2)],[-1,4660,-32768,32767]);
  assert.throws(() => decodeIQ(raw,3));
  assert.throws(() => decodeIQ(raw.slice(0,-2),2));
});
test("A forward tone maps above zero and a reverse tone below zero for every allowed PRF", () => {
  for (const prf of [2000,4000,8000]) for (const direction of [-1,0,1]) {
    const spectrum = signedSpectrum(tone(direction * prf/4,prf),prf);
    assert.equal(peakBin(spectrum), direction*64);
    assert.equal(spectrum.width,126); assert.equal(spectrum.height,256);
    assert.equal(spectrum.windowMs,32); assert.equal(spectrum.floorDb,-52);
    for (let row = 0; row < spectrum.height; row++) {
      assert.equal(spectrum.intensity[row*spectrum.width],0);
      assert.equal(spectrum.intensity[(row+1)*spectrum.width-1],0);
    }
  }
});
test("A positive tone above Nyquist folds into the negative half of the spectrum", () => {
  const prf=2000;
  const folded = signedSpectrum(tone(1500,prf),prf);
  assert.equal(peakBin(folded),-64);
  assert.deepEqual(folded.intensity, signedSpectrum(tone(-500,prf),prf).intensity);
});
test("The signed crest and resting bins agree with all four QNX recordings", async () => {
  const archive = JSON.parse(await readFile(new URL("../evidence/qnx-doppler.json", import.meta.url), "utf8"));
  assert.equal(archive.cases.length,4);
  for (const c of archive.cases) {
    const spectrum = signedSpectrum(decodeIQ(c.iq_b64,c.iq_count),c.prf_hz);
    assert.equal(peakBin(spectrum,98/2),0);
    const peak = c.frames.reduce((a,b) => b.true_cm_s>a.true_cm_s ? b : a);
    const hz = peakBin(spectrum,peak.time_ms/2) * c.prf_hz/spectrum.height;
    const error = Math.abs(hz-peak.measured_hz);
    assert.ok(Math.min(error,c.prf_hz-error)<50, "Spectrum crest differs from the native lag-one velocity at " + c.angle_deg + "° / " + c.prf_hz + " Hz");
  }
});
