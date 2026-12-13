import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {cardPosition} from "../web/lab-tour.js";
import {forearmGeometry,fittedCuff,wristFit,displayPoint} from "../web/organ-manikin.js";
import {lungGeometry} from "../web/organ-lungs.js";
import {DoubleSide,Mesh,MeshBasicMaterial,Raycaster,Vector3} from "../web/three.module.js";

const read=file=>{
  const bytes=readFileSync(new URL("../web/"+file,import.meta.url));
  return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
};

test("tour cards keep the selected control reachable in portrait, landscape and desktop views",()=>{
  for(const [width,height] of [[320,640],[375,667],[390,844],[844,390],[768,900],[1280,720],[1920,1080]]){
    const w=Math.min(width-24,352),h=222;
    for(let left=9;left+78<width;left+=53)for(let top=8;top+34<height;top+=41){
      const target={left,top,right:left+78,bottom:top+34};
      const p=cardPosition(target,w,h,width,height);
      assert.ok(p.x>=10&&p.x+w<=width-10&&p.y>=10&&p.y+h<=height-10);
      assert.ok(p.x>=target.right||p.x+w<=left||p.y>=target.bottom||p.y+h<=top);
      const span=p.side==="left"||p.side==="right"?h:w;
      assert.ok(p.tip>=18&&p.tip<=span-18);
    }
  }
});

test("the hand is an isolated registered surface and fits the virtual strap",async()=>{
  const hand=await forearmGeometry(read("forearm.bin"));
  const a=hand.attributes.position;
  assert.equal(a.count,5303);
  assert.equal(hand.index.count,3*10519);
  assert.ok(hand.index.array.every(i=>i>=0&&i<a.count));
  const transform=wristFit.rotation.clone().invert();
  const point=new Vector3();
  let within=0,max=0;
  for(let i=0;i<a.count;i++){
    point.fromBufferAttribute(a,i);
    assert.ok(point.x>165&&point.y<-482&&point.y>-960);
    point.sub(wristFit.origin).applyQuaternion(transform);
    if(Math.abs(point.y)<=11.5){
      within++;
      max=Math.max(max,Math.hypot(point.x/wristFit.width,point.z/wristFit.depth));
    }
  }
  assert.ok(within>50&&max>.90&&max<1,[within,max].join(" "));
  const bezel=displayPoint(20,9).sub(wristFit.origin).applyQuaternion(transform);
  assert.ok(bezel.distanceTo(new Vector3(20,9,wristFit.depth+7.7))<1e-6);
  hand.dispose();
});

test("the wrist viewer rejects unregistered or truncated forearm data",async()=>{
  const bytes=read("forearm.bin");
  await assert.rejects(forearmGeometry(bytes.slice(0,-1)),/Unexpected hand/);
  new Uint8Array(bytes)[36]^=1;
  await assert.rejects(forearmGeometry(bytes),/Unexpected hand/);
});

test("lung lighting is reproducible and preserves the recorded atlas coordinates",()=>{
  const bytes=read("lung-surfaces.bin");
  const parts=lungGeometry(bytes);
  const again=lungGeometry(bytes.slice(0));
  assert.equal(parts.length,9);
  const view=new DataView(bytes);
  let pos=4;
  for(const [index,g] of parts.entries()){
    const count=view.getUint32(pos,true),n=view.getUint32(pos+4,true);
    pos+=8;
    const {position,sky}=g.attributes;
    assert.equal(count,position.count);
    for(let k=0;k<count;k++)for(let j=0;j<3;j++)
      assert.ok(Math.abs(position.array[3*k+j]-.01*view.getInt16(pos+12*k+2*j,true))<.00002);
    pos+=count*12+n*2;
    if(index<5){
      assert.equal(sky.count,count);
      assert.ok(sky.array.every(v=>v>=0&&v<=1));
      assert.ok(sky.array.some(v=>v<.5)&&sky.array.some(v=>v>.95));
      assert.deepEqual(sky.array,again[index].attributes.sky.array);
    }else assert.equal(sky,undefined);
    g.dispose();again[index].dispose();
  }
  assert.equal(pos,bytes.byteLength);
});

test("the cuff follows the wrist without intersecting the skin or leaving a large gap",async()=>{
  const skin=await forearmGeometry(read("forearm.bin"));
  const material=new MeshBasicMaterial({side:DoubleSide}),ray=new Raycaster();
  const cuff=new Mesh(fittedCuff(skin),material);
  const centre=wristFit.origin;
  const hand=new Mesh(skin.translate(-centre.x,-centre.y,-centre.z)
    .applyQuaternion(wristFit.rotation.clone().invert()),material);
  // Probe off the mesh vertices and between sections in the atlas mm frame.
  for(const y of [-10.7,-9.27,-7.16,-3.14,.1,2.47,4,7.7,9.9,10.9]){
    for(let i=0;i<96;i++){
      const theta=(i+.35)*Math.PI/48;
      ray.set(new Vector3(0,y,0),new Vector3(Math.sin(theta),0,Math.cos(theta)));
      const surface=ray.intersectObject(hand),hits=ray.intersectObject(cuff);
      assert.equal(surface.length,1);
      assert.ok(surface[0].face.normal.dot(ray.ray.direction)>0,"skin normal points inwards");
      assert.equal(hits.length,2);
      const gap=hits[0].distance-surface[0].distance;
      const thickness=hits[1].distance-hits[0].distance;
      assert.ok(gap>.25&&gap<.8,"clearance "+gap);
      assert.ok(thickness>1.4&&thickness<2,"shell thickness "+thickness);
    }
  }
  skin.dispose();cuff.geometry.dispose();material.dispose();
});
