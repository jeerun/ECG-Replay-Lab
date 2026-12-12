import assert from "node:assert/strict";
import {test} from "node:test";
import {readFile, copyFile, mkdtemp, writeFile, unlink, rmdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {after} from "node:test";

const webFile=name=>new URL("../web/"+name,import.meta.url);
// Give browser .js modules their ESM semantics even on Node versions that
// require an explicit package type. The existing cadence tests use CommonJS.
const modules=await mkdtemp(join(tmpdir(),"ecg-section-test-"));
await writeFile(join(modules,"package.json"),'{"type":"module"}');
const names=["three.module.js","cardiac-model.js","cardiac-section.js","cardiac-scene.js","section-view.js"];
after(async()=>{
  for(const name of [...names,"package.json"])await unlink(join(modules,name));
  await rmdir(modules);
});
await Promise.all(names.map(name=>copyFile(webFile(name),join(modules,name))));
const load=name=>import(pathToFileURL(join(modules,name)).href);
const THREE=await load("three.module.js");
const {createCardiacScene}=await load("cardiac-scene.js");
const {createSectionSampler}=await load("cardiac-section.js");
const {sampleBeat}=await load("cardiac-model.js");

function makeCube() {
  const group=new THREE.Group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(2,2,2));
  mesh.name="test solid";group.add(mesh);
  return {group,mesh};
}
function area(path) {
  let sum=0;
  for(let i=0;i<path.points.length;i+=2){
    const j=(i+2)%path.points.length;
    sum+=path.points[i]*path.points[j+1]-path.points[j]*path.points[i+1];
  }
  return Math.abs(sum/2);
}
function close(a,b,e=1e-8) { assert.ok(Math.abs(a-b)<e,`${a} vs ${b}`); }

test("cut through an indexed cube joins duplicate seams, discards face diagonals, preserves scale",()=>{
  const {group}=makeCube();
  const slicer=createSectionSampler(group,[],100);
  for(const depth of [0,100/Math.sqrt(3),-100/Math.sqrt(3)]) {
    const result=slicer.sample("four-chamber",depth);
    assert.equal(result.paths.length,1);assert.equal(result.paths[0].closed,true);close(area(result.paths[0]),4);
    close(result.mmPerWorldUnit,100);
    for(let i=0;i<result.paths[0].points.length;i+=2){
      const [u,v]=result.paths[0].points.slice(i,i+2);
      assert.ok(Math.abs(Math.abs(u)-1)<1e-8 || Math.abs(Math.abs(v)-1)<1e-8);
    }
  }
  assert.equal(slicer.sample("four-chamber",100).paths.length,0);
  const before=slicer.sample("four-chamber",0);group.scale.setScalar(2);group.position.set(3,4,5);
  const after=slicer.sample("four-chamber",0);
  assert.notEqual(before,after);close(area(after.paths[0]),16);close(after.plane.constant,5);close(after.mmPerWorldUnit,50);
});

test("open surface borders remain open and supported absolute/relative poses match",()=>{
  const results=[];
  for(const relative of [false,true]){
    const group=new THREE.Group(),geometry=new THREE.BufferGeometry();
    const pos=[-1,-1,-1, 1,-1,-1, 1,1,1, -1,1,1];
    geometry.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));geometry.setIndex([0,1,2,0,2,3]);
    geometry.morphTargetsRelative=relative;
    geometry.morphAttributes.position=[new THREE.Float32BufferAttribute(pos.map((v,i)=>(relative?0:v)+(i%3===0?.4:0)),3)];
    const mesh=new THREE.Mesh(geometry);mesh.name="open";group.add(mesh);
    const sampler=createSectionSampler(group);
    const rest=sampler.sample();assert.equal(rest.paths.length,1);assert.equal(rest.paths[0].closed,false);
    assert.equal(sampler.sample(),rest);
    mesh.morphTargetInfluences[0]=.75;const moved=sampler.sample();
    assert.notEqual(moved,rest);assert.equal(moved.paths.length,1);assert.equal(moved.paths[0].closed,false);
    const minimum=p=>Math.min(...p.points.filter((v,i)=>i%2===0));
    results.push(minimum(moved.paths[0])-minimum(rest.paths[0]));
  }
  results.forEach(result=>close(result,.3,1e-7));
});

test("real tissue sections follow all morphed mesh-edge crossings in world space",async()=>{
  const asset=JSON.parse(await readFile(webFile("heart-anatomy.json"), "utf8"));
  const heart=createCardiacScene(asset);
  const sampler=createSectionSampler(heart.group,asset.parts,asset.millimetersPerUnit);
  const pos=new THREE.Vector3(),edge=new THREE.Vector3(),u=new THREE.Vector3(),v=new THREE.Vector3();
  const key=(name,x,y)=>name+"|"+Math.round(x*1e5)+"|"+Math.round(y*1e5);
  for(const [view,t,depth] of [["four-chamber",0,0],["short-axis",350,0],["four-chamber",267,37],["short-axis",400,-53]]){
    heart.frame(sampleBeat(t));
    const result=sampler.sample(view,depth);assert.equal(sampler.sample(view,depth),result);
    const origin=new THREE.Vector3(...result.frame.origin),normal=new THREE.Vector3(...result.frame.normal);
    u.fromArray(result.frame.right);v.fromArray(result.frame.up);
    close(u.dot(v),0);close(u.dot(normal),0);close(v.dot(normal),0);
    if(depth===0){
      assert.ok(result.regions.includes("left-ventricle") && result.regions.includes("right-ventricle"));
      if(view==="four-chamber"){
        assert.ok(result.regions.includes("left-atrium") && result.regions.includes("right-atrium"));
        for(const valve of ["tricuspid valve","mitral valve"])assert.ok(result.paths.some(p=>p.name===valve));
      }
    }
    const actual=new Set();
    for(const p of result.paths){
      for(let i=0;i<p.points.length;i+=2){
        const x=p.points[i],y=p.points[i+1];
        actual.add(key(p.name,x,y));pos.copy(origin).addScaledVector(u,x).addScaledVector(v,y);
        close(pos.dot(new THREE.Vector3(...result.plane.normal))+result.plane.constant,0);
      }
    }
    assert.ok(actual.size>100);
    // Independent exhaustive pass using Three.js getVertexPosition(), which
    // applies the renderer's own morph semantics. Check endpoints in both directions.
    const expected=new Set();
    heart.group.traverse(mesh=>{
      if(!mesh.isMesh)return;
      const g=mesh.geometry,verts=[],distances=[];
      for(let i=0;i<g.attributes.position.count;i++){
        const p=mesh.getVertexPosition(i,new THREE.Vector3()).applyMatrix4(mesh.matrixWorld);
        verts.push(p);distances.push(p.clone().sub(origin).dot(normal));
      }
      const inds=g.index.array;
      for(let i=0;i<inds.length;i+=3){
        const ids=[inds[i],inds[i+1],inds[i+2]];
        for(let j=0;j<3;j++){
          const a=ids[j],b=ids[(j+1)%3],da=distances[a],db=distances[b];
          if(da*db>=0)continue;
          edge.copy(verts[a]).lerp(verts[b],da/(da-db)).sub(origin);
          expected.add(key(mesh.name,edge.dot(u),edge.dot(v)));
        }
      }
    });
    // Endpoint welding can combine two neighboring source vertices less than
    // 1e-6 of the view width apart. Compare within that tolerance on the grid.
    function covered(k,set) {
      if(set.has(k))return true;
      const [name,x,y]=k.split("|");
      for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)
        if(set.has(name+"|"+(+x+dx)+"|"+(+y+dy)))return true;
      return false;
    }
    for(const k of actual)assert.ok(covered(k,expected),"spurious plane intersection "+k);
    for(const k of expected)assert.ok(covered(k,actual),"missing plane intersection "+k);
  }
});

