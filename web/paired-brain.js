import * as THREE from "./three.module.js";
import {OrbitControls} from "./OrbitControls.js";
import {readBrainAtlas} from "./brain-scene.js";

const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const anatomyColors={left:0xcaa9a5,right:0xc9aaa7,cerebellum:0xb09a91,stem:0xd7bba3,artery:0x823e48};

function background() {
  const canvas=document.createElement("canvas");
  canvas.width=512; canvas.height=400;
  const g=canvas.getContext("2d");
  const shade=g.createRadialGradient(245,154,12,258,171,310);
  shade.addColorStop(0,"#243b42"); shade.addColorStop(.63,"#14272f"); shade.addColorStop(1,"#0a171e");
  g.fillStyle=shade; g.fillRect(0,0,512,400);
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;
  return map;
}

// Share a single camera, scene and GPU context. The only change between the
// two viewports in a frame is the native retained cerebral inventory.
export function createPairedBrain(host,sectionOptions) {
  const surfaces=["previous","next"].map(name=>host.querySelector("#pair-scene-"+name));
  const buttons=host.querySelector("#pair-camera");
  let renderer,scene,camera,meshes=[],controls=[],pending=0,loading=false,disabled=false;
  let section=null,anatomyMode="cutaway";
  let exposure=null,leftSign=1,dirty=true,opacity=.08,spinning=false,previousTime=0;
  const orbitTarget=new THREE.Vector3(0,-6,0);
  const overlay=document.createElement("canvas");
  overlay.className="pair-brain-overlay";
  overlay.setAttribute("aria-hidden","true");
  Object.assign(overlay.style,{position:"absolute",pointerEvents:"none",zIndex:"1",display:"none"});
  host.append(overlay);
  function fallback() {
    overlay.style.display="none";
    if (buttons) buttons.hidden=true;
    previousTime=0;
    for (const surface of surfaces) if (surface) surface.style.opacity="";
  }
  function failed() {
    disabled=true; fallback(); host.dataset.renderMode="atlas";
  }
  function schedule() {
    dirty=true;
    if (!pending && exposure && ((!disabled && meshes.length) || section?.active)) pending=requestAnimationFrame(draw);
  }
  function spin(yes) {
    spinning=yes;previousTime=0;
    host.querySelector("#pair-spin")?.setAttribute("aria-pressed",String(spinning));
    schedule();
  }
  function reset() {
    spin(false);
    if (!camera) return;
    if (section?.active) {
      const positions={coronal:[-leftSign*153,67,246],axial:[-leftSign*118,245,113],sagittal:[-leftSign*253,67,115]};
      camera.position.set(...positions[section.plane]);
    } else camera.position.set(-leftSign*178,-110,208);
    camera.zoom=1;
    camera.lookAt(orbitTarget);
    camera.updateProjectionMatrix();
    for (const control of controls) {control.target.copy(orbitTarget);control.update();}
    schedule();
  }
  function mode(next) {
    const wasSection=anatomyMode==="section";
    anatomyMode=next;
    section?.setActive(next==="section");
    host.querySelector("#pair-cortex")?.setAttribute("aria-pressed",String(next==="cortex"));
    host.querySelector("#pair-cutaway")?.setAttribute("aria-pressed",String(next==="cutaway"));
    host.dataset.brainView=next;
    const slider=host.querySelector("#pair-opacity");
    if (slider) slider.disabled=next!=="cutaway";
    if (next==="section" || wasSection) reset();
    schedule();
  }
  function key(e) {
    if (e.key==="0") reset();
    else if (["+","=","-"].includes(e.key)) {
      camera.zoom=clamp(camera.zoom*(e.key==="-"?.88:1.14),.7,2.5);
      camera.updateProjectionMatrix();
    } else if (["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)) {
      const orbit=new THREE.Spherical().setFromVector3(camera.position.clone().sub(orbitTarget));
      if (e.key==="ArrowLeft") orbit.theta-=.15;
      if (e.key==="ArrowRight") orbit.theta+=.15;
      if (e.key==="ArrowUp") orbit.phi-=.15;
      if (e.key==="ArrowDown") orbit.phi+=.15;
      orbit.makeSafe(); camera.position.setFromSpherical(orbit).add(orbitTarget);camera.lookAt(orbitTarget);
      for (const control of controls) control.update();
    } else return;
    e.preventDefault();schedule();
  }
  async function initialize() {
    loading=true;
    try {
      if (surfaces.some(s=>!s)) throw Error("Missing paired anatomy viewport");
      const parts=await readBrainAtlas();
      if (!exposure) {loading=false; return;}
      const left=parts.find(p=>p.kind==="left");
      leftSign=Math.sign(left.geometry.boundingBox.getCenter(new THREE.Vector3()).x)||1;
      if (sectionOptions) {
        const {createSectionScene}=await import("./brain-section-scene.js");
        section=createSectionScene(host,parts,{...sectionOptions,leftSign,onAlign:reset,schedule,
          onToggle:yes=>mode(yes?"section":"cutaway")});
        section.setVisible(Boolean(exposure));
        mode(sectionOptions.initial?"section":"cutaway");
      }
      const observer=new ResizeObserver(schedule);
      observer.observe(host);for(const s of surfaces)observer.observe(s);
      const context=overlay.getContext("webgl2",{alpha:true,antialias:true,powerPreference:"high-performance"});
      if (!context) {failed();schedule();return;}
      renderer=new THREE.WebGLRenderer({canvas:overlay,context,alpha:true,antialias:true});
      renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.4)); renderer.setClearColor(0,0);
      renderer.outputColorSpace=THREE.SRGBColorSpace;
      renderer.autoClear=false;
      scene=new THREE.Scene(); scene.background=background();
      if (section) {renderer.localClippingEnabled=true;scene.add(section.group);}
      camera=new THREE.OrthographicCamera(-115,115,108,-108,.5,1200);
      scene.add(new THREE.HemisphereLight(0xffe6d6,0x695f78,1.25));
      for (const [color,intensity,x,y,z] of [[0xffebda,2.1,-90,120,105],[0xc7e6ff,1.6,120,70,-90],[0xd7987c,.65,-20,-95,70]]) {
        const light=new THREE.DirectionalLight(color,intensity);
        light.position.set(x,y,z);scene.add(light);
      }
      meshes=parts.map(part=>{
        const material=new THREE.MeshStandardMaterial({color:anatomyColors[part.kind],vertexColors:true,
          roughness:part.kind==="artery"?.41:.78,metalness:0});
        if (part.kind==="artery") material.emissive.setHex(0xec7b67);
        const mesh=new THREE.Mesh(part.geometry,material);
        mesh.name=part.kind;scene.add(mesh);return mesh;
      });
      controls=surfaces.map(surface=>{
        const control=new OrbitControls(camera,surface);control.enablePan=false;control.enableDamping=false;
        control.minZoom=.7;control.maxZoom=2.5;control.rotateSpeed=.68;control.zoomSpeed=.8;
        control.target.copy(orbitTarget);control.addEventListener("change",schedule);
        surface.tabIndex=0;surface.addEventListener("keydown",key);
        surface.setAttribute("aria-label",surface.getAttribute("aria-label")+". Drag to orbit both brains. Arrow keys rotate, plus and minus zoom, zero resets.");
        return control;
      });
      host.querySelector("#pair-cortex")?.addEventListener("click",()=>mode("cortex"));
      host.querySelector("#pair-cutaway")?.addEventListener("click",()=>mode("cutaway"));
      host.querySelector("#pair-reset")?.addEventListener("click",reset);
      host.querySelector("#pair-spin")?.addEventListener("click",()=>spin(!spinning));
      const slider=host.querySelector("#pair-opacity");
      if (slider) {
        slider.value=String(Math.round(opacity*100));
        slider.addEventListener("input",()=>{opacity=clamp(Number(slider.value)/100,0,1);schedule();});
      }
      for (const surface of surfaces) surface.addEventListener("pointerdown",()=>spin(false));
      overlay.addEventListener("webglcontextlost",e=>{e.preventDefault();failed();});
      if (!section) mode("cutaway");
      reset();
    } catch {failed();}
  }
  function draw(now) {
    pending=0;
    if (!exposure || !dirty) return;
    dirty=false;
    section?.draw(exposure);
    if (disabled || !meshes.length) return;
    const rects=surfaces.map(s=>s.getBoundingClientRect());
    if (rects.some(r=>r.width<2||r.height<2)) {fallback();return;}
    const hostBox=host.getBoundingClientRect();
    const left=Math.min(...rects.map(r=>r.left)), top=Math.min(...rects.map(r=>r.top));
    const width=Math.round(Math.max(...rects.map(r=>r.right))-left), height=Math.round(Math.max(...rects.map(r=>r.bottom))-top);
    Object.assign(overlay.style,{left:(left-hostBox.left-host.clientLeft)+"px",top:(top-hostBox.top-host.clientTop)+"px",
      width:width+"px",height:height+"px",display:"block"});
    const size=renderer.getSize(new THREE.Vector2());
    if(size.x!==width || size.y!==height) renderer.setSize(width,height,false);
    renderer.setScissorTest(false);renderer.clear(true,true,true);
    renderer.setScissorTest(true);
    if (spinning && previousTime) {
      const angle=Math.min(80,now-previousTime)*.00017;
      camera.position.sub(orbitTarget).applyAxisAngle(camera.up,angle).add(orbitTarget);
      camera.lookAt(orbitTarget);
    }
    previousTime=now;
    for(const mesh of meshes) {
      // The cutaway stays on the anatomical right as the camera orbits.
      const ghost=anatomyMode==="cutaway" && mesh.name==="right" && opacity<1, m=mesh.material;
      const planes=section?.active ? section.clippingPlanes : null;
      if (m.clippingPlanes!==planes) {m.clippingPlanes=planes;m.needsUpdate=true;}
      mesh.visible=!ghost || opacity>0;
      m.transparent=ghost;m.opacity=ghost?opacity:1;m.depthWrite=!ghost;mesh.renderOrder=ghost?1:0;
      m.color.setHex(anatomyColors[mesh.name]);
    }
    const vessel=meshes.find(mesh=>mesh.name==="artery").material;
    for(const [i,r] of rects.entries()){
      const x=Math.round(r.left-left),y=Math.round(height-(r.bottom-top)),w=Math.round(r.width),h=Math.round(r.height);
      renderer.setViewport(x,y,w,h);renderer.setScissor(x,y,w,h);
      const aspect=w/h,field=Math.max(198,216/aspect);
      camera.top=field/2;camera.bottom=-field/2;camera.left=-field*aspect/2;camera.right=-camera.left;
      camera.updateProjectionMatrix();
      const amount=clamp(i===0?exposure.previous:exposure.next,0,1);
      vessel.emissiveIntensity=.035+amount*.93;
      if (section?.active) section.setExposure(amount);
      renderer.clearDepth();renderer.render(scene,camera);
    }
    for(const surface of surfaces) surface.style.opacity="0";
    host.dataset.renderMode="3d";
    if (buttons) buttons.hidden=false;
    if (spinning) schedule();
  }
  // Keep the last real section and its layout visible while painting is suspended.
  return {suspend() {
    exposure=null;previousTime=0;section?.pause();
  },update(next) {
    section?.setVisible(Boolean(next));
    if (!next) {exposure=null;fallback();return;}
    const changed=!exposure || exposure.previous!==next.previous || exposure.next!==next.next;
    exposure=next;
    if (disabled && !section?.active) return;
    if (!loading) initialize();
    else if (changed) schedule();
  }};
}
