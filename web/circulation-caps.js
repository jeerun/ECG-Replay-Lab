import * as THREE from "./three.module.js";
import {planeAxes,sectionContours} from "./circulation-contours.js";

function contains(poly,p){
  let inside=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const a=poly[i],b=poly[j];
    if((a.y>p.y)!==(b.y>p.y) && p.x < a.x+(b.x-a.x)*(p.y-a.y)/(b.y-a.y))inside=!inside;
  }
  return inside;
}
// The section engine returns actual triangle intersections. A ring is capped
// only when closed. Match nested rings by parity so lumens remain open.
export function sectionCaps(parts,axis,offset){
  const {n,u,v,uSign}=planeAxes[axis];
  const meshes=[];
  for(const part of parts){
    const rings=[];
    for(const path of sectionContours(part,axis,offset)){
      if(!path.closed)continue;
      const points=[];
      for(let j=0;j<path.points.length;j+=2)points.push(new THREE.Vector2(path.points[j],path.points[j+1]));
      if(points.length && points[0].equals(points.at(-1)))points.pop();
      if(points.length<3)continue;
      const area=Math.abs(THREE.ShapeUtils.area(points));
      if(area>1e-5)rings.push({points,area,depth:0,parent:null});
    }
    rings.sort((a,b)=>b.area-a.area);
    const xyz=[],indices=[];
    for(let i=0;i<rings.length;i++){
      const ring=rings[i];
      for(let j=i-1;j>=0;j--)if(contains(rings[j].points,ring.points[0])){
        ring.parent=rings[j];ring.depth=ring.parent.depth+1;break;
      }
    }
    for(const ring of rings){
      if(ring.depth%2)continue;
      const holes=rings.filter(r=>r.parent===ring).map(r=>r.points);
      const faces=THREE.ShapeUtils.triangulateShape(ring.points,holes);
      const base=xyz.length/3;
      for(const group of [ring.points,...holes])for(const p of group){
        const pos=[0,0,0];pos[u]=p.x*uSign;pos[v]=p.y;
        pos[n]=offset+(part.deep ? .032 : part.kind==="artery" ? .020 : .010);
        xyz.push(...pos);
      }
      for(const face of faces)indices.push(base+face[0],base+face[1],base+face[2]);
    }
    if(!indices.length)continue;
    const g=new THREE.BufferGeometry().setAttribute("position",new THREE.Float32BufferAttribute(xyz,3));
    g.setIndex(indices);g.computeVertexNormals();
    const color=part.deep?part.color:({left:"#cdada2",right:"#cdada2",artery:"#c45648",stem:"#cdb6a2",cerebellum:"#c4a08f"}[part.kind]||"#bda79f");
    const material=new THREE.MeshBasicMaterial({color,side:THREE.DoubleSide});
    const mesh=new THREE.Mesh(g,material);
    mesh.name="Section of "+part.name;meshes.push(mesh);
  }
  return meshes;
}

