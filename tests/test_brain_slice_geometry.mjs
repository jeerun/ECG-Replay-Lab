import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {createBrainSlicer} from "../web/brain-slice-geometry.js";

function box(x0,y0,z0,x1,y1,z1) {
  const positions=Float32Array.of(x0,y0,z0, x1,y0,z0, x1,y1,z0, x0,y1,z0,
    x0,y0,z1, x1,y0,z1, x1,y1,z1, x0,y1,z1);
  const indices=Uint16Array.of(0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4,
    3,7,6, 3,6,2, 1,2,6, 1,6,5, 0,4,7, 0,7,3);
  return {kind:"test",positions,indices};
}

function area(path) {
  let twice=0;
  for (let i=0; i<path.length; i+=2) {
    const j=(i+2)%path.length;
    twice+=path[i]*path[j+1]-path[i+1]*path[j];
  }
  return Math.abs(twice/2);
}

function deindex(meshes) {
  const positions=[];
  for (const mesh of meshes) for (const index of mesh.indices) {
    positions.push(...mesh.positions.slice(3*index,3*index+3));
  }
  return {kind:"compound",positions:Float32Array.from(positions),
    indices:Uint16Array.from({length:positions.length/3},(_,i)=>i)};
}

test("each anatomical plane projects its corresponding axes and measures areas in mm²",()=>{
  const slicer=createBrainSlicer([box(-2,10,30, 0,14,36)]);
  for (const [plane,offset,expectedArea,uMin,uMax,vMin,vMax] of [
    ["sagittal",-1,24,30,36,10,14], ["coronal",33,8,-2,0,10,14], ["axial",12,12,-2,0,30,36]
  ]) {
    const result=slicer.slice(plane,offset), cut=result.parts[0];
    assert.equal(slicer.slice(plane,offset),result);
    assert.equal(result.bounds,slicer.bounds(plane));
    assert.equal(result.plane,plane); assert.equal(result.offsetMm,offset);
    assert.deepEqual([result.bounds.uMin,result.bounds.uMax,result.bounds.vMin,result.bounds.vMax],[uMin,uMax,vMin,vMax]);
    assert.equal(cut.closed.length,1); assert.equal(cut.open.length,0); assert.equal(area(cut.closed[0]),expectedArea);
    assert.equal(cut.segments.length/4,8); assert.equal(cut.closed[0].length/2,8);
    for (let i=0;i<cut.segments.length;i+=2) {
      assert.ok(cut.segments[i]>=uMin && cut.segments[i]<=uMax);
      assert.ok(cut.segments[i+1]>=vMin && cut.segments[i+1]<=vMax);
    }
  }
});

test("split vertex IDs, disjoint pieces and nested contours remain separate closed rings",()=>{
  const mesh=deindex([box(0,0,0,6,6,6),box(2,2,2,4,4,4),box(8,2,2,10,4,4)]);
  const cut=createBrainSlicer([mesh]).slice("axial",3).parts[0];
  assert.deepEqual(cut.closed.map(area).sort((a,b)=>a-b),[4,4,36]);
  assert.equal(cut.open.length,0); assert.equal(cut.segments.length/4,24);
});

test("coincident cap faces retain the perimeter and drop triangulation diagonals at both limits",()=>{
  const slicer=createBrainSlicer([box(-1,-1,-1,1,1,1)]);
  for (const offset of [-1,1]) {
    const cut=slicer.slice("coronal",offset).parts[0];
    assert.equal(cut.segments.length/4,4); assert.equal(cut.open.length,0);
    assert.equal(cut.closed.length,1); assert.equal(area(cut.closed[0]),4);
  }
  assert.equal(slicer.slice("coronal",1.01).parts[0].segments.length,0);
});

test("open sheets and tangent edges stay unfilled; isolated point contacts have no section area",()=>{
  const mesh={kind:"sheet",positions:Float32Array.of(0,0,0, 2,0,0, 1,2,2),indices:Uint16Array.of(0,1,2)};
  const slicer=createBrainSlicer([mesh]);
  for (const z of [0,1]) {
    const cut=slicer.slice("coronal",z).parts[0];
    assert.equal(cut.closed.length,0); assert.equal(cut.open.length,1); assert.equal(cut.open[0].length,4);
  }
  assert.equal(slicer.slice("coronal",2).parts[0].segments.length,0);
});

test("invalid atlas and plane inputs fail explicitly",()=>{
  assert.throws(()=>createBrainSlicer([]),TypeError);
  assert.throws(()=>createBrainSlicer([{positions:[1,2],indices:[0,1,2]}]),RangeError);
  assert.throws(()=>createBrainSlicer([{positions:[0,0,0],indices:[0,9,0]}]),RangeError);
  const slicer=createBrainSlicer([box(0,0,0,1,1,1)]);
  assert.throws(()=>slicer.bounds("toString"),RangeError);
  assert.throws(()=>slicer.slice("coronal",Infinity),RangeError);
});

function readAtlas() {
  const atlas=JSON.parse(readFileSync(new URL("../web/brain-anatomy.json",import.meta.url)));
  const decode=(s,T)=>new T(Uint8Array.from(Buffer.from(s,"base64")).buffer);
  return atlas.parts.map(p=>({kind:p.kind, positions:Float32Array.from(decode(p.positions,Int16Array),n=>n*.01),
    indices:decode(p.faces,Uint16Array)}));
}

test("archive contours reconstruct real cortical and arterial crossings with anatomical laterality",()=>{
  const parts=readAtlas(),slicer=createBrainSlicer(parts);
  const midsagittal=slicer.slice("sagittal",0);
  for (const kind of ["left","right"]) assert.equal(midsagittal.parts.find(p=>p.kind===kind).segments.length,0);
  const right=slicer.slice("sagittal",-25);
  assert.equal(right.parts.find(p=>p.kind==="left").segments.length,0);
  assert.ok(right.parts.find(p=>p.kind==="right").closed.some(ring=>area(ring)>700));
  const coronal=slicer.slice("coronal",15);
  for (const kind of ["left","right"]) {
    const cortex=coronal.parts.find(p=>p.kind===kind);
    assert.ok(cortex.closed.length>=8);
    assert.ok(cortex.closed.reduce((sum,path)=>sum+area(path),0)>2000);
  }
  assert.ok(coronal.parts.find(p=>p.kind==="artery").closed.length>30);

  // An independent 3D edge-plane intersection, before rasterization, at an
  // offset between atlas vertex coordinates: each atlas part is
  // compared in 2D so swapped dimensions and interpolated geometry are caught.
  const z=15.1234, actual=slicer.slice("coronal",z);
  const pointKey=(x,y)=>x.toFixed(3)+","+y.toFixed(3);
  function key(a,b) { return [a,b].sort().join("/"); }
  for (const [n,mesh] of parts.entries()) {
    const expected=new Set(), output=new Set(), positions=mesh.positions;
    for (let t=0;t<mesh.indices.length;t+=3) {
      const hits=[];
      for (let j=0;j<3;j++) {
        const i=mesh.indices[t+j]*3, k=mesh.indices[t+(j+1)%3]*3;
        if ((positions[i+2]<z)===(positions[k+2]<z)) continue;
        const fraction=(z-positions[i+2])/(positions[k+2]-positions[i+2]);
        const x=Math.fround(positions[i]+(positions[k]-positions[i])*fraction);
        const y=Math.fround(positions[i+1]+(positions[k+1]-positions[i+1])*fraction);
        hits.push(pointKey(x,y));
      }
      if(hits.length===2)expected.add(key(...hits));
    }
    const segments=actual.parts[n].segments;
    for(let i=0;i<segments.length;i+=4) output.add(key(pointKey(segments[i],segments[i+1]),pointKey(segments[i+2],segments[i+3])));
    assert.deepEqual(output,expected,mesh.kind);
  }
});
