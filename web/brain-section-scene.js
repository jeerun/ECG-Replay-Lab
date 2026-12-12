import * as THREE from "./three.module.js";
import {createBrainSlicer} from "./brain-slice-geometry.js";
import {drawSectionPlate,paintSectionAtlas} from "./brain-section-plate.js";

const basis={
  coronal:{u:[1,0,0],v:[0,1,0],axis:"z",initial:15},
  sagittal:{u:[0,0,1],v:[0,1,0],axis:"x",initial:-25},
  axial:{u:[1,0,0],v:[0,0,1],axis:"y",initial:27}
};

function capMaterial(lowMap,highMap) {
  return new THREE.ShaderMaterial({
    uniforms:{lowMap:{value:lowMap},highMap:{value:highMap},level:{value:0}},
    vertexShader:`varying vec2 atlasUv;
      void main(){atlasUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
    fragmentShader:`uniform sampler2D lowMap,highMap;uniform float level;varying vec2 atlasUv;
      void main(){
        vec4 cut=mix(texture2D(lowMap,atlasUv),texture2D(highMap,atlasUv),level);
        if(cut.a<0.40) discard;
        gl_FragColor=vec4(cut.rgb,1.0);
        #include <colorspace_fragment>
      }`,
    side:THREE.DoubleSide
  });
}

// UVs of the cut face and the detail plates refer to the same atlas millimetres.
// Two fixed textures let the GPU vary arterial brightness without re-slicing.
export function createSectionScene(host,parts,{leftSign,initial,onEdited,onToggle,onAlign,schedule}) {
  const byId=id=>host.querySelector("#pair-"+id);
  const button=byId("section"), choose=byId("plane"), slider=byId("depth");
  const plates=[byId("slice-previous"),byId("slice-next")];
  const slicer=createBrainSlicer(parts);
  let planeName=Object.hasOwn(basis,initial?.plane)?initial.plane:"coronal";
  let offsets={coronal:15,axial:27,sagittal:-25};
  if (initial && Number.isInteger(initial.depth)) offsets[planeName]=initial.depth;
  let active=false, visible=false, slice=null, timer=0, direction=-1, lastSaved=0;
  const scan=byId("section-sweep");
  const plateStates=[null,null];
  const clipPlane=new THREE.Plane();
  const group=new THREE.Group(), capMaps=[0,1].map(()=>{
    const canvas=document.createElement("canvas");
    const texture=new THREE.CanvasTexture(canvas);
    texture.colorSpace=THREE.SRGBColorSpace;
    texture.anisotropy=4;
    return texture;
  });
  const cap=new THREE.Mesh(new THREE.PlaneGeometry(1,1),capMaterial(...capMaps));
  group.add(cap);
  const corners=new THREE.LineSegments(new THREE.BufferGeometry(),new THREE.LineBasicMaterial({
    color:0x91b5b3,transparent:true,opacity:.53,depthWrite:false
  }));
  group.add(corners);group.visible=false;

  function offset() {return offsets[planeName];}
  function clampDepth() {
    const b=slicer.bounds(planeName);
    slider.min=String(Math.ceil(b.min));slider.max=String(Math.floor(b.max));
    offsets[planeName]=Math.min(Number(slider.max),Math.max(Number(slider.min),offset()));
    slider.value=String(offset());
    choose.value=planeName;
    const val=(offset()>0?"+":"")+offset()+" mm";
    byId("depth-value").textContent=val;
    slider.setAttribute("aria-valuetext",val);
    byId("depth-back").disabled=offset()===Number(slider.min);
    byId("depth-forward").disabled=offset()===Number(slider.max);
    host.dataset.sectionPlane=planeName;host.dataset.sectionDepth=String(offset());
  }
  function show() {
    button.hidden=!visible;
    button.setAttribute("aria-pressed",String(active));
    const open=visible&&active;
    byId("section-controls").hidden=!open;
    for (const node of host.querySelectorAll("[data-pair-section-only]")) node.hidden=!open;
    byId("opacity-field").hidden=open;
    group.visible=open;
  }
  function updateCut() {
    const next=slicer.slice(planeName,offset());
    if (slice===next) return;
    slice=next;
    const b=slice.bounds, cfg=basis[planeName], w=b.uMax-b.uMin,h=b.vMax-b.vMin;
    const u=new THREE.Vector3(...cfg.u),v=new THREE.Vector3(...cfg.v),n=u.clone().cross(v);
    const kept=planeName==="sagittal"?leftSign:-1;
    clipPlane.normal.set(0,0,0);clipPlane.normal[cfg.axis]=kept;
    clipPlane.constant=-kept*offset();
    group.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(u,v,n));
    group.position.copy(u).multiplyScalar((b.uMin+b.uMax)/2).addScaledVector(v,(b.vMin+b.vMax)/2);
    group.position[cfg.axis]=offset()-kept*.025;
    cap.scale.set(w,h,1);
    const points=[];
    for(const x of [-1,1]) for(const y of [-1,1]){
      const a=x*w/2,c=y*h/2;
      points.push(a-6*x,c,0,a,c,0,a,c,0,a,c-6*y,0);
    }
    corners.geometry.dispose();corners.geometry=new THREE.BufferGeometry();
    corners.geometry.setAttribute("position",new THREE.Float32BufferAttribute(points,3));
    for (const [i,map] of capMaps.entries()) {
      const canvas=map.image;
      if (canvas.width!==768 || canvas.height!==768) {canvas.width=768;canvas.height=768;}
      paintSectionAtlas(canvas,slice,{exposure:i,leftSign});
      map.needsUpdate=true;
    }
    const artery=slice.parts.find(p=>p.kind==="artery");
    byId("slice-info").textContent=(artery?.closed.length||0)+" closed arterial contours";
  }
  function stopScan() {
    if (!timer) return;
    clearInterval(timer);timer=0;
    scan.setAttribute("aria-pressed","false");scan.textContent="Sweep plane";
    onEdited({plane:planeName,depth:offset()});
  }
  function toggleScan() {
    if (timer) {stopScan();return;}
    if (!active || !visible) return;
    scan.setAttribute("aria-pressed","true");scan.textContent="Pause sweep";
    timer=setInterval(()=>{
      if (document.hidden || !visible || !active) {stopScan();return;}
      const lo=Number(slider.min),hi=Number(slider.max);
      if (offset()===lo) direction=1;
      if (offset()===hi) direction=-1;
      offsets[planeName]=Math.max(lo,Math.min(hi,offset()+direction));
      clampDepth();schedule();
      if (performance.now()-lastSaved>900) {
        lastSaved=performance.now();onEdited({plane:planeName,depth:offset()});
      }
    },100);
  }
  scan?.addEventListener("click",toggleScan);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)stopScan();});
  window.addEventListener("pagehide",stopScan);
  function edited(align=false) {
    stopScan();
    clampDepth();
    if (active) onEdited({plane:planeName,depth:offset()});
    if (align) onAlign();
    schedule();
  }
  button.addEventListener("click",()=>onToggle(!active));
  choose.addEventListener("change",()=>{
    if (!Object.hasOwn(basis,choose.value)) return;
    planeName=choose.value;edited(true);
  });
  slider.addEventListener("input",()=>{offsets[planeName]=Number(slider.value);edited();});
  clampDepth();show();
  return {
    group,clippingPlanes:[clipPlane],pause:stopScan,
    get active(){return active;},
    get plane(){return planeName;},
    setActive(value) {
      if (!value) stopScan();
      active=value;
      if (active) clampDepth();
      show();
      onEdited(active?{plane:planeName,depth:offset()}:null);
    },
    setVisible(value) { if (visible!==value) {if (!value) stopScan();visible=value;show();} },
    draw(exposure) {
      if (!active || !visible) return;
      updateCut();
      for(let i=0;i<2;i++) {
        const plate=plates[i],amount=i===0?exposure.previous:exposure.next;
        const prev=plateStates[i],width=plate.clientWidth,height=plate.clientHeight,dpr=window.devicePixelRatio;
        if (prev?.slice===slice && prev.amount===amount && prev.width===width && prev.height===height && prev.dpr===dpr) continue;
        drawSectionPlate(plate,slice,amount,{leftSign});
        plateStates[i]={slice,amount,width,height,dpr};
      }
    },
    setExposure(value) {cap.material.uniforms.level.value=value;}
  };
}
