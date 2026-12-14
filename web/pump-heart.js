import {surfaceBytes} from "./organ-assets.js";
import * as THREE from "./three.module.js";
import {OrbitControls} from "./OrbitControls.js";
import {createCardiacScene} from "./cardiac-scene.js";

const vec = (x=0,y=0,z=0) => new THREE.Vector3(x,y,z);
const clamp = THREE.MathUtils.clamp;
const routeColor = {mitral:0x74e4de, aortic:0xffb05e};
const valveNames = ["mitral","aortic"];

export function createPumpBeatSampler(run, origin = {}) {
  const rows=run.samples, integral={mitral:[origin.mitral ?? 0],aortic:[origin.aortic ?? 0]};
  for(const valve of valveNames) {
    const q=valve+"_ml_s", data=integral[valve];
    for(let i=1;i<rows.length;i++){
      const delta=(rows[i].time_ms-rows[i-1].time_ms)/1000;
      data.push(data[i-1]+(rows[i-1][q]+rows[i][q])*.5*delta);
    }
  }
  return time=>{
    const t=clamp(Number(time)||0,rows[0].time_ms,rows.at(-1).time_ms);
    let lo=0,hi=rows.length-1;
    while(hi-lo>1){const mid=(lo+hi)>>1;if(rows[mid].time_ms<=t)lo=mid;else hi=mid;}
    if(rows[hi].time_ms===t)lo=hi;
    const a=rows[lo],b=rows[hi],f=(t-a.time_ms)/(b.time_ms-a.time_ms||1);
    const interpolate=key=>THREE.MathUtils.lerp(a[key],b[key],f);
    // Fixed model-volume anchors keep the amplitude of different resistance runs comparable.
    const volume=interpolate("lv_ml"),shortening=clamp((131-volume)/74,0,1.13);
    const frame={volume,shortening,twist:shortening*.85};
    // The native solver publishes valve edges at its integration resolution,
    // which can be finer than the sampled waveforms.
    const gates={mitral:Boolean(rows[0].mitral_open),aortic:Boolean(rows[0].aortic_open)};
    for(const event of run.events){
      if(event.time_ms>t)break;
      const [valve,motion]=event.kind.split("_");
      gates[valve]=motion==="open";
    }
    for(const valve of valveNames) {
      const key=valve+"_ml_s",open=gates[valve];
      const q=open?Math.max(0,interpolate(key)):0;
      frame[valve]={open,q,travel:integral[valve][lo]+(t-a.time_ms)/1000*(a[key]+interpolate(key))*.5};
    }
    return frame;
  };
}

function average(mesh, predicate=()=>true) {
  const attr=mesh.geometry.attributes.position, point=vec(), out=vec();let n=0;
  for(let i=0;i<attr.count;i++){point.fromBufferAttribute(attr,i);if(predicate(point)){out.add(point);n++;}}
  return n?out.divideScalar(n):mesh.geometry.boundingBox.getCenter(out);
}

// Sample the same morph displacement as the imported surfaces, near each path landmark.
function bindLandmark(position, meshes) {
  const nearest=[],p=vec();
  for(const m of meshes) {
    const pos=m.geometry.attributes.position;
    for(let i=0;i<pos.count;i+=4){
      const d=p.fromBufferAttribute(pos,i).distanceToSquared(position);
      if(nearest.length===4 && d>=nearest[3].d)continue;
      nearest.push({d,i,m});nearest.sort((a,b)=>a.d-b.d);nearest.length=Math.min(nearest.length,4);
    }
  }
  const d0=vec(),d1=vec();let sum=0;
  for(const {m,i,d} of nearest){
    const w=1/Math.max(.000003,d);
    const targets=m.geometry.morphAttributes.position;
    d0.addScaledVector(p.fromBufferAttribute(targets[0],i),w);
    d1.addScaledVector(p.fromBufferAttribute(targets[1],i),w);sum+=w;
  }
  d0.divideScalar(sum||1);d1.divideScalar(sum||1);
  return (frame,out)=>out.copy(position).addScaledVector(d0,frame.shortening).addScaledVector(d1,frame.twist);
}

// Smooth texture in the undeformed surface frame. These variations have no
// physiological meaning and stay attached to each wall as the heart moves.
const wallGrain=`
 float myocardiumSeed(vec3 p){
   p=fract(p*vec3(.1031,.1030,.0973));
   p+=dot(p,p.yzx+33.33);
   return fract((p.x+p.y)*p.z);
 }
 float wallNoise(vec3 p){
   vec3 cell=floor(p);
   vec3 a=fract(p);a=a*a*(3.-2.*a);
   vec2 d=vec2(0.,1.);
   return mix(
     mix(mix(myocardiumSeed(cell),myocardiumSeed(cell+d.yxx),a.x),
         mix(myocardiumSeed(cell+d.xyx),myocardiumSeed(cell+d.yyx),a.x),a.y),
     mix(mix(myocardiumSeed(cell+d.xxy),myocardiumSeed(cell+d.yxy),a.x),
         mix(myocardiumSeed(cell+d.xyy),myocardiumSeed(cell+d.yyy),a.x),a.y),a.z)-.5;
 }
`;

// Apply the finish to this pump view only. The section sampler and its
// archived source, vertex positions and motion stay identical.
function finishTissue(material){
  material.roughness=Math.max(.55,material.roughness);
  material.clearcoat=Math.min(.19,material.clearcoat);
  const applyAtlas=material.onBeforeCompile;
  material.onBeforeCompile=(shader,renderer)=>{
    applyAtlas.call(material,shader,renderer);
    shader.fragmentShader=shader.fragmentShader
      .replace("#include <common>","#include <common>\n"+wallGrain)
      .replace("#include <color_fragment>",`#include <color_fragment>
        vec3 baseP=localAnatomy*vec3(1.,.8,1.);
        float macro=wallNoise(baseP*8.3);
        float fine=wallNoise(baseP*84.)*(1.-smoothstep(.7,1.65,84.*length(fwidth(baseP))));
        vec3 tint=vec3(.10,.17,.16)*macro+vec3(.13,.14,.11)*fine;
        diffuseColor.rgb*=1.0+tint*(.55+.45*float(tissueType>.5));`);
  };
  material.customProgramCacheKey=()=>"pump-wall-finish-v1";
}

// Section caps use winding counts of the same posed ventricular/atrial walls.
function capSurface(world,source,plane,order,capColor,showTexture) {
  const normals=[THREE.BackSide,THREE.FrontSide];
  for(const side of normals) {
    const op=side===THREE.BackSide?THREE.IncrementWrapStencilOp:THREE.DecrementWrapStencilOp;
    const material=new THREE.MeshBasicMaterial({side,colorWrite:false,depthWrite:false,depthTest:false,
      clippingPlanes:[plane],stencilWrite:true,stencilFunc:THREE.AlwaysStencilFunc,
      stencilFail:op,stencilZFail:op,stencilZPass:op});
    const stencil=new THREE.Mesh(source.geometry,material);
    stencil.morphTargetInfluences=source.morphTargetInfluences;
    stencil.renderOrder=order;world.add(stencil);
  }
  const mat=new THREE.MeshStandardMaterial({color:capColor,roughness:.87,side:THREE.DoubleSide,
    stencilWrite:true,stencilRef:0,stencilFunc:THREE.NotEqualStencilFunc,stencilFail:THREE.ReplaceStencilOp,
    stencilZFail:THREE.ReplaceStencilOp,stencilZPass:THREE.ReplaceStencilOp});
  mat.onBeforeCompile=s=>{
    s.vertexShader=s.vertexShader.replace("#include <common>","#include <common>\nvarying vec2 cutUV;")
      .replace("#include <begin_vertex>","#include <begin_vertex>\ncutUV=position.xy;");
    s.fragmentShader=s.fragmentShader.replace("#include <common>","#include <common>\nvarying vec2 cutUV;\n"+wallGrain)
      .replace("#include <color_fragment>",`#include <color_fragment>
        float f=dot(cutUV,vec2(257.0,197.0))+3.0*sin(dot(cutUV,vec2(12.0,17.0)));
        diffuseColor.rgb*=1.0+.013*sin(f)*(1.0-smoothstep(.9,2.8,fwidth(f))); ${showTexture ? `
        vec2 p=cutUV;
        float broad=wallNoise(vec3(p*9.,.2));
        float angle=2.6*p.y-.75*p.x+.6*broad;
        vec2 axis=vec2(cos(angle),sin(angle));
        float u=dot(axis,p);
        float v=dot(vec2(-axis.y,axis.x),p);
        float bundle=wallNoise(vec3(16.*u,64.*v,.8));
        float fiber=wallNoise(vec3(51.*u,235.*v,2.))*(1.-smoothstep(.5,2.,235.*fwidth(v)));
        float cut=wallNoise(vec3(137.*p,2.1))*(1.-smoothstep(.55,1.95,137.*length(fwidth(p))));
        diffuseColor.rgb*=vec3(.94,.85,.82)*(1.+.12*broad+.142*bundle+.15*fiber+.16*cut);
        diffuseColor.rgb+=vec3(.022,.013,.011)*smoothstep(.19,.45,bundle);
      ` : ""}`);
  };
  mat.customProgramCacheKey=()=>showTexture?"pump-cut-fibres":"pump-cut";
  const cap=new THREE.Mesh(new THREE.PlaneGeometry(4,4),mat);
  plane.coplanarPoint(cap.position);
  cap.quaternion.setFromUnitVectors(vec(0,0,1),plane.normal.clone().negate());
  cap.renderOrder=order+.1;cap.onAfterRender=r=>r.clearStencil();world.add(cap);
}

// Shared by the 3D view and the projected free-edge check.
export function aorticOpening(frame){
  return frame.aortic_open ? .27+.70*Math.sqrt(clamp(frame.aortic_ml_s/510,0,1)):0;
}

// Separate illustrative membranes are anchored at the captured valve location.
// Outer hinge points stay fixed; free edges move downstream and towards the annulus.
export function leafletAssembly(center,axis,upHint,n,width,height,detail=false,shape=null) {
  const group=new THREE.Group(),ring=new THREE.Group();
  const e1=upHint.clone().addScaledVector(axis,-upHint.dot(axis)).normalize();
  const e2=axis.clone().cross(e1).normalize();
  ring.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(e1,e2,axis));
  group.add(ring);group.position.copy(center);
  const cord=new THREE.Mesh(new THREE.TorusGeometry(1,.021,6,60),
    new THREE.MeshStandardMaterial({color:0xc9a688,roughness:.59}));
  cord.scale.set(width,height,(width+height)/2);ring.add(cord);
  const leaves=[],across=detail?42:14,radial=detail?22:5;
  for(let k=0;k<n;k++) {
    const geo=new THREE.BufferGeometry(),index=[];
    const pos=new THREE.BufferAttribute(new Float32Array((across+1)*(radial+1)*3),3);
    geo.setAttribute("position",pos);
    for(let i=0;i<across;i++)for(let j=0;j<radial;j++){
      const a=i*(radial+1)+j,b=a+radial+1;index.push(a,b,a+1,b,b+1,a+1);
    }
    geo.setIndex(index);
    if(shape){
      const param=[];
      for(let i=0;i<=across;i++)for(let j=0;j<=radial;j++)param.push(i/across,j/radial);
      geo.setAttribute("uv",new THREE.Float32BufferAttribute(param,2));
    }
    if(detail){
      // The material follows each moving cusp. These tones are illustrative.
      const tones=[];
      for(let i=0;i<=across;i++)for(let j=0;j<=radial;j++){
        const u=i/across,r=j/radial,arch=Math.sin(Math.PI*u);
        const edge=Math.min(1,8*arch),root=Math.min(1,(1-r)*5);
        const fold=.034*Math.sin(57*r+6*arch+k)+.016*Math.sin(31*u-27*r);
        const light=.56+.30*edge+.13*root+fold;
        tones.push(light,light*(.73+.23*root),light*(.61+.35*root));
      }
      geo.setAttribute("color",new THREE.Float32BufferAttribute(tones,3));
    }
    const color=detail ? (k%2?0xd9ae94:0xe6c5a9) : (k%2?0xd7ab87:0xe7c7a4);
    const leaf=new THREE.Mesh(geo,new THREE.MeshPhysicalMaterial({color,vertexColors:detail,
      roughness:detail ? .47:.53,clearcoat:detail ? .2:.13,side:THREE.DoubleSide}));
    leaf.frustumCulled=false;leaves.push(leaf);ring.add(leaf);
  }
  let previous=-1;
  return {group,update(open){
    // A recorded shape must depend only on its sample, including after seeking.
    if(shape?previous===open:Math.abs(previous-open)<.003)return;
    previous=open;
    for(let k=0;k<n;k++){
      const g=leaves[k].geometry, pos=g.attributes.position;
      for(let i=0;i<=across;i++){
        const u=i/across,theta=(k+u)*Math.PI*2/n+.18, arch=Math.sin(Math.PI*u);
        for(let j=0;j<=radial;j++){
          const r=j/radial,inner=shape&&open===0?0:.008+open*(.79-.14*arch);
          const radius=inner+(1-inner)*r;
          const z=(1-r)*height*(.18*arch+open*(.75+.18*arch))+.11*height*Math.sin(r*Math.PI)*arch;
          // Add curvature between boundaries without moving the free edge,
          // the commissures or the hinge.
          const fold=detail?height*arch*Math.sin(r*Math.PI)*
            (.041*Math.sin(2*Math.PI*r)+.004*Math.sin(27*r+5*arch+k)):0;
          const vertex=i*(radial+1)+j;
          if(shape)shape(pos,vertex,k,u,r,theta,arch,radius,(z+fold)/height,width,height,open);
          else pos.setXYZ(vertex,width*Math.cos(theta)*radius,height*Math.sin(theta)*radius,z+fold);
        }
      }
      pos.needsUpdate=true;g.computeVertexNormals();
    }
  }};
}

function streamPath(landmarks,meshes,color,createTracers,valve) {
  const group=new THREE.Group(),bound=landmarks.map(p=>bindLandmark(p,meshes));
  const curve=new THREE.CatmullRomCurve3(landmarks.map(p=>p.clone()),false,"centripetal");
  const verts=new Float32Array(3*49),geo=new THREE.BufferGeometry();
  geo.setAttribute("position",new THREE.BufferAttribute(verts,3));
  const path=new THREE.Line(geo,new THREE.LineBasicMaterial({color,transparent:true,opacity:.65,depthWrite:false}));
  path.frustumCulled=false;group.add(path);
  const arrowMaterial=new THREE.MeshStandardMaterial({color,emissive:color,emissiveIntensity:.27,roughness:.4});
  const arrowGeo=new THREE.ConeGeometry(.023,.063,10);
  const shaftGeo=new THREE.CylinderGeometry(.007,.007,.055,8);shaftGeo.translate(0,-.045,0);
  const arrows=Array.from({length:5},()=>{
    const tip=new THREE.Mesh(arrowGeo,arrowMaterial);
    tip.add(new THREE.Mesh(shaftGeo,arrowMaterial));group.add(tip);return tip;
  });
  const p=vec(),dir=vec(),axis=vec(0,1,0);
  const tracers=createTracers?.(group,curve,color,valve);
  function pose(frame){
    for(let i=0;i<bound.length;i++)bound[i](frame,curve.points[i]);
  }
  return {group,sample(frame,at){
    if(!group.visible)pose(frame);
    return {gate:curve.getPoint(at),axis:curve.getTangent(at).normalize()};
  },update(frame,flow){
    group.visible=flow.open && flow.q>.05;
    if(!group.visible)return;
    pose(frame);
    tracers?.update(flow);
    for(let i=0;i<=48;i++){
      curve.getPoint(i/48,p);geo.attributes.position.setXYZ(i,p.x,p.y,p.z);
    }
    geo.attributes.position.needsUpdate=true;
    const scale=.55+.55*Math.sqrt(clamp(flow.q/450,0,1.3));
    for(let i=0;i<arrows.length;i++){
      const u=(i/arrows.length+flow.travel/95)%1,arrow=arrows[i];
      curve.getPoint(u,arrow.position);curve.getTangent(u,dir);
      arrow.quaternion.setFromUnitVectors(axis,dir);arrow.scale.setScalar(scale);
    }
  }};
}

function buildAnatomy(asset,options) {
  const atlas=createCardiacScene(asset);
  atlas.setActivationMap(false);
  const body=atlas.group.children[0];body.position.set(0,0,0);body.scale.setScalar(1);
  const surfaces=body.children.filter(m=>m.isMesh),named=name=>surfaces.find(m=>m.name===name);
  const lv=named("heart left ventricle"),la=named("left cardiac atrium");
  const mitral=average(named("mitral valve")),aortic=average(named("aortic valve"));
  const lengths=[];
  const vertices=lv.geometry.attributes.position,p=vec();
  for(let i=0;i<vertices.count;i++)lengths.push(p.fromBufferAttribute(vertices,i).distanceTo(mitral));
  lengths.sort((a,b)=>a-b);
  const apex=average(lv,p=>p.distanceTo(mitral)>=lengths[Math.floor(lengths.length*.97)]);
  const long=apex.clone().sub(mitral).normalize(),norm=aortic.clone().sub(mitral).cross(long).normalize();
  const up=long.clone().negate(),right=up.clone().cross(norm.clone().negate()).normalize();
  // A three-chamber oblique window through the two left valve centres and the LV apex.
  const plane=new THREE.Plane().setFromNormalAndCoplanarPoint(norm,mitral.clone().addScaledVector(norm,-.012));
  const caps=new THREE.Group(),valves=new THREE.Group(),flow=new THREE.Group(),world=new THREE.Group();
  world.add(atlas.group,caps,valves,flow);
  const colors={"heart left ventricle":0xbf7668,"heart right ventricle":0xb07770,
    "left cardiac atrium":0xc58a75,"right cardiac atrium":0xae7a75,"interventricular septum":0xc59273};
  let capOrder=1;
  for(const mesh of surfaces){
    finishTissue(mesh.material);
    mesh.material.clippingPlanes=[plane];
    if(colors[mesh.name]){capSurface(caps,mesh,plane,capOrder,colors[mesh.name],options.tissueTexture);capOrder++;}
  }
  // The guide ends inside the proximal ascending aorta. Its axis follows the
  // centre of successive transverse bands of the co-registered aortic surface.
  const aorta=named("ascending aorta");
  const centreAt=y=>average(aorta,p=>Math.abs(p.y-y)<.042);
  // Hand-traced guides in the registered valve/apex plane use a common corridor
  // between the papillary head and septum. Distances here are fractions of the
  // atlas mitral-to-apex length; the visible trace is illustrative flow.
  const longAxisLength=mitral.distanceTo(apex);
  const inPlane=(horizontal,vertical)=>mitral.clone().addScaledVector(right,horizontal*longAxisLength)
    .addScaledVector(up,vertical*longAxisLength);
  const midLV=inPlane(.074,-.54);
  const atrial=average(la),inletDir=midLV.clone().sub(atrial).normalize();
  const outletDir=centreAt(.18).sub(aortic).normalize();
  const mitralLeaf=leafletAssembly(mitral,inletDir,up,2,.149,.115);
  const aorticLeaf=leafletAssembly(aortic,outletDir,up,3,.108,.104);
  valves.add(mitralLeaf.group,aorticLeaf.group);
  const atrialPort=mitral.clone().lerp(atrial,.78);
  const fillPath=streamPath([atrialPort,mitral,inPlane(.019,-.16),inPlane(.079,-.31),inPlane(.094,-.44),midLV],surfaces,routeColor.mitral,options.createTracers,"mitral");
  const outPath=streamPath([midLV,inPlane(.103,-.43),inPlane(.099,-.30),inPlane(.126,-.19),
    inPlane(.19,-.09),aortic,centreAt(.18),centreAt(.38),centreAt(.54)],surfaces,routeColor.aortic,options.createTracers,"aortic");
  flow.add(fillPath.group,outPath.group);
  const fixMitral=bindLandmark(mitral,surfaces),fixAortic=bindLandmark(aortic,surfaces);
  const target=mitral.clone().addScaledVector(right,.17).addScaledVector(up,.065);
  const referenceOverlay=options.createSectionOverlay?.(world,lv,plane,{origin:mitral,right,up,length:longAxisLength});
  let section;
  return {world,target,up,normal:norm,anchors:[mitralLeaf.group.position,aorticLeaf.group.position],probeFrame(frame){
    // The fifth path knot is upstream of the valve; the sixth is the aortic annulus.
    const sample=outPath.sample(frame,4.35/8);
    const side=norm.clone().cross(sample.axis).normalize();
    if(side.dot(right)<0)side.negate();
    return {...sample,side,length:longAxisLength};
  },setMode(mode){
    const cut=mode==="section";
    if(section===cut)return;
    section=cut;caps.visible=valves.visible=flow.visible=cut;
    for(const mesh of surfaces){
      mesh.material.clippingPlanes=cut?[plane]:[];mesh.material.needsUpdate=true;
      mesh.visible=!cut || !["aortic valve","mitral valve"].includes(mesh.name);
    }
  },frame(f){
    referenceOverlay?.update(section,f);
    for(const mesh of surfaces){mesh.morphTargetInfluences[0]=f.shortening;mesh.morphTargetInfluences[1]=f.twist;}
    if(!section)return;
    fixMitral(f,mitralLeaf.group.position);fixAortic(f,aorticLeaf.group.position);
    mitralLeaf.update(f.mitral.open ? .27+.7*Math.sqrt(clamp(f.mitral.q/320,0,1)):0);
    aorticLeaf.update(f.aortic.open ? .27+.7*Math.sqrt(clamp(f.aortic.q/510,0,1)):0);
    fillPath.update(f,f.mitral);outPath.update(f,f.aortic);
  }};
}


// The fallback is a pressure-driven left-heart schematic in normalized drawing coordinates.
function drawCircuit(ctx,w,h,frame,instrument,tracer) {
  const k=Math.min(w/330,h/260), ox=w*.50-146*k,oy=h*.48-115*k;
  ctx.save();ctx.translate(ox,oy);ctx.scale(k,k);
  const squeeze=frame.shortening,dx=10*squeeze,dy=13*squeeze;
  ctx.lineJoin="round";ctx.lineCap="round";
  function shape(path,fill,stroke,width=1.5){
    const p=new Path2D(path);ctx.fillStyle=fill;ctx.fill(p);
    ctx.lineWidth=width;ctx.strokeStyle=stroke;ctx.stroke(p);
  }
  shape("M54 86 C31 55 42 25 67 22 Q93 15 116 35 Q142 61 117 88 L97 102 Z","#694748","#b47f77",2);
  shape("M153 95 C159 48 168 11 196 7 Q230 3 242 35 L233 42 Q217 21 197 25 Q177 29 177 94 Z","#9f574a","#e09c7e",2.5);
  shape(`M61 84 Q33 123 ${60+dx} 172 Q${80+dx} 211 ${129+dx/2} ${229-dy} Q${158-dx} ${205-dy} 172 163 Q191 119 177 89 L154 84 Q136 107 118 86 Z`,"#9e645a","#d09580",2.5);
  shape(`M72 90 Q52 126 ${78+dx} 166 Q${95+dx} 193 128 ${204-dy} Q153 ${179-dy} 158 145 Q172 111 164 89 L155 84 Q137 110 111 89 Z`,"#15282b","#cc9581",1.6);
  if(tracer>0){
    const lumen=new Path2D(`M72 90 Q52 126 ${78+dx} 166 Q${95+dx} 193 128 ${204-dy} Q153 ${179-dy} 158 145 Q172 111 164 89 L155 84 Q137 110 111 89 Z`);
    ctx.save();ctx.globalAlpha=.72*Math.sqrt(tracer);ctx.fillStyle="#43d8b8";ctx.fill(lumen);ctx.restore();
  }
  const leaflet=(x,y,width,open,color)=>{
    ctx.strokeStyle=color;ctx.lineWidth=3.1;ctx.beginPath();
    ctx.moveTo(x-width,y);ctx.lineTo(open?x-width+2:x,y+(open?13:4));
    ctx.moveTo(x+width,y);ctx.lineTo(open?x+width-2:x,y+(open?13:4));ctx.stroke();
  };
  leaflet(87,89,18,frame.mitral.open,"#f0cda2");
  ctx.save();ctx.translate(165,86);ctx.rotate(Math.PI);leaflet(0,0,10,frame.aortic.open,"#f0cda2");ctx.restore();
  function arrows(points,flow,color,keepCurve=false) {
    if(!flow.open||flow.q<.05){return keepCurve?new THREE.CatmullRomCurve3(points.map(([x,y])=>vec(x,y,0))):null;}
    const c=new THREE.CatmullRomCurve3(points.map(([x,y])=>vec(x,y,0)));
    ctx.strokeStyle=color;ctx.globalAlpha=.45;ctx.lineWidth=1;ctx.beginPath();
    for(let i=0;i<=32;i++){const p=c.getPoint(i/32);if(i)ctx.lineTo(p.x,p.y);else ctx.moveTo(p.x,p.y);}
    ctx.stroke();ctx.globalAlpha=1;ctx.fillStyle=color;
    for(let i=0;i<3;i++){
      const t=(i/3+flow.travel/95)%1,p=c.getPoint(t),d=c.getTangent(t);
      ctx.save();ctx.translate(p.x,p.y);ctx.rotate(Math.atan2(d.y,d.x));
      ctx.beginPath();ctx.moveTo(4.5,0);ctx.lineTo(-3,-2.7);ctx.lineTo(-2,0);ctx.lineTo(-3,2.7);ctx.closePath();ctx.fill();ctx.restore();
    }
    return c;
  }
  arrows([[79,45],[87,89],[100,137],[123,171-dy]],frame.mitral,"#8be3d6");
  const out=arrows([[122,168-dy],[143,135],[165,84],[172,49],[185,26]],frame.aortic,tracer>0?new THREE.Color("#ffd094").lerp(new THREE.Color("#39e6bb"),tracer).getStyle():"#ffd094",Boolean(instrument));
  ctx.font='11px "Segoe UI", sans-serif';ctx.fillStyle="#e3d5bf";
  ctx.fillText("LA",51,58);ctx.fillText("LV",104,154-dy);ctx.fillText("Ao",205,15);
  ctx.restore();
  if(instrument){
    const gate=out.getPoint(.42),axis=out.getTangent(.42).normalize();
    const side=vec(-axis.y,axis.x,0);
    instrument.draw(ctx,w,h,{gate,axis,side,length:128},p=>[ox+p.x*k,oy+p.y*k]);
  }
  return [[ox+87*k,oy+89*k],[ox+165*k,oy+86*k]];
}

export function createPumpHeart(host,instrument=null,options={}) {
  host.classList.add("pump-heart");
  const canvas=document.createElement("canvas"),overlay=document.createElement("canvas");
  canvas.className="pump-volume";overlay.className="pump-leaders";
  canvas.setAttribute("aria-hidden","true");overlay.setAttribute("aria-hidden","true");
  const status=document.createElement("span");status.className="pump-render-type";
  status.textContent="Opening anatomical atlas…";
  const foot=document.createElement("span");foot.className="pump-flow-key";
  foot.textContent="Illustrative flow direction";
  host.append(canvas,overlay,status,foot);
  const neutral={shortening:0,twist:0,volume:0,mitral:{open:false,q:0,travel:0},aortic:{open:false,q:0,travel:0}};
  let frame=neutral,beat=null,renderer=null,scene=null,camera=null,orbit=null,model=null,mode="section",disposed=false;
  let w=0,h=0,time=0,pending=0,contextLost=false,mirroring=false;
  const ctx=overlay.getContext("2d");
  function size(){
    w=host.clientWidth;h=host.clientHeight;if(!w||!h)return;
    const ratio=Math.min(2,window.devicePixelRatio||1);
    overlay.width=Math.round(w*ratio);overlay.height=Math.round(h*ratio);
    if(renderer && !contextLost){renderer.setPixelRatio(Math.min(1.7,ratio));renderer.setSize(w,h,false);}
    if(camera){
      const height=Math.max(2.56,2.59*h/w);
      camera.left=-height*w/h/2;camera.right=-camera.left;camera.top=height/2;camera.bottom=-height/2;
      camera.updateProjectionMatrix();
    }
    render();
  }
  function reset(){
    if(!model||!orbit)return;
    const direction=model.normal.clone().negate();
    camera.up.copy(model.up).applyAxisAngle(direction,-.28);
    camera.position.copy(model.target).addScaledVector(direction,4.0).addScaledVector(camera.up,.21);
    camera.zoom=options.zoom ?? (instrument?1.06:1);camera.updateProjectionMatrix();orbit.target.copy(model.target);
    orbit.update();schedule();
  }
  function schedule(){if(!disposed && !pending)pending=requestAnimationFrame(()=>{pending=0;render();});}
  function label(index,anchor){
    const isAortic=index===1,key=valveNames[index],f=frame[key],tiny=w<380;
    const name=isAortic?"Aortic valve":"Mitral valve",val=f.open?"OPEN":"CLOSED";
    const side=isAortic?1:-1;
    const textX=isAortic?w-(tiny?9:16):(tiny?9:16);
    const endX=textX+side*(tiny?-62:-75);
    const textY=Math.max(31,Math.min(h-51,anchor[1]+(isAortic?-29:22)));
    const edgeX=textX-side*(tiny?55:70);
    const color=f.open?(isAortic?"#ffc996":"#93e6da"):"#c0cac1";
    ctx.lineWidth=.85;ctx.strokeStyle=f.open?color:"#82968e";
    ctx.beginPath();ctx.moveTo(anchor[0],anchor[1]);ctx.lineTo((endX+anchor[0])*.5,textY);ctx.lineTo(edgeX,textY);ctx.stroke();
    ctx.fillStyle=color;ctx.beginPath();ctx.arc(anchor[0],anchor[1],2.25,0,Math.PI*2);ctx.fill();
    ctx.font='600 '+(tiny?10:12)+'px "Segoe UI",sans-serif';ctx.textAlign=isAortic?"right":"left";ctx.textBaseline="bottom";
    const textW=ctx.measureText(name).width;
    ctx.fillStyle="rgba(9,26,30,.89)";ctx.fillRect(isAortic?textX-textW-3:textX-2,textY-15,textW+5,27);
    ctx.fillStyle="#ebeee3";ctx.fillText(name,textX,textY);
    ctx.font=(tiny?"8":"9")+'px Consolas, monospace';ctx.textBaseline="top";ctx.fillStyle=color;ctx.fillText(val,textX,textY+2);
  }
  function render(){
    if(disposed||!w||!h||!ctx)return;
    const ratio=overlay.width/w;
    ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,w,h);
    let points;
    if(beat)options.onFrame?.(frame,time);
    if(renderer && model && !contextLost){
      model.frame(frame);
      const focused=mode==="section" && options.aorticFocus?.();
      if(focused){
        camera.updateMatrixWorld();
        const center=model.anchors[1].clone().project(camera);
        const cropWidth=w/3,cropHeight=h/3;
        camera.setViewOffset(w,h,(center.x+1)*w/2-cropWidth/2,(1-center.y)*h/2-cropHeight/2,cropWidth,cropHeight);
      }
      renderer.render(scene,camera);
      const project=p=>{
        const pos=p.clone().project(camera);
        return [(pos.x+1)*w/2,(1-pos.y)*h/2];
      };
      if(mode==="section"){
        if(instrument && beat)instrument.draw(ctx,w,h,model.probeFrame(frame),project);
        else points=model.anchors.map(project);
      }
      if(focused)camera.clearViewOffset();
    }else if(beat)points=drawCircuit(ctx,w,h,frame,instrument,options.tracerFraction?.());
    if(points && beat && !instrument)for(const [i,point] of points.entries()){
      if(!options.aorticOnly || i===1)label(i,point);
    }
    const key=frame.mitral.open?"filling":frame.aortic.open?"ejection":"closed";
    if(host.dataset.valvePhase!==key)host.dataset.valvePhase=key;
    host.dataset.timeMs=String(Math.round(time));
  }
  function setMode(value){
    mode=value==="surface"?"surface":"section";model?.setMode(mode);
    if(renderer&&model&&!contextLost){
      status.textContent=mode==="section"?"Three-chamber cutaway":"External surface";foot.hidden=mode!=="section";
    }
    schedule();
  }
  function fallback(){host.dataset.render="schematic";status.textContent="2D flow schematic";foot.hidden=false;schedule();}
  const observer=new ResizeObserver(size);observer.observe(host);
  async function mount(){
    try{
      const opts={alpha:true,antialias:true,stencil:true,powerPreference:"high-performance"};
      const context=canvas.getContext("webgl2",opts);
      if(!context){fallback();return;}
      renderer=new THREE.WebGLRenderer({canvas,context,...opts});
      renderer.outputColorSpace=THREE.SRGBColorSpace;renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.08;
      renderer.setClearColor(0x102328,0);renderer.localClippingEnabled=true;
      const bytes=await surfaceBytes("./heart-anatomy.json");
      if(disposed)return;
      const asset=JSON.parse(new TextDecoder().decode(bytes));
      model=buildAnatomy(asset,options);scene=new THREE.Scene();scene.add(model.world);
      scene.add(new THREE.HemisphereLight(0xffeade,0x325060,.98));
      const sun=(color,gain,position)=>{const lamp=new THREE.DirectionalLight(color,gain);lamp.position.copy(position);scene.add(lamp);};
      const front=model.normal.clone().negate();
      sun(0xffe7cd,2.35,front.clone().multiplyScalar(3).addScaledVector(model.up,3));
      sun(0xbcd8e9,1.0,vec(-2,.1,2.5));sun(0xffb594,1.55,vec(2.5,3.5,-1.2));
      camera=new THREE.OrthographicCamera(-2,2,1,-1,.03,18);
      orbit=new OrbitControls(camera,canvas);orbit.enablePan=false;orbit.enableDamping=false;
      orbit.minZoom=.7;orbit.maxZoom=2.3;orbit.rotateSpeed=.62;
      orbit.addEventListener("change",()=>{
        schedule();
        if(!mirroring)options.onView?.(camera.position,camera.zoom);
      });
      host.dataset.render="anatomy";model.setMode(mode);setMode(mode);size();reset();
    }catch(error){
      if(disposed)return;
      orbit?.dispose();renderer?.dispose();renderer=null;fallback();
    }
  }
  canvas.addEventListener("webglcontextlost",e=>{e.preventDefault();contextLost=true;fallback();});
  canvas.addEventListener("webglcontextrestored",()=>{contextLost=false;if(model){host.dataset.render="anatomy";setMode(mode);size();}});
  size();void mount();
  return {setCase(run,origin){beat=run?.samples?.length>1?createPumpBeatSampler(run,origin):null;frame=beat?beat(time):neutral;schedule();},
    seek(ms){time=Number(ms)||0;frame=beat?beat(time):neutral;schedule();},setMode,reset,
    setView(position,zoom){
      if(!orbit||!camera||disposed||contextLost)return;
      mirroring=true;
      camera.position.copy(position);camera.zoom=zoom;camera.updateProjectionMatrix();
      orbit.update();schedule();mirroring=false;
    },
    turnBy(radians){
      if(!model || !orbit || !camera || contextLost)return;
      camera.position.sub(orbit.target).applyAxisAngle(camera.up,radians).add(orbit.target);
      orbit.update();
    },
    dispose(){disposed=true;cancelAnimationFrame(pending);observer.disconnect();orbit?.dispose();
      const mats=new Set(),geos=new Set();scene?.traverse(obj=>{if(obj.geometry)geos.add(obj.geometry);if(obj.material)mats.add(obj.material);});
      for(const mat of mats)mat.dispose();for(const geo of geos)geo.dispose();
      renderer?.dispose();host.replaceChildren();}
  };
}
