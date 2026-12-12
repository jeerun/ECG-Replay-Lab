import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {recordedStudy} from "../web/circulation-data.js";
import {compareTiming} from "../web/qnx-compare-data.js";

const read = id => JSON.parse(readFileSync(new URL("../evidence/" + id + ".json", import.meta.url)));
const original = read("qnx-circulation-live"), repeat = read("qnx-timing-repeat");
const archive = {heart:read("qnx-loadstep"), brain:read("qnx-cerebral")};
const arms = ["heart", "low", "high"];
const clocks = ["send_ns", "receive_ns", "done_ns", "reply_ns"];

function durations(r) {
  const [send, receive, done, reply] = clocks.map(k => BigInt(r[k]));
  return {dispatch_ns:Number(receive-send), compute_ns:Number(done-receive),
    return_ns:Number(reply-done), roundtrip_ns:Number(reply-send)};
}

function shift(study) {
  const result = {...study};
  for (const [index, arm] of arms.entries()) {
    const receipt = {...study[arm].receipt};
    const old = BigInt(receipt.send_ns), start = 9007199254740993n + BigInt(index)*1000000000n;
    for (const key of clocks) receipt[key] = (start + BigInt(receipt[key]) - old).toString();
    result[arm] = {...study[arm], receipt};
  }
  return result;
}

test("the real second QNX acquisition binds both native receipts and reproduces all twelve signed deltas", () => {
  for (const [a, b] of [[original, repeat], [repeat, original], [recordedStudy(archive,145), original]]) {
    const report = JSON.parse(JSON.stringify(compareTiming(a, b)));
    assert.equal(report.schema, "ecg-qnx-timing-compare/v1");
    assert.equal(report.reference_mode, a.heart.mode);
    assert.equal(report.candidate_mode, b.heart.mode);
    assert.equal(report.budget_us, 250);
    let over = 0;
    for (const [i, arm] of arms.entries()) {
      const row = report.rows[i], ref = a[arm].receipt, candidate = b[arm].receipt;
      assert.equal(row.arm, arm);
      for (const k of [...clocks,"caller_pid","worker_pid","waveform_sha256","guest_elf_sha256"]) {
        assert.equal(row.reference[k], ref[k]);
        assert.equal(row.candidate[k], candidate[k]);
      }
      const left = durations(ref), right = durations(candidate);
      for (const k of Object.keys(left)) assert.equal(row.delta[k], right[k]-left[k]);
      assert.equal(row.verdict, row.delta.roundtrip_ns > 250000 ? "OVER" : "WITHIN");
      if (row.verdict === "OVER") over++;
    }
    assert.equal(report.over_count, over);
    assert.equal(report.verdict, over ? "OVER" : "WITHIN");
  }
});

test("reused process IDs on new clocks are accepted; equality is within and one further ns is over", () => {
  const candidate = shift(original), r = candidate.low.receipt;
  assert.equal(compareTiming(original, candidate, 0).verdict, "WITHIN");
  for (const [amount, verdict] of [[250000, "WITHIN"], [250001, "OVER"]]) {
    r.reply_ns = (BigInt(r.send_ns) + BigInt(original.low.receipt.roundtrip_ns + amount)).toString();
    r.roundtrip_ns = original.low.receipt.roundtrip_ns + amount;
    const result = compareTiming(original, candidate, 250);
    assert.equal(result.verdict, verdict);
    assert.deepEqual(result.rows[1].delta, {dispatch_ns:0, compute_ns:0, return_ns:amount, roundtrip_ns:amount});
  }
  assert.equal(compareTiming(candidate, original, 0).verdict, "WITHIN");
  assert.equal(compareTiming(original, candidate, 1000000).verdict, "WITHIN");
});

test("same, partially reused, or cross-arm transplanted transactions are rejected", () => {
  assert.throws(() => compareTiming(original, original), /reuses/);
  const partial = shift(original);
  partial.heart = original.heart;
  assert.throws(() => compareTiming(original, partial), /reuses/);
  // Move all private-clock numeric fields from the other study's heart onto
  // a cerebral capture; its native waveform and CPU executable stay unchanged.
  const mixed = shift(original);
  for (const key of [...clocks, "compute_ns", "roundtrip_ns", "caller_pid", "worker_pid"]) {
    mixed.low.receipt[key] = original.heart.receipt[key];
  }
  for (const arm of arms) mixed[arm].mode = "recorded";
  assert.throws(() => compareTiming(original, mixed), /reuses/);
});

test("mismatched input parameters, waveform contents, fingerprints, or budgets are rejected", () => {
  assert.throws(() => compareTiming(recordedStudy(archive,75), repeat), /resistance/);
  for (const change of [s => s.high.beats[1].samples[8].bed_mmhg++,
    s => s.low.receipt.waveform_sha256 = "7".repeat(64), s => s.heart.receipt.warmup_cycles++,
    s => s.high.rd++, s => s.heart.receipt.guest_elf_sha256 = "3".repeat(64)]) {
    const edited = structuredClone(repeat);
    change(edited);
    assert.throws(() => compareTiming(original, edited));
  }
  for (const bad of [-1, .25, 1000001, true, "250", null, NaN, Infinity])
    assert.throws(() => compareTiming(original, repeat, bad), /budget/);
});
