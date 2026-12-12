import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
const src = await readFile(new URL("../web/freshness-inspect.js",import.meta.url));
const {firstDeliveries,inspectPacket,matchedControls}=await import("data:text/javascript;base64,"+src.toString("base64"));
const records = JSON.parse(await readFile(new URL("../evidence/qnx-freshness.json",import.meta.url)));
const first=firstDeliveries(records.rows);

test("every captured duplicate resolves to its exact first delivery on the guest clock",()=>{
  const repeated=records.rows.filter(row=>row.stage==="replay");
  assert.equal(repeated.length,21);
  for(const row of repeated){
    const m=inspectPacket(row,first);
    assert.ok(m.historical && m.sameBytes && m.elapsed>0);
    assert.equal(m.origin.slot,row.slot-21);
    assert.equal(m.origin.received_seq,row.received_seq);
    assert.equal(m.elapsed,row.t_ms-m.origin.t_ms);
  }
  const row=repeated[11],m=inspectPacket(row,first);
  assert.ok(m.difference>=9);
  const perturbed={...row,received:row.received.map(v=>v+1)};
  assert.equal(inspectPacket(perturbed,first).sameBytes,false);
});
test("silence has no received pressure and first deliveries have no acquisition-age claim",()=>{
  const silent=records.rows.find(row=>row.stage==="silence");
  assert.equal(inspectPacket(silent,first).difference,null);
  for(const row of records.rows.filter(row=>row.stage==="baseline" || row.stage==="recovery")){
    const detail=inspectPacket(row,first);
    assert.equal(detail.historical,false);
    assert.equal(detail.elapsed,null);
    assert.equal(detail.difference,0);
  }
});

test("identical signals across advancing and repeated sequences are matched only when evidenced",()=>{
  for(const slot of [11,32,53]){
    const m=matchedControls(records.rows,records.rows[slot]);
    assert.deepEqual(m.map(r=>[r.slot,r.received_seq,r.state]),[[11,12,"LIVE"],[32,33,"LIVE"],[53,33,"STALE DATA"]]);
  }
  const altered=structuredClone(records.rows);altered[53].received[1]++;
  assert.deepEqual(matchedControls(altered,altered[32]),[]);
  assert.deepEqual(matchedControls(records.rows,records.rows[75]),[]);
});
