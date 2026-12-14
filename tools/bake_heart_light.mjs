// Bake two diffuse sky-visibility fields on the original CC BY 4.0 anatomy.
// Positions, triangles, model units and source attribution live in
// web/heart-anatomy.json. Only two scalar samples per vertex are exported.
// Run from the checkout with node tools/bake_heart_light.mjs --out NEW.bin.
import {readFileSync,writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import * as THREE from "../web/three.module.js";

const hash=bytes=>createHash("sha256").update(bytes).digest("hex");
const path=fileURLToPath(new URL("../web/heart-anatomy.json",import.meta.url));
const text=readFileSync(path,"utf8").replaceAll("\r\n","\n");
if(hash(text)!=="d0a13fcfb2898e7aa9d67881d96a173f3b3a8703ef39be85283ab79be09a5237")throw Error("Check cardiac atlas revision.");
const atlas=JSON.parse(text);
const replaced=new Set(["aortic valve","mitral valve","aortic arch","ascending aorta","descending aorta a"]);
const chambers=new Set(["heart right ventricle","right cardiac atrium","heart left ventricle"]);
const parts=atlas.parts.filter(p=>!replaced.has(p.name));
const count=parts.reduce((n,p)=>n+p.positions.length/3,0),steps=96,dim=768;
const xyz=new Float32Array(3*count),normals=new Float32Array(3*count);
const transformed=new Float32Array(3*count);
const depth=new Float32Array(dim*dim),opened=new Float32Array(dim*dim);
const weight=new Float64Array(count),sum=new Float64Array(2*count);
const box=new THREE.Box3();
let offset=0;
for(const p of parts){
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(p.positions,3));g.setIndex(p.indices);
  g.computeVertexNormals();g.computeBoundingBox();box.union(g.boundingBox);
  xyz.set(g.attributes.position.array,offset*3);normals.set(g.attributes.normal.array,offset*3);
  p.global=Uint32Array.from(p.indices,i=>(i+offset)*3);
  offset+=p.positions.length/3;
}
const mid=box.getCenter(new THREE.Vector3());
const scale=(dim-12)/box.getSize(new THREE.Vector3()).length();
const u=new THREE.Vector3(),v=new THREE.Vector3(),d=new THREE.Vector3(),up=new THREE.Vector3(0,1,0);
function project(){
  u.crossVectors(d,up).normalize();v.crossVectors(u,d);
  for(let i=0;i<xyz.length;i+=3){
    const a=xyz[i]-mid.x,b=xyz[i+1]-mid.y,c=xyz[i+2]-mid.z;
    transformed[i]=(u.x*a+u.y*b+u.z*c)*scale+dim*.5;
    transformed[i+1]=(v.x*a+v.y*b+v.z*c)*scale+dim*.5;
    transformed[i+2]=(d.x*a+d.y*b+d.z*c)*scale;
  }
}

function paint(p){
  const a=transformed,idx=p.global,keep=!chambers.has(p.name);
  for(let j=0;j<idx.length;j+=3){
    const i0=idx[j],i1=idx[j+1],i2=idx[j+2];
    const x=a[i0],y=a[i0+1],z=a[i0+2];
    const x1=a[i1],y1=a[i1+1],x2=a[i2],y2=a[i2+1];
    const dx1=x1-x,dy1=y1-y,dx2=x2-x,dy2=y2-y,det=dx1*dy2-dy1*dx2;
    if(Math.abs(det)<1e-5)continue;
    const l=Math.ceil(Math.min(x,x1,x2)),r=Math.floor(Math.max(x,x1,x2));
    const top=Math.ceil(Math.min(y,y1,y2)),bottom=Math.floor(Math.max(y,y1,y2));
    for(let py=top;py<=bottom;py++)for(let px=l;px<=r;px++){
      const s=((px-x)*dy2-(py-y)*dx2)/det,t=(dx1*(py-y)-dy1*(px-x))/det;
      if(s<0||t<0||s+t>1)continue;
      const k=py*dim+px,h=z+s*(a[i1+2]-z)+t*(a[i2+2]-z);
      if(h>depth[k])depth[k]=h;
      if(keep&&h>opened[k])opened[k]=h;
    }
  }
}

for(let sample=0;sample<steps;sample++){
  const h=1-(sample+.5)*2/steps,angle=sample*Math.PI*(3-Math.sqrt(5)),radius=Math.sqrt(1-h*h);
  d.set(radius*Math.cos(angle),h,radius*Math.sin(angle));project();
  depth.fill(-Infinity);opened.fill(-Infinity);
  for(const part of parts)paint(part);
  for(let i=0,j=0;i<xyz.length;i+=3,j++){
    const facing=d.x*normals[i]+d.y*normals[i+1]+d.z*normals[i+2];
    if(facing<=.08)continue;
    const pixel=Math.round(transformed[i])+dim*Math.round(transformed[i+1]);
    const z=transformed[i+2]+.92/facing;
    weight[j]+=facing;
    sum[2*j]+=facing*Math.max(0,1-Math.max(0,depth[pixel]-z)/2);
    sum[2*j+1]+=facing*Math.max(0,1-Math.max(0,opened[pixel]-z)/2);
  }
}

// A small mesh-local blur removes sampling noise without crossing tissue seams.
for(let i=0;i<sum.length;i++)sum[i]=weight[i>>1]?sum[i]/weight[i>>1]:.5;
for(let pass=0;pass<2;pass++){
  const next=new Float64Array(sum.length),n=new Uint32Array(count);
  for(const {global:idx} of parts)for(let j=0;j<idx.length;j+=3)for(let m=0;m<3;m++){
    const a=idx[j+m]/3,b=idx[j+(m+1)%3]/3,c=idx[j+(m+2)%3]/3;
    next[2*a]+=sum[2*b]+sum[2*c];
    next[2*a+1]+=sum[2*b+1]+sum[2*c+1];n[a]+=2;
  }
  for(let i=0;i<sum.length;i++)if(n[i>>1])sum[i]=.55*sum[i]+.45*next[i]/n[i>>1];
}
const file=Buffer.alloc(8+4*parts.length+sum.length);
file.write("HVL1",0,"ascii");file.writeUInt32LE(parts.length,4);
parts.forEach((p,j)=>file.writeUInt32LE(p.positions.length/3,8+4*j));
for(let i=0;i<sum.length;i++)file[8+4*parts.length+i]=Math.round(255*sum[i]);
if(process.argv.length!==4||process.argv[2]!=="--out")throw Error("Use --out NEW.bin");
writeFileSync(process.argv[3],file,{flag:"wx"});
console.log(count+" vertices, "+steps+" views per configuration, SHA-256 "+hash(file));
