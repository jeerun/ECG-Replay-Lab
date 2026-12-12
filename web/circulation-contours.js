function contourGraph() {
  const byPoint=new Map(),nodes=[],edges=[],seenEdges=new Set(),patch=new Map();
  const node=(x,y)=>{
    const key=x+","+y;
    let id=byPoint.get(key);
    if(id===undefined){id=nodes.length;nodes.push({x,y,edges:[]});byPoint.set(key,id);}
    return id;
  };
  function connect(a,b,coplanar=false){
    if(a===b)return;
    const k=Math.min(a,b)*4294967296+Math.max(a,b);
    if(coplanar){
      if(patch.has(k))patch.delete(k);else patch.set(k,[a,b]);
      return;
    }
    if(seenEdges.has(k))return;
    seenEdges.add(k);
    const id=edges.length;edges.push({a,b,used:false});nodes[a].edges.push(id);nodes[b].edges.push(id);
  }
  function extract(name,region){
    for(const [a,b] of patch.values())connect(a,b);
    const paths=[];
    function follow(start,id){
      let current=start;
      const points=[nodes[current].x,nodes[current].y];
      while(id!==undefined){
        const edge=edges[id];edge.used=true;
        current=edge.a===current?edge.b:edge.a;
        if(current===start)break;
        points.push(nodes[current].x,nodes[current].y);
        // At a true non-manifold junction leave separate open paths for drawing.
        if(nodes[current].edges.length!==2)break;
        id=nodes[current].edges.find(i=>!edges[i].used);
      }
      if(points.length>=4)paths.push({name,region,points,closed:current===start});
    }
    nodes.forEach((n,id)=>{if(n.edges.length!==2)for(const e of n.edges)if(!edges[e].used)follow(id,e);});
    for(let i=0;i<edges.length;i++)if(!edges[i].used)follow(edges[i].a,i);
    return paths;
  }
  return {node,connect,extract};
}

export const planeAxes = {
  coronal:{n:2,u:0,v:1,uSign:1,edges:["R","L","S","I"]},
  axial:{n:1,u:0,v:2,uSign:1,edges:["R","L","A","P"]},
  sagittal:{n:0,u:2,v:1,uSign:-1,edges:["A","P","S","I"]}
};
const surfaces={
  left:["Left cortex","#b69d92"],right:["Right cortex","#b69d92"],
  cerebellum:["Cerebellum","#c29e88"],stem:["Brainstem","#c8b080"],artery:["Arteries","#d96755"]
};
let pending;
function unpack(encoded,Type) {
  return new Type(Uint8Array.from(atob(encoded),ch=>ch.charCodeAt(0)).buffer);
}
export function loadSectionAtlas() {
  if(!pending)pending=Promise.all(["brain-anatomy.json","circulation-deep.json"].map(async(name,index)=>{
    const r=await fetch(new URL(name,import.meta.url));
    if(!r.ok)throw Error("Could not load the brain section atlas.");
    const data=await r.json(), deep=index===1;
    if(deep ? data.schema!=="circulation-deep/v1" || data.mm_per_unit!==.01 : data.schema!=="bodyparts3d-brain/v1"){
      throw Error("Unsupported atlas coordinate system.");
    }
    return data.parts.map(p=>({...p,deep,name:deep?p.name:surfaces[p.kind][0],color:deep?p.color:surfaces[p.kind][1],
      positions:unpack(p.positions,Int16Array),faces:unpack(p.faces,Uint16Array)}));
  })).then(arr=>arr.flat()).catch(error=>{pending=null;throw error;});
  return pending;
}

// Plane classification stays on the original integer grid. Symmetric edge
// intersections give the same endpoint from either triangle sharing an edge.
export function sectionContours(part,axis,offset_mm) {
  const {n,u,v,uSign}=planeAxes[axis];
  const pos=part.positions,faces=part.faces,z=offset_mm*100,g=contourGraph();
  const vertex=i=>g.node(uSign*pos[i+u],pos[i+v]);
  function cross(a,b,da,db) {
    return g.node(uSign*(pos[a+u]*db-pos[b+u]*da)/(db-da),(pos[a+v]*db-pos[b+v]*da)/(db-da));
  }
  for(let f=0;f<faces.length;f+=3){
    const a=faces[f]*3,b=faces[f+1]*3,c=faces[f+2]*3;
    const da=pos[a+n]-z,db=pos[b+n]-z,dc=pos[c+n]-z;
    if(Math.min(da,db,dc)>0 || Math.max(da,db,dc)<0)continue;
    if(da===0 && db===0 && dc===0){
      const i=vertex(a),j=vertex(b),k=vertex(c);
      g.connect(i,j,true);g.connect(j,k,true);g.connect(k,i,true);continue;
    }
    const hits=[];
    if(!da)hits.push(vertex(a));if(!db)hits.push(vertex(b));if(!dc)hits.push(vertex(c));
    if(da*db<0)hits.push(cross(a,b,da,db));if(db*dc<0)hits.push(cross(b,c,db,dc));if(dc*da<0)hits.push(cross(c,a,dc,da));
    if(hits.length===2)g.connect(hits[0],hits[1]);
  }
  const paths=g.extract(part.name,part.kind);
  for(const path of paths)path.points=path.points.map(x=>x/100);
  return paths;
}
