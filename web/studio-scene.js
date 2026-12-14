import * as THREE from "./three.module.js";
import {createCirculationScene} from "./circulation-scene.js";

// View fits are in millimetres of the head/neck atlas. The heart retains the
// circulation scene's illustrative valve-to-aorta placement.
const views = {
  both:{target:[5,-153,16],direction:[-.45,.075,1],field:498,width:292},
  heart:{target:[25,-321,45],direction:[-.55,.30,1],field:194,width:195},
  brain:{target:[0,-2,5],direction:[-.85,.16,.72],field:191,width:196}
};
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const yUp = new THREE.Vector3(0,1,0);
const vector = (x,y,z)=>new THREE.Vector3(x,y,z);

// Aim along the apparent size of the target as the field narrows. Straight
// interpolation in world space can push a 20 mm valve out of the viewport
// halfway through a 500 mm overview. Both paths use the same camera pose.
export function valveFraming(t,field,endField,from,to) {
  if (!from && !to) return {center:t,isolation:0};
  const scale=Math.pow(Math.min(1,to?endField/field:field/endField),to?t:1-t);
  const center=to ? 1-(1-t)*scale : t*scale;
  // Retain the anatomy while the valve is small. Reverse the reveal on exit.
  const reveal=THREE.MathUtils.smoothstep(to?t:1-t,.46,.92);
  return {center,isolation:to ? from+(1-from)*reveal : from*reveal};
}

function cameraRig({camera,orbit,host,schedule,onManualCamera}) {
  let trip=null,isolation=0;
  const rotation=new THREE.Quaternion(), direction=vector(0,0,1), up=vector(0,1,0);
  const rotationMatrix=new THREE.Matrix4();
  host.dataset.camera="steady";
  function capture() {
    return {isolation,target:orbit.target.clone(),rotation:camera.quaternion.clone(),up:camera.up.clone(),
      distance:camera.position.distanceTo(orbit.target),field:(camera.top-camera.bottom)/camera.zoom};
  }
  function finish() {
    if (!trip) return;
    const {to}=trip;
    isolation=to.valve?1:0;
    orbit.target.copy(to.target);camera.position.copy(to.position);camera.up.copy(to.up);camera.zoom=to.zoom;
    camera.lookAt(orbit.target);camera.updateProjectionMatrix();orbit.update();
    trip=null;host.dataset.camera="steady";schedule();
  }
  function move(from,to,{animate=true,contextField=0}={}) {
    trip=null;
    const q=new THREE.Quaternion().setFromRotationMatrix(rotationMatrix.lookAt(to.position,to.target,to.up));
    const distance=from.target.distanceTo(to.target),angle=from.rotation.angleTo(q);
    const endField=(camera.top-camera.bottom)/to.zoom;
    const fieldChange=Math.abs(Math.log(endField/from.field));
    trip={from,to,rotation:q,started:performance.now(),duration:Math.min(1260,540+distance*1.32+angle*80),
      distance:to.position.distanceTo(to.target),context:Math.min(.42,distance/820),
      overview:Math.max(0,distance-220)*contextField};
    if (!animate || reducedMotion() || (distance<.01 && angle<.003 && fieldChange<.003)) {finish();return;}
    // Preserve the current apparent size on the first frame after a preset change.
    camera.zoom=(camera.top-camera.bottom)/from.field;camera.updateProjectionMatrix();
    host.dataset.camera="moving";schedule();
  }
  function tick(now) {
    if (!trip) return;
    const t=THREE.MathUtils.clamp((now-trip.started)/trip.duration,0,1);
    if (t>=1 || reducedMotion()) {finish();return;}
    const ease=t*t*t*(t*(t*6-15)+10), {from,to}=trip;
    const base=camera.top-camera.bottom;
    const focus=valveFraming(ease,from.field,base/to.zoom,from.isolation,to.valve);
    isolation=focus.isolation;
    orbit.target.lerpVectors(from.target,to.target,focus.center);
    rotation.slerpQuaternions(from.rotation,trip.rotation,ease);
    direction.set(0,0,1).applyQuaternion(rotation);
    const distance=THREE.MathUtils.lerp(from.distance,trip.distance,ease);
    camera.position.copy(orbit.target).addScaledVector(direction,distance);
    camera.quaternion.copy(rotation);
    up.lerpVectors(from.up,to.up,ease);
    camera.up.copy(up.lengthSq()>.001?up.normalize():yUp);
    // Pull back slightly while travelling between organs so the branching arch
    // and cervical arteries remain readable during the change of field.
    const field=from.field*Math.pow(base/to.zoom/from.field,ease)*(1+trip.context*Math.sin(Math.PI*ease)**2)
      +trip.overview*Math.sin(Math.PI*t)**2;
    camera.zoom=base/field;camera.updateProjectionMatrix();schedule();
  }
  function cancel(manual=false) {
    // An interrupted handoff must leave one complete, interactive view.
    if (trip && (trip.from.isolation || trip.to.valve)) finish();
    trip=null;
    if (manual) {host.dataset.camera="manual";onManualCamera?.();}
    else host.dataset.camera="steady";
  }
  const manual=()=>cancel(true);
  orbit.addEventListener("start",manual);
  return {capture,move,tick,cancel,manual,get isolation(){return isolation;},dispose(){trip=null;orbit.removeEventListener("start",manual);}};
}

function illuminate(scene,gpu) {
  if (gpu) {gpu.toneMapping=THREE.ACESFilmicToneMapping;gpu.toneMappingExposure=1.06;}
  scene.add(new THREE.HemisphereLight(0xffe6d9,0x394d5a,.94));
  for (const [color,power,x,y,z] of [
    [0xffe4d4,2.65,-160,180,235],[0xc4e2f0,1.56,175,100,-165],[0xffc4ac,.59,90,-200,135]
  ]) {
    const lamp=new THREE.DirectionalLight(color,power);lamp.position.set(x,y,z);scene.add(lamp);
  }
}

// Remove only the camera-facing part of the aortic wall over the annulus.
// Split intersected native triangles against a short, 16-sided opening. The
// opening is fixed in anatomical space and the resulting mesh works on CPU too.
function valveWindow(source,center) {
  const forward=vector(-.45,.24,1).normalize();
  const right=vector(0,1,0).cross(forward).normalize(), up=forward.clone().cross(right);
  const planes=[{n:forward.clone().negate(),d:1.5},{n:forward,d:32}];
  for (let i=0;i<16;i++) {
    const a=i*Math.PI/8;
    planes.push({n:right.clone().multiplyScalar(Math.cos(a)).addScaledVector(up,Math.sin(a)),d:16.3});
  }
  const positions=Array.from(source.attributes.position.array),normals=Array.from(source.attributes.normal.array);
  const index=source.index.array, faces=[];
  const distances=planes.map(({n,d})=>{
    const values=[];
    for (let i=0;i<positions.length;i+=3) {
      values.push(n.x*(positions[i]-center.x)+n.y*(positions[i+1]-center.y)+n.z*(positions[i+2]-center.z)-d);
    }
    return values;
  });
  function intersection(a,b,t) {
    const next=positions.length/3;
    for (let j=0;j<3;j++) {
      positions.push(THREE.MathUtils.lerp(positions[3*a+j],positions[3*b+j],t));
      normals.push(THREE.MathUtils.lerp(normals[3*a+j],normals[3*b+j],t));
    }
    for (const field of distances) field.push(THREE.MathUtils.lerp(field[a],field[b],t));
    return next;
  }
  function keep(polygon) {
    for (let i=1;i+1<polygon.length;i++) faces.push(polygon[0],polygon[i],polygon[i+1]);
  }
  for (let i=0;i<index.length;i+=3) {
    const triangle=[index[i],index[i+1],index[i+2]];
    if (distances.some(field=>triangle.every(v=>field[v]>0))) {keep(triangle);continue;}
    let remaining=triangle;
    for (const field of distances) {
      if (remaining.length<3) break;
      const inside=[],outside=[];
      for (let j=0;j<remaining.length;j++) {
        const a=remaining[j],b=remaining[(j+1)%remaining.length],da=field[a],db=field[b];
        (da<=0?inside:outside).push(a);
        if ((da<0 && db>0) || (da>0 && db<0)) {
          const v=intersection(a,b,da/(da-db));inside.push(v);outside.push(v);
        } else if (da===0) outside.push(a);
      }
      keep(outside);remaining=inside;
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute("position",new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute("normal",new THREE.Float32BufferAttribute(normals,3));geometry.normalizeNormals();
  geometry.setIndex(faces);geometry.computeBoundingSphere();return geometry;
}

// Retain the native root wall between two planes perpendicular to the annulus.
// Both renderers receive the same indexed triangles; no GPU clipping is needed.
function valveCollar(source, center, axis, width, height) {
  const position=source.attributes.position, indices=source.index.array;
  const vertices=[], tones=[], faces=[], lookup=new Map();
  const u=vector(0,0,1).addScaledVector(axis,-axis.z).normalize(), v=axis.clone().cross(u);
  function vertex(local) {
    const key=[local.x,local.y,local.z].map(n=>Math.round(n*10000)).join(",");
    if (!lookup.has(key)) {
      lookup.set(key,vertices.length/3);
      vertices.push(local.x+center.x,local.y+center.y,local.z+center.z);
      // Occlusion at the leaflet hinge gives the wall depth in the axial view.
      const height=local.dot(axis),rim=THREE.MathUtils.smoothstep(height,-2,3);
      const light=.38+.62*rim+.055*Math.sin(.78*local.x-.65*local.z);
      tones.push(light,light*(.78+.22*rim),light*(.80+.20*rim));
    }
    return lookup.get(key);
  }
  // Join the measured contour to the illustrative hinge. The inner ellipse has
  // the same centre, radii and in-plane axes as the three moving cusps.
  function lip(point,t) {
    const x=point.dot(u), y=point.dot(v), angle=Math.atan2(y/height,x/width);
    const hinge=u.clone().multiplyScalar(width*Math.cos(angle)).addScaledVector(v,height*Math.sin(angle));
    const s=1-Math.cos(t*Math.PI/2);
    return point.clone().lerp(hinge,s).addScaledVector(axis,3*(s-t*t));
  }
  function clip(points, height, sign) {
    const out=[];
    for (const [i,a] of points.entries()) {
      const b=points[(i+1)%points.length];
      const da=sign*(a.dot(axis)-height), db=sign*(b.dot(axis)-height);
      if (da>=0) out.push(a);
      if ((da>0 && db<0) || (da<0 && db>0)) out.push(a.clone().lerp(b,da/(da-db)));
    }
    return out;
  }
  for (let i=0;i<indices.length;i+=3) {
    const triangle=[0,1,2].map(j=>vector().fromBufferAttribute(position,indices[i+j]).sub(center));
    if (triangle.every(p=>p.lengthSq()>30*30)) continue;
    const poly=clip(clip(triangle,-5,1),3,-1);
    if (poly.length<3) continue;
    const ids=poly.map(vertex);
    for (let j=1;j<poly.length-1;j++) faces.push(ids[0],ids[j],ids[j+1]);
    for (let j=0;j<poly.length;j++) {
      const a=poly[j], b=poly[(j+1)%poly.length];
      if (Math.abs(a.dot(axis)-3)>.00001 || Math.abs(b.dot(axis)-3)>.00001) continue;
      let prevA=vertex(a), prevB=vertex(b);
      for (let k=1;k<=6;k++) {
        const nextA=vertex(lip(a,k/6)), nextB=vertex(lip(b,k/6));
        faces.push(prevB,prevA,nextA, prevB,nextA,nextB);
        prevA=nextA;prevB=nextB;
      }
    }
  }
  const geom=new THREE.BufferGeometry();
  geom.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));
  geom.setAttribute("color",new THREE.Float32BufferAttribute(tones,3));
  geom.setIndex(faces);geom.computeVertexNormals();
  return geom;
}

// Continuous colour scales encode the sample's inlet or outlet flow. They are
// illustrative material overlays, with no assigned propagation speed or delay.
const vesselDark=new THREE.Color(0x92463e), vesselBright=new THREE.Color(0xc96b53);
const leafGlow=new THREE.Color(0xcf9462), membraneMaterials=new WeakMap();
function leafletMaterials(leaf) {
  if (!membraneMaterials.has(leaf)) {
    const materials=[];
    leaf.group.traverse(mesh=>{
      if (mesh.isMesh && mesh.geometry.type==="BufferGeometry") {
        mesh.material.emissive.copy(leafGlow);materials.push(mesh.material);
      }
    });
    membraneMaterials.set(leaf,materials);
  }
  return membraneMaterials.get(leaf);
}
function colorFlow({cranial,arteries,aorta,aorticLeaf,mitralLeaf},{heart,brain}) {
  const cerebral=THREE.MathUtils.clamp(brain.inflow_ml_s/28,0,1);
  const outlet=THREE.MathUtils.clamp(heart.aortic_ml_s/460,0,1);
  cranial.material.color.lerpColors(vesselDark,vesselBright,cerebral);
  arteries.material.color.lerpColors(vesselDark,vesselBright,cerebral);
  aorta.material.color.lerpColors(vesselDark,vesselBright,outlet);
  for (const [leaf,open,flow] of [[aorticLeaf,heart.aortic_open,outlet],[mitralLeaf,heart.mitral_open,THREE.MathUtils.clamp(heart.mitral_ml_s/320,0,1)]]) {
    for (const material of leafletMaterials(leaf)) material.emissiveIntensity=open ? .08+.36*flow : .015;
  }
}

// Only the camera transition uses wall time. update() takes the exact selected
// QNX cardiac and cerebral sample; the renderer starts no independent beat timer.
export function createStudioScene(host,{onManualCamera,onPose,valveCloseup=false,loadOverview,layers}={}) {
  const presets={...views,...layers?.views};
  if(valveCloseup)presets.valve={direction:[-.52,.79,.38],field:35,width:34};
  const scene=createCirculationScene(host,{
    views:presets,cameraRig,onManualCamera,onPose,loadOverview,layers,illuminate,valveWindow,valveCollar:valveCloseup?valveCollar:null,colorFlow,localLabels:true,
    background:layers?.background??"radial-gradient(ellipse at 48% 40%,#30434a 0%,#1c313a 38%,#11232e 71%,#0d1a24 100%)",
    shortening(frame){
      const edv=frame.heartBeat?.summary?.edv_ml;
      // Fraction of the native end-diastolic volume ejected at this sample.
      return Number.isFinite(edv) && edv>0 ? THREE.MathUtils.clamp((1-frame.heart.lv_ml/edv)/.58,0,1.14) :
        THREE.MathUtils.clamp((131-frame.heart.lv_ml)/74,0,1.13);
    }
  });
  let section=false;
  return {
    update:scene.update,applyPose:scene.applyPose,setOverview:scene.setOverview,snapshot:scene.snapshot,rotate:scene.rotate,
    preloadSection:scene.preloadSection,
    setView(key,options) {
      if (!Object.hasOwn(presets,key)) return;
      if (section) {scene.setSection(null,{restore:false});section=false;}
      scene.setView(key,options);
    },
    setSection(value,options) {
      if (value && (!["coronal","axial","sagittal"].includes(value.axis) || !Number.isFinite(value.offset))) return;
      section=Boolean(value);scene.setSection(value,options);
    },
    setReveal:scene.setReveal, cancelCamera:scene.cancelCamera,
    reset(options) {
      if (section) {scene.setSection(null,{restore:false});section=false;}
      scene.setView("both",options);
    },
    dispose:scene.dispose
  };
}

