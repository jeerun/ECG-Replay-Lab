import * as THREE from "./three.module.js";
import {OrbitControls} from "./OrbitControls.js";
import {readBrainAtlas, paintFallback} from "./brain-scene.js";
import {createBrainSlicer} from "./brain-slice-geometry.js";
import {paintSectionAtlas} from "./brain-section-plate.js";

const palette = {left:0xc6a5a0, right:0xccada5, cerebellum:0xad998e, stem:0xcdb9a0, artery:0xa43d3e};
const partLabels = {left:"Left cerebral hemisphere", right:"Right cerebral hemisphere",
  cerebellum:"Cerebellum", stem:"Brainstem", artery:"Cerebral arteries"};
const target = new THREE.Vector3(0, -3, 0);
const clamp = THREE.MathUtils.clamp;

// The shared software projector accepts registered triangles. Keep the posterior
// half-space and split only the triangles which cross the chosen coronal plane.
function posteriorParts(parts, depth) {
  return parts.map(part => {
    const {positions, indices, shades} = part;
    const points = Array.from(positions), colors = Array.from(shades), faces = [];
    const cutVertex = (a, b) => {
      const x = a * 3, y = b * 3;
      const t = (depth - positions[x + 2]) / (positions[y + 2] - positions[x + 2]);
      const index = colors.length;
      points.push(positions[x] + t*(positions[y] - positions[x]), positions[x+1] + t*(positions[y+1] - positions[x+1]), depth);
      colors.push(shades[a] + t*(shades[b] - shades[a]));
      return index;
    };
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2];
      const za = positions[a*3 + 2], zb = positions[b*3 + 2], zc = positions[c*3 + 2];
      if (Math.max(za, zb, zc) <= depth) {
        faces.push(a, b, c);
      } else if (Math.min(za, zb, zc) < depth) {
        const triangle = [a, b, c], polygon = [];
        for (let k = 0; k < 3; k++) {
          const start = triangle[k], end = triangle[(k + 1) % 3];
          const z0 = positions[start*3 + 2], z1 = positions[end*3 + 2];
          if (z0 <= depth) polygon.push(start);
          if ((z0 < depth && z1 > depth) || (z0 > depth && z1 < depth)) polygon.push(cutVertex(start,end));
        }
        for (let k = 1; k < polygon.length-1; k++) faces.push(polygon[0], polygon[k], polygon[k+1]);
      }
    }
    return {kind:part.kind, positions:points, indices:faces, shades:colors};
  });
}

function softwareCap(ctx, canvas, bounds, depth, camera, w, h) {
  const project = (x,y) => {
    const p = new THREE.Vector3(x, y, depth).project(camera);
    return {x:(p.x + 1)*w/2, y:(1 - p.y)*h/2};
  };
  const a = project(bounds.uMin,bounds.vMax), b = project(bounds.uMax,bounds.vMax);
  const c = project(bounds.uMin,bounds.vMin);
  ctx.save();
  ctx.setTransform((b.x-a.x)/canvas.width, (b.y-a.y)/canvas.width,
    (c.x-a.x)/canvas.height, (c.y-a.y)/canvas.height, a.x, a.y);
  ctx.drawImage(canvas,0,0);
  ctx.restore();
}

function referenceMarks(ctx, width, height, pxPerMm, camera, leftSign) {
  ctx.save();
  ctx.font = "10px ui-monospace, Consolas, monospace";
  ctx.lineWidth = 1;
  ctx.strokeStyle = "#9bacac"; ctx.fillStyle = "#b7c6c5";
  const x = 14, y = height - 11;
  ctx.beginPath(); ctx.moveTo(x,y-4); ctx.lineTo(x,y); ctx.lineTo(x+20*pxPerMm,y); ctx.lineTo(x+20*pxPerMm,y-4); ctx.stroke();
  ctx.fillText("20 mm",x,y-7);
  const inverse = camera.quaternion.clone().invert();
  const bx = width-32, by = height-26;
  for (const [dx,dy,dz,label] of [[leftSign,0,0,"L"],[0,1,0,"S"],[0,0,1,"A"]]) {
    const dir = new THREE.Vector3(dx,dy,dz).applyQuaternion(inverse);
    const tx=bx+dir.x*15, ty=by-dir.y*15;
    ctx.globalAlpha=0.72+Math.max(0,dir.z)*0.28;
    ctx.beginPath();ctx.moveTo(bx,by);ctx.lineTo(tx,ty);ctx.stroke();
    ctx.fillText(label,tx+(dir.x<0?-7:1),ty+(dir.y<0?7:-1));
  }
  ctx.restore();
}

// The section painter fills each structure with the even–odd rule and draws
// arteries last. Test the same closed polygons so a cut face inherits its part.
function cutPartAt(section, x, y) {
  const ordered = [...section.parts.filter(part=>part.kind!=="artery"), ...section.parts.filter(part=>part.kind==="artery")];
  for (let i=ordered.length-1; i>=0; i--) {
    let inside=false;
    for (const loop of ordered[i].closed) {
      for (let a=0,b=loop.length-2; a<loop.length; b=a,a+=2) {
        const ax=loop[a], ay=loop[a+1], bx=loop[b], by=loop[b+1];
        if ((ay>y)!==(by>y) && x<(bx-ax)*(y-ay)/(by-ay)+ax) inside=!inside;
      }
    }
    if (inside) return ordered[i].kind;
  }
  return null;
}

function drawProbe(ctx, hit, box, camera) {
  const p=hit.point.clone().project(camera);
  const x=box.left+(p.x+1)*box.width/2, y=(1-p.y)*box.height/2;
  ctx.save();
  ctx.beginPath();ctx.arc(x,y,6,0,2*Math.PI);
  for (const [dx,dy] of [[0,1],[1,0],[0,-1],[-1,0]]) {
    ctx.moveTo(x+dx*8,y+dy*8);ctx.lineTo(x+dx*13,y+dy*13);
  }
  ctx.strokeStyle="#14232c";ctx.lineWidth=3.5;ctx.stroke();
  ctx.strokeStyle="#bbf3e6";ctx.lineWidth=1.5;ctx.stroke();ctx.restore();
}

// Both panels describe total retained tracer on the same anatomy. Render one
// registered field per camera pose and composite it at the same scale in both.
export async function mountTheatreBrains({previous, next, onStatus, onProbe}) {
  const parts = await readBrainAtlas();
  const slicer = createBrainSlicer(parts);
  const leftSign = Math.sign(parts.find(part=>part.kind==="left").geometry.boundingBox.max.x) || 1;
  const surfaces = [previous,next].map((host, i) => {
    const canvas = document.createElement("canvas");
    canvas.dataset.theatreBrain = i ? "next" : "previous";
    canvas.tabIndex = 0;
    canvas.setAttribute("role","img");
    canvas.setAttribute("aria-label","Registered cerebral anatomy. Drag or use arrow keys to orbit both views. Click tissue or press Enter to identify the atlas point. Escape clears the probe and zero resets the camera.");
    Object.assign(canvas.style,{display:"block",width:"100%",height:"100%",touchAction:"none",cursor:"grab"});
    host.append(canvas);
    return {host,canvas,ctx:canvas.getContext("2d")};
  });
  const screen = document.createElement("canvas"), capImage = document.createElement("canvas");
  capImage.width = capImage.height = 768;
  const context = screen.getContext("webgl2",{alpha:true,antialias:true,powerPreference:"low-power"});
  let renderer;
  if (context) {
    try { renderer = new THREE.WebGLRenderer({canvas:screen,context,alpha:true,antialias:true}); }
    catch { /* Use the registered software projection below. */ }
  }
  const cpuCanvas = document.createElement("canvas");
  const cpu = cpuCanvas.getContext("2d");
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-120,120,110,-110,1,1400);
  const clip = new THREE.Plane(new THREE.Vector3(0,0,-1),15);
  const capMap = new THREE.CanvasTexture(capImage);
  capMap.colorSpace = THREE.SRGBColorSpace;
  const cap = new THREE.Mesh(new THREE.PlaneGeometry(1,1),new THREE.MeshBasicMaterial({
    map:capMap, alphaTest:0.42, side:THREE.DoubleSide
  }));
  scene.add(cap);
  const meshes = parts.map(part => {
    const material = new THREE.MeshStandardMaterial({color:palette[part.kind],vertexColors:true,
      roughness:part.kind==="artery"?0.44:0.87,metalness:0});
    const mesh = new THREE.Mesh(part.geometry,material);
    mesh.name=part.kind;
    scene.add(mesh);
    return mesh;
  });
  scene.add(new THREE.HemisphereLight(0xffe9d9,0x697381,1.30));
  for (const [color,power,x,y,z] of [[0xffead8,2.0,-110,145,115],[0xc0defb,1.25,110,84,-80],[0xdf9b86,0.45,-65,-85,60]]) {
    const light = new THREE.DirectionalLight(color,power);
    light.position.set(x,y,z);scene.add(light);
  }
  let useGL = Boolean(renderer), section = true, depth = 15, pending = 0, closed = false;
  let slice = null, cutParts = null, selected = null;
  const raycaster = new THREE.Raycaster();
  const controls = [];
  if (renderer) {
    renderer.outputColorSpace=THREE.SRGBColorSpace;
    renderer.localClippingEnabled=true;
    renderer.setClearColor(0,0);
  }
  function setBackend() {
    for (const {host} of surfaces) host.dataset.renderer=useGL?"webgl":"canvas2d";
    if (!useGL) onStatus?.("Software atlas projection");
  }
  function schedule() {
    if (!closed && !pending) pending=requestAnimationFrame(draw);
  }
  function clearProbe() {
    if (!selected) return;
    selected=null;
    for (const {host} of surfaces) {delete host.dataset.probePart;delete host.dataset.probeMm;}
    onProbe?.(null);schedule();
  }
  function pick(surface, x, y) {
    // Picking after a resize or slider input must use the projection now on screen.
    if (pending) {cancelAnimationFrame(pending);draw();}
    const box=surface.box;
    if (!box) return;
    const cursor=new THREE.Vector2((x-box.left)*2/box.width-1,1-y*2/box.height);
    raycaster.setFromCamera(cursor,camera);
    const hits=raycaster.intersectObjects(meshes,false);
    const visible=hits.find(hit=>!section || hit.point.z<=depth+0.00001);
    let found=visible ? {kind:visible.object.name,point:visible.point,surface:"Atlas surface"} : null;
    if (section && slice) {
      const point=raycaster.ray.intersectPlane(clip,new THREE.Vector3());
      if (point && (!visible || point.distanceTo(raycaster.ray.origin)<=visible.distance+0.035)) {
        const kind=cutPartAt(slice,point.x,point.y);
        if (kind) found={kind,point,surface:"Coronal face"};
      }
    }
    if (!found) {clearProbe();return;}
    selected=found;
    const coordinates=found.point.toArray().map(n=>Number(n.toFixed(1)));
    for (const {host} of surfaces) {
      host.dataset.probePart=found.kind;host.dataset.probeMm=coordinates.join(" ");
    }
    onProbe?.({label:partLabels[found.kind],coordinates,surface:found.surface});
    schedule();
  }
  function reset() {
    clearProbe();
    camera.position.set(-leftSign*(section?177:220), section?74:62, section?220:151);
    camera.zoom=1;
    camera.lookAt(target);camera.updateProjectionMatrix();
    for (const control of controls) {control.target.copy(target);control.update();}
    schedule();
  }
  function keyboard(event) {
    if (event.key==="Enter") {
      const surface=surfaces.find(s=>s.canvas===event.currentTarget);
      pick(surface,surface.host.clientWidth/2,surface.host.clientHeight/2);
    } else if (event.key==="Escape") clearProbe();
    else if (event.key==="0") reset();
    else if (["+","=","-"].includes(event.key)) {
      clearProbe();camera.zoom=clamp(camera.zoom*(event.key==="-"?1/1.12:1.12),0.75,2.6);
      camera.updateProjectionMatrix();
    } else if (["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key)) {
      clearProbe();
      const polar = new THREE.Spherical().setFromVector3(camera.position.clone().sub(target));
      if (event.key==="ArrowLeft") polar.theta-=0.13;
      if (event.key==="ArrowRight") polar.theta+=0.13;
      if (event.key==="ArrowUp") polar.phi-=0.13;
      if (event.key==="ArrowDown") polar.phi+=0.13;
      polar.makeSafe();
      camera.position.setFromSpherical(polar).add(target);camera.lookAt(target);
      for (const control of controls) control.update();
    } else return;
    event.preventDefault();schedule();
  }
  for (const surface of surfaces) {
    const {canvas}=surface;
    const control = new OrbitControls(camera,canvas);
    control.target.copy(target);control.enablePan=false;control.minZoom=0.75;control.maxZoom=2.6;
    control.rotateSpeed=0.72;control.zoomSpeed=0.8;
    control.addEventListener("change",()=>{clearProbe();schedule();});
    canvas.addEventListener("keydown",keyboard);
    let tap=null;
    canvas.addEventListener("pointerdown",event=>{
      tap=event.isPrimary && event.button===0 ? {id:event.pointerId,x:event.clientX,y:event.clientY} : null;
    });
    canvas.addEventListener("pointermove",event=>{
      if (tap && Math.hypot(event.clientX-tap.x,event.clientY-tap.y)>4) tap=null;
    });
    canvas.addEventListener("pointercancel",()=>{tap=null;});
    canvas.addEventListener("pointerup",event=>{
      if (tap?.id===event.pointerId) {
        const rect=canvas.getBoundingClientRect();
        pick(surface,event.clientX-rect.left,event.clientY-rect.top);
      }
      tap=null;
    });
    controls.push(control);
  }
  const observer = new ResizeObserver(schedule);
  for(const {host} of surfaces) observer.observe(host);

  function prepareCut() {
    if (!section || slice?.offsetMm===depth) return;
    slice=slicer.slice("coronal",depth);
    const b=slice.bounds;
    paintSectionAtlas(capImage,slice);
    cap.position.set((b.uMin+b.uMax)/2,(b.vMin+b.vMax)/2,depth+0.03);
    cap.scale.set(b.uMax-b.uMin,b.vMax-b.vMin,1);
    capMap.needsUpdate=true;
    cutParts=null;
  }
  function draw() {
    pending=0;
    if (closed) return;
    const sizes=surfaces.map(({host})=>({w:host.clientWidth,h:host.clientHeight}));
    const width=Math.max(...sizes.map(s=>s.w)), height=Math.max(...sizes.map(s=>s.h));
    if(!width || !height) return;
    const dpi=Math.min(window.devicePixelRatio||1,useGL?1.65:1.25);
    const w=Math.max(1,Math.round(width*dpi)), h=Math.max(1,Math.round(height*dpi));
    const aspect=w/h, field=Math.max(205,194/aspect);
    camera.top=field/2;camera.bottom=-field/2;camera.right=field*aspect/2;camera.left=-camera.right;
    camera.updateProjectionMatrix();camera.updateMatrixWorld();
    prepareCut();
    clip.constant=depth;cap.visible=section;
    if (useGL) {
      if (screen.width!==w || screen.height!==h) renderer.setSize(w,h,false);
      renderer.render(scene,camera);
    } else {
      if (cpuCanvas.width!==w || cpuCanvas.height!==h) {cpuCanvas.width=w;cpuCanvas.height=h;}
      if (section && !cutParts) cutParts=posteriorParts(parts,depth);
      paintFallback(cpu,section?cutParts:parts,camera,w,h,null,false);
      if (section) {
        // In orthographic projection every retained vertex lies behind the cut
        // face when viewed from the anterior side, and in front from posterior.
        cpu.globalCompositeOperation=camera.position.z>=target.z?"source-over":"destination-over";
        softwareCap(cpu,capImage,slice.bounds,depth,camera,w,h);
        cpu.globalCompositeOperation="source-over";
      }
    }
    for (let i=0;i<surfaces.length;i++) {
      const {canvas,ctx}=surfaces[i], {w:cw,h:ch}=sizes[i];
      if (!cw || !ch) continue;
      const pw=Math.max(1,Math.round(cw*dpi)),ph=Math.max(1,Math.round(ch*dpi));
      if (canvas.width!==pw || canvas.height!==ph) {canvas.width=pw;canvas.height=ph;}
      ctx.setTransform(pw/cw,0,0,ph/ch,0,0);ctx.clearRect(0,0,cw,ch);
      // Match world scale by height and place the shared bitmap on device pixels.
      // A one-pixel difference in CSS grid widths should only crop the outer margin.
      const scale=ch/height;
      const left=Math.round((pw-w*(ph/h))/2) * cw/pw;
      const box={left,width:w*(ph/h)*cw/pw,height:ch};
      surfaces[i].box=box;
      ctx.drawImage(useGL?screen:cpuCanvas,left,0,box.width,ch);
      if (selected) drawProbe(ctx,selected,box,camera);
      referenceMarks(ctx,cw,ch,height*scale*camera.zoom/field,camera,leftSign);
    }
  }
  function sectionState() {
    for (const mesh of meshes) {
      mesh.material.clippingPlanes=section?[clip]:null;
      mesh.material.needsUpdate=true;
    }
    for (const {host} of surfaces) {
      host.dataset.section=String(section);
      host.dataset.depthMm=String(depth);
    }
  }
  screen.addEventListener("webglcontextlost", event=>{
    event.preventDefault();useGL=false;setBackend();schedule();
  });
  sectionState();setBackend();reset();

  return {
    update({ms,previous:oldValue,newValue}) {
      for(const [i,{host}] of surfaces.entries()) {
        host.dataset.readoutMs=String(ms);host.dataset.retainedU=String(i?newValue:oldValue);
      }
    },
    reset,clearProbe,
    setSection(value) {
      const enabled=Boolean(value);
      if (enabled===section) return;
      clearProbe();section=enabled;sectionState();schedule();
    },
    setPlane(mm) {
      if (!Number.isFinite(Number(mm))) return;
      clearProbe();depth=clamp(Math.round(Number(mm)),-45,50);
      for(const {host} of surfaces)host.dataset.depthMm=String(depth);
      schedule();
    },
    dispose() {
      closed=true;cancelAnimationFrame(pending);observer.disconnect();
      for (const control of controls) control.dispose();
      for (const {canvas} of surfaces) {canvas.removeEventListener("keydown",keyboard);canvas.remove();}
      for (const mesh of meshes) mesh.material.dispose();
      cap.geometry.dispose();cap.material.dispose();capMap.dispose();renderer?.dispose();
    }
  };
}
