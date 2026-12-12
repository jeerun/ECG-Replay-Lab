import {test} from "node:test";
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {prepareLoadMap} from "../web/load-map-data.js";
import {evidenceChecksum} from "../web/studio-pair-point.js";
import {createRegressionCase, verifyRegressionCase} from "../web/regression-case-data.js";

const fixture = name => fileURLToPath(new URL("../evidence/" + name + ".json", import.meta.url));
const read = name => JSON.parse(readFileSync(fixture(name), "utf8"));
const sources = prepareLoadMap({heart:read("qnx-loadstep"), brain:read("qnx-cerebral")});
const archive = read("qnx-breakpoint-worker");
const sweep = read("rule-sweep-absolute");
const witness = read("rule-sweep-witness");
const nominal = {thresholdMmhg:6, holdMs:32, limit:625};
const original = await createRegressionCase(sources, archive, sweep, witness, nominal);
const cursor = {beat:4, timeMs:128, mask:1, delta75:6.07524109, delta145:5.24858872};

function withNewChecksum(edit) {
  const {crc32, ...body} = structuredClone(original);
  edit(body);
  return {...body, crc32:evidenceChecksum(body)};
}

test("portable case reproduces the passing center, worst neighbor and original signed sample from the 20 receipts", async () => {
  const reordered = JSON.parse(JSON.stringify(original, (_key, value) => value && typeof value === "object" &&
    !Array.isArray(value) ? Object.fromEntries(Object.entries(value).reverse()) : value));
  const checked = await verifyRegressionCase(sources, archive, reordered);
  assert.equal(checked.nominalCell.unequal, 625);
  assert.equal(checked.grid.cells.length, 99);
  assert.deepEqual(checked.cursor, cursor);
  assert.equal(checked.assessment.worst, checked.witnessResult.cell);
  assert.equal(checked.grid.proofCount + checked.witnessResult.proofs.length, 20);
  assert.deepEqual(original.finding, {direction:"absolute", nominalUnequal:625, worstThresholdMmhg:6,
    worstHoldMs:40, worstUnequal:644, overBudget:19, settingsTested:9, settingsFailed:1, stops75:24, stops145:19, cursor});
  assert.notEqual(original.witness, witness);
  assert.notEqual(original.sweep.proofs[0], sweep.proofs[0]);
});

test("the same direct evidence can support another center only when it attests that neighborhood's worst cell", async () => {
  const other = await createRegressionCase(sources, archive, sweep, witness, {thresholdMmhg:5, holdMs:32, limit:554});
  assert.equal(other.finding.nominalUnequal, 554);
  assert.equal(other.finding.settingsFailed, 3);
  assert.equal(other.finding.overBudget, 90);
  assert.notEqual(original.crc32, other.crc32);
  for (const [setting, pair, message] of [
    [{...nominal, limit:624}, witness, /nominal setting already exceeds/],
    [{...nominal, limit:644}, witness, /Every sampled neighbor meets/],
    [{...nominal, holdMs:21}, witness, /sampled|measured grid/],
    [{...nominal, limit:625.5}, witness, /whole-number budget/],
    [{...nominal, direction:"above"}, witness, /one nominal threshold/],
    [nominal, read("load-map-proof"), /worst neighboring setting/],
    [nominal, {...witness, rule:{...witness.rule, direction:"below"}}, /worst neighboring setting/]
  ]) await assert.rejects(createRegressionCase(sources, archive, sweep, pair, setting), message);
});

test("opening a case checks raw evidence, pinned sources and derived claims even when the outer checksum was recomputed", async () => {
  const edited = structuredClone(original);
  edited.nominal.limit++;
  await assert.rejects(verifyRegressionCase(sources, archive, edited), /case checksum/);
  const wrongSource = structuredClone(sources);
  wrongSource[75].pair.receipts.low.waveform_sha256 = "0".repeat(64);
  await assert.rejects(verifyRegressionCase(wrongSource, archive, original), /waveform fingerprints/);
  for (const [edit, message] of [
    [file => { file.extra = "unused"; }, /Choose an ECG Replay Lab regression case/],
    [file => { file.schema = "ecg-regression-case/v0"; }, /Choose an ECG Replay Lab regression case/],
    [file => { file.witness.proofs.reverse(); }, /different load/],
    [file => { file.sweep.proofs.pop(); }, /18 original/],
    [file => { file.sweep.proofs[0].stdout += "\n"; }, /SHA-256/],
    [file => { file.witness.csv_sha256 = "0".repeat(64); }, /CSV SHA-256/],
    [file => { file.nominal.limit++; }, /saved finding/],
    [file => { file.finding.stops75--; }, /saved finding/],
    [file => { file.finding.cursor.timeMs += 4; }, /source sample/],
    [file => { file.finding.cursor.delta75 *= -1; }, /source sample/],
    [file => { file.finding.cursor.url = "external"; }, /source sample/]
  ]) await assert.rejects(verifyRegressionCase(sources, archive, withNewChecksum(edit)), message);
});

test("CLI creates a portable file, verifies it offline and distinguishes a failing CI gate from invalid evidence", t => {
  const workspace = mkdtempSync(join(tmpdir(), "ecg-regression-case-"));
  t.after(() => rmSync(workspace, {recursive:true, force:true}));
  const cli = fileURLToPath(new URL("../tools/verify-regression-case.mjs", import.meta.url));
  const path = join(workspace, "replay.json");
  const run = args => spawnSync(process.execPath, [cli, ...args], {cwd:workspace, encoding:"utf8"});
  const args = ["--create", path, "--sweep", fixture("rule-sweep-absolute"), "--witness", fixture("rule-sweep-witness"),
    "--threshold", "6", "--hold", "32", "--limit", "625"];
  const saved = run(args);
  assert.equal(saved.status, 0, saved.stderr);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), original);
  assert.equal(run(args).status, 2);
  for (const [flags, status] of [[[], 0], [["--gate"], 1]]) {
    const result = run([path, ...flags]);
    assert.equal(result.status, status, result.stderr);
    const output = JSON.parse(result.stdout);
    assert.equal(output.verified, true);
    assert.deepEqual(output.finding, original.finding);
    assert.equal(output.sweepReceipts + output.directReceipts, 20);
  }
  const csv = run([path,"--delta-csv","--gate"]);
  assert.equal(csv.status,1,csv.stderr);
  const [header, ...rows] = csv.stdout.trimEnd().split("\n");
  assert.match(header,/before_mask,after_mask,kind,sample_count$/);
  assert.equal(rows.length,2);
  assert.match(rows[0],/,4,448,484,3,2,added,10$/);
  const wrongPair = run([path,"--nominal-proof",fixture("rule-sweep-witness")]);
  assert.equal(wrongPair.status,2);
  assert.equal(wrongPair.stdout,"");
  writeFileSync(path, JSON.stringify(withNewChecksum(file => {file.finding.cursor.beat = 2;})));
  for (const invalid of [[path, "--gate"], [], [path, "--hold", "32"], [...args, "--gate"]]) {
    const result = run(invalid);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
  }
});
