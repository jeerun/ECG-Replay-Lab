import {Vector3} from "./three.module.js";

const MICRO = 1_000_000;

export function measuredContours(paths, parts) {
  const byName = new Map(parts.map(({name}, id) => [name, {
    id, name, segments:0, perimeter:0, bounds:null
  }]));
  for (const {name, points, closed} of paths) {
    const row = byName.get(name);
    if (!row || points.length < 4) continue;
    if (!row.bounds) row.bounds = [Infinity,Infinity,-Infinity,-Infinity];
    for (let i=0;i<points.length;i+=2) {
      const x=points[i], y=points[i+1], b=row.bounds;
      b[0]=Math.min(b[0],x); b[1]=Math.min(b[1],y);
      b[2]=Math.max(b[2],x); b[3]=Math.max(b[3],y);
      if (i===0 && !closed) continue;
      const j=(i+points.length-2)%points.length;
      row.perimeter+=Math.hypot(x-points[j],y-points[j+1]);
      row.segments++;
    }
  }
  return Array.from(byName.values());
}

// The guest receives posed vertices and topology. It must intersect the triangles itself.
export function encodeSection(heartGroup, parts, section, caseId=0) {
  const {origin,right,up,normal}=section.frame;
  heartGroup.updateWorldMatrix(true,true);
  const world=new Vector3(), byName=new Map();
  heartGroup.traverse(mesh=>{if (mesh.isMesh && mesh.geometry.index) byName.set(mesh.name,mesh);});
  const meshes=parts.map(({name})=>{
    const mesh=byName.get(name);
    if (!mesh) throw new Error("Missing atlas surface " + name);
    return mesh;
  });
  const size=meshes.reduce((n,m)=>n+16+12*m.geometry.attributes.position.count+4*m.geometry.index.count,12);
  const buffer=new ArrayBuffer(size), view=new DataView(buffer);
  new Uint8Array(buffer,0,8).set([69,67,71,83,76,67,49,0]);
  let offset=8;
  function word(n) { view.setUint32(offset,n,true); offset+=4; }
  function coordinate(value) { view.setInt32(offset,Math.round(value*MICRO),true); offset+=4; }
  word(meshes.length);
  meshes.forEach((mesh,index)=>{
    const geo=mesh.geometry,n=geo.attributes.position.count;
    word(caseId); word(index); word(n); word(geo.index.count/3);
    for(let i=0;i<n;i++) {
      mesh.getVertexPosition(i,world).applyMatrix4(mesh.matrixWorld);
      const x=world.x-origin[0], y=world.y-origin[1], z=world.z-origin[2];
      coordinate(x*right[0]+y*right[1]+z*right[2]);
      coordinate(x*up[0]+y*up[1]+z*up[2]);
      coordinate(x*normal[0]+y*normal[1]+z*normal[2]);
    }
    for(const vertex of geo.index.array) word(vertex);
  });
  return buffer;
}
