import * as THREE from "./three.module.js";
import {potentialAt} from "./cardiac-model.js";

// Tank cross-sections, from iliac base to neck opening. At the electrode
// latitude each section intersects the exact electrode locus z = .26.
const profile = [
  [-1.22,.56],[-1.17,.62],[-1.03,.66],[-.83,.72],[-.63,.825],[-.44,.905],
  [-.20,.958],[0,.982],[.22,.99],[.43,1.035],[.63,1.085],[.74,1.065],
  [.80,.96],[.85,.76],[.90,.57],[.96,.465],[1.04,.385],[1.15,.355],[1.22,.36]
];
const VECTOR = new THREE.Vector3(), Z = new THREE.Vector3(0,0,1);
const yMin = profile[0][0], yMax = profile.at(-1)[0];
const electrodeRadiusSq = 1-(.26/.5)**2;

function halfWidth(y) {
  let i=1;
  while(i<profile.length-1 && y>profile[i][0]) i++;
  const [y0,w0]=profile[i-1], [y1,w1]=profile[i], u=(y-y0)/(y1-y0);
  // Hermite interpolation preserves the characteristic shoulder break without
  // visible polygonal corners at the recorded profile levels.
  const prev=profile[Math.max(0,i-2)], next=profile[Math.min(profile.length-1,i+1)];
  const m0=(w1-prev[1])/(y1-prev[0])*(y1-y0);
  const m1=(next[1]-w0)/(next[0]-y0)*(y1-y0);
  return (2*u**3-3*u*u+1)*w0+(u**3-2*u*u+u)*m0+
         (-2*u**3+3*u*u)*w1+(u**3-u*u)*m1;
}
function dimensions(y) {
  const width=halfWidth(y);
  const atElectrode=Math.max(0,electrodeRadiusSq-(y/1.2)**2);
  const depth=.26/Math.sqrt(Math.max(.10,1-atElectrode/(width*width)));
  return [width,depth];
}
function shellPoint(y,theta) {
  const [w,d]=dimensions(y);
  const x=Math.cos(theta)*w, z=Math.sin(theta)*d;
  // Molded chest, clavicles and sternum. Taper relief to zero (with zero
  // derivative) at the front electrode plane to preserve the calibrated locus.
  const fade=THREE.MathUtils.smoothstep(Math.abs(z-.26),0,.15);
  const gauss=(u,spread)=>Math.exp(-((u/spread)**2));
  const ax=Math.abs(x), front=Math.max(0,Math.sin(theta))**2;
  const clavicle=.063*gauss(y-(.83-.18*ax+.040*Math.sin(5*ax)),.054)*gauss(ax-.38,.34);
  const chest=.118*gauss(ax-.42,.30)*gauss(y-.45,.24)
             -.030*gauss(x,.095)*gauss(y-.34,.38);
  const costal=.046*gauss(y-(.04-.40*ax),.073)*gauss(ax-.40,.35);
  const abdomen=.034*gauss(ax-.19,.16)*gauss(y+.40,.35)-.030*gauss(x,.07)*gauss(y+.53,.065);
  const scapula=-.042*gauss(ax-.42,.23)*gauss(y-.53,.24)*Math.max(0,-Math.sin(theta))**2;
  return new THREE.Vector3(x,y,z+fade*((clavicle+chest+costal+abdomen)*front+scapula));
}
function ringPoints(y,n=72) {
  return Array.from({length:n+1},(_,i)=>shellPoint(y,Math.PI*2*i/n));
}
function shellGeometry() {
  const n=72,h=80, positions=[], indices=[], uv=[];
  for(let j=0;j<=h;j++) {
    const y=yMin+(yMax-yMin)*j/h;
    for(let i=0;i<n;i++) {
      const p=shellPoint(y,i/n*Math.PI*2);
      positions.push(p.x,p.y,p.z);uv.push(i/n,j/h);
      if(j===h) continue;
      const k=j*n+i, next=j*n+(i+1)%n;
      indices.push(k,k+n,next+n,k,next+n,next);
    }
  }
  const g=new THREE.BufferGeometry();
  g.setIndex(indices);g.setAttribute("position",new THREE.Float32BufferAttribute(positions,3));
  g.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  g.setAttribute("color",new THREE.BufferAttribute(new Float32Array(positions.length),3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute("field",new THREE.BufferAttribute(new Float32Array(positions.length/3),1).setUsage(THREE.DynamicDrawUsage));
  g.computeVertexNormals();g.computeBoundingSphere();
  return g;
}
function surfaceMaterial() {
  const m=new THREE.MeshPhysicalMaterial({vertexColors:true,transparent:true,opacity:.84,
    metalness:.015,roughness:.58,clearcoat:.16,clearcoatRoughness:.40,depthWrite:false,side:THREE.FrontSide});
  const side=128, noise=new Uint8Array(side*side);
  let seed=17031;
  for(let i=0;i<noise.length;i++) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    noise[i]=96+(seed>>>26);
  }
  const grain=new THREE.DataTexture(noise,side,side,THREE.RedFormat);
  grain.wrapS=grain.wrapT=THREE.RepeatWrapping;
  grain.minFilter=grain.magFilter=THREE.LinearFilter;grain.repeat.set(6,5);grain.needsUpdate=true;
  m.bumpMap=grain;m.bumpScale=.0025;
  // Contours derive from the same signed field used for the actual vertex colors.
  // The derivative softens the edge as a contour rotates away from the camera.
  m.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace("#include <common>",
      "#include <common>\nattribute float field;\nvarying float vPhantomField;")
      .replace("#include <begin_vertex>","#include <begin_vertex>\nvPhantomField=field;");
    shader.fragmentShader=shader.fragmentShader.replace("#include <common>",
      "#include <common>\nvarying float vPhantomField;").replace("#include <color_fragment>", [
        "#include <color_fragment>",
        "float rawBand = abs(vPhantomField) * 9.0;",
        "float bandDist = abs(fract(rawBand + .5) - .5);",
        "float width = max(fwidth(rawBand), .002);",
        "float line = 1.0 - smoothstep(width*.30, width*1.35, bandDist);",
        "float strength = smoothstep(.025,.19,abs(vPhantomField));",
        "diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.71,.86,.86), line*strength*.24);"
      ].join("\n"));
  };
  m.customProgramCacheKey=()=>"phantom-equipotentials-v1";
  return m;
}
function add(parent,g,m,x=0,y=0,z=0) {
  const mesh=new THREE.Mesh(g,m);mesh.position.set(x,y,z);parent.add(mesh);return mesh;
}
function alloy(color,metalness=.55,roughness=.32) {
  return new THREE.MeshStandardMaterial({color,metalness,roughness});
}
function bar(parent,a,b,r,m) {
  const direction=b.clone().sub(a);
  const rod=add(parent,new THREE.CylinderGeometry(r,r,direction.length(),12),m);
  rod.position.copy(a).lerp(b,.5);
  rod.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),direction.normalize());
  return rod;
}
function disc(parent,frontRadius,backRadius,depth,mat,z) {
  const part=add(parent,new THREE.CylinderGeometry(frontRadius,backRadius,depth,40),mat,0,0,z);
  part.rotation.x=Math.PI/2;
  return part;
}
function ovalPlate(group,w,d,y,height,m) {
  const pad=add(group,new THREE.CylinderGeometry(1,1,height,64),m,0,y,0);
  pad.scale.set(w,1,d);return pad;
}
function tube(points,r,material,parent) {
  const curve=new THREE.CatmullRomCurve3(points);
  return add(parent,new THREE.TubeGeometry(curve,Math.max(36,points.length*2),r,7),material);
}
function enclosure(group,width,depth,height,y,mat) {
  const w=width/2,d=depth/2,r=.11;
  const shape=new THREE.Shape();
  shape.moveTo(w-r,d);shape.lineTo(-w+r,d);shape.quadraticCurveTo(-w,d,-w,d-r);
  shape.lineTo(-w,-d+r);shape.quadraticCurveTo(-w,-d,-w+r,-d);
  shape.lineTo(w-r,-d);shape.quadraticCurveTo(w,-d,w,-d+r);
  shape.lineTo(w,d-r);shape.quadraticCurveTo(w,d,w-r,d);
  const geo=new THREE.ExtrudeGeometry(shape,{depth:height,bevelEnabled:true,
    bevelSize:.015,bevelThickness:.012,bevelSegments:3,curveSegments:6});
  geo.rotateX(-Math.PI/2);geo.translate(0,-height/2,0);
  const plate=add(group,geo,mat,0,y,0);plate.receiveShadow=true;plate.castShadow=true;
  return plate;
}
function identificationPlate(group) {
  if(typeof document==="undefined") return;
  const c=document.createElement("canvas");c.width=640;c.height=80;
  const ctx=c.getContext("2d");
  if(!ctx) return;
  ctx.fillStyle="#31434a";ctx.fillRect(0,0,c.width,c.height);
  ctx.fillStyle="#e2efec";ctx.font="600 37px Arial";ctx.textBaseline="middle";ctx.textAlign="center";
  ctx.fillText("CONDUCTIVE TORSO PHANTOM",320,40);
  const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;
  add(group,new THREE.PlaneGeometry(1.12,.14),new THREE.MeshBasicMaterial({map:tex,toneMapped:false}),0,-1.378,.550);
}

export function createFieldScene() {
  const group=new THREE.Group();group.name="Body-surface field tank";
  const hardware=alloy(0xa7bbc6,.65,.30), gunmetal=alloy(0x3e5560,.58,.38);
  const rubber=alloy(0x17272e,.05,.73), pale=alloy(0xccd7d3,.32,.34);
  const edge=new THREE.MeshStandardMaterial({color:0xb3dedd,metalness:.18,roughness:.19,
    transparent:true,opacity:.80,depthWrite:false});
  const cool=new THREE.Color("#5088bf"), neutral=new THREE.Color("#c3bcae"), warm=new THREE.Color("#cf885b");
  const deepCool=new THREE.Color("#accfe1"), brightWarm=new THREE.Color("#f5c99d");
  const geom=shellGeometry(), body=add(group,geom,surfaceMaterial());
  body.name="Torso surface potential";body.renderOrder=2;
  // Precision-molded rim, gasketing and panel seams identify the phantom as an
  // instrument. The front stays clear for the potential map and electrode axis.
  for(const y of [yMin,yMax]) {
    const rim=tube(ringPoints(y),.019,edge,group);rim.renderOrder=3;
    const flush=tube(ringPoints(y+(y===yMin?.029:-.029)),.005,hardware,group);flush.renderOrder=3;
  }
  for(const angle of [0,Math.PI]) {
    const points=Array.from({length:65},(_,i)=>shellPoint(yMin+(yMax-yMin)*i/64,angle));
    tube(points,.008,edge,group).renderOrder=3;
    for (const y of [-.98,-.48,.02,.48,.76,1.06]) {
      const q=shellPoint(y,angle);
      add(group,new THREE.SphereGeometry(.018,12,8),hardware,q.x,q.y,q.z);
    }
  }
  // The rear support is visible through the shell and around its shoulder.
  for(const sign of [-1,1]) {
    bar(group,new THREE.Vector3(sign*.42,-1.37,-.19),new THREE.Vector3(sign*.42,-1.18,-.19),.044,hardware);
  }
  // A sealed neck fill cap, molded flange and recessed service screws.
  ovalPlate(group,.349,.247,yMax-.009,.022,pale);
  ovalPlate(group,.13,.092,yMax+.012,.021,gunmetal);
  ovalPlate(group,.105,.076,yMax+.027,.018,hardware);
  add(group,new THREE.BoxGeometry(.110,.003,.012),gunmetal,0,yMax+.038,0);
  for (const x of [-.83,.83]) for (const z of [-.35,.35]) {
    add(group,new THREE.CylinderGeometry(.068,.076,.055,24),rubber,x,-1.49,z);
  }
  enclosure(group,2.05,1.00,.060,-1.455,gunmetal);
  enclosure(group,2.08,1.055,.137,-1.38,alloy(0xadbdba,.27,.44));
  for(const x of [-.83,.83]) for(const z of [-.37,.37]) {
    const screw=add(group,new THREE.CylinderGeometry(.024,.021,.008,16),hardware,x,-1.294,z);
    add(group,new THREE.BoxGeometry(.026,.004,.005),gunmetal,x,screw.position.y+.006,z);
  }
  ovalPlate(group,.64,.34,-1.277,.048,gunmetal);
  ovalPlate(group,.605,.31,-1.246,.019,hardware);
  ovalPlate(group,.57,.27,-1.228,.019,pale);
  identificationPlate(group);
  const central=new THREE.Group();group.add(central);
  const core=add(central,new THREE.SphereGeometry(.065,24,16),
    new THREE.MeshBasicMaterial({color:0xf8f2ca}));
  core.name="Dipole origin";
  const arrow=new THREE.ArrowHelper(new THREE.Vector3(0,1,0),new THREE.Vector3(),.4,0xf9efc6,.10,.064);
  arrow.name="Instantaneous dipole";group.add(arrow);

  const axisGeometry=new THREE.BufferGeometry();
  axisGeometry.setAttribute("position",new THREE.BufferAttribute(new Float32Array(6),3));
  const axis=new THREE.Line(axisGeometry,new THREE.LineDashedMaterial({color:0xd9e6db,
    dashSize:.045,gapSize:.027,transparent:true,opacity:.85,depthWrite:false}));
  axis.name="Lead axis";axis.renderOrder=4;group.add(axis);
  const axisHead=add(group,new THREE.ConeGeometry(.024,.074,16),new THREE.MeshBasicMaterial({color:0xf3e7b9}));
  axisHead.renderOrder=4;
  function contact(positive) {
    const node=new THREE.Group();node.name=positive?"Positive electrode":"Negative electrode";group.add(node);
    const color=positive?0xe3a06f:0x6ebce6;
    const band=alloy(color,.28,.29);
    // Adhesive foam, crimped metal snap and molded lead cap are concentric
    // with the mathematical contact. The printed sign remains visible on orbit.
    disc(node,.144,.147,.012,pale,.009);
    const tab=add(node,new THREE.SphereGeometry(1,16,8),pale,.118,0,.010);
    tab.scale.set(.058,.044,.009);
    disc(node,.096,.112,.015,alloy(0xb3c2c1,.66,.33),.020);
    disc(node,.075,.088,.019,hardware,.036);
    const dome=add(node,new THREE.SphereGeometry(1,32,16),band,0,0,.047);
    dome.scale.set(.080,.080,.038);
    const ring=add(node,new THREE.TorusGeometry(.081,.006,9,40),rubber,0,0,.044);
    ring.castShadow=true;
    const signMaterial=new THREE.MeshBasicMaterial({color:0x20343c});
    add(node,new THREE.BoxGeometry(.057,.010,.003),signMaterial,0,0,.086);
    if(positive) add(node,new THREE.BoxGeometry(.010,.057,.003),signMaterial,0,0,.086);
    const socketX=positive?.79:-.79, socketY=-1.376, socketZ=.54;
    const jack=new THREE.Group();jack.position.set(socketX,socketY,socketZ);
    jack.name=positive?"Positive terminal":"Negative terminal";group.add(jack);
    disc(jack,.071,.074,.013,gunmetal,.004);
    disc(jack,.057,.060,.020,hardware,.013);
    disc(jack,.044,.047,.055,band,.044);
    disc(jack,.027,.039,.068,rubber,.099);
    for(let i=0;i<4;i++) disc(jack,.028-i*.002,.029-i*.002,.010,rubber,.129+i*.009);
    const cableMaterial=alloy(positive?0xb86641:0x457c98,.04,.51);
    const lead=new THREE.Mesh(new THREE.BufferGeometry(),cableMaterial);
    lead.name=positive?"Positive lead wire":"Negative lead wire";group.add(lead);
    const sleeve=new THREE.Group();group.add(sleeve);
    sleeve.name=positive?"Positive strain relief":"Negative strain relief";
    for(let i=0;i<4;i++) disc(sleeve,.027-i*.003,.030-i*.003,.014,cableMaterial,.008+i*.013);
    return {node,lead,sleeve,terminal:new THREE.Vector3(socketX,socketY,socketZ+.164),positive};
  }
  const plus=contact(true),minus=contact(false);
  function place(e,coords) {
    const point=e.node.position.fromArray(coords),[w,d]=dimensions(point.y);
    const dy=.001, [wa,da]=dimensions(point.y-dy),[wb,db]=dimensions(point.y+dy);
    // Gradient of the local elliptical section gives the contact pad its tangent plane.
    const slopeX=(wb-wa)/(2*dy),slopeZ=(db-da)/(2*dy);
    const normal=new THREE.Vector3(point.x/(w*w),-(point.x**2)*slopeX/w**3-(point.z**2)*slopeZ/d**3,
      point.z/(d*d)).normalize();
    e.node.quaternion.setFromUnitVectors(Z,normal);
    const tip=point.clone().addScaledVector(normal,.045),side=point.x>=0?1:-1;
    const tangent=new THREE.Vector3(side*.86,-.35,.30).normalize();
    e.sleeve.position.copy(tip).addScaledVector(tangent,.047);
    e.sleeve.quaternion.setFromUnitVectors(Z,tangent);
    const start=tip.clone().addScaledVector(tangent,.095);
    // The cable approaches its jack from the front. The depth of the broad
    // lower bend keeps crossed leads in front of the case when polarity flips.
    const bendX=side*Math.max(Math.abs(start.x)+.13,
                            THREE.MathUtils.lerp(.69,1.12,THREE.MathUtils.smoothstep(point.y,-.95,-.30)));
    const points=[start,start.clone().addScaledVector(tangent,.105),
      new THREE.Vector3(bendX,THREE.MathUtils.lerp(start.y,-1.32,.40),.52),
      new THREE.Vector3(bendX*.99,THREE.MathUtils.lerp(start.y,-1.40,.83),.62),
      new THREE.Vector3(e.terminal.x+(bendX-e.terminal.x)*.28,-1.39,.79),
      e.terminal.clone().add(new THREE.Vector3(0,0,.040)),e.terminal];
    const wireGeometry=new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points),56,.012,8);
    e.lead.geometry.dispose();e.lead.geometry=wireGeometry;
  }
  const positions=geom.attributes.position,colors=geom.attributes.color,field=geom.attributes.field;
  // Precompute the unit-dipole response at each fixed shell vertex. The
  // homogeneous dipole potential is linear in the three source components.
  const basis=new Float32Array(positions.count*3);
  for(let i=0;i<positions.count;i++) {
    const point=[positions.getX(i),positions.getY(i),positions.getZ(i)];
    basis[3*i]=potentialAt(point,[1,0,0]);
    basis[3*i+1]=potentialAt(point,[0,1,0]);
    basis[3*i+2]=potentialAt(point,[0,0,1]);
  }
  const pixel=new THREE.Color();
  let lastDipole=[], lastPair=[];
  function frame(sample,pair) {
    const {dipole}=sample;
    if(dipole.some((v,i)=>v!==lastDipole[i])) {
      for(let i=0;i<positions.count;i++) {
        const raw=basis[3*i]*dipole[0]+basis[3*i+1]*dipole[1]+basis[3*i+2]*dipole[2];
        const signed=raw/(1.00+Math.abs(raw)),s=Math.abs(signed);
        field.setX(i,signed);
        const peak=signed<0?cool:warm,bright=signed<0?deepCool:brightWarm;
        pixel.copy(neutral).lerp(peak,Math.min(.87,s*2.0)).lerp(bright,Math.max(0,(s-.43)*1.22));
        colors.setXYZ(i,pixel.r,pixel.g,pixel.b);
      }
      colors.needsUpdate=true;field.needsUpdate=true;
      VECTOR.fromArray(dipole);const length=VECTOR.length();
      arrow.visible=length>.002;
      if(arrow.visible) {
        const arrowLength=.06+.48*length/(.50+length);
        arrow.setDirection(VECTOR.normalize());arrow.setLength(arrowLength,arrowLength*.25,.063);
      }
      lastDipole=[...dipole];
    }
    const nextPair=[...pair.positive,...pair.negative];
    if(nextPair.some((v,i)=>v!==lastPair[i])) {
      place(plus,pair.positive);place(minus,pair.negative);
      const a=minus.node.position.clone(),b=plus.node.position.clone(),dir=b.clone().sub(a).normalize();
      const points=axis.geometry.attributes.position;
      points.setXYZ(0,a.x,a.y,a.z);points.setXYZ(1,b.x,b.y,b.z);points.needsUpdate=true;
      axis.computeLineDistances();axis.geometry.computeBoundingSphere();
      axisHead.position.copy(b).addScaledVector(dir,-.155);
      axisHead.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),dir);
      lastPair=nextPair;
    }
  }
  return {group,frame,view:{eye:[.80,.32,4.87],target:[0,-.16,0]},
    labels:[{text:"Positive electrode",position:()=>plus.node.position,side:1},
            {text:"Negative electrode",position:()=>minus.node.position,side:-1}]};
}
