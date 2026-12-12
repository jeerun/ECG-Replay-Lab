import * as THREE from "./three.module.js";
import {OrbitControls} from "./OrbitControls.js";

const ATLAS_URL = new URL("./brain-anatomy.json", import.meta.url);
const colors = {left: 0xb99d98, right: 0xc7a6a0, cerebellum: 0xb0988e, stem: 0xc6ab99, artery: 0xb94c44};
let atlasPromise;

function unpack(base64, Type) {
  const chars = atob(base64);
  const bytes = Uint8Array.from(chars, letter => letter.charCodeAt(0));
  return new Type(bytes.buffer);
}

export function readBrainAtlas() {
  if (!atlasPromise) atlasPromise = fetch(ATLAS_URL).then(response => {
    if (!response.ok) throw new Error("Anatomical atlas unavailable");
    return response.json();
  }).then(atlas => {
    if (atlas.schema !== "bodyparts3d-brain/v1") throw new Error("Unsupported anatomical atlas");
    return atlas.parts.map(part => {
      const positions = Float32Array.from(unpack(part.positions, Int16Array), value => value * 0.01);
      const indices = unpack(part.faces, Uint16Array);
      const shades = unpack(part.shade, Uint8Array);
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      const color = new Float32Array(shades.length * 3);
      for (let n = 0; n < shades.length; n++) color.fill(shades[n] / 255, 3*n, 3*n+3);
      geometry.setAttribute("color", new THREE.BufferAttribute(color, 3));
      geometry.setIndex(new THREE.BufferAttribute(indices, 1));
      geometry.computeVertexNormals();
      geometry.computeBoundingBox();
      return {kind: part.kind, geometry, positions, indices, shades};
    });
  }).catch(error => { atlasPromise = undefined; throw error; });
  return atlasPromise;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// The Canvas2D path projects the same registered triangle arrays. It draws
// only on user interaction or resize, so replay stays usable on software GPUs.
export function paintFallback(ctx, parts, camera, width, height, nearKind, cut) {
  ctx.clearRect(0, 0, width, height);
  const matrix = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const triangles = [];
  const eye = camera.position.clone().normalize();
  const light = new THREE.Vector3(-0.5, 0.85, 0.7).normalize();
  const vec = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (const part of parts) {
    if (cut && part.kind === nearKind) continue;
    const p = part.positions, id = part.indices;
    const projected = new Float32Array(p.length);
    for (let n = 0; n < p.length; n += 3) {
      vec.fromArray(p,n).applyMatrix4(matrix);
      projected[n] = (1 + vec.x) * width / 2;
      projected[n+1] = (1 - vec.y) * height / 2;
      projected[n+2] = vec.z;
    }
    const rgb = colors[part.kind];
    for (let t = 0; t < id.length; t += 3) {
      const i = id[t]*3, j = id[t+1]*3, k = id[t+2]*3;
      a.fromArray(p,i); b.fromArray(p,j).sub(a); c.fromArray(p,k).sub(a);
      b.cross(c).normalize();
      if (b.dot(eye) <= 0) continue;
      const shade = (0.59 + 0.41 * Math.max(0, b.dot(light))) * part.shades[id[t]]/255;
      const color = [rgb>>16, (rgb>>8)&255, rgb&255].map(v => Math.round(v*shade));
      triangles.push([projected[i+2]+projected[j+2]+projected[k+2], projected[i], projected[i+1],
        projected[j], projected[j+1], projected[k], projected[k+1], "rgb("+color.join(",")+")"]);
    }
  }
  triangles.sort((a,b) => b[0] - a[0]);
  // Drawing with subpixel antialiasing can leave cracks between adjacent
  // triangles. A fine same-colour stroke closes them at device pixel scale.
  ctx.lineWidth = 0.55;
  for (const [,x,y,u,v,s,t,fill] of triangles) {
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(u,v); ctx.lineTo(s,t); ctx.closePath();
    ctx.fillStyle = fill; ctx.strokeStyle = fill; ctx.fill(); ctx.stroke();
  }
}

export function createBrainScene(host) {
  const canvas = document.createElement("canvas");
  canvas.tabIndex = 0;
  canvas.setAttribute("role","img");
  canvas.setAttribute("aria-label","Registered brain and cerebral arteries. Drag or use arrow keys to rotate, plus and minus to zoom, and zero to reset.");
  Object.assign(canvas.style,{position:"absolute",inset:"0",width:"100%",height:"100%",display:"block",touchAction:"none"});
  if (getComputedStyle(host).position === "static") host.style.position = "relative";
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({canvas, antialias:true, alpha:true, powerPreference:"low-power"});
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    renderer.setClearColor(0,0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  } catch (_) { /* The same source surfaces are projected in Canvas2D below. */ }
  const surface = renderer ? canvas : canvas.cloneNode();
  if (!renderer) surface.tabIndex = 0;
  host.append(surface);
  const overlay = document.createElement("canvas");
  Object.assign(overlay.style,{position:"absolute",inset:"0",width:"100%",height:"100%",pointerEvents:"none"});
  overlay.setAttribute("aria-hidden","true");
  host.append(overlay);
  const hud = overlay.getContext("2d"), cpu = renderer ? null : surface.getContext("2d");
  const camera = new THREE.OrthographicCamera(-110,110,110,-110,0.5,1200);
  const scene = new THREE.Scene();
  const controls = new OrbitControls(camera,surface);
  controls.enablePan = false;
  controls.minZoom = 0.72;
  controls.maxZoom = 3.2;
  controls.enableDamping = false;
  controls.rotateSpeed = 0.64;
  controls.zoomSpeed = 0.8;
  scene.add(new THREE.HemisphereLight(0xffe7d6,0x484662,1.4));
  function light(color, strength, x, y, z) {
    const lamp = new THREE.DirectionalLight(color,strength);
    lamp.position.set(x,y,z);
    scene.add(lamp);
  }
  light(0xffeadc,1.95, -82,155,128);
  light(0xc8e6ff,1.29, 115,78,-85);
  light(0xe7b6a6,0.42, -48,-77,-64);
  let parts = [], meshes = [], nearKind = "right", leftSign = 1;
  let reveal = true, exposure = 0.4, pending = 0, dead = false;
  let width = 1, height = 1, softwareDirty = true;

  function reset() {
    camera.position.set(-leftSign*262,65,146);
    controls.target.set(0,-6,0);
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    camera.lookAt(controls.target);
    controls.update();
    softwareDirty = true;
    schedule();
  }
  function schedule() {
    if (!dead && !pending) pending = requestAnimationFrame(draw);
  }
  function drawHUD() {
    const ratio = overlay.width / width;
    hud.setTransform(ratio,0,0,ratio,0,0); hud.clearRect(0,0,width,height);
    hud.font = "10px Consolas, monospace";
    hud.fillStyle = "#d0d7d6"; hud.strokeStyle = "#a3b0ae"; hud.lineWidth = 1;
    const y = height-13, span = 20 * width * camera.zoom/(camera.right-camera.left);
    hud.beginPath(); hud.moveTo(13,y-3); hud.lineTo(13,y); hud.lineTo(13+span,y); hud.lineTo(13+span,y-3); hud.stroke();
    hud.fillText("20 mm",13,y-6);
    const q = camera.quaternion.clone().invert();
    const axes = [[leftSign,0,0,"L"],[0,1,0,"S"],[0,0,1,"A"]];
    const bx = width-30, by = height-25;
    for (const [x,y,z,label] of axes) {
      const v = new THREE.Vector3(x,y,z).applyQuaternion(q);
      const ex=bx+v.x*14, ey=by-v.y*14;
      hud.globalAlpha = 0.68 + 0.3*Math.max(0,v.z);
      hud.beginPath(); hud.moveTo(bx,by); hud.lineTo(ex,ey); hud.stroke();
      hud.fillText(label,ex+(v.x < 0 ? -7 : 2),ey+(v.y < 0 ? 6 : -1));
    }
    hud.globalAlpha = 1;
  }
  function draw() {
    pending = 0;
    if (dead || !width || !height) return;
    camera.updateMatrixWorld();
    nearKind = camera.position.x*leftSign >= 0 ? "left" : "right";
    for (const mesh of meshes) {
      const transparent = reveal && mesh.name === nearKind;
      mesh.material.transparent = transparent;
      mesh.material.opacity = transparent ? 0.20 : 1;
      mesh.material.depthWrite = !transparent;
      mesh.renderOrder = transparent ? 1 : 0;
      if (mesh.name === "artery") mesh.material.emissiveIntensity = 0.07 + exposure*0.65;
    }
    if (renderer) renderer.render(scene,camera);
    else if (cpu && softwareDirty && parts.length) {
      paintFallback(cpu,parts,camera,width,height,nearKind,reveal);
      softwareDirty = false;
    }
    drawHUD();
  }
  function size() {
    const rect = host.getBoundingClientRect();
    width = Math.max(1,Math.round(rect.width)); height = Math.max(1,Math.round(rect.height));
    const aspect = width/height, field = Math.max(204, 213/aspect);
    camera.top=field/2; camera.bottom=-field/2; camera.right=field*aspect/2; camera.left=-camera.right;
    camera.updateProjectionMatrix();
    if (renderer) renderer.setSize(width,height,false);
    else { surface.width=width; surface.height=height; }
    const dpi = Math.min(window.devicePixelRatio || 1,2);
    overlay.width=Math.round(width*dpi); overlay.height=Math.round(height*dpi);
    softwareDirty=true; schedule();
  }
  controls.addEventListener("change",() => { softwareDirty=true; schedule(); });
  function key(event) {
    const delta = 0.12;
    if (event.key === "0") reset();
    else if (["+","=","-"].includes(event.key)) {
      camera.zoom = clamp(camera.zoom*(event.key === "-" ? 0.9 : 1.11),0.72,3.2);
      camera.updateProjectionMatrix();
    } else if (["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key)) {
      const spherical=new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
      if (event.key === "ArrowLeft") spherical.theta-=delta;
      if (event.key === "ArrowRight") spherical.theta+=delta;
      if (event.key === "ArrowUp") spherical.phi-=delta;
      if (event.key === "ArrowDown") spherical.phi+=delta;
      spherical.makeSafe();
      camera.position.setFromSpherical(spherical).add(controls.target);
      controls.update();
    } else return;
    event.preventDefault(); softwareDirty=true; schedule();
  }
  surface.addEventListener("keydown",key);
  const observer = new ResizeObserver(size);
  observer.observe(host);
  reset(); size();
  host.dataset.anatomy = "loading";
  readBrainAtlas().then(result => {
    if (dead) return;
    parts = result;
    const left = parts.find(p => p.kind === "left").geometry.boundingBox.getCenter(new THREE.Vector3());
    leftSign = Math.sign(left.x) || 1;
    if (renderer) {
      meshes = parts.map(part => {
        const vessel = part.kind === "artery";
        const material = new THREE.MeshStandardMaterial({color:colors[part.kind],vertexColors:true,
          roughness:vessel ? 0.53 : 0.84,metalness:0,emissive:vessel ? 0xb63826 : 0});
        const mesh = new THREE.Mesh(part.geometry,material);
        mesh.name=part.kind;
        scene.add(mesh);
        return mesh;
      });
    }
    reset();
    host.dataset.anatomy = renderer ? "ready" : "fallback";
  }).catch(() => {
    if (dead) return;
    host.dataset.anatomy = "error";
    const msg=document.createElement("span");
    msg.textContent="Anatomical atlas could not be loaded.";
    Object.assign(msg.style,{position:"absolute",inset:"42% 12px auto",textAlign:"center",color:"#c9d8d7"});
    host.append(msg);
  });
  return {
    update({inflow}={}) {
      if (!Number.isFinite(inflow)) return;
      const next=clamp((inflow-4)/22,0,1);
      if (Math.abs(next-exposure)<0.008) return;
      exposure=next;
      if (renderer) schedule();
    },
    reset,
    setReveal(value) { reveal=Boolean(value); softwareDirty=true; schedule(); },
    dispose() {
      dead=true; cancelAnimationFrame(pending); observer.disconnect(); controls.dispose();
      surface.removeEventListener("keydown",key); surface.remove(); overlay.remove();
      for (const m of meshes) m.material.dispose();
      if (renderer) renderer.dispose();
    }
  };
}

