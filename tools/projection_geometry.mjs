// Export both ends of the registered lung deformation to the mesh builder.
// Use the very same thorax fit, lobe surfaces and branch morphs as the viewer.
import fs from "node:fs";
import {endianness} from "node:os";
import {lungGeometry} from "../web/organ-lungs.js";
import {thorax,pulmonary,fitLungs} from "../web/continuity-scene.js";
import * as THREE from "../web/three.module.js";

function load(name){
  const a=fs.readFileSync(new URL("../web/"+name+".bin",import.meta.url));
  return a.buffer.slice(a.byteOffset,a.byteOffset+a.byteLength);
}

if(endianness()!=="LE")throw Error("The geometry exporter requires little endian arrays.");
const walls=await thorax(load("thorax"),false);
const lungs=lungGeometry(load("lung-surfaces")).map(g=>new THREE.Mesh(g));
const tree=await pulmonary(load("pulmonary"));
fitLungs(lungs,walls);
if(lungs.length<5||tree.length!==3)throw Error("Expected five lobes and three branch groups.");
const blocks=[];
for(const [i,m] of [...lungs.slice(0,5),...tree].entries()){
  const g=m.geometry,v=g.attributes.position,{scale:s,position:p}=m;
  const array=new Float64Array(v.count*6);
  for(let j=0;j<v.count;j++){
    const [x,y,z]=[v.getX(j),v.getY(j),v.getZ(j)];
    const r=1-THREE.MathUtils.smoothstep(y,-92,26);
    const offset=i<5?[r*x*.056*s.x,-15*r*s.y,r*z*.056*s.z]:
      [0,1,2].map(k=>g.morphAttributes.position[0].array[3*j+k]+g.morphAttributes.position[1].array[3*j+k]);
    array.set([x*s.x+p.x,y*s.y+p.y,z*s.z+p.z,...offset],j*6);
  }
  blocks.push(Buffer.from(new Uint32Array([v.count,g.index.count/3]).buffer),
    Buffer.from(array.buffer),Buffer.from(Uint32Array.from(g.index.array).buffer));
}
process.stdout.write(Buffer.concat(blocks));
