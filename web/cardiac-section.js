// Intersect the same indexed surfaces and relative morph targets rendered by the heart scene.
// Plane, basis and planar coordinates all use world units.
const SLABS = 24;
const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const sub = (a,b) => [a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const addScaled = (a,b,t) => [a[0]+b[0]*t,a[1]+b[1]*t,a[2]+b[2]*t];
const midpoint = (a,b) => addScaled(a,sub(b,a),.5);
const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit = a => a.map(v => v/Math.hypot(...a));

function readWorldPositions(attribute, matrix, translate, base) {
  const out = new Float64Array(attribute.count*3);
  for(let i=0;i<attribute.count;i++){
    const x=attribute.getX(i)-(base?.getX(i) || 0);
    const y=attribute.getY(i)-(base?.getY(i) || 0);
    const z=attribute.getZ(i)-(base?.getZ(i) || 0);
    const j=i*3;
    out[j]  =matrix[0]*x+matrix[4]*y+matrix[8]*z+(translate?matrix[12]:0);
    out[j+1]=matrix[1]*x+matrix[5]*y+matrix[9]*z+(translate?matrix[13]:0);
    out[j+2]=matrix[2]*x+matrix[6]*y+matrix[10]*z+(translate?matrix[14]:0);
  }
  return out;
}

function centroid(points) {
  const value=[0,0,0];
  for(let i=0;i<points.length;i+=3){
    value[0]+=points[i];value[1]+=points[i+1];value[2]+=points[i+2];
  }
  return value.map(v=>v/(points.length/3));
}

function makePreset(parts, name) {
  const find=n=>parts.find(p=>p.name.toLowerCase()===n);
  const mitral=find("mitral valve"), tricuspid=find("tricuspid valve");
  const lv=parts.find(p=>p.region==="left-ventricle");
  if(!mitral || !tricuspid || !lv){
    const center=centroid(parts[0].base);
    const values=parts[0].base;
    let radius=0;
    for(let i=0;i<values.length;i+=3)radius=Math.max(radius,
      Math.hypot(values[i]-center[0],values[i+1]-center[1],values[i+2]-center[2]));
    return {origin:center,right:[1,0,0],up:[0,1,0],normal:[0,0,1],travel:radius};
  }
  const m=centroid(mitral.base), t=centroid(tricuspid.base);
  // Average the most apical two percent. An isolated, unusually distant vertex
  // consequently cannot rotate the plane through the two AV valves.
  const apical=[];
  for(let i=0;i<lv.base.length;i+=3){
    const dx=lv.base[i]-m[0],dy=lv.base[i+1]-m[1],dz=lv.base[i+2]-m[2];
    apical.push({i,d:dx*dx+dy*dy+dz*dz});
  }
  apical.sort((a,b)=>b.d-a.d);
  const count=Math.max(1,Math.ceil(.02*apical.length)), apex=[0,0,0];
  for(let j=0;j<count;j++){
    const i=apical[j].i;
    for(let k=0;k<3;k++)apex[k]+=lv.base[i+k]/count;
  }
  const right=unit(sub(m,t)), base=midpoint(m,t);
  const length=Math.hypot(...sub(apex,m));
  if(name==="four-chamber"){
    const normal=unit(cross(right,sub(base,apex)));
    return {origin:base,right,up:unit(cross(normal,right)),normal,travel:length*.42};
  }
  const normal=unit(sub(apex,m));
  const across=unit(addScaled(right,normal,-dot(right,normal)));
  return {origin:midpoint(m,apex),right:across,up:unit(cross(normal,across)),normal,travel:length*.47};
}

function project(vertices, basis, relative) {
  const out=new Float64Array(vertices.length);
  const origin=relative?[0,0,0]:basis.origin;
  const axes=[basis.right,basis.up,basis.normal];
  for(let i=0;i<vertices.length;i+=3){
    const x=vertices[i]-origin[0],y=vertices[i+1]-origin[1],z=vertices[i+2]-origin[2];
    for(let k=0;k<3;k++)out[i+k]=x*axes[k][0]+y*axes[k][1]+z*axes[k][2];
  }
  return out;
}
function slab(offset, travel){
  return Math.max(0,Math.min(SLABS-1,Math.floor((offset/travel+1)*SLABS/2)));
}

function preparePart(part, basis, bounds) {
  const base=project(part.base,basis,false);
  const morphs=part.morphs.map(v=>project(v,basis,true));
  const indices=part.mesh.geometry.index.array, travel=basis.travel;
  const lows=new Float64Array(base.length/3),highs=new Float64Array(lows.length);
  const included=new Uint8Array(lows.length);
  // Conservative bounds for every allowed pose. A triangle can be skipped only
  // when none of its vertices could reach the slab in any combination of weights.
  for(let i=0;i<base.length;i+=3){
    let low=base[i+2],high=low;
    for(const m of morphs){
      low+=Math.min(0,m[i+2]);high+=Math.max(0,m[i+2]);
    }
    lows[i/3]=low;highs[i/3]=high;
  }
  const bins=Array.from({length:SLABS},()=>[]);
  for(let i=0;i<indices.length;i+=3){
    const a=indices[i],b=indices[i+1],c=indices[i+2];
    const low=Math.min(lows[a],lows[b],lows[c]),high=Math.max(highs[a],highs[b],highs[c]);
    if(low>travel || high< -travel)continue;
    included[a]=included[b]=included[c]=1;
    for(let j=slab(low,travel);j<=slab(high,travel);j++)bins[j].push(i);
  }
  // Include both ends of a crossing triangle even when both vertices lie
  // outside the sweep. The rectangular frame now bounds every plotted contour.
  for(let vertex=0;vertex<included.length;vertex++){
    if(!included[vertex])continue;
    const i=3*vertex;
    let minX=base[i],maxX=minX,minY=base[i+1],maxY=minY;
    for(const m of morphs){
      minX+=Math.min(0,m[i]);maxX+=Math.max(0,m[i]);
      minY+=Math.min(0,m[i+1]);maxY+=Math.max(0,m[i+1]);
    }
    bounds.minX=Math.min(bounds.minX,minX);bounds.maxX=Math.max(bounds.maxX,maxX);
    bounds.minY=Math.min(bounds.minY,minY);bounds.maxY=Math.max(bounds.maxY,maxY);
  }
  return {part,base,morphs,indices,bins:bins.map(b=>Uint32Array.from(b)),
    posed:new Float64Array(base.length),seen:new Uint32Array(base.length/3),stamp:0};
}

// Endpoints are welded in plane coordinates per named surface. glTF sometimes
// duplicates vertices along seams. Using the mesh index alone would split a loop
// at those seams. Coplanar patches contribute their boundary, never their triangulation.
function contourGraph(epsilon) {
  const byPoint=new Map(),nodes=[],edges=[],seenEdges=new Set(),patch=new Map();
  const node=(x,y)=>{
    const key=Math.round(x/epsilon)*4194304+Math.round(y/epsilon);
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

function slicePart(prepared,offset,basis,weldTolerance) {
  const {part,base,morphs,indices,bins,posed,seen}=prepared;
  const weights=part.mesh.morphTargetInfluences || [];
  const bounded=weights.every(w=>w>=0 && w<=1);
  const faces=bounded?bins[slab(offset,basis.travel)]:null;
  if(faces && faces.length===0)return [];
  const stamp=++prepared.stamp,eps=basis.travel*1e-10;
  const graph=contourGraph(weldTolerance);
  function pose(index){
    if(seen[index]===stamp)return;
    seen[index]=stamp;
    const j=3*index;
    let x=base[j],y=base[j+1],d=base[j+2]-offset;
    for(let k=0;k<morphs.length;k++){
      const w=weights[k];if(!w)continue;
      const m=morphs[k];x+=w*m[j];y+=w*m[j+1];d+=w*m[j+2];
    }
    posed[j]=x;posed[j+1]=y;posed[j+2]=Math.abs(d)<=eps?0:d;
  }
  const exact=i=>graph.node(posed[i],posed[i+1]);
  function crossing(i,j){
    const f=posed[i+2]/(posed[i+2]-posed[j+2]);
    return graph.node(posed[i]+(posed[j]-posed[i])*f,posed[i+1]+(posed[j+1]-posed[i+1])*f);
  }
  const count=faces?faces.length:indices.length/3;
  for(let fi=0;fi<count;fi++){
    const i=faces?faces[fi]:fi*3;
    const a=indices[i],b=indices[i+1],c=indices[i+2];
    pose(a);pose(b);pose(c);
    const ai=a*3,bi=b*3,ci=c*3;
    const da=posed[ai+2],db=posed[bi+2],dc=posed[ci+2];
    if(Math.min(da,db,dc)>0 || Math.max(da,db,dc)<0)continue;
    if(da===0 && db===0 && dc===0){
      const na=exact(ai),nb=exact(bi),nc=exact(ci);
      graph.connect(na,nb,true);graph.connect(nb,nc,true);graph.connect(nc,na,true);
      continue;
    }
    let first=-1,second=-1;
    // Non-coplanar triangle intersection has at most two distinct endpoints.
    const hit=id=>{if(first<0)first=id;else if(id!==first)second=id;};
    if(!da)hit(exact(ai));if(!db)hit(exact(bi));if(!dc)hit(exact(ci));
    if(da*db<0)hit(crossing(ai,bi));if(db*dc<0)hit(crossing(bi,ci));if(dc*da<0)hit(crossing(ci,ai));
    if(first>=0 && second>=0)graph.connect(first,second);
  }
  return graph.extract(part.name,part.region);
}

export function createSectionSampler(group, metadata=[], millimetersPerUnit) {
  const regions=new Map(metadata.map(p=>[p.name,p.region]));
  const meshes=[];
  group.traverse(mesh=>{
    if(mesh.isMesh && mesh.geometry?.attributes.position && mesh.geometry.index &&
        (!regions.size || regions.has(mesh.name)))meshes.push(mesh);
  });
  if(!meshes.length)throw new Error("The heart contains no indexed anatomical surfaces.");
  let parts=[], presets=new Map(), last=null, previousWeights=[];
  function updateWorldData(){
    group.updateWorldMatrix(true,true);
    if(parts.length && parts.every(p=>p.matrix.every((v,i)=>v===p.mesh.matrixWorld.elements[i])))return;
    parts=meshes.map(mesh=>{
      const g=mesh.geometry,matrix=mesh.matrixWorld.elements.slice(),pos=g.attributes.position;
      return {mesh,name:mesh.name,region:regions.get(mesh.name) || mesh.userData?.region || "other",matrix,
        base:readWorldPositions(pos,matrix,true),morphs:(g.morphAttributes.position || []).map(m=>
          readWorldPositions(m,matrix,false,g.morphTargetsRelative?null:pos))};
    });
    presets=new Map();last=null;
  }
  return {sample(view="four-chamber", depth=0){
    view=(view==="short" || view==="short-axis")?"short-axis":"four-chamber";
    depth=Math.max(-100,Math.min(100,Number(depth)||0));
    updateWorldData();
    const weights=[];
    for(const mesh of meshes)for(const w of mesh.morphTargetInfluences || [])weights.push(w);
    if(last && last.view===view && last.depth===depth && weights.length===previousWeights.length && weights.every((w,i)=>w===previousWeights[i]))return last;
    if(!presets.has(view)){
      const basis=makePreset(parts,view),bounds={minX:Infinity,maxX:-Infinity,minY:Infinity,maxY:-Infinity};
      const prepared=parts.map(p=>preparePart(p,basis,bounds));
      presets.set(view,{basis,bounds,prepared});
    }
    const {basis,bounds,prepared}=presets.get(view);
    const offset=basis.travel*depth/100;
    const frame={origin:addScaled(basis.origin,basis.normal,offset),right:basis.right,up:basis.up,normal:basis.normal};
    const plane={normal:basis.normal.map(x=>-x),constant:dot(frame.origin,frame.normal)};
    const epsilon=Math.max(bounds.maxX-bounds.minX,bounds.maxY-bounds.minY)*1e-6;
    const paths=prepared.flatMap(p=>slicePart(p,offset,basis,epsilon));
    const scale=Math.hypot(...parts[0].matrix.slice(0,3));
    previousWeights=weights;
    last={view,depth,offset,frame,plane,bounds,paths,regions:[...new Set(paths.map(p=>p.region))],
      mmPerWorldUnit:Number.isFinite(millimetersPerUnit)?millimetersPerUnit/scale:null};
    return last;
  }};
}

