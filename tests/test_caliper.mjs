import assert from "node:assert/strict";
import {test,after} from "node:test";
import {readFile,copyFile,mkdtemp,writeFile,rm} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {pathToFileURL} from "node:url";

// The production modules run native in browsers. Older Node releases require
// an explicitly ESM directory for the .js dependencies.
const dir=await mkdtemp(join(tmpdir(),"ecg-transect-test-"));
after(()=>rm(dir,{recursive:true,force:true}));
const web=name=>new URL("../web/"+name,import.meta.url);
await writeFile(join(dir,"package.json"),'{"type":"module"}');
for (const name of ["caliper-geometry.js","three.module.js","section-view.js","cardiac-section.js","cardiac-model.js","cardiac-scene.js"]) {
  await copyFile(web(name),join(dir,name));
}
const source=name=>import(pathToFileURL(join(dir,name+".js")).href);
const {measureTransect,exampleTransect}=await source("caliper-geometry");
const ring=(x0,y0,x1,y1,name="surface")=>({name,closed:true,points:[x0,y0,x1,y0,x1,y1,x0,y1]});
const section=(...paths)=>({mmPerWorldUnit:2.5,paths});
const equal=(actual,expected,tol=1e-10)=>assert.ok(Math.abs(actual-expected)<=tol,`${actual} versus ${expected}`);
const square=section(ring(0,0,8,8));
const read=(s,a,b)=>measureTransect(s,"surface",[a,b]);

test("even-odd nested rings, disconnected components and overlapping named anatomy",()=>{
  const p=section(ring(0,0,8,8),ring(2,2,6,6),ring(3,3,5,5),ring(10,1,12,7),ring(-1,0,13,8,"other"));
  const found=read(p,[-1,4],[13,4]), reverse=read(p,[13,4],[-1,4]);
  assert.equal(found.status,"ok");
  equal(found.distanceMm,35);equal(found.coveredMm,20);equal(reverse.coveredMm,20);
  assert.equal(found.intervals.length,4);assert.equal(found.crossings.length,8);
  const abs=found.intervals.flat().map(t=>-1+14*t);
  [0,2,3,5,6,8,10,12].forEach((n,i)=>equal(abs[i],n));
  found.crossings.forEach((n,i)=>equal(1-n,reverse.crossings[7-i]));
});
test("finite segment clipped at endpoints, wholly inside, wholly outside, exact on-boundary endpoints",()=>{
  const inside=read(square,[2,2],[4,2]);
  assert.deepEqual(inside.intervals,[[0,1]]);assert.deepEqual(inside.crossings,[]);equal(inside.coveredMm,5);
  const partial=read(square,[3,2],[9,2]);
  equal(partial.coveredMm,12.5);assert.deepEqual(partial.crossings,[5/6]);
  const outside=read(square,[-3,-1],[9,-1]);
  assert.equal(outside.status,"ok");equal(outside.coveredMm,0);assert.deepEqual(outside.crossings,[]);
  const end=read(square,[0,2],[8,2]);
  assert.deepEqual(end.crossings,[0,1]);equal(end.coveredMm,20);
});
test("through a vertex, vertex tangency and coincident edge are distinct",()=>{
  const diagonal=read(square,[-1,-1],[9,9]);
  equal(diagonal.coveredMm,8*Math.SQRT2*2.5);
  assert.equal(diagonal.crossings.length,2);equal(diagonal.crossings[0],.1);equal(diagonal.crossings[1],.9);
  const tangent=read(square,[-1,1],[1,-1]);
  assert.equal(tangent.status,"ok");equal(tangent.coveredMm,0);assert.deepEqual(tangent.crossings,[]);
  const edge=read(square,[-1,0],[3,0]);
  assert.equal(edge.status,"boundary");assert.equal(edge.coveredMm,null);equal(edge.distanceMm,10);
  const far=read(square,[9,0],[10,0]);assert.equal(far.status,"ok");equal(far.coveredMm,0);
});
test("open or missing surface, bad calibration and degenerate endpoints do not yield a tissue length",()=>{
  const mixed=section(ring(0,0,8,8),{name:"surface",closed:false,points:[-8,20,6,14]});
  const open=read(mixed,[1,1],[4,5]);
  assert.equal(open.status,"open");assert.equal(open.coveredMm,null);equal(open.distanceMm,12.5);
  assert.equal(exampleTransect(mixed,"surface"),null);
  const missing=read(section(ring(0,0,8,8,"other")),[1,1],[4,5]);
  assert.equal(missing.status,"missing");assert.equal(missing.coveredMm,null);equal(missing.distanceMm,12.5);
  assert.equal(read({...square,mmPerWorldUnit:null},[0,0],[1,1]).status,"invalid");
  assert.equal(read(square,[0,0],[0,0]).coveredMm,null);
  assert.equal(read(square,[NaN,0],[1,1]).distanceMm,null);
});

// Independent point-membership oracle: the winding angle of each ring at a
// probe is ±2π inside and zero outside. No ray events or chord overlay inputs.
function insideByWinding(rings,x,y) {
  let inside=false;
  for(const {points:p} of rings){
    let angle=0;
    for(let i=0,j=p.length-2;i<p.length;j=i,i+=2){
      const ax=p[j]-x,ay=p[j+1]-y,bx=p[i]-x,by=p[i+1]-y;
      angle+=Math.atan2(ax*by-ay*bx,ax*bx+ay*by);
    }
    if(Math.abs(angle)>Math.PI)inside=!inside;
  }
  return inside;
}

test("both actual atlas poses at all nine planes agree with an independent winding oracle",async()=>{
  const {createSectionSampler}=await source("cardiac-section"),{createCardiacScene}=await source("cardiac-scene");
  const {sampleBeat}=await source("cardiac-model");
  const atlas=JSON.parse(await readFile(web("heart-anatomy.json"),"utf8"));
  const heart=createCardiacScene(atlas), sampler=createSectionSampler(heart.group,atlas.parts,atlas.millimetersPerUnit);
  const surface="heart left ventricle", pointsAtDepth=new Map();
  for (const t of [0,365]) {
    heart.frame(sampleBeat(t,90));
    for (const depth of [-48,-36,-24,-12,0,12,24,36,48]) {
      const pose=sampler.sample("short-axis",depth);
      if(t===0)pointsAtDepth.set(depth,exampleTransect(pose,surface));
      const endpoints=pointsAtDepth.get(depth),[a,b]=endpoints;
      const found=measureTransect(pose,surface,endpoints), rings=pose.paths.filter(p=>p.name===surface);
      assert.equal(found.status,"ok");assert.ok(found.intervals.length>=2);
      const probes=1200;
      let count=0;
      for(let i=0;i<probes;i++){
        const ratio=(i+.5)/probes;
        const hit=insideByWinding(rings,a[0]+ratio*(b[0]-a[0]),a[1]+ratio*(b[1]-a[1]));
        assert.equal(found.intervals.some(([lo,hi])=>lo<ratio && ratio<hi),hit);
        count+=Number(hit);
      }
      equal(found.coveredMm,found.distanceMm*count/probes,found.distanceMm*found.crossings.length/probes);
      // Projecting or cropping pixels does not participate in the measurement.
      assert.deepEqual(measureTransect({...pose,bounds:{minX:-10,maxX:5,minY:-1,maxY:10}},surface,endpoints),found);
      if(depth===0) {
        equal(found.distanceMm,74.0531132646,1e-8);
        equal(found.coveredMm,t===0?25.9532342001:22.0579081207,1e-8);
      }
    }
  }
});

