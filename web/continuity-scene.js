// The monitor animates registered reference surfaces, never a patient scan.
// Two volume inputs move the rib wall and diaphragm on the same sample as
// the lungs. Weights are fixed in model space so orbit cannot move the cut.
import * as THREE from "./three.module.js";
import {surfaceBytes} from "./organ-assets.js";
import {animatedLungs,bodyLayers} from "./organ-body-layers.js";
import {detailedValve,cuspShape} from "./continuity-valve.js";
import {createStudioScene} from "./studio-scene.js";

const checksum="c306fcc5b09dfb2261d3957cf1cdb0200a79d1d82b09c3563e084d6c010e93f6";
const kinds=["ribs","support","intercostal","muscle","diaphragm"];
const tone=[0xe2d4be,0xbeb2a1,0x974e44,0xa55a52,0xba766c];
const smooth=THREE.MathUtils.smoothstep;

export function motionWeights(x,y,z,index){
  // The rigid posterior attachment and the neck stay near their rest pose.
  // Two overlapping weights avoid a seam through the centre of the sternum.
  const left=smooth(x,-43,43),anterior=smooth(z,-59,92);
  const thorax=smooth(-y,134,325)*(1-smooth(-y,455,540));
  let movement;
  if(index===4){
    const dome=(1-smooth(Math.abs(x),68,126))*(1-smooth(-y,369,498));
    movement=[x*.027*thorax,-13.5*dome*(.72+.28*anterior),4.6*anterior*thorax];
  }else{
    const lift=thorax*(.23+.77*smooth(z,-60,47))*(index===1?.27:1);
    movement=[x*.03*lift,6.2*lift*anterior,6.8*lift*anterior];
  }
  return [movement.map(v=>v*left),movement.map(v=>v*(1-left))];
}

function surface(index){
  return new THREE.ShaderMaterial({
    uniforms:{air:{value:new THREE.Vector2()},exposure:{value:.62}},
    defines:{BONE:+(index<2),RIB:+(index===0),MUSCLE:+(index===3),DOME:+(index===4)},
    transparent:true,depthWrite:false,
    vertexShader:`
      attribute vec3 inflateL;
      attribute vec3 inflateR;
      uniform vec2 air;
      varying vec3 p,nv;
      void main(){
        p=position+air.x*inflateL+air.y*inflateR;
        nv=normalMatrix*normal;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      uniform float exposure;
      varying vec3 p,nv;
      void main(){
        vec3 n=normalize(nv);
        float key=max(0.,dot(n,normalize(vec3(-.35,.6,.87))));
        float bounce=max(0.,dot(n,normalize(vec3(.69,-.06,.63))));
        float rim=pow(1.-abs(n.z),2.7);
        float shine=pow(max(0.,dot(n,normalize(vec3(-.23,.35,.82)))),16.);
        float light=.53*key+.17*bounce;
        float extent=length(vec2(p.x*.92,(p.y+310.)*.76));
        float opening=1.-smoothstep(-12.,14.,extent+(.16*p.x)-exposure*210.);
        float wall=smoothstep(-44.,58.,p.z);
        float grain=.010*sin(dot(p,vec3(3.5,.86,1.7))+1.2*cos(.6*p.y));
        float cavity=1.-smoothstep(63.,116.,distance(vec3(p.x*.77,p.y,p.z*.65),vec3(0.,-309.,11.)));
        vec3 rgb;
        float opacity;
        #if BONE
          rgb=mix(vec3(.245,.19,.165),vec3(.99,.94,.8),light+.17+grain);
          rgb+=vec3(.13,.15,.17)*rim+.07*shine;
          #if RIB
            opacity=mix(.94,.14+.15*rim,opening)*(.53+.47*wall);
          #else
            opacity=(.57+.28*rim)*mix(1.,.24,opening);
          #endif
        #else
          float fiber=sin(1.78*p.y-.97*abs(p.x)+2.8*cos(.08*p.z));
          rgb=mix(vec3(.225,.072,.061),vec3(.86,.49,.42),.105+light+.015*fiber+grain);
          rgb+=vec3(.18,.15,.14)*rim+.075*shine;
          #if DOME
            rgb=mix(rgb,vec3(.92,.81,.65)*(.48+light),.42*(1.-smoothstep(24.,76.,abs(p.x))));
            rgb*=.56+.25*smoothstep(12.,104.,p.z);
            opacity=.95;
          #elif MUSCLE
            opacity=(.84+.12*rim)*smoothstep(-18.,18.,extent-exposure*252.-.05*abs(p.x));
            opacity*=.43+.57*smoothstep(155.,237.,-p.y);
            opacity*=1.-smoothstep(.43,.56,exposure)*smoothstep(120.,175.,abs(p.x));
          #else
            opacity=(.41+.17*key)*(1.-opening);
          #endif
        #endif
        opacity*=1.-smoothstep(388.,476.,-p.y);
        rgb*=1.-.38*cavity+.05*rim;
        if(opacity<.008)discard;
        gl_FragColor=vec4(rgb,opacity);
      }`
  });
}

async function surfaces(bytes,signature,magic,names,make){
  const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  const view=new DataView(bytes);
  if(Array.from(hash,n=>n.toString(16).padStart(2,"0")).join("")!==signature||
     view.getUint32(0)!==magic||view.getUint32(4,true)!==names.length)
    throw Error("Unexpected reference thorax.");
  let offset=8;
  return names.map((name,index)=>{
    const label=new TextDecoder().decode(new Uint8Array(bytes,offset,12)).replace(/\0+$/,"");
    const n=view.getUint32(offset+12,true),faces=view.getUint32(offset+16,true);
    if(label!==name)throw Error("Unexpected thorax layer.");
    offset+=20;
    const g=new THREE.BufferGeometry();
    const p=Float32Array.from(new Int16Array(bytes,offset,3*n),x=>x/16);
    offset+=n*6;
    g.setAttribute("position",new THREE.BufferAttribute(p,3));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(bytes,offset,faces*3),1));
    offset+=faces*6;
    return make(g,p,n,name,index);
  });
}

export async function thorax(bytes,gpu){
  return surfaces(bytes,checksum,0x52494231,kinds,(g,p,n,name,index)=>{
    g.computeVertexNormals();
    const dl=new Float32Array(3*n),dr=new Float32Array(3*n);
    for(let j=0;j<p.length;j+=3){
      const [a,b]=motionWeights(p[j],p[j+1],p[j+2],index);
      dl.set(a,j);dr.set(b,j);
    }
    const l=new THREE.BufferAttribute(dl,3),r=new THREE.BufferAttribute(dr,3);
    if(gpu){
      g.setAttribute("inflateL",l);g.setAttribute("inflateR",r);
    }else{
      g.morphTargetsRelative=true;g.morphAttributes.position=[l,r];
    }
    const m=new THREE.Mesh(g,gpu?surface(index):new THREE.MeshStandardMaterial({color:tone[index]}));
    m.userData.thorax=name;m.renderOrder=[7,5,8,9,1][index];
    m.visible=false;
    return m;
  });
}

const treeHash="286328460fe5eaa9a70dafa9144814903719d6dd483eeb638709827f7d86f41a";
const treeParts=["airways","arteries","veins"];

// Fit the intact bronchial, arterial and venous groups to the same
// illustrative lung envelope. A common transform preserves their relative
// positions. The trachea above the carina stays still. Lower branches
// move in the same left/right displacement field as the pleural surfaces.
export async function pulmonary(bytes){
  const lightCount=39763+28056+13513;
  let lightIndex=bytes.byteLength-lightCount;
  const light=new Uint8Array(bytes);
  return surfaces(bytes,treeHash,0x50554c32,treeParts,(g,p,n,name,index)=>{
    const dl=new Float32Array(3*n),dr=new Float32Array(3*n),colors=new Float32Array(3*n);
    const color=new THREE.Color([0xe9cfaf,0x628ec5,0xce5146][index]);
    for(let j=0;j<p.length;j+=3){
      let x=p[j]*.825,y=-249+(p[j+1]+253)*.78,z=p[j+2]*.82+7+.065*(-y-260);
      // The left lower lobe of the second atlas sits more posteriorly.
      // Blend in local coordinates to avoid a discontinuity at the hilum.
      const lower=smooth(x,12,56)*smooth(-y,265,371);
      z-=(.30*z+12.5)*lower;
      x-=x*.092*lower;
      y-=(7.3*smooth(-x,15,38)+4.2*smooth(x,14,33))*smooth(y,-254,-210);
      p[j]=x;p[j+1]=y;p[j+2]=z;
      const air=1-smooth((y+277)/.86,-92,26),left=smooth(x,-19,19);
      const dx=.056*air*x,dy=-12.9*air,dz=.056*air*(z-13);
      dl[j]=dx*left;dl[j+1]=dy*left;dl[j+2]=dz*left;
      dr[j]=dx*(1-left);dr[j+1]=dy*(1-left);dr[j+2]=dz*(1-left);
      const depth=(.88+.21*smooth(z,-43,55))*(.29+.88*smooth(light[lightIndex++],-14,142));
      const cartilage=index===0?.17*smooth(y,-260,-207)*Math.cos(1.28*y):0;
      const tone=depth*(1+cartilage+.044*Math.cos(x*.78+y*.32-z*.2));
      colors[j]=color.r*tone;colors[j+1]=color.g*tone;colors[j+2]=color.b*tone;
    }
    g.computeVertexNormals();
    g.setAttribute("color",new THREE.BufferAttribute(colors,3));
    g.morphTargetsRelative=true;
    g.morphAttributes.position=[new THREE.BufferAttribute(dl,3),new THREE.BufferAttribute(dr,3)];
    const mat=new THREE.MeshPhongMaterial({vertexColors:true,shininess:index?43:26,
      specular:index?0x443938:0x312825,side:THREE.DoubleSide});
    const mesh=new THREE.Mesh(g,mat);
    mesh.userData.tintRGB=true;mesh.userData.pulmonary=name;mesh.visible=false;
    return mesh;
  });
}

// Cross-atlas fit. Blend the inferior lung surface toward the nearest
// superior diaphragm, preserving the open costal margins. Run once per
// scene. Positions remain a visual reference independent of IPC timing.
export function fitLungs(lungs,wall){
  const canopy=wall.at(-1).geometry.attributes.position;
  const n=72,heights=new Float32Array(n*n).fill(-1000);
  function cell(x,z){
    return Math.round((x+140)/4)+n*Math.round((z+100)/4);
  }
  for(let i=0;i<canopy.count;i++){
    const k=cell(canopy.getX(i),canopy.getZ(i));
    heights[k]=Math.max(heights[k],canopy.getY(i));
  }
  function roof(x,z){
    const k=cell(x,z);
    let sum=0,weight=0;
    for(let j=-3;j<=3;j++)for(let i=-3;i<=3;i++){
      const h=heights[k+j*n+i];
      if(h < -425||!Number.isFinite(h))continue;
      const w=1/(1+i*i+j*j);
      sum+=w*h;weight+=w;
    }
    return weight>1?sum/weight:null;
  }
  const revised=new Set();
  for(const m of lungs){
    m.position.set(0,-277,13);m.scale.set(.882,.86,.92);
    const g=m.geometry;
    if(revised.has(g))continue;
    revised.add(g);
    const p=g.attributes.position;
    for(let j=0;j<p.count;j++){
      const y=p.getY(j),z=p.getZ(j)-.235*y;
      const x=p.getX(j)*m.scale.x;
      const h=y*m.scale.y+m.position.y;
      p.setZ(j,z);
      if(h>=-312)continue;
      const top=roof(x,z*m.scale.z+m.position.z);
      if(top===null)continue;
      const gap=h-top;
      const correction=THREE.MathUtils.clamp(1.6-gap,-12,22)*smooth(-h,312,356);
      p.setY(j,y+correction/m.scale.y);
    }
    p.needsUpdate=true;g.computeVertexNormals();g.computeBoundingSphere();
  }
}

async function loadOverview(gpu){
  const [lungs,wall,tree]=await Promise.all([animatedLungs(gpu),
    surfaceBytes("./thorax.bin").then(b=>thorax(b,gpu)),surfaceBytes("./pulmonary.bin").then(pulmonary)]);
  fitLungs(lungs,wall);
  return [...lungs,...wall,...tree];
}

export function continuityScene(host,onManualCamera,onPose){
  const base=bodyLayers();
  let oldRibs,root,parts=[],lungs=[],tree=[],current=null,exposure=.62;
  let show={lobes:true,airways:true,arteries:true,veins:true};
  const layers={
    ...base,
    views:{...base.views,
      both:{target:[1,-177,24],direction:[-.31,.055,1],field:576,width:357},
      lungs:{target:[0,-277,12],direction:[.12,.055,1],field:258,width:268},
      chest:{target:[0,-289,24],direction:[-.29,.16,1],field:316,width:363}
    },
    isolateOverview:view=>view==="lungs",
    cuspShape,
    valveRoot(info){root=detailedValve(info);return root;},
    mount(info){
      base.mount({...info,meshes:info.meshes.filter(m=>!m.userData.thorax)});
      oldRibs=info.bodyContext.find(m=>m.userData.context);
    },
    paint(info){
      const {overview,current:f,visible,view,cut,gpu}=info;
      if(!f)return;
      if(root)root.morphTargetInfluences[0]=smooth(f.heart.ao_mmhg,102,132);
      if(overview.length&&!parts.length){
        lungs=overview.filter(m=>!m.userData.thorax&&!m.userData.pulmonary);
        tree=overview.filter(m=>m.userData.pulmonary);
        parts=overview.filter(m=>m.userData.thorax);
      }
      const isolate=view==="lungs"&&!cut;
      const bare=!show.airways&&!show.arteries&&!show.veins;
      base.paint({...info,overview:lungs,view:isolate?"chest":view,reveal:isolate?!bare:info.reveal});
      if(oldRibs&&parts.length)oldRibs.visible=false;
      for(const [i,m] of lungs.entries()){
        if(isolate&&(i>=5||!show.lobes))m.visible=false;
        if(i>=5)continue;
        if(gpu)m.material.uniforms.isolate.value=+isolate;
        else m.userData.context=isolate?!bare:info.reveal&&exposure>.54;
      }
      const l=(f.lung.left_ml-140)/350,r=(f.lung.right_ml-140)/350;
      for(const m of tree){
        m.visible=visible&&isolate&&show[m.userData.pulmonary];
        if(m.visible){m.morphTargetInfluences[0]=l;m.morphTargetInfluences[1]=r;}
      }
      for(const [index,m] of parts.entries()){
        m.visible=visible&&!cut&&(view==="both"||view==="chest");
        if(!m.visible)continue;
        if(gpu){
          m.material.uniforms.air.value.set(l,r);
          m.material.uniforms.exposure.value=exposure;
        }else{
          m.morphTargetInfluences[0]=l;m.morphTargetInfluences[1]=r;
          m.userData.context=index!==4&&exposure>.26;
          if(index===3)m.visible=exposure<.23;
          if(index===2)m.visible=exposure<.41;
          if(index===0)m.visible=exposure<.94;
        }
      }
    }
  };
  const scene=createStudioScene(host,{layers,loadOverview,valveCloseup:true,onManualCamera,onPose});
  return {
    ...scene,
    showPulmonary(value){
      show={...value};
      if(current)scene.update(current);
    },
    expose(value){
      exposure=value/100;
      if(current)scene.update(current);
    },
    update(f){current=f;scene.update(f);}
  };
}
