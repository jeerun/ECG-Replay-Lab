import * as THREE from './three.module.js';

// All dimensions share the tabletop coordinate system. The front panels face +Z.
export function buildRig(scene, {policy = false} = {}) {
  const root = new THREE.Group();
  root.name = 'ECG test instruments';
  scene.add(root);
  const materials = {
    shell: standard(0x43565a, .33, .28), shellEdge: standard(0x788580, .36, .2),
    face: standard(0xbfc7bc, .42, .11), trim: standard(0x344044, .34),
    rubber: standard(0x252b2b, .65), recess: standard(0x101618, .70),
    bezel: standard(0x202a2e, .28), aluminum: standard(0xb7c3c3, .25, .75),
    steel: standard(0x707e80, .3, .70), pin: standard(0xc2a15c, .22, .74),
    source: standard(0x3a5357, .36, .38), mint: standard(0x529c85, .40),
    ivory: standard(0xe2e2d6, .43), amber: standard(0xcd9753, .42),
    cable: standard(0x333b3c, .66), insulator: standard(0xe8e2ce, .48)
  };
  const m = materials;
  const geometryCache = new Map();
  function standard(color, roughness, metalness = 0) {
    return new THREE.MeshStandardMaterial({color, roughness, metalness});
  }
  // Fine stipple breaks up broad highlights on powder coat and injection moulding.
  // Noise is generated locally and deterministically; no image asset is required.
  const grainCanvas=document.createElement('canvas');
  grainCanvas.width=grainCanvas.height=128;
  const grainContext=grainCanvas.getContext('2d'), grainImage=grainContext.createImageData(128,128);
  let seed=187;
  for(let i=0;i<grainImage.data.length;i+=4) {
    seed=(Math.imul(1664525,seed)+1013904223)>>>0;
    const value=118+(seed>>>27);
    grainImage.data[i]=grainImage.data[i+1]=grainImage.data[i+2]=value;
    grainImage.data[i+3]=255;
  }
  grainContext.putImageData(grainImage,0,0);
  const grain=new THREE.CanvasTexture(grainCanvas);
  grain.wrapS=grain.wrapT=THREE.RepeatWrapping;
  grain.repeat.set(3.5,3.5);
  for(const [material,depth] of [[m.face,.0011],[m.shell,.0016],[m.source,.0018],[m.rubber,.0020]]) {
    material.bumpMap=grain; material.bumpScale=depth;
  }
  function object(parent, geometry, material, x, y, z, shadows = true) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    parent.add(mesh);
    return mesh;
  }
  function group(parent, x = 0, y = 0, z = 0) {
    const node = new THREE.Group();
    node.position.set(x, y, z);
    parent.add(node);
    return node;
  }
  function cached(key, build) {
    if (!geometryCache.has(key)) geometryCache.set(key, build());
    return geometryCache.get(key);
  }
  function slabGeometry(w, h, d, radius, bevel) {
    return cached([w,h,d,radius,bevel].join('/'), () => {
      const b = Math.min(bevel, d / 3, h / 5, w / 5);
      const a = w / 2 - b, e = h / 2 - b;
      const r = Math.max(.0001, Math.min(radius - b, a, e));
      const s = new THREE.Shape();
      s.moveTo(-a + r, -e); s.lineTo(a - r, -e);
      s.quadraticCurveTo(a, -e, a, -e + r); s.lineTo(a, e-r);
      s.quadraticCurveTo(a, e, a-r, e); s.lineTo(-a+r, e);
      s.quadraticCurveTo(-a, e, -a, e-r); s.lineTo(-a, -e+r);
      s.quadraticCurveTo(-a, -e, -a+r, -e);
      const geo = new THREE.ExtrudeGeometry(s, {depth:d-2*b, bevelEnabled:b>0,
        bevelSize:b, bevelThickness:b, bevelSegments:3, curveSegments:5});
      geo.translate(0,0,-d/2+b);
      return geo;
    });
  }
  function slab(parent,w,h,d,r,b,material,x,y,z) {
    return object(parent,slabGeometry(w,h,d,r,b),material,x,y,z);
  }
  function box(parent,w,h,d,material,x,y,z) {
    return object(parent,cached('box'+[w,h,d],()=>new THREE.BoxGeometry(w,h,d)),material,x,y,z);
  }
  function cylGeometry(r1,r2,length,n=32) {
    return cached('cyl'+[r1,r2,length,n],()=>new THREE.CylinderGeometry(r1,r2,length,n));
  }
  function barrel(parent,r1,r2,length,material,x,y,z,n=32) {
    const mesh = object(parent,cylGeometry(r1,r2,length,n),material,x,y,z);
    mesh.rotation.x = Math.PI/2;
    return mesh;
  }
  function cylinderAlong(parent,a,b,radius,material) {
    const end = new THREE.Vector3(...b), start = new THREE.Vector3(...a);
    const direction = end.clone().sub(start);
    const mid = start.addScaledVector(direction,.5);
    const mesh = object(parent,cylGeometry(radius,radius,direction.length(),12),material,mid.x,mid.y,mid.z);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0,1,0),direction.normalize());
    return mesh;
  }
  function repeated(parent,geometry,material,poses) {
    const mesh = new THREE.InstancedMesh(geometry,material,poses.length);
    const pose = new THREE.Object3D();
    poses.forEach(([x,y,z,rx=0,ry=0,rz=0],i)=>{
      pose.position.set(x,y,z);
      pose.rotation.set(rx,ry,rz);
      pose.updateMatrix();
      mesh.setMatrixAt(i,pose.matrix);
    });
    mesh.castShadow=true; mesh.receiveShadow=true;
    parent.add(mesh);
    return mesh;
  }
  function cableGeometry(points,radius) {
    const curve = new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p)));
    return new THREE.TubeGeometry(curve,Math.max(20,points.length*6),radius,8,false);
  }
  function cable(parent,points,radius,material) {
    return object(parent,cableGeometry(points,radius),material,0,0,0);
  }

  // Front-panel markings are vector text printed at high DPI onto the case.
  function markings(parent,w,h,x,y,z,paint,allowReprint=false) {
    const cv=document.createElement('canvas');
    cv.width=Math.min(2048,Math.max(256,Math.ceil(w*1024)));
    cv.height=Math.max(48,Math.round(cv.width*h/w));
    const ctx=cv.getContext('2d');
    const scale=cv.width/w;
    const legend=(value,tx,ty,size,color='#283737',align='left',weight=600)=>{
      ctx.textAlign=align;ctx.textBaseline='middle';ctx.fillStyle=color;
      ctx.font=weight+' '+Math.round(size*scale)+'px Arial, sans-serif';
      ctx.fillText(value,(w/2+tx)*scale,(h/2-ty)*scale);
    };
    paint(legend);
    const texture=new THREE.CanvasTexture(cv);
    texture.colorSpace=THREE.SRGBColorSpace;
    texture.anisotropy=4;
    const material=new THREE.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,toneMapped:false});
    const printed = object(parent,new THREE.PlaneGeometry(w,h),material,x,y,z,false);
    if (allowReprint) printed.userData.reprint = draw => {
      ctx.clearRect(0, 0, cv.width, cv.height);
      draw(legend);
      texture.needsUpdate = true;
    };
    return printed;
  }
  function fasteners(parent,positions,size) {
    const heads=positions.map(([x,y,z])=>[x,y,z,Math.PI/2,0,0]);
    repeated(parent,cylGeometry(size,size*.9,.007,16),m.steel,heads);
    const slots=positions.flatMap(([x,y,z])=>[[x,y,z+.004,0,0,.65],[x,y,z+.004,0,0,.65+Math.PI/2]]);
    repeated(parent,new THREE.BoxGeometry(size*1.15,size*.20,.002),m.recess,slots);
  }
  function feet(parent,spreadX,spreadZ,radius,height) {
    const positions=[];
    for (const x of [-spreadX,spreadX]) for(const z of [-spreadZ,spreadZ]) positions.push([x,height/2,z]);
    repeated(parent,cylGeometry(radius*.85,radius,height,24),m.rubber,positions);
  }
  function drum(parent,x,y,z,r,depth) {
    barrel(parent,r*1.12,r*1.12,.012,m.recess,x,y,z);
    barrel(parent,r,r*.96,depth,m.trim,x,y,z+depth*.5);
    const ribs=[];
    for(let i=0;i<22;i++) {
      const a=2*Math.PI*i/22;
      ribs.push([x+Math.cos(a)*r*.96,y+Math.sin(a)*r*.96,z+depth*.47,0,0,a-Math.PI/2]);
    }
    repeated(parent,new THREE.BoxGeometry(r*.12,r*.10,depth*.81),m.rubber,ribs);
    barrel(parent,r*.89,r*.89,.009,m.shellEdge,x,y,z+depth);
    const pointer=box(parent,r*.10,r*.45,.004,m.recess,x+r*.16,y+r*.49,z+depth+.006);
    pointer.rotation.z=-.3;
  }
  function bnc(parent,x,y,z,plugged=false) {
    barrel(parent,.061,.061,.026,m.steel,x,y,z,6);
    barrel(parent,.044,.046,.065,m.aluminum,x,y,z+.039);
    barrel(parent,.035,.035,.004,m.recess,x,y,z+.073);
    barrel(parent,.021,.021,.005,m.insulator,x,y,z+.076);
    barrel(parent,.007,.007,.008,m.pin,x,y,z+.078);
    cylinderAlong(parent,[x-.051,y,z+.048],[x+.051,y,z+.048],.009,m.aluminum);
    const collar=[];
    for(let i=0;i<26;i++) {
      const a=i*Math.PI/13;
      collar.push([x+.045*Math.cos(a),y+.045*Math.sin(a),z+.026,0,0,a]);
    }
    repeated(parent,new THREE.BoxGeometry(.004,.004,.024),m.steel,collar);
    if(plugged) {
      barrel(parent,.052,.048,.075,m.aluminum,x,y,z+.093);
      barrel(parent,.025,.039,.077,m.rubber,x,y,z+.166);
    }
  }
  const policyLabels=[];
  function monitor(centerX,angle,isFresh) {
    const support=group(root,centerX,0,-.43);
    feet(support,.61,.23,.077,.043);
    slab(support,1.54,.084,.61,.047,.012,m.shellEdge,0,.073,.005);
    slab(support,.45,.40,.21,.065,.025,m.trim,0,.30,-.045);
    slab(support,.38,.41,.23,.045,.011,m.shellEdge,0,.37,-.04);
    const p=group(support,0,1.15,0);
    p.rotation.set(-.055,angle,0);
    slab(p,2.24,1.42,.53,.103,.036,m.shell,0,0,0);
    slab(p,2.254,1.427,.043,.095,.006,m.recess,0,0,.179);
    slab(p,2.252,1.429,.112,.100,.021,m.face,0,0,.234);
    // Wraparound impact protection, with the assembly screws inside the corner pads.
    for(const sx of [-1,1]) for(const sy of [-1,1]) {
      slab(p,.188,.218,.527,.051,.018,m.rubber,sx*1.048,sy*.629,.013);
      slab(p,.15,.109,.044,.029,.009,m.trim,sx*1.044,sy*.639,.282);
    }
    // The LCD sits in a separately moulded gasket with an inner graphite lip.
    slab(p,1.937,1.148,.036,.055,.013,m.bezel,-.12,.052,.298);
    slab(p,1.824,1.054,.023,.029,.007,m.recess,-.12,.052,.316);
    const screenMat=new THREE.MeshBasicMaterial({color:0xffffff,toneMapped:false});
    const screen=object(p,new THREE.PlaneGeometry(1.76,.99),screenMat,-.12,.052,.330,false);
    screen.name=isFresh?'Freshness monitor LCD':'Basic display LCD';
    const channel = policy ? (isFresh?'B  /  POLICY REPLAY':'A  /  RECORDED QNX') : (isFresh?'FRESHNESS MONITOR':'BASIC DISPLAY');
    if (policy) screen.name=channel+' LCD';
    const instrumentLegend=timeout=>put=>{
      put(channel,-.902,0,.063);
      put(policy ? 'LOSS TIMEOUT   /   '+timeout+' MS' : 'BMEG   /   ECG REPLAY LAB',.91,-.017,.034,'#465753','right',550);
    };
    const label=markings(p,2.11,.19,0,-.566,.294,instrumentLegend('—'),policy);
    if (policy) policyLabels.push(ms=>label.userData.reprint(instrumentLegend(ms)));
    // Hardware controls on the side strip are display-only: source mode keys are on the generator.
    const cx=.943;
    slab(p,.221,.976,.015,.030,.004,m.shellEdge,cx,.068,.291);
    slab(p,.204,.951,.009,.023,.003,m.trim,cx,.068,.300);
    barrel(p,.028,.032,.012,m.recess,cx,.486,.308);
    barrel(p,.016,.017,.009,m.mint,cx,.486,.317);
    markings(p,.196,.065,cx,.410,.308,put=>put('POWER',0,0,.030,'#d1dcd5','center'));
    for (let i=0;i<3;i++) {
      slab(p,.151,.059,.014,.019,.003,m.recess,cx,.276-i*.089,.308);
      slab(p,.134,.046,.024,.015,.005,i===0?m.shellEdge:m.ivory,cx,.276-i*.089,.317);
    }
    drum(p,cx,-.13,.308,.071,.052);
    markings(p,.192,.08,cx,-.263,.308,put=>put('DISPLAY',0,0,.030,'#d1dcd5','center'));
    const corners=[[-1.049,.638,.307],[1.049,.638,.307],[-1.049,-.638,.307],[1.049,-.638,.307]];
    fasteners(p,corners,.020);
    // Narrow louvres, a rear service door and a full carry handle remain visible while orbiting.
    const vents=[];
    for(const side of [-1,1]) for(let col=0;col<7;col++) for(let row=0;row<2;row++) {
      vents.push([side*1.121,-.225+row*.41,-.177+col*.048,0,Math.PI/2,0]);
    }
    repeated(p,slabGeometry(.022,.275,.007,.01,.002),m.recess,vents);
    slab(p,1.87,1.14,.025,.07,.009,m.shellEdge,0,0,-.27);
    const back=group(p,0,0,-.286); back.rotation.y=Math.PI;
    slab(back,.86,.58,.015,.035,.005,m.trim,0,.07,.002);
    const louvers=[];
    for(let i=0;i<10;i++) louvers.push([0,-.13+i*.045,.013]);
    repeated(back,new THREE.BoxGeometry(.71,.014,.008),m.recess,louvers);
    bnc(back,isFresh ? -.69 : .69,-.34,.003,true);
    for(const x of [-.44,.44]) slab(p,.119,.096,.097,.024,.014,m.trim,x,.744,-.07);
    slab(p,1.01,.078,.108,.038,.023,m.rubber,0,.796,-.07);
    return screen;
  }
  const screens=[monitor(-1.18,.035,false),monitor(1.18,-.035,true)];

  const source=group(root,-.63,0,.35);
  feet(source,1.11,.23,.068,.046);
  slab(source,2.72,.444,.694,.084,.032,m.source,0,.267,0);
  slab(source,2.74,.451,.045,.075,.008,m.recess,0,.266,.288);
  slab(source,2.73,.448,.095,.073,.018,m.face,0,.267,.313);
  for(const x of [-1.33,1.33]) {
    slab(source,.095,.461,.720,.036,.013,m.rubber,x,.266,-.001);
  }
  const panelZ=.365;
  const displayX=-.91;
  slab(source,.670,.190,.023,.033,.005,m.recess,displayX,.231,panelZ);
  slab(source,.633,.157,.008,.015,.003,m.bezel,displayX,.231,panelZ+.014);
  const displayTags={};
  for(const name of ['LIVE','REPLAY','DISCONNECT']) {
    displayTags[name]=markings(source,.621,.150,displayX,.231,panelZ+.020,put=>{
      put(name,-.267,.025,.065,name==='LIVE'?'#bfe9c7':name==='REPLAY'?'#f2ca88':'#f4ae93');
      put('SYNTHETIC ECG   /   250 Hz',-.267,-.043,.030,'#a6c3b8');
    });
  }
  markings(source,2.59,.395,0,.269,panelZ+.001,put=>{
    put('ACQUISITION SOURCE',-1.237,.123,.041);
    put('DELIVERY MODE',-.48,.116,.043);
    put('SYNTHETIC LEADS',.671,.116,.040);
    ['R','L','F'].forEach((tag,i)=>put(tag,.68+i*.215,.052,.031,'#283737','center'));
  });
  fasteners(source,[[-1.278,.425,panelZ],[-1.278,.105,panelZ],[1.279,.425,panelZ],[1.279,.105,panelZ]],.013);
  const keyPositions={LIVE:-.323,REPLAY:.018,DISCONNECT:.359};
  const keys={}, lamps={};
  const lampOn=new THREE.MeshStandardMaterial({color:0x91e8b9,emissive:0x319c63,emissiveIntensity:.95,roughness:.25});
  const lampOff=standard(0x1f3533,.28);
  for (const [name,x] of Object.entries(keyPositions)) {
    const y=.229;
    const rim=slab(source,.321,.158,.023,.037,.006,m.recess,x,y,panelZ+.004);
    const key=group(source,x,y,panelZ+.009);
    const action=name.toLowerCase();
    rim.userData.action=action; key.userData.action=action;
    const cap=slab(key,.296,.131,.046,.029,.010,name==='LIVE'?m.mint:name==='REPLAY'?m.amber:m.shellEdge,0,0,.015);
    cap.userData.action=action;
    const ink=markings(key,.286,.12,0,0,.040,put=>put(name,0,0,name==='DISCONNECT'?.032:.041,'#172725','center',700));
    ink.userData.action=action;
    keys[name]=key;
    barrel(source,.015,.016,.007,m.recess,x,.325,panelZ+.002);
    lamps[name]=barrel(source,.010,.011,.007,lampOff,x,.325,panelZ+.008);
  }
  const topGrille=[];
  for(let i=0;i<23;i++) topGrille.push([-.90+i*.080,.491,-.116,-Math.PI/2,0,0]);
  repeated(source,slabGeometry(.025,.195,.003,.009,.0008),m.recess,topGrille);
  const topLabel=markings(source,1.36,.17,-.47,.492,.122,put=>{
    put('ECG STIMULUS GENERATOR',-.643,.028,.071,'#e5eee5');
    put('SYNTHETIC SIGNAL  /  10 SAMPLES PER PACKET',-.641,-.043,.027,'#c7d0c8');
  });
  topLabel.rotation.x=-Math.PI/2;
  const toggleMount=group(source,.77,.497,.145);
  const togglePlate=slab(toggleMount,.512,.192,.009,.015,.002,m.aluminum,0,0,0);
  togglePlate.rotation.x=-Math.PI/2;
  const toggleLegend=markings(toggleMount,.39,.14,-.044,.006,0,put=>{
    put('OUTPUT',-.14,.022,.047,'#263236');
    put('LINE SWITCH',-.14,-.031,.024,'#354143');
  });
  toggleLegend.rotation.x=-Math.PI/2;
  const toggleBase=object(toggleMount,cylGeometry(.049,.053,.023,6),m.steel,.145,.013,0);
  const toggle=group(toggleMount,.145,.025,0);
  const toggleStem=object(toggle,cylGeometry(.016,.011,.098,16),m.aluminum,0,.047,0);
  const toggleTip=object(toggle,new THREE.SphereGeometry(.021,14,10),m.steel,0,.099,0);

  // A passive load with three wired terminals and a separate coax sync output.
  const load=group(root,1.65,0,.41);
  feet(load,.345,.136,.050,.029);
  slab(load,.94,.224,.420,.043,.018,m.shellEdge,0,.144,0);
  slab(load,.945,.222,.051,.038,.009,m.face,0,.144,.196);
  const loadLabel=markings(load,.89,.266,0,.257,-.004,put=>{
    put('ECG  /  TEST LOAD',-.401,.042,.063);
    put('SYNTHETIC INPUT',-.398,-.045,.035,'#546361');
  });
  loadLabel.rotation.x=-Math.PI/2;
  bnc(load,.323,.141,.225);
  markings(load,.162,.07,.326,.06,.225,put=>put('SYNC',0,0,.027,'#425453','center'));
  const leads=[];
  const leadColors=[0xa9372c,0xc99820,0x367651];
  const leadMaterials=leadColors.map(color=>standard(color,.52));
  const jackets=[0x594344,0x5e5848,0x3f524d].map(color=>standard(color,.59));
  for(let i=0;i<3;i++) {
    const sx=.68+i*.215, y=.255, tx=-.335+i*.172;
    // The socket remains on the instrument. The exposed pin, insulated plug and
    // strain relief move with the cable when the source disconnects.
    const color=leadMaterials[i];
    barrel(source,.062,.062,.025,m.trim,sx,y,panelZ+.003,6);
    barrel(source,.048,.050,.024,color,sx,y,panelZ+.019);
    barrel(source,.031,.031,.003,m.recess,sx,y,panelZ+.032);
    const plug=group(source,sx,y,panelZ+.025);
    barrel(plug,.014,.013,.074,m.aluminum,0,0,-.035);
    barrel(plug,.047,.049,.086,color,0,0,.042);
    barrel(plug,.049,.049,.006,m.rubber,0,0,.025);
    barrel(plug,.049,.049,.006,m.rubber,0,0,.040);
    barrel(plug,.034,.043,.071,m.rubber,0,0,.117);
    for(let n=0;n<4;n++) barrel(plug,.032-n*.003,.033-n*.003,.011,m.cable,0,0,.153+n*.013);
    barrel(load,.045,.049,.021,color,tx,.147,.226);
    barrel(load,.028,.035,.089,m.rubber,tx,.147,.278);
    const lead = {plug, mesh:null, material:jackets[i], i,
      sx:source.position.x+sx, tx:load.position.x+tx, y};
    leads.push(lead);
  }
  function routeLeads(pull) {
    for(const lead of leads) {
      const {i,sx,tx,y}=lead;
      const travel=.176*pull;
      lead.plug.position.z=panelZ+.025+travel;
      const az=source.position.z+lead.plug.position.z+.202;
      const bz=load.position.z+.323;
      const lane=1.23-i*.090;
      const points=[[sx,y,az],[sx+.012,y-.039,az+.065],
        [sx+.12+i*.03,.046,lane+.04],[sx+.44+i*.05,.018,lane+.063-i*.01],
        [tx-.24-i*.035,.018,lane-.025],[tx-.052,.055,lane-.097],
        [tx,.125,bz+.085],[tx,.147,bz]];
      const geometry=cableGeometry(points,.012);
      if (lead.mesh) {
        lead.mesh.geometry.dispose(); lead.mesh.geometry=geometry;
      } else {
        lead.mesh=object(root,geometry,lead.material,0,0,0);
      }
    }
  }
  // The rear coax connectors share the propagation harness with the two receivers.
  const outputs=group(source,0,0,-.345);
  outputs.rotation.y=Math.PI;
  bnc(outputs,1.13,.26,.002,true);
  bnc(outputs,-1.06,.17,.002,true);
  cable(root,[[-1.76,.26,-.195],[-1.79,.15,-.27],[-1.87,.027,-.34],
    [-1.95,.029,-.66],[-1.87,.26,-.91],[-1.84,.66,-.93],[-1.83,.81,-.88]],.020,m.cable);
  cable(root,[[.43,.17,-.195],[.49,.06,-.248],[.79,.028,-.25],
    [1.28,.025,-.64],[1.68,.055,-.88],[1.83,.38,-.95],[1.86,.81,-.88]],.020,m.cable);
  let mode=null;
  let pull=0, startPull=0, targetPull=0, strokeTime=.36;
  routeLeads(pull);
  function setMode(value) {
    const next=String(value??'LIVE').toUpperCase();
    if (!Object.prototype.hasOwnProperty.call(keys,next) || mode===next) return;
    const goal=next==='DISCONNECT' ? 1 : 0;
    if(targetPull!==goal) {startPull=pull;targetPull=goal;strokeTime=0;}
    for(const option of Object.keys(keys)) {
      keys[option].position.z=panelZ+(option===next ? .000 : .014);
      lamps[option].material=option===next ? lampOn : lampOff;
      displayTags[option].visible=option===next;
    }
    toggle.rotation.x=next==='DISCONNECT' ? .55 : -.55;
    for(const part of [toggleStem,toggleTip,toggleBase]) {
      part.userData.action=next==='DISCONNECT' ? 'live' : 'disconnect';
    }
    mode=next;
  }
  function update(dt) {
    if (pull===targetPull) return;
    strokeTime=Math.min(.36,strokeTime+Math.max(0,dt));
    const t=strokeTime/.36;
    pull=t===1 ? targetPull : startPull+(targetPull-startPull)*t*t*(3-2*t);
    routeLeads(pull);
  }
  setMode('LIVE');
  function setPolicyTimeouts(observed, candidate) {
    policyLabels.forEach((print, i) => print(i ? candidate : observed));
  }
  return {screens,setMode,update,setPolicyTimeouts,focus:new THREE.Vector3(0,.90,-.03)};
}
