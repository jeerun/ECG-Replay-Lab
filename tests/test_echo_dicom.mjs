import assert from "node:assert/strict";
import {test} from "node:test";
import {makeEchoCine} from "../web/echo-dicom.js";

test("DICOM frame clock, file meta length, matching SOP instance and RGB replay order", async () => {
  const indices = [];
  const study = {load:75, sampleMs:4, periodMs:840, receipt:{}, at(beat,i) {
    assert.equal(beat,4); indices.push(i); return i;
  }};
  const blob = await makeEchoCine(study, 4, true, {frame(i,{color}) {
    assert.equal(color,true);
    return {width:1,height:1,data:Uint8Array.of(i,1,255-i,255)};
  }});
  const bytes = new Uint8Array(await blob.arrayBuffer()), data = new DataView(bytes.buffer);
  const string = (offset, length) => new TextDecoder().decode(bytes.subarray(offset, offset + length));
  const fields = new Map();
  assert.equal(string(128,4),"DICM");
  let firstDataset;
  for (let p = 132; p < bytes.length;) {
    const group = data.getUint16(p,true), tag = data.getUint16(p+2,true), vr = string(p+4,2);
    if (group !== 2 && firstDataset === undefined) firstDataset = p;
    const longVR = ["OB","SQ","UT"].includes(vr);
    const n = longVR ? data.getUint32(p+8,true) : data.getUint16(p+6,true);
    assert.equal(n % 2,0);
    const start = p + (longVR ? 12 : 8);
    assert.ok(start + n <= bytes.length);
    fields.set(group*65536+tag, bytes.subarray(start,start+n));
    p = start + n;
  }
  assert.equal(firstDataset,144 + new DataView(fields.get(0x20000).buffer,fields.get(0x20000).byteOffset).getUint32(0,true));
  assert.deepEqual(fields.get(0x20003),fields.get(0x80018));
  assert.deepEqual(fields.get(0x280009),Uint8Array.of(24,0,99,16));
  assert.equal(new TextDecoder().decode(fields.get(0x181063)),"20");
  assert.equal(new TextDecoder().decode(fields.get(0x280008)),"42");
  assert.deepEqual(indices,Array.from({length:42},(_,i)=>i*5));
  assert.deepEqual(fields.get(0x7fe00010),Uint8Array.from(indices.flatMap(i=>[i,1,255-i])));
});
