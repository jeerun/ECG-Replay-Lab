import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";

const inspector = await readFile(new URL("../web/freshness-inspect.js", import.meta.url));
const source = await readFile(new URL("../web/freshness-clock.js", import.meta.url), "utf8");
const clockModule = source.replace('"./freshness-inspect.js"', JSON.stringify("data:text/javascript;base64," + inspector.toString("base64")));
const { deriveClockEvidence, deriveDecisionTrace } = await import("data:text/javascript;base64," + Buffer.from(clockModule).toString("base64"));
const captures = await Promise.all(["qnx-freshness.json", "qnx-freshness-live.json"].map(async file =>
  JSON.parse(await readFile(new URL("../evidence/" + file, import.meta.url), "utf8"))));

function unpack(capture, slot) {
  return JSON.parse(capture.transcript.exchanges[slot].reply);
}

function close(actual, expected) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) < 1e-8,
    "expected " + expected + " ms, received " + actual);
}

for (const capture of captures) {
  test(capture.mode + " timer evidence follows the last delivery and every native silence poll", () => {
    const evidence = deriveClockEvidence(capture);
    const before = unpack(capture, 62);
    const end = unpack(capture, 83);
    const lossEvent = capture.events.find(event => event.state === "SIGNAL LOST");
    const lossReply = unpack(capture, lossEvent.slot);
    const eventNs = lossReply.events.find(event => event.state === "SIGNAL LOST").at_ns;
    const expectedLossMs = (eventNs - before.last_arrival_ns) / 1e6;
    assert.equal(evidence.baseSlot, 62);
    assert.equal(evidence.lossSlot, lossEvent.slot);
    assert.equal(evidence.lastSlot, 83);
    assert.equal(evidence.packetStart, before.diagnostics.packet_count);
    assert.equal(evidence.packetEnd, end.diagnostics.packet_count);
    assert.equal(evidence.packetStart, evidence.packetEnd);
    assert.equal(evidence.pulseStart, before.diagnostics.timer_count);
    assert.equal(evidence.pulseEnd, end.diagnostics.timer_count);
    assert.ok(evidence.pulseEnd > evidence.pulseStart);
    assert.equal(evidence.deadlineMs, capture.timeout_ms);
    close(evidence.lossMs, expectedLossMs);
    close(evidence.marginMs, expectedLossMs - capture.timeout_ms);
    assert.ok(evidence.marginMs >= 0);
    assert.notEqual(evidence.lossMs, (lossReply.now_ns - before.last_arrival_ns) / 1e6,
      "The alarm occurs before the next status reply.");
    assert.notEqual(evidence.lossMs, capture.rows[lossEvent.slot].source_ms - capture.rows[62].source_ms,
      "Nominal source sampling and native event times are separate clocks.");

    assert.equal(evidence.points.length, 22);
    assert.equal(evidence.points[0].slot, evidence.baseSlot);
    assert.equal(evidence.points[0].state, before.state);
    close(evidence.points[0].elapsedMs, (before.now_ns - before.last_arrival_ns) / 1e6);
    const queries = evidence.points.slice(1);
    assert.deepEqual(queries.map(point => point.slot), capture.rows.slice(63, 84).map(row => row.slot));
    for (const point of queries) {
      const reply = unpack(capture, point.slot);
      close(point.elapsedMs, (reply.now_ns - before.last_arrival_ns) / 1e6);
      assert.equal(point.packets, reply.diagnostics.packet_count);
      assert.equal(point.pulses, reply.diagnostics.timer_count);
      assert.equal(point.state, reply.state);
    }
    assert.ok(unpack(capture, 84).diagnostics.packet_count > evidence.packetEnd);
  });
}

test("native decision margins and pulse counts depend on the measured run", () => {
  const [archived, live] = captures.map(deriveClockEvidence);
  assert.notEqual(captures[0].receipt.monitor_pid, captures[1].receipt.monitor_pid);
  assert.notEqual(archived.marginMs, live.marginMs);
  assert.notEqual(archived.pulseEnd - archived.pulseStart, live.pulseEnd - live.pulseStart);
});

test("moving the raw guest epoch past Number.MAX_SAFE_INTEGER preserves sub-microsecond differences", () => {
  const trial = structuredClone(captures[0]);
  const shift = 2n ** 54n + 1n;
  const shifted = wire => wire.replace(/("(?:at_ns|last_tick_ns|last_advance_ns|last_arrival_ns|now_ns)"\s*:\s*)(\d+)/g,
    (_, key, ns) => key + (BigInt(ns) + shift));
  trial.transcript.reset_reply = shifted(trial.transcript.reset_reply);
  for (const exchange of trial.transcript.exchanges) exchange.reply = shifted(exchange.reply);
  for (const key of ["start_ns", "end_ns"]) trial.receipt[key] = String(BigInt(trial.receipt[key]) + shift);
  const canonical = Object.keys(trial.transcript).sort().reduce((out, key) => {
    out[key] = trial.transcript[key];
    return out;
  }, {});
  // Python's canonical transcript sorts each exchange's reply/request keys.
  canonical.exchanges = canonical.exchanges.map(({ reply, request }) => ({ reply, request }));
  trial.receipt.transcript_sha256 = createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
  const before = deriveClockEvidence(captures[0]);
  const after = deriveClockEvidence(trial);
  close(after.lossMs, before.lossMs);
  close(after.marginMs, before.marginMs);
  assert.deepEqual(after.points, before.points);
  for (const slot of [0, 42, before.lossSlot, before.lossSlot + 1, 84]) {
    const baseline = deriveDecisionTrace(captures[0], slot);
    const shifted = deriveDecisionTrace(trial, slot);
    assert.equal(shifted.arrivalAgeMs, baseline.arrivalAgeMs);
    assert.equal(shifted.advanceAgeMs, baseline.advanceAgeMs);
    assert.equal(BigInt(shifted.before.atNs), BigInt(baseline.before.atNs) + shift);
    assert.equal(BigInt(shifted.after.atNs), BigInt(baseline.after.atNs) + shift);
    if (baseline.event) {
      assert.equal(BigInt(shifted.event.atNs), BigInt(baseline.event.atNs) + shift);
      assert.equal(shifted.event.sinceArrivalMs, baseline.event.sinceArrivalMs);
      assert.equal(shifted.event.marginMs, baseline.event.marginMs);
    }
  }
});

test("a broken pulse, packet counter or deadline cannot produce a valid native timing panel", () => {
  for (const [name, slot, alter] of [
    ["packet during a silent poll", 70, reply => { reply.diagnostics.packet_count++; }],
    ["timer count regresses", 74, reply => { reply.diagnostics.timer_count = 1; }],
    ["premature timer decision", 75, reply => { reply.events[0].at_ns = reply.last_arrival_ns + 499999999; }],
    ["loss notification absent", 75, reply => { reply.events = []; }]
  ]) {
    const trial = structuredClone(captures[0]);
    const reply = unpack(trial, slot);
    alter(reply);
    trial.transcript.exchanges[slot].reply = JSON.stringify(reply);
    assert.throws(() => deriveClockEvidence(trial), Error, name);
  }
});

test("selected slot shows the raw guest request, reply, reset boundary and matching first delivery", async () => {
  const {freshness:capture} = JSON.parse(await readFile(new URL("../evidence/qnx-rounds.json", import.meta.url), "utf8"));
  for (const row of capture.rows) {
    const slot = row.slot;
    const trace = deriveDecisionTrace(capture, slot);
    const exchange = capture.transcript.exchanges[slot];
    const current = JSON.parse(exchange.reply);
    const previous = slot ? unpack(capture, slot - 1) : JSON.parse(capture.transcript.reset_reply);
    assert.equal(trace.previousSlot, slot ? slot - 1 : null);
    assert.equal(trace.request, exchange.request);
    assert.equal(trace.reply, exchange.reply);
    for (const [point, raw] of [[trace.before, previous], [trace.after, current]]) {
      assert.deepEqual(point, {packets:raw.diagnostics.packet_count,pulses:raw.diagnostics.timer_count,
        highWater:raw.high_water,state:raw.state,atNs:String(raw.now_ns)});
    }
    close(trace.arrivalAgeMs, (current.now_ns - current.last_arrival_ns) / 1e6);
    close(trace.advanceAgeMs, (current.now_ns - current.last_advance_ns) / 1e6);
    if (row.stage === "replay") {
      const original = capture.rows.find(other => other.received_seq === row.received_seq);
      assert.deepEqual(trace.original, {seq:row.received_seq, slot:original.slot, matchingSamples:10,
        sampleCount:10, sameSamples:true});
      assert.equal(trace.before.highWater, trace.after.highWater);
      assert.ok(trace.advanceAgeMs > trace.arrivalAgeMs);
    } else {
      assert.equal(trace.original, null);
    }
    assert.equal(trace.kind, exchange.request === "Q" ? "query" : "packet");
    assert.equal(trace.event?.state ?? null, current.events[0]?.state ?? null);
    assert.equal(trace.event?.atNs ?? null, current.events.length ? String(current.events[0].at_ns) : null);
  }
  const reset = deriveDecisionTrace(capture, 0);
  assert.deepEqual([reset.before.state, reset.before.highWater, reset.before.packets], ["WAITING", null, 0]);
  const lossSlot = capture.events.find(event => event.state === "SIGNAL LOST").slot;
  const before = deriveDecisionTrace(capture, lossSlot - 1);
  const at = deriveDecisionTrace(capture, lossSlot);
  const after = deriveDecisionTrace(capture, lossSlot + 1);
  assert.equal(before.event, null);
  assert.equal(before.after.state, "STALE DATA");
  assert.equal(at.before.packets, at.after.packets);
  assert.ok(at.after.pulses > at.before.pulses);
  close(at.event.sinceArrivalMs, capture.metrics.loss_ms);
  close(at.event.marginMs, capture.metrics.loss_ms - capture.timeout_ms);
  assert.ok(at.arrivalAgeMs > at.event.sinceArrivalMs);
  assert.equal(after.event, null);
  assert.equal(after.after.state, "SIGNAL LOST");
  const recovery = deriveDecisionTrace(capture, capture.events.at(-1).slot);
  assert.ok(recovery.after.highWater > recovery.before.highWater);
  assert.equal(recovery.event.state, "LIVE");
  assert.equal(recovery.event.marginMs, null);
  for (const invalid of [-1, 1.25, null, capture.rows.length]) {
    assert.throws(() => deriveDecisionTrace(capture, invalid), /captured receiver slot/);
  }
});
