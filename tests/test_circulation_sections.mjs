import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {sectionContours} from "../web/circulation-contours.js";

const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url)));
const typed=(v,T)=>new T(Uint8Array.from(Buffer.from(v,"base64")).buffer);
const deep=read("../web/circulation-deep.json").parts.map(p=>({...p,deep:true,
  positions:typed(p.positions,Int16Array),faces:typed(p.faces,Uint16Array)}));
const cases=read("../evidence/qnx-brain-sections.json").cases;

test("the host reproduces every deep-structure segment count from all three QNX plane receipts",()=>{
  for(const c of cases){
    let total=0;
    for(const part of deep){
      const paths=sectionContours(part,c.axis,c.offset_mm);
      const count=paths.reduce((sum,p)=>sum+p.points.length/2-1+Number(p.closed),0);
      assert.equal(count,c.parts.find(row=>row.element===part.element).segments,part.name+" / "+c.axis);
      total+=count;
    }
    assert.equal(total,c.segments,c.axis);
  }
});
test("a coplanar square contributes only its four boundary segments",()=>{
  const part={name:"square",kind:"test",positions:new Int16Array([0,0,0,100,0,0,100,100,0,0,100,0]),faces:new Uint16Array([0,1,2,0,2,3])};
  const paths=sectionContours(part,"coronal",0);
  assert.equal(paths.length,1);assert.equal(paths[0].closed,true);
  assert.equal(paths[0].points.length,8);
  assert.deepEqual(sectionContours(part,"coronal",1),[]);
});
