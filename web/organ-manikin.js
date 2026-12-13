import {surfaceBytes} from "./organ-assets.js";
// Additional registered BodyParts3D landmarks. Nothing in this module
// classifies faults. The scene always follows the clean reference sample.
import * as THREE from "./three.module.js";
import {animatedLungs,bodyLayers} from "./organ-body-layers.js";
import {probes} from "./organ-sensor-data.js";

const types=["axial","limbs","digits","artery","renal","liver","abdominal","muscle"];
const atlasSHA="fbdaca03bbcc87b8a58b2c89d905318d9e6bf2ba005ee780dc16a98d613c64f4";
export const sensorPoints=[
  [-33,10,55],[7,-301,64],[83,-268,44],[-83,-281,40],[254,-705,42],[-68,-1500,-1]
];
const colors=[0xc2b5a4,0xd9c9b2,0xd9c9b2,0xd6634b,0xc45450,0x964d4c,0xbb7769,0xbc7468];

function material(i,gpu){
  if(!gpu)return new THREE.MeshStandardMaterial({color:colors[i]});
  return new THREE.ShaderMaterial({
    defines:{BONE:+(i<3),ARTERY:+(i===3),MUSCLE:+(i===7)},
    uniforms:{
      tint:{value:new THREE.Color(colors[i]).convertLinearToSRGB()},
      ray:{value:1},phase:{value:0},flow:{value:0},closeup:{value:0}
    },
    transparent:true,depthWrite:false,
    vertexShader:`
      varying vec3 nv;
      varying vec3 p;
      void main(){
        nv=normalMatrix*normal;
        p=position;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.0);
      }`,
    fragmentShader:`
      varying vec3 nv;
      varying vec3 p;
      uniform vec3 tint;
      uniform float ray, phase, flow, closeup;
      void main(){
        vec3 n=normalize(nv);
        float key=max(0.,dot(n,normalize(vec3(-.5,.7,.78))));
        float rim=pow(1.-abs(n.z),2.45);
        float gloss=pow(max(0., dot(n,normalize(vec3(-.35,.48,1.)))),22.);
        float back=max(0.,dot(n,normalize(vec3(.9,.12,-.1))));
        #if BONE
          vec3 bone=mix(vec3(.92,.79,.63),tint,ray);
          vec3 color=bone*(.40+.49*key+.18*back)+vec3(.18,.20,.22)*rim+.06*gloss;
          gl_FragColor=vec4(color,mix(.99,.33+.20*key+.22*rim,ray));
        #elif ARTERY
          float route=abs(p.y+287.)+.52*abs(p.x);
          float wave=pow(.5+.5*cos(route*.015-phase),8.);
          vec3 color=tint*(.57+.5*key)+vec3(.23,.16,.1)*wave*flow+vec3(.15,.1,.08)*(rim+gloss);
          gl_FragColor=vec4(color,.94);
        #elif MUSCLE
          vec3 color=tint*(.42+.54*key)+vec3(.21,.16,.16)*rim+.12*back;
          float limb=smoothstep(135.,215.,abs(p.x))*smoothstep(320.,560.,-p.y);
          gl_FragColor=vec4(color,.055+.065*key+.18*rim+.25*limb);
        #else
          float grain=sin(dot(p,vec3(1.6,1.,1.3))+cos(p.x))*.02;
          gl_FragColor=vec4(tint*(.36+.73*key+grain)+vec3(.3,.17,.19)*rim+.12*gloss,
            mix(.98,.49+.16*key+.23*rim,ray));
        #endif
        // Crop distant structures out of the isolated hand view.
        float nearHand=smoothstep(156.,200.,p.x)*smoothstep(435.,558.,-p.y);
        gl_FragColor.a*=mix(1.,nearHand,closeup);
      }`
  });
}

// The canvas renderer cannot apply the shader's depth fade. Select the
// nearby arm triangles in the same atlas frame for that close-up only.
function handIndex(geometry){
  const {position}=geometry.attributes,faces=geometry.index.array,near=[];
  const visible=i=>position.getX(i)>178&&position.getY(i)<-455&&position.getY(i)>-965;
  for(let k=0;k<faces.length;k+=3){
    if(visible(faces[k])&&visible(faces[k+1])&&visible(faces[k+2])){
      near.push(faces[k],faces[k+1],faces[k+2]);
    }
  }
  return new THREE.Uint16BufferAttribute(near,1);
}

async function loadAtlas(gpu){
  const bytes=await surfaceBytes("./body-atlas.bin");
  const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  if(Array.from(hash,n=>n.toString(16).padStart(2,"0")).join("")!==atlasSHA)throw Error("Unexpected body atlas.");
  const view=new DataView(bytes);
  let cursor=8;
  return types.map((kind,i)=>{
    const n=view.getUint32(cursor+12,true),faces=view.getUint32(cursor+16,true);
    cursor+=20;
    const v=new Int16Array(bytes,cursor,3*n);cursor+=6*n;
    const indices=new Uint16Array(bytes,cursor,3*faces);cursor+=6*faces;
    const g=new THREE.BufferGeometry();
    g.setIndex(new THREE.BufferAttribute(indices,1));
    g.setAttribute("position",new THREE.BufferAttribute(Float32Array.from(v,x=>x/16),3));
    g.computeVertexNormals();
    const mesh=new THREE.Mesh(g,material(i,gpu));
    mesh.userData.manikin=kind;
    if(!gpu)mesh.userData.full=g.index;
    mesh.userData.context=i<3||i===7;
    mesh.renderOrder=i===7?9:i<3?6:i===3?5:2;
    mesh.visible=false;
    return mesh;
  });
}

// Instrument the two loopback locations with virtual sequence counters.
// The physical-looking bands are viewer geometry, never target devices.
const segments=[0x3f,0x06,0x5b,0x4f,0x66,0x6d,0x7d,0x07,0x7f,0x6f];
function rounded(w,h,d,r){
  const geometry=new THREE.BoxGeometry(w,h,d,6,6,4),p=geometry.attributes.position,n=geometry.attributes.normal;
  const inner=new THREE.Vector3(w/2-r,h/2-r,d/2-r);
  const low=inner.clone().negate(),corner=new THREE.Vector3(),v=new THREE.Vector3();
  for(let i=0;i<p.count;i++){
    v.fromBufferAttribute(p,i);corner.copy(v).clamp(low,inner);
    v.sub(corner).normalize();
    n.setXYZ(i,v.x,v.y,v.z);v.multiplyScalar(r).add(corner);p.setXYZ(i,v.x,v.y,v.z);
  }
  return geometry;
}
// Same 1/16 mm frame and handedness as the registered skeletal landmarks.
// The strap and its labels use one transform so they stay together on orbit.
export const wristFit={
  origin:new THREE.Vector3(249.6,-705,25.4),
  rotation:new THREE.Quaternion().setFromEuler(new THREE.Euler(-.31,.14,.224)),
  width:33.3,depth:29
};
export function displayPoint(x=0,y=0){
  return new THREE.Vector3(x,y,wristFit.depth+7.7).applyQuaternion(wristFit.rotation).add(wristFit.origin);
}

export async function forearmGeometry(bytes){
  const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  if(Array.from(hash,x=>x.toString(16).padStart(2,"0")).join("")!==
    "00738c443a59dd68042066673abfcbf3b725c8fddd51a5d625ab893cc25a7bf2")throw Error("Unexpected hand surface.");
  const view=new DataView(bytes),n=view.getUint32(4,true),faces=view.getUint32(8,true);
  if(view.getUint32(0)!==0x41524d31||12+6*(n+faces)!==bytes.byteLength)throw Error("Invalid wrist surface.");
  const g=new THREE.BufferGeometry();
  const coords=new Int16Array(bytes,12,n*3);
  g.setAttribute("position",new THREE.BufferAttribute(Float32Array.from(coords,q=>q/16),3));
  g.setIndex(new THREE.BufferAttribute(new Uint16Array(bytes,12+n*6,faces*3),1));
  g.computeVertexNormals();
  return g;
}
async function forearm(gpu){
  const g=await forearmGeometry(await surfaceBytes("./forearm.bin"));
  const mat=new THREE.MeshStandardMaterial({color:0xb68269,roughness:.74,metalness:0,transparent:gpu,depthWrite:!gpu});
  if(gpu){
    const localAxis=new THREE.Vector3(0,1,0).applyQuaternion(wristFit.rotation);
    mat.onBeforeCompile=s=>{
      s.uniforms.wristCentre={value:wristFit.origin};
      s.uniforms.wristUp={value:localAxis};
      s.vertexShader=s.vertexShader.replace("#include <common>","#include <common>\nvarying vec3 atlasPoint;")
        .replace("#include <begin_vertex>","#include <begin_vertex>\natlasPoint=position;");
      s.fragmentShader=s.fragmentShader.replace("#include <common>",`#include <common>
        varying vec3 atlasPoint;
        uniform vec3 wristCentre,wristUp;
        float stipple(vec3 v){
          v=fract(v*vec3(.1031,.1030,.0973));
          v+=dot(v,v.yzx+33.33);
          return fract((v.x+v.y)*v.z);
        }
        float skinTone(vec3 v){
          vec3 q=floor(v),k=fract(v),u=vec3(1.,0.,0.);
          k=k*k*(3.-2.*k);
          return mix(mix(mix(stipple(q),stipple(q+u),k.x),
                         mix(stipple(q+u.yxy),stipple(q+u.xxy),k.x),k.y),
                     mix(mix(stipple(q+u.yyx),stipple(q+u.xyx),k.x),
                         mix(stipple(q+u.yxx),stipple(q+1.),k.x),k.y),k.z)-.5;
        }`)
        .replace("#include <color_fragment>",`#include <color_fragment>
          // Soften the proximal crop and add contact shade under the cuff.
          vec3 p=atlasPoint-wristCentre;
          float d=abs(dot(p,wristUp));
          float occlusion=1.-smoothstep(10.,17.,d);
          float grain=skinTone(p*1.22)*(1.-smoothstep(.68,1.7,length(fwidth(p))));
          float tint=skinTone(p*.18)+.6*skinTone(p*.055);
          float fold=sin(p.x*.20+p.z*.04);
          float crease=exp(-pow(abs(d-16.+.89*fold)*1.6,2.));
          diffuseColor.rgb*=(1.-.31*occlusion-.035*crease)*
            (1.+.122*grain+vec3(.042,.077,.08)*tint);
          diffuseColor.a*=smoothstep(515.,610.,-atlasPoint.y);`);
    };
    mat.customProgramCacheKey=()=>"forearm-contact-v2";
  }
  const m=new THREE.Mesh(g,mat);
  m.visible=false;m.renderOrder=10;m.userData.manikin="forearm";
  return m;
}

// Slice the reference surface in the device's local frame. An atlas wrist is
// neither round nor cylindrical. A ray from the centre to the contour gives
// a radius for every angle, including the narrower edge toward the hand.
export function fittedCuff(surface){
  const count=96,inverse=wristFit.rotation.clone().invert();
  const positions=surface.attributes.position,index=surface.index.array;
  const points=Array.from({length:positions.count},(_,i)=>
    new THREE.Vector3().fromBufferAttribute(positions,i).sub(wristFit.origin).applyQuaternion(inverse));
  const rays=Array.from({length:count},(_,i)=>{
    const angle=2*Math.PI*i/count;
    return [Math.sin(angle),Math.cos(angle)];
  });
  function section(y){
    const segments=[];
    for(let i=0;i<index.length;i+=3){
      const a=points[index[i]],b=points[index[i+1]],c=points[index[i+2]];
      if((a.y>y)===(b.y>y)&&(a.y>y)===(c.y>y))continue;
      const ends=[];
      for(const [u,v] of [[a,b],[b,c],[c,a]]){
        if((u.y>y)!==(v.y>y))ends.push(u.clone().lerp(v,(y-u.y)/(v.y-u.y)));
      }
      segments.push([ends[0],ends[1].sub(ends[0])]);
    }
    return rays.map(([x,z])=>{
      let r=0;
      for(const [a,d] of segments){
        const det=x*d.z-z*d.x;
        if(Math.abs(det)<1e-8)continue;
        const t=(a.x*z-a.z*x)/det;
        if(t>=-1e-7&&t<=1.0000001)r=Math.max(r,(a.x*d.z-a.z*d.x)/det);
      }
      if(!r)throw Error("Open wrist contour.");
      return r;
    });
  }
  const levels=[-11.5,-6,0,6,11.5],samples=levels.map(section);
  // One closed profile. The inside floats just off the skin. The rolled lip
  // and the narrow recessed seam share vertices with the silicone shell.
  const lip=[[11,.5,1],[11.45,.93,1],[11.5,1.77,1],[11,2.22,1.14],
    [9.15,2.22,1.12],[8.8,2.07,.62],[8.38,2.07,.66],[8,2.22,1]];
  const profile=[...lip.map(([y,r,c])=>[-y,r,c]),[-6,2.22,1],[0,2.22,1],[6,2.22,1],
    ...lip.slice().reverse(),[6,.5,1],[0,.5,1],[-6,.5,1]];
  const xyz=[],rgb=[],faces=[];
  profile.forEach(([y,offset,light],j)=>{
    const top=levels.findIndex((h,k)=>k&&y<=h);
    const alpha=(y-levels[top-1])/(levels[top]-levels[top-1]);
    rays.forEach(([x,z],i)=>{
      const r=THREE.MathUtils.lerp(samples[top-1][i],samples[top][i],alpha)+offset;
      xyz.push(r*x,y,r*z);
      rgb.push(light,light,light);
      const next=(i+1)%count,row=j*count,other=(j+1)%profile.length*count;
      faces.push(row+i,row+next,other+i,other+i,row+next,other+next);
    });
  });
  const cuff=new THREE.BufferGeometry();
  cuff.setAttribute("position",new THREE.Float32BufferAttribute(xyz,3));
  cuff.setAttribute("color",new THREE.Float32BufferAttribute(rgb,3));
  cuff.setIndex(faces);
  cuff.computeVertexNormals();
  return cuff;
}

function wristband(slot,surface){
  const wrist=slot===4;
  const width=wrist?wristFit.width:42,depth=wrist?wristFit.depth:40;
  const pivot=wrist?wristFit.origin:new THREE.Vector3(-76,-1500,-11);
  const rotation=wrist?wristFit.rotation:new THREE.Quaternion().setFromEuler(new THREE.Euler(0,-.13,0));
  const out=[];
  function part(g,c,pos,finish="metal",seg=null){
    const light=finish==="led",metal=finish==="metal";
    const material=new THREE.MeshStandardMaterial({color:c,emissive:light?c:0,emissiveIntensity:light?.6:0,
      roughness:metal?.46:light?.34:.62,metalness:metal?.29:.03});
    const mesh=new THREE.Mesh(g,material);
    mesh.position.fromArray(pos).applyQuaternion(rotation).add(pivot);
    mesh.quaternion.copy(rotation);
    mesh.userData.manikin="band";
    mesh.userData.probe={slot,light,seg};
    mesh.visible=false;out.push(mesh);
    return mesh;
  }
  if(wrist){
    part(fittedCuff(surface),0x414f59,[0,0,0],"strap").material.vertexColors=true;
  }else{
    const strap=new THREE.CylinderGeometry(1,1,23,84,1,true);
    strap.scale(width,1,depth);
    const rubber=part(strap,0x40505a,[0,0,0],"strap");
    rubber.material.side=THREE.DoubleSide;
    for(const side of [-1,1]){
      for(const [y,r,color,coat] of [[10,1.03,0x5b6c76,"strap"],[8,.46,0x949a9d,"strap"]]){
        const trim=new THREE.TorusGeometry(width,r,8,84);
        trim.rotateX(Math.PI/2);trim.scale(1,1,depth/width);
        part(trim,color,[0,side*y,0],coat);
      }
    }
  }
  part(rounded(47,27,6,2.7),0x41484c,[0,0,depth+1.5],"strap");
  part(rounded(46,26,7,3.2),0xc5c6c3,[0,0,depth+2.5]);
  part(rounded(42,22,4,1.75),0x101d22,[0,0,depth+5.4],"glass");
  part(rounded(3.3,8,3,1.3),0xc7d8de,[23,1,depth+1]);
  for(const x of [-16,-13,-10])part(rounded(1.8,1,1,.4),0x63f5e5,[x,8.2,depth+7.55],"led");
  const bar=new THREE.BoxGeometry(4,.88,.42),stem=new THREE.BoxGeometry(.88,4,.42);
  const positions=[[0,5],[2.5,2.5],[2.5,-2.5],[0,-5],[-2.5,-2.5],[-2.5,2.5],[0,0]];
  for(let i=0;i<5;i++){
    for(let j=0;j<7;j++){
      const [x,y]=positions[j];
      part(j===0||j===3||j===6?bar:stem,0x63f5e5,[x+(i-2)*7.45,y-.7,depth+7.7],"led",[i,j]);
    }
  }
  return out;
}

function paintBand(mesh,view,frame,visible){
  const {slot,light,seg}=mesh.userData.probe;
  const which=slot===4?"wrist":"ankle",detail=view===which||frame.focusBand===slot;
  mesh.visible=Boolean(visible&&(detail||view==="figure")&&(!seg||detail));
  if(!mesh.visible||!light)return;
  const packet=frame.packets?.[slot];
  if(seg){
    const [digit,j]=seg;
    const num=packet?.seen?.seq;
    const code=num===undefined?0x40:segments[Math.floor(num/10**(4-digit))%10];
    mesh.visible=Boolean(code&(1<<j));
  }
  const led=packet?.bad?0xffaf69:slot===4?0xe2f4ee:0xb8e4cc;
  mesh.material.color.setHex(led);mesh.material.emissive.setHex(led);
  mesh.material.emissiveIntensity=packet?.bad?.56:.46;
}

export async function manikinMeshes(gpu){
  const [lungs,landmarks,hand]=await Promise.all([animatedLungs(gpu),loadAtlas(gpu),forearm(gpu)]);
  return [...lungs,...landmarks,hand,...wristband(4,hand.geometry),...wristband(5)];
}

export function manikinLayers(project){
  const base=bodyLayers(project);
  let cached=null,organs=[],parts=[];
  return {...base,distance:1350,
    views:{...base.views,
      figure:{target:[0,-765,19],direction:[-.115,.02,1],field:1835,width:690},
      abdomen:{target:[0,-482,31],direction:[.3,.12,-1],field:340,width:350},
      wrist:{target:[252,-708,47],direction:[.4,.22,1],field:189,width:177},
      ankle:{target:[-76,-1516,18],direction:[-.32,.18,1],field:227,width:180}
    },
    mount(info){base.mount({...info,meshes:info.meshes.filter(m=>!m.userData.manikin)});},
    paint(info){
      const {overview,current,visible,view,cut,reveal,gpu}=info;
      if(!current)return;
      if(overview[0]!==cached){
        cached=overview[0];organs=overview.filter(m=>!m.userData.manikin);
        parts=overview.filter(m=>m.userData.manikin);
      }
      const figure=view==="figure",limb=view==="wrist"||view==="ankle",belly=view==="abdomen";
      base.paint({...info,view:figure?"both":belly?"chest":view,overview:organs});
      for(const m of parts){
        const k=m.userData.manikin;
        if(k==="forearm"){
          const amount=current.wristSkin??Number(view==="wrist"&&!reveal);
          m.visible=visible&&!cut&&amount>(gpu?.001:.5);
          m.material.opacity=amount;
          continue;
        }
        if(k==="band"){paintBand(m,view,current,visible&&!cut);continue;}
        m.visible=visible&&!cut&&(figure||limb||belly||((view==="both"||view==="chest")&&k==="axial"));
        if(k==="muscle")m.visible=m.visible&&gpu&&reveal;
        if(!m.visible)continue;
        if(!gpu){
          const close=(current.wristFocus??Number(view==="wrist"))>.75;
          if(close)m.userData.near??=handIndex(m.geometry);
          m.geometry.setIndex(close?m.userData.near:m.userData.full);
          continue;
        }
        const u=m.material.uniforms;
        u.ray.value=+reveal;
        u.closeup.value=current.wristFocus??Number(view==="wrist");
        u.phase.value=6.28318*(current.phase*3-.98);
        u.flow.value=current.flow?.35+.65*THREE.MathUtils.clamp(current.heart.aortic_ml_s/400,0,1):0;
      }
    }
  };
}

// Pin targets are in atlas millimetres. Their screen-space leaders follow
// the actual camera matrix on orbit, zoom, resize and preset changes.
export function sensorPins(host,select){
  const anchors=sensorPoints.map(v=>new THREE.Vector3(...v));
  const targets=["brain","chest","chest","chest","wrist","ankle"];
  const right=[false,true,true,false,true,false],offset=[.125,.313,.124,.325,.57,.775];
  const labels=probes.map((probe,k)=>{
    const el=document.createElement("button"),line=document.createElement("i"),dot=document.createElement("button");
    const name=document.createElement("span"),value=document.createElement("strong");
    name.textContent=probe.name;el.className="sn-pin";el.append(name,value,line);
    dot.className="sn-node";dot.tabIndex=-1;dot.setAttribute("aria-label",probe.name+" sensor");
    el.hidden=dot.hidden=true;
    for(const p of [el,dot]){
      p.type="button";p.dataset.probe=k;p.style.setProperty("--color",probe.color);
      p.onclick=()=>select(k);host.append(p);
    }
    return {el,line,value,dot};
  });
  const projected=new THREE.Vector3();
  let enabled=true,last;
  function project(camera,view,w,h){
    last=[camera,view,w,h];
    const large=view==="figure"&&w>=300&&h>=336&&camera.zoom<1.56;
    for(let i=0;i<6;i++){
      const {el,line,dot}=labels[i];
      projected.copy(anchors[i]).project(camera);
      const tx=(projected.x+1)*w/2,ty=(1-projected.y)*h/2;
      const inside=tx>4&&tx<w-4&&ty>4&&ty<h-4;
      const show=inside&&(view==="figure"||(i<4&&targets[i]===view)||(view==="both"&&i<4));
      dot.hidden=!show||!enabled;
      const scale=large&&h<480&&i>=1&&i<=3?.77:1;
      if(!dot.hidden)dot.style.transform=`translate(${tx-8}px,${ty-8}px) scale(${scale})`;
      const wide=w>397?102:w<326?72:81,pad=w>397?16:w<326?6:9;
      const x=right[i]?w-pad-wide:pad,y=Math.max(50,offset[i]*h-18);
      const sx=right[i]?0:wide,dx=tx-x-sx,dy=ty-y-18;
      el.hidden=!show||!enabled||!large|| (right[i]?dx>-3:dx<3);
      if(el.hidden)continue;
      el.style.transform=`translate(${x}px,${y}px)`;el.style.width=wide+"px";
      line.style.left=sx+"px";line.style.width=Math.hypot(dx,dy)+"px";
      line.style.transform="rotate("+Math.atan2(dy,dx)+"rad)";
    }
  }
  return {project,set(on){enabled=on;if(last)project(...last);},
    update(readouts,slot){
      for(let k=0;k<labels.length;k++){
        const {value,dot,el}=labels[k],{label,bad}=readouts[k];
        if(value.textContent!==label)value.textContent=label;
        for(const node of [dot,el]){
          node.classList.toggle("sn-selected",k===slot);node.classList.toggle("sn-error",bad);
        }
      }
    }};
}
