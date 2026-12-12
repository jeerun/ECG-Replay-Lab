import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {prepareTransit} from "../web/transit-data.js";
import {prepareOrigins} from "../web/origin-model.js";

const read = name => JSON.parse(readFileSync(new URL("../evidence/" + name, import.meta.url)));
const model = await prepareTransit(read("qnx-transit.json"), read("qnx-ventilation.json"));
const origins = prepareOrigins(model);
const channels = ["left_u", "right_u", "arterial_u", "brain_u", "exhaled_u", "drained_u", "input_u"];

function close(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= tolerance, actual + " differs from " + expected);
}

test("All 180 input histories reconstruct every native pool and outlet over 1,001 observation times", () => {
  assert.equal(origins.sampleMs, 20);
  assert.equal(origins.sourceCount, 90);
  assert.equal(origins.observationCount, 1001);
  for (const [preset, run] of model.cases) {
    const summed = channels.map(() => new Float64Array(origins.observationCount));
    for (const side of ["left", "right"]) {
      const breath = model.lungs.get(preset).samples;
      const volumeKey = side + "_ml";
      for (let source = 0; source < origins.sourceCount; source++) {
        const injected = 0.1 * (breath[source + 1][volumeKey] - breath[source][volumeKey]);
        const history = origins.selected(preset, side, source);
        for (let tick = 0; tick < origins.observationCount; tick++) {
          const row = history[tick];
          assert.equal(row.time_ms, 20 * tick);
          assert.equal(row[side === "left" ? "right_u" : "left_u"], 0);
          close(row.input_u, tick <= source ? 0 : injected);
          assert.equal(origins.cell(preset, side, source, tick), row.brain_u);
          const heldAndExited = row.left_u + row.right_u + row.arterial_u + row.brain_u + row.exhaled_u + row.drained_u;
          close(heldAndExited, row.input_u);
          channels.forEach((key, j) => { summed[j][tick] += row[key]; });
        }
        assert.equal(history[source].arterial_u, 0);
        assert.ok(history[source + 1].arterial_u > 0);
        assert.equal(history[source + 1].brain_u, 0);
        assert.ok(history[source + 2].brain_u > 0);
      }
    }
    const lines = run.stdout.trimEnd().split("\n").slice(5);
    lines.forEach((line, tick) => {
      const row = line.split(" ").map(Number);
      channels.forEach((key, j) => close(summed[j][tick], row[j + 1], 5.001e-9));
      close(origins.total(preset, "both", tick), row[4], 5.001e-9);
    });
  }
});

test("The unchanged right input is an exact control, and late left inputs offset the early deficit", () => {
  let maximumAmount = 0, maximumDifference = 0;
  for (let source = 0; source < origins.sourceCount; source++) {
    for (let tick = 0; tick < origins.observationCount; tick++) {
      assert.equal(origins.cell("obstructed", "right", source, tick), origins.cell("symmetric", "right", source, tick));
      const a = origins.cell("obstructed", "both", source, tick);
      const b = origins.cell("symmetric", "both", source, tick);
      maximumAmount = Math.max(maximumAmount, a, b);
      maximumDifference = Math.max(maximumDifference, Math.abs(a - b));
    }
  }
  assert.equal(origins.scale("right", "difference"), 0);
  assert.equal(origins.scale("both", "amount"), maximumAmount);
  assert.equal(origins.scale("both", "difference"), maximumDifference);
  const tick = 129;
  const difference = i => origins.cell("obstructed", "left", i, tick) - origins.cell("symmetric", "left", i, tick);
  assert.equal(origins.maxSource("obstructed", "left", tick, "difference"), 0);
  close(difference(0), -0.05828040617792);
  close(difference(44), 0.00361846057013);
  assert.equal(origins.maxSource("symmetric", "right", tick, "difference"), 0);
  assert.equal(origins.maxSource("obstructed", "both", 0), 0);
});

test("Side selections add linearly throughout the simulation, including after the ventilation clock wraps", () => {
  for (const preset of model.cases.keys()) {
    for (const source of [0, 44, 89]) {
      const left = origins.selected(preset, "left", source);
      const right = origins.selected(preset, "right", source);
      const both = origins.selected(preset, "both", source);
      assert.equal(both, origins.selected(preset, "both", source));
      for (let tick = 0; tick < origins.observationCount; tick++) {
        for (const key of channels) close(both[tick][key], left[tick][key] + right[tick][key]);
      }
    }
  }
  for (const source of [-1, 90, 0.5, NaN]) {
    assert.throws(() => origins.selected("symmetric", "both", source), RangeError);
  }
  assert.throws(() => origins.cell("symmetric", "left", 0, 1001), RangeError);
  assert.throws(() => origins.maxSource("symmetric", "right", -1), RangeError);
  assert.throws(() => origins.total("symmetric", "both", 0.5), RangeError);
  assert.throws(() => origins.cell("other", "both", 0, 0));
  assert.throws(() => origins.scale("left", "other"));
});

test("A mismatch between the modeled reconstruction and a native sample prevents an attribution", () => {
  const cases = new Map(model.cases);
  const changed = structuredClone(cases.get("obstructed"));
  changed.samples[999].brain_u += 0.00001;
  cases.set("obstructed", changed);
  assert.throws(() => prepareOrigins({cases, lungs: model.lungs}), /19980 ms/);
});
