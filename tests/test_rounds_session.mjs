import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";

const moduleBytes = await readFile(new URL("../web/rounds-session.js", import.meta.url));
const {matchesRound, pressureReviewUrl} = await import("data:text/javascript;base64," + moduleBytes.toString("base64"));
const [filmed, repeat] = await Promise.all(["qnx-rounds.json", "qnx-rounds-repeat.json"].map(async name =>
  JSON.parse(await readFile(new URL("../evidence/" + name, import.meta.url), "utf8"))));

test("the receiver handoff distinguishes two guest executions of the same modeled beat", () => {
  assert.equal(filmed.pump.receipt.waveform_sha256, repeat.pump.receipt.waveform_sha256);
  for (const [active, other] of [[filmed,repeat], [repeat,filmed]]) {
    const capture = active.freshness;
    const slot = capture.events.find(event => event.state === "SIGNAL LOST").slot;
    const url = new URL(pressureReviewUrl(capture,slot), "http://localhost");
    assert.equal(url.pathname, "/freshness");
    assert.equal(url.searchParams.get("slot"), String(slot));
    const digest = url.searchParams.get("rounds");
    assert.equal(digest, capture.receipt.transcript_sha256);
    assert.equal(matchesRound(active, digest), true);
    assert.equal(matchesRound(other, digest), false);
    assert.equal(matchesRound(active, ""), false);
  }
});
