import {surfaceBytes} from "./organ-assets.js";
// Both display clocks are data-driven. The atlas fit, deformation and
// highlights illustrate the selected samples, not measured geometry.
import * as THREE from "./three.module.js";
import {lungGeometry,pleura} from "./organ-lungs.js";

const point=(...p)=>new THREE.Vector3(...p);
const smooth=(a,b,v)=>THREE.MathUtils.smoothstep(v,a,b);
const clamp=THREE.MathUtils.clamp;

function lobeMaterial(i,outline=false){
  return new THREE.ShaderMaterial({
    uniforms:{air:{value:0},isolate:{value:0},progress:{value:0},open:{value:1},strength:{value:0},tone:{value:(i%3)*.075}},
    defines:{TISSUE:+(i<5),CARTILAGE:+(i===8),OUTLINE:+outline},
    transparent:true,depthWrite:false,
    vertexShader:`
      varying vec3 normalView;
      varying vec3 source;
      #if TISSUE
        attribute float sky;
        varying float openness;
      #endif
      uniform float air;
      void main(){
        source=position;
        #if TISSUE
          openness=sky;
        #endif
        vec3 p=position;
        float base=1.-smoothstep(-92.,26.,p.y);
        p.xz*=1.+.056*air*base;
        p.y-=air*base*15.;
        vec3 nn=normal;
        nn.y+=.10*air*base*(1.-base);
        normalView=normalMatrix*normalize(nn);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec3 normalView;
      varying vec3 source;
      uniform float air;
      uniform float progress;
      uniform float open;
      uniform float isolate;
      uniform float strength;
      uniform float tone;
      #if TISSUE
        ${pleura}
      #endif
      void main(){
        vec3 n=normalize(normalView);
        float key=max(0.,dot(n,normalize(vec3(-.56,.64,.7))));
        float fill=max(0.,dot(n,normalize(vec3(.38,-.05,.7))));
        float rim=pow(1.-clamp(n.z,0.,1.),2.4);
        float gloss=pow(max(0.,dot(n,normalize(vec3(-.48,.60,1.)))),32.);
        float side=pow(max(0.,dot(n,normalize(vec3(.9,.30,.13)))),6.);
        #if TISSUE
          #if OUTLINE
            float edge=pow(1.-clamp(n.z,0.,1.),4.);
            gl_FragColor=vec4(vec3(1.,.67,.32),edge*.95);
            return;
          #endif
          vec3 color=lobeLight(source,n,open,tone*.17)+vec3(.06,.05,.05)*side;
          float alpha=mix(.95,.32+.14*key+.12*air+.24*rim,open);
          // Oblique rays pass through more tissue near the pleural edge.
          // Retain a transparent window over the bronchi and shade the poles.
          if(isolate*open>.5){
            float polar=smoothstep(47.,109.,abs(source.y+7.));
            float outer=smoothstep(79.,128.,abs(source.x));
            float deep=max(polar,outer);
            float veil=.248+.13*key+.048*air+.31*rim;
            float grain=lobuleNoise(.24*source+.47*lobuleNoise(.09*source));
            alpha=clamp(veil+.153*deep+.06*grain,.16,.87);
            color=mix(color,lobeLight(source,n,.18,tone*.17),.26+.19*deep);
            color+=vec3(.039,.023,.016)*grain+.048*gloss;
          }
          gl_FragColor=vec4(color,alpha);
        #else
          float dist=length(source-vec3(-3.,27.,-2.));
          if(source.y>27.)dist=27.-source.y;
          float streak=pow(max(0.,cos(.29*dist-progress)),11.);
          vec3 color=mix(vec3(.42,.26,.23),vec3(.98,.90,.77),.1+key*.64+fill*.18);
          color+=.13*gloss+.10*rim+vec3(.14,.16,.16)*streak*strength;
          #if CARTILAGE
            color=mix(color,vec3(.93,.84,.73),.48);
          #endif
          gl_FragColor=vec4(color,.70+.18*key+.1*streak*strength);
        #endif
      }`
  });
}

// In the software renderer, use the same vertex weights as position morphs.
// Two relative targets share its existing cardiac projection path.
function softwarePart(g,i){
  if(i<7){
    const p=g.attributes.position,delta=new Float32Array(3*p.count);
    for(let j=0;j<p.count;j++){
      const w=1-smooth(-92,26,p.getY(j));
      delta[3*j]=p.getX(j)*w*.056;delta[3*j+1]=-15*w;delta[3*j+2]=p.getZ(j)*w*.056;
    }
    g.morphTargetsRelative=true;
    g.morphAttributes.position=[new THREE.BufferAttribute(delta,3),new THREE.BufferAttribute(new Float32Array(delta.length),3)];
  }
  return new THREE.MeshStandardMaterial({color:i<5?0xaf766e:0xddd4be});
}

export async function animatedLungs(gpu){
  const parts=lungGeometry(await surfaceBytes("./lung-surfaces.bin")).map((g,i)=>{
    const m=new THREE.Mesh(g,gpu?lobeMaterial(i):softwarePart(g,i));
    m.scale.setScalar(.86);m.position.set(0,-280,10);
    m.renderOrder=i<5?4:3;
    return m;
  });
  if(gpu)for(let i=0;i<5;i++){
    const m=new THREE.Mesh(parts[i].geometry,lobeMaterial(i,true));
    m.position.copy(parts[i].position);m.scale.copy(parts[i].scale);m.renderOrder=8;parts.push(m);
  }
  return parts;
}

// Illuminate the vessel triangles themselves. The gradient is synchronized
// to the recorded beat. Its position is an illustration, not transit time.
function addPulse(mesh,uniforms){
  const material=mesh.material;
  material.onBeforeCompile=shader=>{
    shader.uniforms.bodyWave=uniforms.wave;
    shader.uniforms.bodyLight=uniforms.strength;
    shader.vertexShader="varying vec3 bodyPoint;\n"+shader.vertexShader
      .replace("#include <begin_vertex>","#include <begin_vertex>\nbodyPoint=position;");
    shader.fragmentShader="varying vec3 bodyPoint;\nuniform float bodyWave;\nuniform float bodyLight;\n"+
      shader.fragmentShader.replace("#include <emissivemap_fragment>",`
        #include <emissivemap_fragment>
        float route=bodyPoint.y+300.+.26*length(bodyPoint.xz);
        float bright=pow(max(0.,cos(.093*route-bodyWave)),8.);
        float head=1.-smoothstep(14.,46.,abs(route-bodyWave/.093));
        totalEmissiveRadiance+=vec3(.87,.23,.04)*bodyLight*(.29*bright+.78*head);
      `);
  };
  material.customProgramCacheKey=()=>"body-vessel-1";
  material.needsUpdate=true;
}

export function bodyLayers(project){
  const uniforms={wave:{value:0},strength:{value:0}};
  let brain=[],shells=[];
  return {
    software:true,externalLabels:true,background:"transparent",project,
    views:{
      both:{target:[3,-157,13],direction:[-.44,.07,1],field:530,width:315},
      chest:{target:[3,-284,14],direction:[-.13,.05,1],field:274,width:305},
      brain:{target:[0,-4,4],direction:[-.84,.14,.68],field:195,width:208}
    },
    mount({cranial,arteries,aorta,bodyContext,meshes,left,right,gpu}){
      brain=[left,right];shells=meshes.filter(m=>m.userData.context);
      for(const m of brain){
        m.material.roughness=.71;
        m.material.color.setHex(0xd4b2ad);
      }
      if(gpu)for(const m of [cranial,arteries,aorta,...bodyContext.filter(
        m=>m!==aorta&&m!==arteries&&!m.userData.context&&m.parent===cranial.parent)])addPulse(m,uniforms);
    },
    paint({overview,view,reveal,cut,current,visible,gpu}){
      if(!current?.lung)return;
      const {heart,brain:sample,lung,flow}=current;
      const whole=view==="both",chest=view==="chest";
      const pulse=smooth(220,670,heart.time_ms);
      uniforms.wave.value=(pulse*422-28)*.093;
      uniforms.strength.value=flow?clamp((heart.aortic_ml_s/460+sample.inflow_ml_s/28)*.82,.13,1):0;
      if(current.motion){
        const {B,H}=current.motion;
        uniforms.strength.value=.029+.205*H.rate/40100+.081*(B.a+B.b+B.c)/30000;
      }
      for(const m of shells)if(!cut)m.visible=whole||chest||view==="brain";
      if(gpu&&whole){
        for(const m of brain){
          m.material.transparent=reveal;m.material.opacity=reveal?.38:1;
          m.material.depthWrite=!reveal;m.renderOrder=reveal?6:0;
        }
      }
      for(const [i,m] of overview.entries()){
        m.visible=visible&&(whole||chest)&&!cut;
        if(!m.visible)continue;
        const ghost=i>=9;
        if(ghost&&(lung.time_ms===current.expected.time_ms||!reveal)){
          m.visible=false;continue;
        }
        const side=(ghost?i-9<2:i<2||i===5)?"left":"right";
        const volume=lung[side+"_ml"],velocity=lung[side+"_ml_s"];
        const w=(volume-140)/350;
        if(!gpu){
          m.userData.context=i<5&&reveal;
          if(i<7)m.morphTargetInfluences[0]=w;
          continue;
        }
        const u=m.material.uniforms;
        u.air.value=ghost?(current.expected[side+"_ml"]-140)/350:i<7?w:0;u.open.value=+reveal;
        u.progress.value=i<7?volume*.073:(lung.left_ml+lung.right_ml)*.0365;
        u.strength.value=flow?clamp(Math.abs(velocity)/220,0,1):0;
      }
    }
  };
}

// Project model-space landmarks after orbit and size changes. A label
// disappears if there is no room for it between its anchor and the edge.
export function bodyPins(host,select){
  function make(key,title,origin,side,y,color){
    const pin=document.createElement("button");
    pin.type="button";pin.className="bd-pin";pin.dataset.side=side;
    const name=document.createElement("span"),value=document.createElement("strong");
    const line=document.createElement("i");
    pin.style.setProperty("--ink",color);name.textContent=title;
    pin.append(name,value,line);pin.onclick=()=>select(key);
    host.append(pin);pin.hidden=true;
    return {pin,value,origin:point(...origin),side,y};
  }
  const labels=[
    make("brain","Cerebral flow",[-31,7,52],"left",.033,"#f5c272"),
    make("heart","Left ventricle",[55,-341,74],"right",-.035,"#ff977c"),
    make("chest","Right lung",[-72,-283,49],"left",-.095,"#60e1ce")
  ];
  const pt=point();
  let enabled=true,last;
  function project(camera,view,w,h){
    last=[camera,view,w,h];
    for(const {origin,pin,side,y} of labels){
      const show=enabled&&view==="both"&&w>=505&&h>315&&camera.zoom<1.52;
      if(!show){pin.hidden=true;continue;}
      pt.copy(origin).project(camera);
      const tx=(pt.x+1)*w*.5,ty=(1-pt.y)*h*.5;
      const fromLeft=side==="left",x=fromLeft?22:w-22-115;
      const top=ty-21+h*y;
      const dx=tx-(fromLeft?x+115:x),dy=ty-top-21;
      pin.hidden=top<60||top>h-81||(fromLeft?dx<20:dx>-20);
      if(pin.hidden)continue;
      pin.style.transform="translate("+x+"px,"+top+"px)";
      const line=pin.lastElementChild;
      line.style.width=Math.hypot(dx,dy)+"px";
      line.style.transform="rotate("+Math.atan2(dy,dx)+"rad)";
    }
  }
  return {
    project,
    set(on){enabled=on;if(last)project(...last);},
    update(f){
      const values=[f.brain.inflow_ml_s.toFixed(1)+" mL/s",f.heart.lv_ml.toFixed(1)+" mL",f.lung.right_ml.toFixed(1)+" mL"];
      for(let i=0;i<3;i++)if(labels[i].value.textContent!==values[i])labels[i].value.textContent=values[i];
    }
  };
}
