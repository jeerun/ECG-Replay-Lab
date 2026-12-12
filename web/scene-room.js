import * as THREE from './three.module.js';

// The mat's top is the shared mounting plane. The instrument faces the +Z aisle.
const MAT_WIDTH = 6.1;
const MAT_DEPTH = 3.06;

function glazing() {
  // Reeded glass diffuses the yard beyond the window. The architectural
  // silhouettes and the falloff in daylight share one continuous pane.
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  const sky = ctx.createLinearGradient(0, 0, 0, 384);
  sky.addColorStop(0, '#b6cbd7');
  sky.addColorStop(0.48, '#f4f2e9');
  sky.addColorStop(0.68, '#aabbbd');
  sky.addColorStop(1, '#83969d');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1024, 384);
  ctx.filter = 'blur(11px)';
  ctx.fillStyle = '#95a5ad';
  ctx.fillRect(-28, 187, 519, 190);
  ctx.fillStyle = '#b4bfc0';
  ctx.fillRect(503, 231, 380, 163);
  ctx.fillStyle = '#83959d';
  for (let i = 0; i < 6; i++) ctx.fillRect(13 + i * 80, 225, 50, 39);
  ctx.filter = 'none';
  ctx.fillStyle = 'rgba(246,248,247,0.16)';
  ctx.fillRect(0, 0, 1024, 384);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({map: texture, toneMapped: false});
}

function daylightMask() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'black';
  ctx.fillRect(0, 0, 256, 256);
  ctx.filter = 'blur(9px)';
  ctx.fillStyle = 'white';
  for (let i = 0; i < 4; i++) ctx.fillRect(7 + i * 62, 40, 52, 169);
  return new THREE.CanvasTexture(canvas);
}

function matTexture(renderer) {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(canvas.width, canvas.height);
  let seed = 1769;
  for (let i = 0; i < pixels.data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const grain = (seed >>> 24) / 31 - 4;
    pixels.data[i] = 66 + grain;
    pixels.data[i + 1] = 77 + grain;
    pixels.data[i + 2] = 77 + grain;
    pixels.data[i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
  // The moulded lip catches a fine highlight around the rubber's edge.
  for (const [inset, color] of [[6, '#354242'], [7, '#526060']]) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.roundRect(inset, inset, canvas.width - 2 * inset, canvas.height - 2 * inset, 9);
    ctx.stroke();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return texture;
}

function makeSoftboxReflections(renderer) {
  // A small studio panorama is only sampled for PBR reflections. The room
  // itself is real geometry, so parallax and occlusion follow the camera.
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const sky = ctx.createLinearGradient(0, 0, 0, canvas.height);
  sky.addColorStop(0, '#a5acaf');
  sky.addColorStop(0.40, '#6b777b');
  sky.addColorStop(0.52, '#465256');
  sky.addColorStop(0.67, '#333a39');
  sky.addColorStop(1, '#232b2c');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#f8fcff';
  for (let i = 0; i < 4; i++) ctx.fillRect(67 + 23 * i, 59, 21, 51);
  ctx.fillStyle = '#fff8ec';
  ctx.fillRect(320, 35, 96, 11);
  ctx.fillRect(242, 60, 48, 6);
  const panorama = new THREE.CanvasTexture(canvas);
  panorama.colorSpace = THREE.SRGBColorSpace;
  panorama.mapping = THREE.EquirectangularReflectionMapping;
  const filter = new THREE.PMREMGenerator(renderer);
  const environment = filter.fromEquirectangular(panorama);
  filter.dispose();
  panorama.dispose();
  return environment;
}

function contactTexture() {
  // Ambient visibility on the rubber. Narrow shadows belong to the mounting
  // feet; the broader penumbrae sit beneath the chassis. Direct light still
  // casts its own directional map over the same surface.
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, 1024, 512);
  const scale = 1024 / MAT_WIDTH;
  function under(x, z, w, d, blur, opacity) {
    ctx.filter = 'blur(' + blur * scale + 'px)';
    ctx.fillStyle = 'rgba(0,0,0,' + opacity + ')';
    ctx.fillRect((x - w / 2 + MAT_WIDTH / 2) * scale,
      (z - d / 2 + MAT_DEPTH / 2) * scale, w * scale, d * scale);
  }
  for (const x of [-1.18, 1.18]) {
    under(x, -0.43, 2.12, 0.52, 0.22, 0.46);
    under(x, -0.43, 1.55, 0.63, 0.047, 0.79);
  }
  under(-0.63, 0.35, 2.78, 0.73, 0.074, 0.87);
  under(1.65, 0.41, 0.97, 0.45, 0.038, 0.89);
  const texture = new THREE.CanvasTexture(canvas);
  return texture;
}

function roundedMat(scene, renderer) {
  const w = MAT_WIDTH / 2;
  const d = MAT_DEPTH / 2;
  const r = 0.065;
  const shape = new THREE.Shape();
  shape.moveTo(-w + r, -d);
  shape.lineTo(w - r, -d);
  shape.quadraticCurveTo(w, -d, w, -d + r);
  shape.lineTo(w, d - r);
  shape.quadraticCurveTo(w, d, w - r, d);
  shape.lineTo(-w + r, d);
  shape.quadraticCurveTo(-w, d, -w, d - r);
  shape.lineTo(-w, -d + r);
  shape.quadraticCurveTo(-w, -d, -w + r, -d);
  const rubber = new THREE.MeshStandardMaterial({color: 0x303d3c, roughness: 0.93});
  const edge = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, {
    depth: 0.014, bevelEnabled: false, curveSegments: 6
  }), rubber);
  edge.rotation.x = -Math.PI / 2;
  edge.position.y = -0.015;
  edge.receiveShadow = true;
  scene.add(edge);
  const surface = new THREE.ShapeGeometry(shape, 6);
  const vertices = surface.attributes.position;
  for (let i = 0; i < vertices.count; i++) {
    surface.attributes.uv.setXY(i, vertices.getX(i) / MAT_WIDTH + 0.5,
      vertices.getY(i) / MAT_DEPTH + 0.5);
  }
  const grain = matTexture(renderer);
  const mat = new THREE.Mesh(surface, new THREE.MeshStandardMaterial({
    map: grain, bumpMap: grain, bumpScale: 0.0015, aoMap: contactTexture(),
    roughness: 0.76, metalness: 0.025
  }));
  mat.rotation.x = -Math.PI / 2;
  mat.receiveShadow = true;
  scene.add(mat);
}

export function buildRoom(scene, renderer) {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.91;
  scene.background = new THREE.Color(0x6b7b7f);
  scene.fog = new THREE.FogExp2(0x687a80, 0.042);
  const environment = makeSoftboxReflections(renderer);
  scene.environment = environment.texture;
  // Keep the render target available to the caller for the lifetime of the scene.
  scene.userData.roomEnvironment = environment;

  const sky = new THREE.HemisphereLight(0xdde8ff, 0x788181, 0.52);
  scene.add(sky);
  const windowLight = new THREE.DirectionalLight(0xfff2dc, 2.55);
  windowLight.position.set(-4.7, 5.1, 3.4);
  windowLight.target.position.set(0, 0, 0);
  windowLight.castShadow = true;
  windowLight.shadow.mapSize.set(1024, 1024);
  Object.assign(windowLight.shadow.camera, {
    left: -4.5, right: 4.5, top: 3.8, bottom: -3.8, near: 0.5, far: 15
  });
  windowLight.shadow.camera.updateProjectionMatrix();
  windowLight.shadow.bias = -0.00025;
  windowLight.shadow.normalBias = 0.007;
  windowLight.shadow.radius = 3;
  scene.add(windowLight, windowLight.target);
  const rim = new THREE.DirectionalLight(0xd1e7ff, 1.25);
  rim.position.set(3, 3.8, -2.2);
  scene.add(rim);

  const windowWash = new THREE.SpotLight(0xe5f5ff, 104, 15, 0.79, 0.90);
  windowWash.map = daylightMask();
  windowWash.position.set(-5.4, 2.95, 0.15);
  windowWash.target.position.set(-0.85, 1.30, -4.95);
  scene.add(windowWash, windowWash.target);

  const material = (color, roughness = 0.75, metalness = 0) =>
    new THREE.MeshStandardMaterial({color, roughness, metalness});
  const paint = material(0x788788);
  const wall = material(0x617375, 0.84);
  const cabinet = material(0x809091, 0.64, 0.10);
  const joints = material(0x354547);
  const alloy = material(0x93a09e, 0.36, 0.68);
  const fixtureFrame = material(0xafb7b6, 0.48, 0.56);
  const fastener = material(0x596465, 0.35, 0.77);
  const graphite = material(0x394345, 0.75);
  const laminate = material(0x98a19c, 0.58);
  const edgeBand = material(0x677475, 0.52, 0.16);
  const floor = material(0x65777a, 0.91);
  const light = new THREE.MeshStandardMaterial({
    color: 0xfafbf8, emissive: 0xe8f4ff, emissiveIntensity: 0.55, roughness: 0.35
  });

  // Repeated workshop construction uses a unit box and one draw call per finish.
  const batches = new Map();
  const unit = new THREE.BoxGeometry();
  function box(x, y, z, width, height, depth, finish) {
    if (!batches.has(finish)) batches.set(finish, []);
    const matrix = new THREE.Matrix4().makeScale(width, height, depth);
    matrix.setPosition(x, y, z);
    batches.get(finish).push(matrix);
  }

  // Laboratory bench with bonded laminate, a front extrusion, and T-slot legs.
  box(0, -0.025, -0.09, 7.15, 0.020, 3.65, laminate);
  box(0, -0.105, -0.09, 7.145, 0.14, 3.645, edgeBand);
  box(0, -0.188, -0.09, 7.12, 0.025, 3.62, graphite);
  box(0, -0.268, 1.53, 6.75, 0.15, 0.10, alloy);
  box(0, -0.263, 1.584, 6.62, 0.018, 0.008, graphite);
  box(0, -0.268, -1.67, 6.75, 0.15, 0.10, alloy);
  for (const x of [-3.24, 3.24]) {
    for (const offset of [-0.05, 0.05]) {
      box(x + offset, -0.27, 1.585, 0.027, 0.027, 0.01, fastener);
    }
    for (const z of [-1.63, 1.51]) {
      box(x, -1.02, z, 0.13, 1.63, 0.13, alloy);
      box(x, -1.04, z + 0.066, 0.021, 1.52, 0.005, graphite);
      box(x, -1.82, z, 0.17, 0.05, 0.17, graphite);
    }
    box(x, -0.27, -0.055, 0.11, 0.13, 3.09, alloy);
  }
  roundedMat(scene, renderer);

  // A recessed ground lead at the rear corner of the dissipative mat.
  const snap = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.038, 0.013, 16), fastener);
  snap.position.set(-2.93, 0.006, -1.37);
  scene.add(snap);
  const cord = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-2.93, 0.016, -1.37), new THREE.Vector3(-3.09, 0.016, -1.41),
    new THREE.Vector3(-3.42, -0.001, -1.61), new THREE.Vector3(-3.45, -0.02, -1.94),
    new THREE.Vector3(-3.43, -0.50, -1.99)
  ]);
  const lead = new THREE.Mesh(new THREE.TubeGeometry(cord, 28, 0.008, 5, false), graphite);
  lead.castShadow = true;
  scene.add(lead);

  // Panelled back wall with a continuous service bench and recessed doors.
  box(0, -1.88, 0, 19, 0.06, 18, floor);
  box(0, 1.45, -5.13, 16.4, 6.7, 0.15, joints);
  for (let bay = -4; bay <= 4; bay++) {
    for (const y of [-0.75, 1.54, 3.83]) {
      box(bay * 1.84, y, -5.018, 1.823, 2.272, 0.085, wall);
    }
  }
  box(0, -1.70, -3.92, 13.8, 0.27, 1.52, graphite);
  box(0, -0.91, -3.93, 13.8, 1.43, 1.52, paint);
  for (let i = -6; i <= 6; i++) {
    const x = i * 1.05;
    box(x, -0.90, -3.149, 1.035, 1.36, 0.06, cabinet);
    for (const dx of [0.178, 0.402]) {
      box(x + dx, -0.36, -3.093, 0.018, 0.024, 0.064, alloy);
    }
    box(x + 0.29, -0.36, -3.054, 0.26, 0.026, 0.019, alloy);
  }
  box(0, -0.156, -3.90, 13.94, 0.091, 1.66, laminate);
  box(0, 0.33, -4.92, 13.8, 0.14, 0.115, paint);
  // Bench service outlets have recessed flanges in the removable trunking.
  for (let outlet = -3; outlet <= 3; outlet++) {
    const x = outlet * 1.75 + 0.3;
    box(x, 0.335, -4.851, 0.16, 0.11, 0.024, wall);
    box(x - 0.027, 0.335, -4.836, 0.012, 0.030, 0.006, fastener);
    box(x + 0.027, 0.335, -4.836, 0.012, 0.030, 0.006, fastener);
  }

  // A shallow shelf with two closed test-instrument transport cases.
  box(3.02, 1.31, -4.56, 3.35, 0.061, 0.81, alloy);
  for (const x of [1.61, 4.40]) {
    box(x, 1.14, -4.84, 0.055, 0.32, 0.081, alloy);
    box(x, 1.26, -4.59, 0.055, 0.06, 0.56, alloy);
  }
  const caseColor = material(0x465352, 0.76);
  for (const x of [2.31, 3.63]) {
    box(x, 1.52, -4.53, 1.04, 0.34, 0.56, caseColor);
    box(x, 1.62, -4.53, 1.05, 0.026, 0.57, graphite);
    box(x, 1.68, -4.53, 1.05, 0.098, 0.57, caseColor);
    for (const dx of [-0.34, 0.34]) box(x + dx, 1.61, -4.233, 0.05, 0.09, 0.019, fastener);
    box(x, 1.57, -4.218, 0.22, 0.036, 0.045, graphite);
  }

  // High sidelights and ceiling strips define a bright, neutral calibration room.
  box(-6.48, 1.44, -0.3, 0.15, 6.7, 12.8, wall);
  box(7.61, 1.44, -0.3, 0.15, 6.7, 12.8, wall);
  box(0, 4.72, -0.1, 16, 0.14, 12.6, paint);
  box(-6.37, 2.05, -0.70, 0.05, 2.30, 7.55, fixtureFrame);
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(7.40, 2.20), glazing());
  pane.rotation.y = Math.PI / 2;
  pane.position.set(-6.336, 2.05, -0.70);
  scene.add(pane);
  for (let i = 0; i < 4; i++)
    box(-6.306, 2.05, -2.92 + i * 1.48, 0.050, 2.22, 0.047, fixtureFrame);
  box(-6.27, 0.88, -0.7, 0.25, 0.08, 7.70, paint);
  for (const x of [-2.3, 2.3]) {
    for (const z of [-2.4, 1.6]) {
      box(x, 4.59, z, 0.65, 0.080, 2.53, fixtureFrame);
      box(x, 4.546, z, 0.58, 0.02, 2.45, light);
    }
  }
  for (const [finish, matrices] of batches) {
    const instances = new THREE.InstancedMesh(unit, finish, matrices.length);
    matrices.forEach((matrix, i) => instances.setMatrixAt(i, matrix));
    instances.receiveShadow = true;
    // The key's shadow frustum encloses the workbench. Keep ceilings, walls
    // and lensed luminaires out of its caster pass.
    instances.castShadow = finish === alloy || finish === graphite || finish === caseColor;
    scene.add(instances);
  }
}
