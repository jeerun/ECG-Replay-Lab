import * as THREE from "./three.module.js";
import {sectionEdgeColor} from "./section-view.js";

const tissue={
  "left-ventricle": ["#b65b51",2],
  "right-ventricle":["#a54d49",2],
  "left-atrium":    ["#ad6865",1],
  "right-atrium":   ["#955764",1],
  vessel:          ["#9e6871",0],
  valve:           ["#b9a28c",0],
  other:           ["#ac7164",0]
};
function vascularColor(name) {
  const n=name.toLowerCase();
  if (/pulmonary.*vein/.test(n)) return "#b87169";
  if (/pulmon.*arter|pulmon.*trunk|vena cava|caval|coronary sinus|vein|venous/.test(n)) return "#657d9b";
  if (/aort/.test(n)) return "#b86b59";
  return "#b45247";
}

function smooth(lo,hi,x) {
  const t=THREE.MathUtils.clamp((x-lo)/(hi-lo),0,1);
  return t*t*(3-2*t);
}
function makeWallMotion(parts,chambers) {
  const piece=name=>parts.find(p=>p.name.toLowerCase()===name);
  const midpoint=part=>part.geometry.boundingBox.getCenter(new THREE.Vector3());
  const base=new THREE.Vector3();
  const basal=parts.filter(p=>p.region==="valve");
  for(const p of basal)base.add(midpoint(p));
  if(basal.length)base.divideScalar(basal.length);else chambers.getCenter(base);
  const lv=parts.find(p=>p.region==="left-ventricle");
  const muscle=lv || parts[0],vertices=muscle.geometry.attributes.position;
  const points=[],v=new THREE.Vector3();
  for(let i=0;i<vertices.count;i++){
    v.fromBufferAttribute(vertices,i);points.push({index:i,distance:v.distanceToSquared(base)});
  }
  points.sort((a,b)=>b.distance-a.distance);
  const n=Math.max(1,Math.ceil(points.length*.02)),apex=new THREE.Vector3();
  for(let i=0;i<n;i++)apex.add(v.fromBufferAttribute(vertices,points[i].index));
  apex.divideScalar(n);
  const axis=apex.clone().sub(base),length=Math.max(.001,axis.length());axis.divideScalar(length);
  const chamberHeight=chambers.max.y-chambers.min.y,central=chambers.getCenter(new THREE.Vector3());
  const atria=parts.filter(p=>p.region.endsWith("atrium")).map(p=>({
    center:midpoint(p),radius:p.geometry.boundingBox.getSize(new THREE.Vector3()).multiplyScalar(.62)
  }));
  const cava=piece("inferior vena cava a"),cavaTip=new THREE.Vector3();
  if(cava){
    const a=cava.geometry.attributes.position;let lowest=Infinity;
    for(let i=0;i<a.count;i++)if(a.getY(i)<lowest){lowest=a.getY(i);cavaTip.fromBufferAttribute(a,i);}
  }
  const rad=new THREE.Vector3(),diff=new THREE.Vector3(),spin=new THREE.Vector3();
  function offsets(p,out) {
    const [shortening,twist,kick]=out;
    diff.copy(p).sub(base);
    const axial=diff.dot(axis),u=axial/length;
    rad.copy(diff).addScaledVector(axis,-axial);
    // One displacement field spans walls, valves and their vessel attachments.
    // The terminal caval segment and superior mediastinal vessels remain fixed.
    const superior=1-smooth(central.y+.18*chamberHeight,central.y+.5*chamberHeight,p.y);
    const caval=cava?smooth(.10*length,.48*length,p.distanceTo(cavaTip)):1;
    const envelope=superior*caval*(1-smooth(.79,1.18,rad.length()/length));
    const vent=envelope*smooth(-.24,.18,u);
    const level=THREE.MathUtils.clamp(u,0,1);
    const radialGain=.16*(.8+.2*Math.sin(Math.PI*level));
    shortening.copy(rad).multiplyScalar(-radialGain*vent);
    shortening.addScaledVector(axis,.145*length*(.78-level)*vent);
    const spinAngle=.18*smooth(-.04,.95,u)*vent;
    spin.crossVectors(axis,rad);
    twist.copy(rad).multiplyScalar(Math.cos(spinAngle)-1).addScaledVector(spin,Math.sin(spinAngle));
    kick.set(0,0,0);
    for(const atrium of atria){
      diff.subVectors(atrium.center,p);
      const r=atrium.radius;
      const d2=(diff.x/r.x)**2+(diff.y/r.y)**2+(diff.z/r.z)**2;
      kick.addScaledVector(diff,.135*Math.exp(-.65*d2)*envelope);
    }
    return out;
  }
  return offsets;
}
function installMotion(geometry,offsets) {
  const positions=geometry.attributes.position,normals=geometry.attributes.normal;
  const targets=Array.from({length:3},()=>new THREE.Float32BufferAttribute(new Float32Array(positions.count*3),3));
  const point=new THREE.Vector3(),deltas=targets.map(()=>new THREE.Vector3());
  for(let i=0;i<positions.count;i++){
    point.fromBufferAttribute(positions,i);offsets(point,deltas);
    for(let j=0;j<targets.length;j++){const d=deltas[j];targets[j].setXYZ(i,d.x,d.y,d.z);}
  }
  geometry.morphTargetsRelative=true;geometry.morphAttributes.position=targets;
  geometry.morphAttributes.normal=targets.map(target=>{
    // Three.js uses the same morphs for the displayed surface, cut plane and shadow pass.
    const posed=positions.clone();
    for(let i=0;i<posed.count;i++)posed.setXYZ(i,positions.getX(i)+target.getX(i),positions.getY(i)+target.getY(i),positions.getZ(i)+target.getZ(i));
    const temp=new THREE.BufferGeometry().setAttribute("position",posed).setIndex(geometry.index);
    temp.computeVertexNormals();
    const changed=temp.attributes.normal;
    for(let i=0;i<changed.count;i++)changed.setXYZ(i,changed.getX(i)-normals.getX(i),changed.getY(i)-normals.getY(i),changed.getZ(i)-normals.getZ(i));
    temp.dispose();return changed;
  });
  geometry.computeBoundingSphere();
}
function surfaceMaterial(name,region,center,size,uniforms) {
  const internal=/septum|papillary/i.test(name);
  const [base,component]=internal ? ["#b37a6c",2] : tissue[region] || tissue.other;
  const vessel=region==="vessel",valve=region==="valve";
  const mat=new THREE.MeshPhysicalMaterial({color:vessel?vascularColor(name):base,
    roughness:vessel ? .41 : valve ? .61 : .53,metalness:0,clearcoat:vessel ? .30 : valve ? .08 : .16,
    clearcoatRoughness:vessel ? .30 : .43,side:THREE.DoubleSide});
  // Regional fronts are teaching overlays on the imported surfaces. Progress is sampled
  // from the same beat model as the ECG, and is never inferred from mesh color.
  mat.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,uniforms,{tissueType:{value:component},modelMid:{value:center},modelSpan:{value:size}});
    shader.vertexShader=shader.vertexShader.replace("#include <common>",`#include <common>
      varying vec3 localAnatomy;
      uniform vec3 modelMid;
      uniform vec3 modelSpan;`).replace("#include <begin_vertex>",`#include <begin_vertex>
      localAnatomy=(position-modelMid)*2.0/modelSpan;`);
    shader.fragmentShader=shader.fragmentShader.replace("#include <common>",`#include <common>
      varying vec3 localAnatomy;
      uniform float atrialTime;
      uniform float ventricularTime;
      uniform float recoveryTime;
      uniform float tissueType;
      uniform float mapOpacity;`).replace("#include <color_fragment>",`#include <color_fragment>
      vec3 p=localAnatomy;
      float t=tissueType<1.5?atrialTime:ventricularTime;
      float arrival=tissueType<1.5
        ? clamp(length((p-vec3(-0.52,0.64,0.16))*vec3(.62,.81,.28)),0.015,.98)
        : clamp(.02+length((p-vec3(.10,-.90,.03))*vec3(.28,.59,.22)),.02,.98);
      float recovered=clamp(.10+.62*(p.y+.82)/1.35+.11*(1.0-p.x),.02,.97);
      float band=exp(-pow((t-arrival)/.058,2.0))*step(.001,t)*(1.0-step(.999,t));
      float repol=exp(-pow((recoveryTime-recovered)/.085,2.0))*step(.001,recoveryTime)*(1.0-step(.999,recoveryTime))*step(1.5,tissueType);
      float excited=smoothstep(arrival-.03,arrival+.03,t)*(1.0-smoothstep(recovered-.05,recovered+.05,recoveryTime));
      float muscle=float(tissueType>.5);
      // Low-contrast, model-space grain stays attached to the deformed myocardium.
      float fiber=171.0*(p.y+.20*p.x+.115*sin(2.8*p.z+1.9*p.x))+2.4*sin(20.0*p.z+13.0*p.x);
      float grain=(.58*sin(fiber)+.27*sin(1.71*fiber+9.0*p.x)+.15*sin(38.0*p.x-96.0*p.z))
        *(1.0-smoothstep(1.0,3.0,fwidth(fiber)));
      float toneVariation=sin(4.1*p.x+3.7*p.y)*sin(3.3*p.z-2.1*p.x);
      diffuseColor.rgb*=1.0+muscle*(.019*grain+.041*toneVariation);
      float tissueWeight=muscle*mapOpacity;
      diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(1.13,.92,.82),excited*tissueWeight);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(1.0,.67,.22),band*.87*tissueWeight);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.29,.78,.69),.78*repol*tissueWeight);
    `).replace("#include <emissivemap_fragment>",`#include <emissivemap_fragment>
      totalEmissiveRadiance+=tissueWeight*(band*vec3(.50,.22,.035)+repol*vec3(.05,.18,.14));`);
  };
  mat.customProgramCacheKey=()=>"teaching-surface-v1";
  return mat;
}
function anchor(parts,region,right) {
  const meshes=parts.filter(p=>p.region===region || p.name.toLowerCase()===region);
  if (!meshes.length)return null;
  const box=new THREE.Box3();
  meshes.forEach(p=>box.union(p.geometry.boundingBox));
  const mid=box.getCenter(new THREE.Vector3()),size=box.getSize(new THREE.Vector3());
  let score=-Infinity,point=null;
  for (const part of meshes) {
    const a=part.geometry.attributes.position;
    for(let i=0;i<a.count;i++) {
      const x=a.getX(i),y=a.getY(i),z=a.getZ(i);
      const candidate=1.4*(z-mid.z)/Math.max(.001,size.z)+.65*right*(x-mid.x)/Math.max(.001,size.x)-1.4*Math.abs((y-mid.y)/Math.max(.001,size.y));
      if(candidate>score){score=candidate;point=[x,y,z];}
    }
  }
  return point;
}
function sectionLocator() {
  const group=new THREE.Group();
  group.name="Section locator";
  group.matrixAutoUpdate=false;
  const plate=new THREE.Mesh(new THREE.PlaneGeometry(1,1),new THREE.MeshBasicMaterial({
    color:0x8dd8ca,opacity:.075,transparent:true,depthWrite:false,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1
  }));
  plate.name="Section plane";plate.renderOrder=2;group.add(plate);
  const corners=new THREE.BufferGeometry().setFromPoints([
    new THREE.Vector3(-.5,-.5,0),new THREE.Vector3(.5,-.5,0),
    new THREE.Vector3(.5,.5,0),new THREE.Vector3(-.5,.5,0)
  ]);
  const rim=new THREE.LineLoop(corners,new THREE.LineBasicMaterial({color:0x9dd8ca,opacity:.75,transparent:true,depthWrite:false}));
  rim.name="Section plane frame";rim.renderOrder=3;group.add(rim);
  const edgeGeom=new THREE.BufferGeometry(),edgeMat=new THREE.LineBasicMaterial({vertexColors:true,depthWrite:false});
  const edges=new THREE.LineSegments(edgeGeom,edgeMat);edges.name="Section intersections";edges.renderOrder=4;
  edges.frustumCulled=false;group.add(edges);
  const right=new THREE.Vector3(),up=new THREE.Vector3(),normal=new THREE.Vector3(),origin=new THREE.Vector3();
  const basis=new THREE.Matrix4(),rgb=new THREE.Color();
  let capacity=0;
  function update(slice,selection) {
    right.fromArray(slice.frame.right);up.fromArray(slice.frame.up);normal.fromArray(slice.frame.normal);
    basis.makeBasis(right,up,normal).setPosition(origin.fromArray(slice.frame.origin));
    group.parent.updateWorldMatrix(true,false);
    group.matrix.copy(group.parent.matrixWorld).invert().multiply(basis);
    group.matrixWorldNeedsUpdate=true;
    const b=slice.bounds,midX=(b.minX+b.maxX)/2,midY=(b.minY+b.maxY)/2;
    for(const o of [plate,rim]){o.position.set(midX,midY,0);o.scale.set(b.maxX-b.minX,b.maxY-b.minY,1);}
    const count=slice.paths.reduce((sum,p)=>sum+2*Math.max(0,p.points.length/2-(p.closed?0:1)),0);
    if(count>capacity){
      capacity=Math.max(count,capacity*2,256);
      edgeGeom.dispose();
      for(const key of ["position","color"]) edgeGeom.setAttribute(key,
        new THREE.BufferAttribute(new Float32Array(capacity*3),3).setUsage(THREE.DynamicDrawUsage));
    }
    let n=0;
    const pos=edgeGeom.attributes.position,col=edgeGeom.attributes.color;
    for(const path of slice.paths){
      const points=path.points;
      if(points.length<4)continue;
      rgb.set(selection===path.name?"#fff1c0":sectionEdgeColor(path.name,path.region));
      if(selection && selection!==path.name)rgb.multiplyScalar(.50);
      const stop=points.length-(path.closed?0:2);
      for(let i=0;i<stop;i+=2){
        const j=(i+2)%points.length;
        pos.setXYZ(n,points[i],points[i+1],0);col.setXYZ(n++,rgb.r,rgb.g,rgb.b);
        pos.setXYZ(n,points[j],points[j+1],0);col.setXYZ(n++,rgb.r,rgb.g,rgb.b);
      }
    }
    if(pos){pos.needsUpdate=true;col.needsUpdate=true;}
    edgeGeom.setDrawRange(0,n);
  }
  return {group,update};
}

export function createCardiacScene(asset) {
  if (!Array.isArray(asset.parts) || !asset.parts.length) throw new Error("The cardiac anatomy geometry is unavailable.");
  const group=new THREE.Group(),body=new THREE.Group(),bounds=new THREE.Box3(),pieces=[];
  group.add(body);
  for(const part of asset.parts){
    if(!part.positions?.length || !part.indices?.length)continue;
    const geo=new THREE.BufferGeometry();
    geo.setAttribute("position",new THREE.Float32BufferAttribute(part.positions,3));
    geo.setIndex(part.indices);
    if(part.normals?.length===part.positions.length)geo.setAttribute("normal",new THREE.Float32BufferAttribute(part.normals,3));
    else geo.computeVertexNormals();
    geo.computeBoundingBox();geo.computeBoundingSphere();bounds.union(geo.boundingBox);
    pieces.push({name:part.name,region:part.region,geometry:geo});
  }
  if(bounds.isEmpty())throw new Error("The cardiac anatomy contains no renderable surfaces.");
  const center=bounds.getCenter(new THREE.Vector3()),size=bounds.getSize(new THREE.Vector3()),scale=2.25/Math.max(size.y,size.x*.87);
  size.set(Math.max(.001,size.x),Math.max(.001,size.y),Math.max(.001,size.z));
  const chamberBounds=new THREE.Box3();
  for (const p of pieces) if (p.region.includes("atrium") || p.region.includes("ventricle")) chamberBounds.union(p.geometry.boundingBox);
  if (chamberBounds.isEmpty()) chamberBounds.copy(bounds);
  const chamberCenter=chamberBounds.getCenter(new THREE.Vector3()),chamberSpan=chamberBounds.getSize(new THREE.Vector3());
  const uniforms={atrialTime:{value:0},ventricularTime:{value:0},recoveryTime:{value:0},mapOpacity:{value:1}};
  const displacement=makeWallMotion(pieces,chamberBounds),weights=[0,0,0],animated=[];
  const wallMaterials=[];
  const cutPlane=new THREE.Plane(new THREE.Vector3(0,0,-1),(chamberCenter.z-center.z)*scale+.02);
  for(const part of pieces) {
    installMotion(part.geometry,displacement);
    const mesh=new THREE.Mesh(part.geometry,surfaceMaterial(part.name,part.region,chamberCenter,chamberSpan,uniforms));
    animated.push(mesh);mesh.name=part.name;mesh.castShadow=true;mesh.receiveShadow=true;body.add(mesh);
    if (part.region.includes("ventricle") || part.region.includes("atrium"))wallMaterials.push(mesh.material);
  }
  body.position.copy(center).multiplyScalar(-scale);body.scale.setScalar(scale);
  const labels=[];
  for(const [region,name,dir] of [["right-atrium","Right atrium",-1],["left-atrium","Left atrium",1],
      ["right-ventricle","Right ventricle",-1],["left-ventricle","Left ventricle",1],["interventricular septum","Interventricular septum",1],["tricuspid valve","Tricuspid valve",-1]]) {
    const at=anchor(pieces,region,dir);
    if(!at)continue;
    const rest=new THREE.Vector3(...at),bent=new THREE.Vector3(),delta=[new THREE.Vector3(),new THREE.Vector3(),new THREE.Vector3()];
    displacement(rest,delta);
    const position=()=>{
      bent.copy(rest);
      for(let i=0;i<weights.length;i++)bent.addScaledVector(delta[i],weights[i]);
      return bent.sub(center).multiplyScalar(scale);
    };
    const interior=region==="interventricular septum" || region==="tricuspid valve";
    labels.push({text:name,position,side:dir,cut:interior,family:interior?null:region.includes("atrium")?"atrial":"ventricular"});
  }
  let slicer=null,locator=null,sectionOn=false,lastSlice=null,lastSelection=null;
  const sectionClip=new THREE.Plane();
  function disableSection() {
    if(!sectionOn)return;
    sectionOn=false;locator.group.visible=false;lastSlice=null;lastSelection=null;
    for (const mesh of animated){mesh.material.clippingPlanes=[];mesh.material.clipShadows=false;mesh.material.emissive.set(0);mesh.material.needsUpdate=true;}
  }
  const sourceDescriptions=pieces.map(({name,region})=>({name,region}));
  return {group,labels,sourceDescriptions,view:{eye:[-1.15,1.1,3.55],target:[0,-.03,0]},
    prepareSections(createSampler) {
      if(slicer)return;
      group.updateWorldMatrix(true,true);
      slicer=createSampler(group,pieces,asset.millimetersPerUnit);
      locator=sectionLocator();group.add(locator.group);locator.group.visible=false;
    },
    sampleSection(preset,depth,selected){
      if(!slicer)return null;
      if(!sectionOn){
        sectionOn=true;locator.group.visible=true;
        for(const mesh of animated){mesh.material.clippingPlanes=[sectionClip];mesh.material.clipShadows=true;mesh.material.needsUpdate=true;}
      }
      group.updateWorldMatrix(true,true);
      const slice=slicer.sample(preset,depth);
      sectionClip.normal.fromArray(slice.plane.normal);sectionClip.constant=slice.plane.constant;
      if(lastSlice!==slice || lastSelection!==selected){
        locator.update(slice,selected);
        if(lastSelection!==selected)for(const mesh of animated)mesh.material.emissive.set(mesh.name===selected?0x332214:0);
        lastSlice=slice;lastSelection=selected;
      }
      return slice;
    },disableSection,setActivationMap(enabled){uniforms.mapOpacity.value=enabled?1:0;},setCutaway(enabled){
    for (const mat of wallMaterials) {mat.clippingPlanes=enabled?[cutPlane]:[];mat.clipShadows=enabled;mat.needsUpdate=true;}
  },frame(sample){
    uniforms.atrialTime.value=sample.atrialProgress;uniforms.ventricularTime.value=sample.ventricularProgress;uniforms.recoveryTime.value=sample.recoveryProgress;
    const sinceQrs=sample.timeMs-sample.qrsOnsetMs;
    weights[0]=smooth(25,160,sinceQrs)*(1-smooth(190,375,sinceQrs));
    weights[1]=smooth(39,170,sinceQrs)*(1-smooth(178,310,sinceQrs));
    weights[2]=smooth(43,108,sample.timeMs)*(1-smooth(115,187,sample.timeMs));
    for(const mesh of animated) {
      for(let i=0;i<weights.length;i++)mesh.morphTargetInfluences[i]=weights[i];
    }
  }};
}

