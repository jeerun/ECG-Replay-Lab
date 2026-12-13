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

// Registered anatomy only. Both layers retain their own depth testing, with
// arteries in the nearer half of the depth buffer so tissue cannot hide them.
// Camera-space lighting is fixed across the pair, independent of tracer values.
function atlasMaterial(vessel) {
  return new THREE.ShaderMaterial({
    vertexColors:true,
    defines:{ARTERY:vessel ? 1 : 0},
    vertexShader:`
      varying vec3 vNormal;
      varying float vShade;
      varying float vDistance;
      void main() {
        vNormal = normalMatrix * normal;
        vShade = color.r;
        vec4 eye = modelViewMatrix * vec4(position,1.);
        vDistance = eye.z;
        gl_Position = projectionMatrix * eye;
        gl_Position.z = .5 * (gl_Position.z + (ARTERY == 1 ? -1. : 1.) * gl_Position.w);
      }`,
    fragmentShader:`
      varying vec3 vNormal;
      varying float vShade;
      varying float vDistance;
      void main() {
        vec3 n = normalize(vNormal);
        float key = max(0.,dot(n,normalize(vec3(-.54,.75,.54))));
        float rim = pow(1.-clamp(n.z,0.,1.),2.);
        float nearSide = smoothstep(-365.,-190.,vDistance);
        // Display-referred sRGB palette. The transparent WebGL canvas is
        // premultiplied when copied into the two registered 2D viewports.
        #if ARTERY
          float glint = pow(max(0.,dot(n,normalize(vec3(-.32,.4,1.)))),13.);
          vec3 rgb = mix(vec3(.62,.16,.12),vec3(.98,.53,.36),key);
          rgb *= (.71+.33*nearSide)*(.84+.16*vShade);
          rgb += vec3(.20,.16,.13)*glint + vec3(.10,.06,.04)*rim;
          gl_FragColor = vec4(rgb,1.);
        #else
          float detail = (.49+.51*key)*vShade;
          vec3 rgb = mix(vec3(.16,.135,.145),vec3(.68,.60,.55),detail);
          rgb += vec3(.125,.13,.14)*rim;
          float alpha = clamp(.57 + .21*detail + .14*rim,0.,1.);
          gl_FragColor = vec4(alpha*rgb,alpha);
        #endif
      }`
  });
}

// Orthographic software pass. An offset of two NDC units places all arteries
// in front of the cortex while preserving depth within each group.
const vesselFrames = new WeakMap();
function paintVessels(ctx,parts,camera,w,h) {
  let frame=vesselFrames.get(ctx);
  if (!frame || frame.image.width!==w || frame.image.height!==h) {
    const count=Math.max(...parts.map(part=>part.positions.length));
    frame={image:ctx.createImageData(w,h),depth:new Float32Array(w*h),
      screen:new Float32Array(count),normal:new Float32Array(count)};
    vesselFrames.set(ctx,frame);
  }
  const {image,depth,screen:s,normal:n}=frame;
  const pixels=image.data;
  pixels.fill(0);depth.fill(Infinity);
  const view=camera.matrixWorldInverse;
  const m=new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,view).elements;
  const r=view.elements;
  for (const {geometry,positions:p,indices,kind,shades} of parts) {
    const artery=kind==="artery";
    const normals=geometry.attributes.normal.array;
    for (let i=0;i<p.length;i+=3) {
      const x=p[i],y=p[i+1],z=p[i+2];
      s[i]=(1+m[0]*x+m[4]*y+m[8]*z+m[12])*w/2-.5;
      s[i+1]=(1-m[1]*x-m[5]*y-m[9]*z-m[13])*h/2-.5;
      s[i+2]=m[2]*x+m[6]*y+m[10]*z+m[14]-(artery?2:0);
      const a=normals[i],b=normals[i+1],c=normals[i+2];
      n[i]=r[0]*a+r[4]*b+r[8]*c;
      n[i+1]=r[1]*a+r[5]*b+r[9]*c;
      n[i+2]=r[2]*a+r[6]*b+r[10]*c;
    }
    for (let k=0;k<indices.length;k+=3) {
      const a=indices[k]*3,b=indices[k+1]*3,c=indices[k+2]*3;
      const ax=s[a],ay=s[a+1],bx=s[b],by=s[b+1],cx=s[c],cy=s[c+1];
      const area=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
      if (area>=0) continue;
      const left=Math.max(0,Math.ceil(Math.min(ax,bx,cx))),right=Math.min(w-1,Math.max(ax,bx,cx));
      const top=Math.max(0,Math.ceil(Math.min(ay,by,cy))),bottom=Math.min(h-1,Math.max(ay,by,cy));
      for (let y=top;y<=bottom;y++) for (let x=left;x<=right;x++) {
        const u=((x-ax)*(cy-ay)-(y-ay)*(cx-ax))/area;
        const v=((y-ay)*(bx-ax)-(x-ax)*(by-ay))/area;
        const t=1-u-v;
        if (u<0 || v<0 || t<0) continue;
        const j=y*w+x,z=t*s[a+2]+u*s[b+2]+v*s[c+2];
        if (z>=depth[j]) continue;
        depth[j]=z;
        const nx=t*n[a]+u*n[b]+v*n[c],ny=t*n[a+1]+u*n[b+1]+v*n[c+1];
        const nz=t*n[a+2]+u*n[b+2]+v*n[c+2];
        const inv=1/Math.sqrt(nx*nx+ny*ny+nz*nz+1e-8);
        const light=Math.max(0,(-.43*nx+.66*ny+.615*nz)*inv);
        const rim=(1-Math.abs(nz)*inv)**2;
        const i=4*j;
        if (artery) {
          const shine=Math.max(0,(-.24*nx+.37*ny+.898*nz)*inv)**22;
          pixels[i]=151+92*light+53*shine;
          pixels[i+1]=41+80*light+50*shine+16*rim;
          pixels[i+2]=30+55*light+48*shine+9*rim;
          pixels[i+3]=255;
        } else {
          const ao=(t*shades[a/3]+u*shades[b/3]+v*shades[c/3])/255;
          const exposed=(.49+.51*light)*ao;
          pixels[i]=41+132*exposed+32*rim;
          pixels[i+1]=34+119*exposed+33*rim;
          pixels[i+2]=37+103*exposed+36*rim;
          pixels[i+3]=145+54*exposed+36*rim;
        }
      }
    }
  }
  ctx.putImageData(image,0,0);
}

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
export async function mountTheatreBrains({previous, next, onStatus, onProbe, onOrbit}) {
  const parts = await readBrainAtlas();
  const slicer = createBrainSlicer(parts);
  const leftSign = Math.sign(parts.find(part=>part.kind==="left").geometry.boundingBox.max.x) || 1;
  const surfaces = [previous,next].filter(Boolean).map((host, i) => {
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
  const originalMaterials = meshes.map(mesh=>mesh.material);
  const cortex = atlasMaterial(false), arteries = atlasMaterial(true);
  let vessels = false, orbiting = false, lastFrame = null;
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
  function setOrbit(active) {
    if (orbiting===active) return;
    orbiting=active;
    lastFrame=null;
    if (active) clearProbe();
    schedule();
    onOrbit?.(active);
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
    const visible=(vessels && hits.find(hit=>hit.object.name==="artery")) ||
      hits.find(hit=>!section || hit.point.z<=depth+0.00001);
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
    setOrbit(false);clearProbe();
    camera.position.set(-leftSign*(section?177:220), section?74:62, section?220:151);
    camera.zoom=1;
    camera.lookAt(target);camera.updateProjectionMatrix();
    for (const control of controls) {control.target.copy(target);control.update();}
    schedule();
  }
  function keyboard(event) {
    if (["Enter","Escape","0","+","=","-","ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key)) setOrbit(false);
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
    control.addEventListener("start",()=>setOrbit(false));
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
  function draw(now=performance.now()) {
    pending=0;
    if (closed) return;
    const sizes=surfaces.map(({host})=>({w:host.clientWidth,h:host.clientHeight}));
    const width=Math.max(...sizes.map(s=>s.w)), height=Math.max(...sizes.map(s=>s.h));
    if(!width || !height) return;
    if (orbiting) {
      if (lastFrame!==null) {
        const seconds=Math.min(0.15,(now-lastFrame)/1000);
        camera.position.sub(target).applyAxisAngle(camera.up,seconds*0.33).add(target);
        camera.lookAt(target);
      }
      lastFrame=now;
      schedule();
    }
    const dpi=vessels
      ? clamp(window.devicePixelRatio||1,orbiting?1:1.55,useGL?2:1.65)
      : Math.min(window.devicePixelRatio||1,useGL?1.65:1.25);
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
      if (vessels) paintVessels(cpu,parts,camera,w,h);
      else paintFallback(cpu,section?cutParts:parts,camera,w,h,null,false);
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
    for (const [index,mesh] of meshes.entries()) {
      if (vessels) mesh.material=mesh.name==="artery" ? arteries : cortex;
      else {
        mesh.material=originalMaterials[index];
        mesh.material.clippingPlanes=section?[clip]:null;
        mesh.material.needsUpdate=true;
      }
    }
    for (const {host} of surfaces) {
      host.dataset.view=vessels?"vessels":section?"section":"surface";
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
    reset,clearProbe,setOrbit,
    setView(view) {
      clearProbe();
      section=view==="section";
      vessels=view==="vessels";
      sectionState();schedule();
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
      for (const material of [...originalMaterials,cortex,arteries]) material.dispose();
      cap.geometry.dispose();cap.material.dispose();capMap.dispose();renderer?.dispose();
    }
  };
}
