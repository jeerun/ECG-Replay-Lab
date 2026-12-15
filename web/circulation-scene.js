import {surfaceBytes} from "./organ-assets.js";
import * as THREE from "./three.module.js";
import {OrbitControls} from "./OrbitControls.js";
import {readBrainAtlas} from "./brain-scene.js";
import {createCardiacScene} from "./cardiac-scene.js";
import {aorticOpening,leafletAssembly} from "./pump-heart.js";
import {createCirculationRaster} from "./circulation-raster.js";

const vec=(x=0,y=0,z=0)=>new THREE.Vector3(x,y,z);
const clamp=THREE.MathUtils.clamp;
const tissueColors={left:0xb99d98,right:0xc7a6a0,cerebellum:0xb0988e,stem:0xc6ab99,artery:0xb84c42};
const views={
  both:{target:[4,-152,15],direction:[-.48,.13,1],field:501,width:300},
  heart:{target:[24,-316,35],direction:[-.37,.2,1],field:217,width:232},
  brain:{target:[0,-3,0],direction:[-.87,.19,.57],field:205,width:214}
};
async function jsonAsset(name){
  return JSON.parse(new TextDecoder().decode(await surfaceBytes(name)));
}
function unpack(text,Type){
  const bytes=Uint8Array.from(atob(text),char=>char.charCodeAt(0));
  return new Type(bytes.buffer);
}
function contextGeometry(part,scale){
  const geom=new THREE.BufferGeometry();
  geom.setAttribute("position",new THREE.BufferAttribute(Float32Array.from(unpack(part.positions,Int16Array),v=>v*scale),3));
  geom.setIndex(new THREE.BufferAttribute(unpack(part.faces,Uint16Array),1));
  geom.computeVertexNormals();
  return geom;
}
// Surface-angle shading keeps the jaw, ribs and cervical spine visible as an
// anatomical frame without covering the arteries or cardiac chambers.
function boneMaterial(){
  return new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,clipping:true,
    vertexShader:`#include <clipping_planes_pars_vertex>
      varying vec3 nv;void main(){
      nv=normalize(normalMatrix*normal);vec4 mvPosition=modelViewMatrix*vec4(position,1.0);
      #include <clipping_planes_vertex>
      gl_Position=projectionMatrix*mvPosition;}`,
    fragmentShader:`#include <clipping_planes_pars_fragment>
      varying vec3 nv;void main(){
      #include <clipping_planes_fragment>
      vec3 n=normalize(nv);float rim=pow(1.0-abs(n.z),1.75);float key=max(0.0,dot(n,normalize(vec3(-0.4,0.8,0.6))));
      gl_FragColor=vec4(mix(vec3(0.22,0.34,0.38),vec3(0.58,0.75,0.75),rim),0.025+key*0.035+0.44*rim);}`
  });
}
// The source meshes end on opposite sides of a missing cervical interval.
// These two tapered teaching segments join the measured endpoint centroids.
function carotidJunction(side){
  const ends=side>0?[[19.2,-176,28.2],[36.2,-111,26]]:[[-15.9,-176,31.8],[-34.7,-111,26]];
  const [a,b]=ends.map(p=>vec(...p)),m=a.clone().lerp(b,.48);
  m.x+=side*1.8;m.z+=1.3;
  const path=new THREE.CatmullRomCurve3([a,m,b]),rings=30,edges=14;
  const frame=path.computeFrenetFrames(rings,false);
  const positions=[],faces=[];
  for(let i=0;i<=rings;i++){
    const u=i/rings,c=path.getPointAt(u),r=THREE.MathUtils.lerp(3.85,2.05,u);
    for(let j=0;j<edges;j++){
      const angle=j*2*Math.PI/edges;
      const p=c.clone().addScaledVector(frame.normals[i],r*Math.cos(angle)).addScaledVector(frame.binormals[i],r*Math.sin(angle));
      positions.push(...p.toArray());
      if(i===rings)continue;
      const x=i*edges+j,y=i*edges+(j+1)%edges;
      faces.push(x,y,x+edges,y,y+edges,x+edges);
    }
  }
  const g=new THREE.BufferGeometry().setAttribute("position",new THREE.Float32BufferAttribute(positions,3));
  g.setIndex(faces);g.computeVertexNormals();return g;
}
function vesselMaterial(color){
  return new THREE.MeshStandardMaterial({color,roughness:.51,metalness:0,emissive:0xb63825,emissiveIntensity:.09});
}
function callout(host,title,side,local=false){
  const node=document.createElement("div"),name=document.createElement("span"),reading=document.createElement("b");
  const line=document.createElement("i"),dot=document.createElement("i");
  node.setAttribute("aria-hidden","true");line.setAttribute("aria-hidden","true");dot.setAttribute("aria-hidden","true");
  Object.assign(node.style,{position:"absolute",pointerEvents:"none",padding:"4px 6px",background:"rgba(12,29,37,.84)",
    borderRadius:"2px",whiteSpace:"nowrap",textAlign:side==="right"?"left":"right",color:"#e5eae3",lineHeight:"1.25"});
  Object.assign(name.style,{display:"block",font:"600 11px 'Segoe UI',sans-serif"});
  Object.assign(reading.style,{display:"block",font:"11px Consolas,monospace",color:"#b8cbc9"});
  Object.assign(line.style,{height:"1px",background:"#849895",position:"absolute",transformOrigin:"0 50%",pointerEvents:"none"});
  Object.assign(dot.style,{position:"absolute",width:"4px",height:"4px",borderRadius:"50%",background:"#d0ddd4",pointerEvents:"none"});
  name.textContent=title;node.append(name,reading);host.append(line,dot,node);
  let boxW=0,lastValue="";
  return {place(point,show,value,w,h,offset,positionSide=side){
    for(const el of [node,line,dot])el.hidden=!show;
    if(!show)return;
    if(lastValue!==value || !boxW){reading.textContent=value;lastValue=value;boxW=node.offsetWidth;}
    const px=(point.x+1)*w/2,py=(1-point.y)*h/2;
    const reach=clamp(w*.14,45,126);
    const lxPreferred=positionSide==="right"?px+reach:Math.min(px-reach-boxW,w*.28-boxW);
    const x=local?clamp(lxPreferred,9,w-boxW-9):(side==="right"?w-11-boxW:11);
    node.style.textAlign=positionSide==="right"?"left":"right";
    // Keep narrow-screen callouts above the physical scale in the lower-left corner.
    const clearance=local && w<375 && x<96 ? 69 : 46;
    const y=clamp(py+offset,9,h-clearance);
    node.style.left=x+"px";node.style.top=y+"px";
    const lx=positionSide==="right"?x:x+boxW,ly=y+14;
    line.style.left=lx+"px";line.style.top=ly+"px";
    line.style.width=Math.hypot(px-lx,py-ly)+"px";line.style.transform="rotate("+Math.atan2(py-ly,px-lx)+"rad)";
    dot.style.left=(px-2)+"px";dot.style.top=(py-2)+"px";
  },remove(){node.remove();dot.remove();line.remove();}};
}

function orientationGuide(host,expanded=false){
  const scale=document.createElement("span"),triad=document.createElement("div");
  Object.assign(scale.style,{position:"absolute",bottom:"11px",left:"13px",height:"16px",borderBottom:"1px solid #93a9a9",
    textAlign:"center",whiteSpace:"nowrap",color:"#cedbd8",font:"10px Consolas,monospace",pointerEvents:"none"});
  Object.assign(triad.style,{position:"absolute",top:"12px",left:"12px",width:"44px",height:"44px",pointerEvents:"none"});
  scale.setAttribute("aria-hidden","true");triad.setAttribute("aria-hidden","true");host.append(scale,triad);
  const origin=expanded?25:20,length=expanded?18:13;
  const axes=[[vec(1,0,0),"L","#bfafa0"],[vec(0,1,0),"S","#c7dbbc"],[vec(0,0,1),"A","#aacadf"]].map(([unit,name,color])=>{
    const line=document.createElement("i"),label=document.createElement("span");label.textContent=name;
    Object.assign(line.style,{position:"absolute",height:"1px",background:"#9bb6b4",left:"20px",top:"20px",transformOrigin:"0 50%"});
    Object.assign(label.style,{position:"absolute",color:"#c9d9d6",font:"9px Consolas,monospace"});
    if(expanded){
      line.style.left=origin+"px";line.style.top=origin+"px";line.style.background=color;
      label.style.color=color;label.style.font="600 10px Consolas,monospace";
    }
    triad.append(line,label);return {unit,line,label};
  });
  const q=new THREE.Quaternion(),p=vec();
  return {update(camera,width,closeup){
    const mm=closeup?5:(camera.top-camera.bottom)/camera.zoom>290?50:20;
    scale.textContent=mm+" mm";scale.style.width=mm*width*camera.zoom/(camera.right-camera.left)+"px";
    q.copy(camera.quaternion).invert();
    for(const {unit,line,label} of axes){
      p.copy(unit).applyQuaternion(q);const x=p.x*length,y=-p.y*length;
      line.style.width=Math.hypot(x,y)+"px";line.style.transform="rotate("+Math.atan2(y,x)+"rad)";
      label.style.left=(origin+x+(x<0?-5:1))+"px";label.style.top=(origin-4+y+(y<0?-4:1))+"px";
      label.style.opacity=String(.58+.4*(p.z+1)/2);
    }
  },remove(){scale.remove();triad.remove();}};
}
export function createCirculationScene(host,presentation={}){
  const presets=presentation.views??views;
  const layers=presentation.layers;
  let canvas=document.createElement("canvas"),gpu=null;
  try{
    const opts={alpha:true,antialias:true,powerPreference:"high-performance"};
    const context=canvas.getContext("webgl2",opts);
    if(context)gpu=new THREE.WebGLRenderer({canvas,context,...opts});
  }catch{canvas=document.createElement("canvas");}
  canvas.tabIndex=0;canvas.setAttribute("role","img");
  canvas.setAttribute("aria-label","Heart, cranial arteries and brain in one anatomical field. Drag or press arrow keys to orbit. Plus and minus zoom. Zero restores the full view.");
  Object.assign(canvas.style,{position:"absolute",inset:"0",width:"100%",height:"100%",display:"block",touchAction:"none"});
  if(getComputedStyle(host).position==="static")host.style.position="relative";
  host.style.overflow="hidden";
  host.style.background=presentation.background??"radial-gradient(ellipse at 48% 42%,#293d42 0,#172c34 42%,#101e28 79%,#0b1720)";
  host.append(canvas);host.dataset.anatomy="loading";
  if(gpu){gpu.localClippingEnabled=true;gpu.setClearColor(0,0);gpu.setPixelRatio(Math.min(devicePixelRatio||1,1.6));gpu.outputColorSpace=THREE.SRGBColorSpace;}
  const raster=gpu?null:createCirculationRaster(canvas);
  const scene=new THREE.Scene(),camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,2600);
  const orbit=new OrbitControls(camera,canvas);
  orbit.enablePan=false;orbit.enableDamping=false;orbit.minZoom=.75;orbit.maxZoom=layers?.maxZoom??3.5;orbit.rotateSpeed=.62;
  if(presentation.illuminate) presentation.illuminate(scene,gpu);
  else {
    scene.add(new THREE.HemisphereLight(0xffe8da,0x61607a,1.5));
    for(const [color,intensity,x,y,z] of [[0xffebe1,2.0,-180,140,250],[0xbcdfef,1.18,200,180,-150],[0xffafb0,.48,-100,-260,120]]){
      const l=new THREE.DirectionalLight(color,intensity);l.position.set(x,y,z);scene.add(l);
    }
  }
  const guide=orientationGuide(host,presentation.localLabels);
  const compact=presentation.localLabels;
  const labels=layers?.externalLabels?[]:[callout(host,compact?"Cerebral inflow":"Cerebral bed","right",compact),callout(host,"Aortic valve","left",compact),callout(host,"Left ventricle","right",compact)];
  const anchors=[vec(24,7,56),vec(19,-302,40),vec(55,-343,74)];
  let heartMeshes=[],aorticLeaf,mitralLeaf,arteries,aorta,cranial,left,right,rootSurface,rootWindow;
  let collar;
  const valveMeshes=new Set();
  const meshes=[],geometries=new Set(),shared=new Set(),materials=new Set();
  let current=null,view="both",reveal=true,dead=false,frame=0,width=1,height=1,lastRaster=0;
  const rig=presentation.cameraRig?.({camera,orbit,host,schedule,onManualCamera:presentation.onManualCamera});
  const point=vec(),cutPlane=new THREE.Plane(),cutList=[cutPlane];
  const cutMeshes=[],deepMeshes=[],bodyContext=[];
  let cut=null,savedPose=null,cutData=null,cutRequest=null,caps=[],capKey="";
  function enableCuts(){
    for(const mesh of cutMeshes){
      mesh.material.clippingPlanes=cut?cutList:null;
      mesh.material.needsUpdate=true;
    }
    for(const mesh of deepMeshes)mesh.visible=Boolean(cut);
    for(const mesh of bodyContext)mesh.visible=!cut;
  }
  function clearCaps(){
    for(const mesh of caps){scene.remove(mesh);mesh.geometry.dispose();mesh.material.dispose();}
    caps=[];capKey="";
  }
  function preloadSection(){
    if(cutRequest)return;
    cutRequest=Promise.all([import("./circulation-contours.js"),import("./circulation-caps.js")]).then(async([data,geometry])=>{
      const parts=await data.loadSectionAtlas();if(dead)return;
      for(const p of parts.filter(part=>part.deep)){
        const g=new THREE.BufferGeometry().setAttribute("position",new THREE.BufferAttribute(Float32Array.from(p.positions,v=>v*.01),3));
        g.setIndex(new THREE.BufferAttribute(p.faces,1));g.computeVertexNormals();
        const mat=new THREE.MeshStandardMaterial({color:p.color,roughness:.73,side:THREE.DoubleSide});
        const m=add(new THREE.Mesh(g,mat));m.name=p.name;m.userData.cuttable=true;
        cutMeshes.push(m);deepMeshes.push(m);
      }
      cutData={parts,makeCaps:geometry.sectionCaps};
      enableCuts();schedule();
    }).catch(()=>{cutRequest=null;if(cut)host.dataset.section="error";});
  }
  function focusCut(axis,options){
    const eyes={coronal:[-.16,.12,1],axial:[.06,1,.12],sagittal:[1,.12,.16]};
    if(rig){
      movePose("brain",vec(...presets.brain.target),vec(...eyes[axis]),axis==="axial"?vec(0,0,1):vec(0,1,0),1,options);
      return;
    }
    setView("brain");
    if(axis==="axial")camera.up.set(0,0,1);else camera.up.set(0,1,0);
    camera.position.fromArray(eyes[axis]).normalize().multiplyScalar(850).add(orbit.target);
    camera.lookAt(orbit.target);orbit.update();
  }
  function setSection(value,options={}){
    if(value){
      if(!["coronal","axial","sagittal"].includes(value.axis) || !Number.isFinite(value.offset))return;
      if(!cut)savedPose={view,pos:camera.position.clone(),target:orbit.target.clone(),up:camera.up.clone(),zoom:camera.zoom};
      const axisChanged=cut?.axis!==value.axis;
      cut={axis:value.axis,offset:value.offset,n:{coronal:2,axial:1,sagittal:0}[value.axis]};
      cutPlane.normal.set(0,0,0).setComponent(cut.n,-1);cutPlane.constant=cut.offset;
      if(axisChanged || options.refocus===true)focusCut(cut.axis,options);
      host.dataset.section=cutData?"ready":"loading";preloadSection();
    }else{
      if(!cut)return;
      cut=null;clearCaps();delete host.dataset.section;
      if(savedPose && options.restore!==false){
        if(rig) movePose(savedPose.view,savedPose.target,savedPose.pos.clone().sub(savedPose.target),savedPose.up,savedPose.zoom,options);
        else {
          view=savedPose.view;host.dataset.view=view;
          camera.position.copy(savedPose.pos);camera.up.copy(savedPose.up);orbit.target.copy(savedPose.target);camera.zoom=savedPose.zoom;
          camera.lookAt(orbit.target);size();orbit.update();
        }
      }
      savedPose=null;
    }
    enableCuts();schedule();
  }
  function schedule(){if(!dead && !frame)frame=requestAnimationFrame(render);}
  let bufferWidth=0,bufferHeight=0;
  function size(){
    width=Math.max(1,host.clientWidth);height=Math.max(1,host.clientHeight);
    const preset=presets[view],aspect=width/height,field=Math.max(preset.field,preset.width/aspect);
    camera.top=field/2;camera.bottom=-field/2;camera.right=field*aspect/2;camera.left=-camera.right;
    camera.updateProjectionMatrix();
    schedule();
  }
  function movePose(key,target,direction,up,zoom,options){
    const from=rig.capture();
    view=key;host.dataset.view=key;size();
    const position=direction.clone().normalize().multiplyScalar(layers?.distance??850).add(target);
    rig.move(from,{target:target.clone(),position,up:up.clone(),zoom,valve:key==="valve"},options);
  }
  function setView(key,options){
    if(!Object.hasOwn(presets,key))return;
    const v=presets[key];
    if(rig){movePose(key,key==="valve"?anchors[1]:vec(...v.target),vec(...v.direction),vec(...(v.up??[0,1,0])),1,options);return;}
    view=key;host.dataset.view=key;
    orbit.target.fromArray(v.target);camera.up.set(0,1,0);
    camera.position.fromArray(v.direction).normalize().multiplyScalar(850).add(orbit.target);
    camera.zoom=1;camera.lookAt(orbit.target);size();orbit.update();schedule();
  }
  // The close-up and the surrounding anatomy share one projection, one QNX
  // sample and one WebGL context. Retain only the current anatomy pass for
  // the few frames when both views are visible. The CPU raster follows suit.
  let surround;
  function paintAnatomy(focus){
    if(collar)collar.visible=focus;
    const isolated=!focus&&!cut&&layers?.isolateOverview?.(view);
    const hidden=gpu&&(focus||isolated)?meshes.filter(m=>m.visible&&
      (focus?!valveMeshes.has(m):!overview.includes(m))):[];
    for(const m of hidden)m.visible=false;
    try{
      if(gpu)gpu.render(scene,camera);
      else raster.render(scene,camera,focus?[...valveMeshes]:cut?[...meshes,...caps]:isolated?overview:meshes,cut);
    }finally{
      for(const m of hidden)m.visible=true;
    }
  }
  function drawProjection(isolation){
    if(isolation>0 && isolation<1){
      if(!surround){
        const layer=document.createElement("canvas");
        layer.setAttribute("aria-hidden","true");
        Object.assign(layer.style,{position:"absolute",inset:"0",width:"100%",height:"100%",pointerEvents:"none"});
        surround=layer.getContext("2d");
      }
      if(surround){
        const layer=surround.canvas;
        if(!layer.isConnected)canvas.after(layer);
        if(layer.width!==canvas.width || layer.height!==canvas.height){
          layer.width=canvas.width;layer.height=canvas.height;
        }
        paintAnatomy(false);
        surround.globalCompositeOperation="copy";surround.drawImage(canvas,0,0);
        layer.style.opacity=String(1-isolation);
      }
    }else if(surround?.canvas.parentNode)surround.canvas.remove();
    paintAnatomy(isolation>0 && (!!surround || isolation>=.5));
  }
  function render(stamp){
    frame=0;if(dead)return;
    // Limit full software reprojections on touch rotation or high-rate replay.
    if(raster && stamp-lastRaster<75){schedule();return;}
    // Changing a canvas backing store clears its last frame. A ResizeObserver
    // can run after animation callbacks, just before the browser composites.
    // Keep the old pixels until we can draw the new projection in this pass.
    if(bufferWidth!==width||bufferHeight!==height){
      if(gpu)gpu.setSize(width,height,false);else raster.resize(width,height);
      bufferWidth=width;bufferHeight=height;
    }
    lastRaster=stamp;
    rig?.tick(stamp);
    const isolation=collar && !cut ? rig?.isolation??(view==="valve"?1:0) : 0;
    const closeup=isolation>=.5;
    for (const mesh of overview) mesh.visible=overviewVisible && view==="both" && !cut;
    camera.updateMatrixWorld();guide.update(camera,width,closeup);
    if(cut && cutData && capKey!==cut.axis+"/"+cut.offset){
      clearCaps();caps=cutData.makeCaps(cutData.parts,cut.axis,cut.offset);for(const m of caps)scene.add(m);
      capKey=cut.axis+"/"+cut.offset;host.dataset.section="ready";
    }
    if(rootWindow) aorta.geometry=view==="heart" && reveal && !cut?rootWindow:rootSurface;
    if(left){
      const closest=camera.position.x>0?left:right;
      for(const mesh of [left,right]){
        const open=!cut && reveal && mesh===closest;
        mesh.userData.revealed=open;
        mesh.material.transparent=open;mesh.material.opacity=open ? .16:1;mesh.material.depthWrite=!open;
        mesh.renderOrder=open?6:0;
      }
      for(const mesh of heartMeshes){
        const open=reveal && view==="heart" && (mesh.name==="heart right ventricle" || mesh.name==="right cardiac atrium" || mesh.name==="heart left ventricle");
        mesh.userData.revealed=open;
        mesh.material.transparent=open;mesh.material.opacity=open ? .22:1;mesh.material.depthWrite=!open;mesh.renderOrder=open?6:0;
      }
    }
    layers?.paint?.({overview,view,reveal,cut,current,visible:overviewVisible,gpu:!!gpu,target:orbit.target});
    drawProjection(isolation);
    layers?.project?.(camera,view,width,height);
    for(let i=0;i<labels.length;i++){
      point.copy(anchors[i]).project(camera);
      const inside=Math.abs(point.x)<.93 && Math.abs(point.y)<.89;
      let text="";
      if(current)text=i===0?current.brain.inflow_ml_s.toFixed(1)+" mL/s in":
        i===1?(current.heart.aortic_open?"OPEN":"CLOSED"):current.heart.lv_ml.toFixed(1)+" mL";
      labels[i].place(point,inside && !closeup && !cut && !!current && !!left && (view==="both" || (view==="brain")===(i===0)) &&
        (width>374 || i!==1) && (!compact || view==="heart" || i!==1),text,width,height,i===0?-24:i===1?-44:12,
        compact && view==="both" && i===2?"left":undefined);
    }
  }
  function update(value){
    if(!value?.heart || !value?.brain)return;
    current=value;
    const h=value.heart,q=value.brain.inflow_ml_s;
    if(!cranial)return;
    const shorten=presentation.shortening?.(value)??clamp((131-h.lv_ml)/74,0,1.13);
    for(const mesh of heartMeshes){mesh.morphTargetInfluences[0]=shorten;mesh.morphTargetInfluences[1]=shorten*.85;}
    aorticLeaf.update(aorticOpening(h));
    mitralLeaf.update(h.mitral_open ? .27+.70*Math.sqrt(clamp(h.mitral_ml_s/320,0,1)):0);
    const drive=clamp((q-4)/22,0,1);
    cranial.material.emissiveIntensity=.06+.6*drive;
    arteries.material.emissiveIntensity=.07+.47*drive;
    aorta.material.emissiveIntensity=.09+.50*clamp(h.aortic_ml_s/460,0,1);
    presentation.colorFlow?.({cranial,arteries,aorta,aorticLeaf,mitralLeaf},value);
    schedule();
  }
  function add(mesh,owner=scene){
    owner.add(mesh);meshes.push(mesh);geometries.add(mesh.geometry);materials.add(mesh.material);return mesh;
  }
  let overviewVisible=true;
  const overview=[];
  if((gpu || layers?.software) && presentation.loadOverview){
    presentation.loadOverview(!!gpu).then(parts=>{
      if(dead){for(const m of parts){m.geometry.dispose();m.material.dispose();}return;}
      for(const m of parts)overview.push(add(m));
      host.dataset.overview="ready";schedule();
    }).catch(()=>{host.dataset.overview="unavailable";});
  }
  Promise.all([readBrainAtlas(),jsonAsset("./heart-anatomy.json"),jsonAsset("./circulation-context.json"),
    layers?.aorticSurface?.(!!gpu)]).then(([brain,cardiac,context,arch])=>{
    if(dead)return;
    if(context.schema!=="circulation-context/v1")throw Error("Unexpected context atlas.");
    for(const p of brain){
      const material=p.kind==="artery"?vesselMaterial(tissueColors.artery):
        new THREE.MeshStandardMaterial({color:tissueColors[p.kind],vertexColors:true,roughness:.83});
      const m=add(new THREE.Mesh(p.geometry,material));shared.add(p.geometry);m.userData.cuttable=true;cutMeshes.push(m);
      if(p.kind==="left")left=m;if(p.kind==="right")right=m;if(p.kind==="artery")cranial=m;
    }
    for(const part of context.parts){
      const bone=part.kind==="skull" || part.kind==="thorax";
      const g=part.kind==="aorta"&&arch?arch:contextGeometry(part,context.mm_per_unit);
      const m=add(new THREE.Mesh(g,bone?boneMaterial():vesselMaterial(part.kind==="aorta"?0xac493e:0xb65247)));
      m.userData.context=bone;
      if(part.kind==="skull"){m.userData.cuttable=true;cutMeshes.push(m);}else bodyContext.push(m);
      if(bone)m.renderOrder=7;
      if(part.kind==="aorta")aorta=m;if(part.kind==="arteries")arteries=m;
    }
    // Place the two reference atlases by the physical aortic valve landmark.
    // Navigation remains in the brain atlas coordinate system (millimetres).
    for(const side of [-1,1])bodyContext.push(add(new THREE.Mesh(carotidJunction(side),vesselMaterial(0xb35548))));
    const heart=createCardiacScene(cardiac);heart.setActivationMap(false);
    const body=heart.group.children[0],surfaces=body.children.slice();
    const source=name=>surfaces.find(m=>m.name===name).geometry.boundingBox.getCenter(vec());
    const valve=source("aortic valve"),mitral=source("mitral valve");
    body.scale.setScalar(cardiac.millimetersPerUnit);
    body.position.fromArray(context.valve_center_mm).addScaledVector(valve,-cardiac.millimetersPerUnit);
    scene.add(body);
    anchors[1].fromArray(context.valve_center_mm);
    if(aorta && presentation.valveWindow){
      rootSurface=aorta.geometry;rootWindow=presentation.valveWindow(rootSurface,anchors[1]);geometries.add(rootWindow);
    }
    anchors[2].copy(source("heart left ventricle")).add(vec(.20,-.12,.23)).multiplyScalar(cardiac.millimetersPerUnit).add(body.position);
    const replaced=new Set(["aortic valve","mitral valve","aortic arch","ascending aorta","descending aorta a"]);
    heartMeshes=surfaces.filter(m=>!replaced.has(m.name));
    for(const m of surfaces){
      if(replaced.has(m.name)){body.remove(m);m.geometry.dispose();m.material.dispose();}
      else {meshes.push(m);geometries.add(m.geometry);materials.add(m.material);}
    }
    const aorticAxis=vec(-.35,.9,.17).normalize(), aorticWidth=.108, aorticHeight=.104;
    aorticLeaf=leafletAssembly(valve,aorticAxis,vec(0,0,1),3,aorticWidth,aorticHeight,!!presentation.valveCollar,layers?.cuspShape);
    mitralLeaf=leafletAssembly(mitral,vec(.28,-.85,.28).normalize(),vec(0,0,1),2,.149,.115);
    for(const leaf of [aorticLeaf,mitralLeaf]){
      leaf.update(0);body.add(leaf.group);
      leaf.group.traverse(m=>{if(m.isMesh){meshes.push(m);geometries.add(m.geometry);materials.add(m.material);}});
    }
    bodyContext.push(...heartMeshes);
    for(const leaf of [aorticLeaf,mitralLeaf])leaf.group.traverse(m=>{if(m.isMesh)bodyContext.push(m);});
    if(presentation.valveCollar){
      const wall=presentation.valveCollar(rootSurface,anchors[1],aorticAxis,
        aorticWidth*cardiac.millimetersPerUnit,aorticHeight*cardiac.millimetersPerUnit);
      const detail=layers?.valveRoot?.({wall,center:anchors[1],axis:aorticAxis,leaf:aorticLeaf,
        width:aorticWidth*cardiac.millimetersPerUnit,height:aorticHeight*cardiac.millimetersPerUnit,gpu:!!gpu});
      if(detail&&detail.geometry!==wall)wall.dispose();
      collar=add(detail??new THREE.Mesh(wall,new THREE.MeshStandardMaterial({color:0xad6055,roughness:.64,vertexColors:wall.hasAttribute("color"),side:THREE.DoubleSide})));
      collar.visible=false;valveMeshes.add(collar);
      aorticLeaf.group.traverse(m=>{if(m.isMesh)valveMeshes.add(m);});
      if(view==="valve")setView("valve",{animate:false});
    }
    layers?.mount?.({cranial,arteries,aorta,bodyContext,heartMeshes,meshes,left,right,gpu:!!gpu});
    if(cut)enableCuts();
    if(current)update(current);
    host.dataset.anatomy=gpu?"ready":"fallback";schedule();
  }).catch(()=>{
    if(dead)return;
    host.dataset.anatomy="error";
    const msg=document.createElement("span");msg.textContent="Unable to load the anatomical references.";
    Object.assign(msg.style,{position:"absolute",left:"12px",top:"12px",color:"white"});host.append(msg);
  });
  // Linked workstations use an orthographic pose in the atlas coordinate system.
  function notifyPose(){
    if(presentation.onPose)presentation.onPose({target:orbit.target.toArray(),position:camera.position.toArray(),
      up:camera.up.toArray(),zoom:camera.zoom});
  }
  function applyPose(pose){
    orbit.target.fromArray(pose.target);camera.position.fromArray(pose.position);camera.up.fromArray(pose.up);
    camera.zoom=pose.zoom;camera.lookAt(orbit.target);camera.updateProjectionMatrix();orbit.update();schedule();
  }
  function keyboard(e){
    const d=.14;
    if(["0","+","=","-","ArrowLeft","ArrowRight","ArrowUp","ArrowDown","Escape"].includes(e.key))rig?.manual();
    if(e.key==="Escape" && rig){schedule();return;}
    if(e.key==="0"){if(cut)focusCut(cut.axis);else setView("both");}
    else if(["+","=","-"].includes(e.key)){
      camera.zoom=clamp(camera.zoom*(e.key==="-" ? .88:1.12),orbit.minZoom,orbit.maxZoom);
      camera.updateProjectionMatrix();
    }else if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)){
      const s=new THREE.Spherical().setFromVector3(camera.position.clone().sub(orbit.target));
      if(e.key==="ArrowLeft")s.theta-=d;if(e.key==="ArrowRight")s.theta+=d;
      if(e.key==="ArrowUp")s.phi-=d;if(e.key==="ArrowDown")s.phi+=d;
      s.makeSafe();camera.position.setFromSpherical(s).add(orbit.target);orbit.update();
    }else return;
    e.preventDefault();notifyPose();schedule();
  }
  orbit.addEventListener("change",schedule);
  if(presentation.onPose)orbit.addEventListener("change",notifyPose);
  canvas.addEventListener("keydown",keyboard);
  const observer=new ResizeObserver(size);observer.observe(host);setView("both",{animate:false});
  // Immediately copy the requested 3D projection, including the active
  // plane. Retain the orbit, the sample and the screen's original resolution.
  function snapshot(maxSide=2200,aspect=width/height,onProjection){
    if(!left||dead||!width||!height||cut&&!cutData||host.dataset.camera==="moving")
      throw Error("Wait for the camera and anatomy to settle.");
    if(frame){cancelAnimationFrame(frame);frame=0;}
    lastRaster=-Infinity;
    render(performance.now());
    const out=document.createElement("canvas");
    const ratio=gpu?.getPixelRatio(),leftEdge=camera.left,rightEdge=camera.right;
    const savedTop=camera.top,savedBottom=camera.bottom;
    try{
      if(gpu){
        gpu.setPixelRatio(1);
        const preset=presets[view],field=Math.max(preset.field,preset.width/aspect);
        camera.top=field/2;camera.bottom=-field/2;
        camera.right=field*aspect/2;camera.left=-camera.right;
        camera.updateProjectionMatrix();
        const size=Math.min(maxSide,4096);
        gpu.setSize(Math.round(size*Math.min(1,aspect)),Math.round(size*Math.min(1,1/aspect)),false);
        paintAnatomy(rig?.isolation>=.5&&!cut);
      }
      onProjection?.(camera);
      out.width=canvas.width;out.height=canvas.height;
      out.getContext("2d").drawImage(canvas,0,0);
      return out;
    }finally{
      if(gpu){
        camera.left=leftEdge;camera.right=rightEdge;
        camera.top=savedTop;camera.bottom=savedBottom;camera.updateProjectionMatrix();
        gpu.setPixelRatio(ratio);gpu.setSize(width,height,false);schedule();
      }
    }
  }
  function rotate(angle){
    if(dead||host.dataset.camera==="moving")return;
    const up=vec(0,1,0);
    camera.position.sub(orbit.target).applyAxisAngle(up,angle).add(orbit.target);
    camera.lookAt(orbit.target);orbit.update();schedule();
  }
  return {update,setView,setSection,preloadSection,applyPose,snapshot,rotate,setOverview(value){overviewVisible=Boolean(value);schedule();},cancelCamera(){rig?.cancel();},setReveal(value){reveal=Boolean(value);schedule();},reset(){setView("both");},dispose(){
    dead=true;cancelAnimationFrame(frame);observer.disconnect();rig?.dispose();orbit.dispose();canvas.removeEventListener("keydown",keyboard);
    clearCaps();guide.remove();for(const label of labels)label.remove();
    for(const g of geometries)if(!shared.has(g))g.dispose();
    for(const m of materials)m.dispose();
    layers?.dispose?.();gpu?.dispose();surround?.canvas.remove();canvas.remove();
  }};
}

