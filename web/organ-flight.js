// An illustrated software route between two atlas landmarks. The glowing path
// shows a modeled packet delay. The QNX timeline has its own measured clock.
import * as THREE from "./three.module.js";
import {createStudioScene} from "./studio-scene.js";
import {manikinMeshes,manikinLayers} from "./organ-manikin.js";
import {bodyFrame} from "./organ-body-data.js";
import {reference,human} from "./organ-sensor-data.js";

const vector=(...args)=>new THREE.Vector3(...args);
const curve=new THREE.CatmullRomCurve3([
  [18,-297,65],[29,-251,73],[67,-210,64],[131,-210,45],[176,-251,35],
  [186,-320,32],[194,-409,24],[223,-511,33],[237,-562,48],
  [253,-631,57],[255,-682,61],[257,-704,66]
].map(p=>vector(...p)));
const source=curve.getPointAt(0),band=curve.getPointAt(1);
const ease=(t,a=0,b=1)=>THREE.MathUtils.smootherstep(t,a,b);
const height=980,width=715;

// Keep a single WebGL context. The additional tube, packet and location
// markers participate in the same camera projection as the anatomical mesh.
// Particle positions refer to atlas millimetres. Fixed seeds keep captures
// repeatable when scrubbing. A short illuminated wake marks the active packet.
function packetStream(parts,head,clock,urgency){
  const vertices=[],data=[];
  let seed=8721;
  function rand(){seed=seed*16807%2147483647;return seed/2147483647;}
  for(let i=0;i<1300;i++){
    const u=rand(),v=curve.getPointAt(u),t=curve.getTangentAt(u);
    const a=vector(0,0,1).cross(t).normalize(),b=vector(0,0,0).crossVectors(t,a);
    const phi=rand()*2*Math.PI;
    const r=(3+Math.pow(rand(),2)*22)*(.65+.4*Math.sin(Math.PI*u));
    v.addScaledVector(a,r*Math.cos(phi)).addScaledVector(b,r*Math.sin(phi));
    vertices.push(...v.toArray());data.push(u,rand(),r);
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));
  g.setAttribute("seed",new THREE.Float32BufferAttribute(data,3));
  const points=new THREE.Points(g,new THREE.ShaderMaterial({
    uniforms:{head,clock,urgency},transparent:true,depthWrite:false,depthTest:false,
    blending:THREE.AdditiveBlending,
    vertexShader:`
      attribute vec3 seed;
      uniform float head,clock,urgency;
      varying vec4 weight;
      void main(){
        float d=head-seed.x;
        float trail=(1.-smoothstep(.0,.25,abs(d)))*smoothstep(-.035,.01,d);
        float gain=.07+.24*smoothstep(-.02,.0,d)+.85*trail;
        float shine=.55+.44*sin(seed.y*146.+clock*4.4);
        gain*=shine*(1.-smoothstep(.897,.946,seed.x));
        vec3 p=position;
        p.z+=1.7*sin(seed.x*37.+seed.y*27.+clock*2.);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
        float scale=clamp(490.*projectionMatrix[1][1],.8,3.5);
        gl_PointSize=scale*(.8+1.4*seed.y+2.*trail);
        vec3 color=mix(vec3(.18,.92,1.),vec3(1.,.37,.1),urgency*smoothstep(.68,1.,seed.x));
        weight=vec4(color,gain);
      }`,
    fragmentShader:`
      varying vec4 weight;
      void main(){
        float radius=2.*length(gl_PointCoord-.5);
        gl_FragColor=vec4(weight.rgb,weight.a*(1.-smoothstep(.04,1.,radius)));
      }`
  }));
  points.renderOrder=15;parts.push(points);
}

// A billboard in model space rather than a fixed overlay. The animated rings
// share the 3D projection and use the same timeline as the packet and event.
function beacon(mesh,where,clock,level,kind){
  const glow=new THREE.ShaderMaterial({
    uniforms:{clock,level,kind:{value:kind}},transparent:true,depthWrite:false,depthTest:false,
    blending:THREE.AdditiveBlending,
    vertexShader:`
      varying vec2 coord;
      void main(){
        coord=uv*2.-1.;
        vec4 center=modelViewMatrix*vec4(0.,0.,0.,1.);
        center.xy+=position.xy;
        gl_Position=projectionMatrix*center;
      }`,
    fragmentShader:`
      uniform float clock,level,kind;
      varying vec2 coord;
      float stroke(float radius,float offset,float width){
        return 1.-smoothstep(width*.25,width+max(.003,fwidth(radius)),abs(radius-offset));
      }
      void main(){
        float r=length(coord);
        float phi=atan(coord.y,coord.x);
        float t=fract(clock*.9);
        float fixedRing=stroke(r,.46,.004);
        float ring=stroke(r,.49,.017)*smoothstep(.72,.87,sin(phi*4.+clock*.91));
        float ticks=smoothstep(.9,.99,cos(phi*80.))*stroke(r,.54,.016);
        float wave=stroke(r,.44+.5*t,.009)*(1.-t);
        float bloom=exp(-7.*abs(r-.42))*.12;
        vec3 c=kind<.5?vec3(1.,.38,.12):level>.5?vec3(1.,.29,.06):level<-.5?vec3(.06,1.,.75):vec3(.18,.61,1.);
        float gain=kind>1.5?(.8*exp(-r*r*9.)+.19*(1.-r)):
          .49*fixedRing+.82*ring+.64*ticks+wave*(level>.5?.91:.48)+bloom;
        gl_FragColor=vec4(c,clamp(gain,0.,1.));
      }`
  });
  const diameter=[100,214,67][kind];
  const m=mesh(new THREE.PlaneGeometry(diameter,diameter),glow,15);
  m.frustumCulled=false;m.position.copy(where);
  return m;
}

// Pulse ticket markers orbit the model's actual wrist anchor. The trajectories
// are presentation geometry. No time value is inferred from their motion.
function haloPoint(i,a){
  const x=(i?66:58)*Math.cos(a),y=(i?60:52)*Math.sin(a);
  return vector(band.x+x,band.y+y,band.z+(i?-.36:.34)*y-.14*x);
}
function pulseHalo(i,part){
  const rgb={value:vector(0,0,0)},tip={value:0},weight={value:1};
  const curve=new THREE.CatmullRomCurve3(Array.from({length:96},(_,j)=>haloPoint(i,j/96*2*Math.PI)),true);
  const ribbon=part(new THREE.TubeGeometry(curve,150,1.9,8,true),new THREE.ShaderMaterial({
    uniforms:{rgb,tip,weight},transparent:true,depthTest:false,depthWrite:false,
    blending:THREE.AdditiveBlending,
    vertexShader:`varying float along; varying vec3 v;
      void main(){along=uv.x;v=normalMatrix*normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying float along; varying vec3 v;
      uniform float tip,weight;uniform vec3 rgb;
      void main(){
        float a=abs(normalize(v).z);
        float fade=1.-smoothstep(0.,.26,fract(tip-along));
        float tick=smoothstep(.86,.98,cos(along*6.2831853*72.));
        float near=pow(a,12.);
        float stroke=.09*a+.29*near+.12*tick*a+(.26*a+.46*near)*fade;
        gl_FragColor=vec4(rgb,weight*stroke);
      }`
  }),17);
  return mark=>{
    ribbon.visible=Boolean(mark);
    if(!mark)return;
    rgb.value.set(...mark.rgb);
    tip.value=mark.angle/(Math.PI*2);
    weight.value=mark.level;
  };
}

function ticketProjection(host){
  let nodes;
  return (camera,w,h,marks,gpu)=>{
    if(!marks&&!nodes)return;
    if(!nodes)nodes=[41,42].map(id=>{
      const node=document.createElement("span");
      node.className="fl-ticket";node.setAttribute("aria-hidden","true");
      node.textContent=String(id);
      const line=document.createElementNS("http://www.w3.org/2000/svg","svg");
      line.classList.add("fl-ticket-path");line.setAttribute("aria-hidden","true");
      line.innerHTML='<path fill="none" stroke="currentColor" stroke-dasharray="8 3" stroke-width="1.5"/>';
      host.append(node,line);
      return {node,line};
    });
    nodes.forEach(({node,line},i)=>{
      const m=marks?.[i];
      node.hidden=true;line.style.display="none";
      if(!m)return;
      function screen(a){
        const p=haloPoint(i,a).project(camera);
        return [(p.x+1)*w/2,(1-p.y)*h/2];
      }
      const [x,y]=screen(m.angle);
      if(x<17||x>w-17||y<30||y>h-45)return;
      node.hidden=false;node.style.transform="translate("+x+"px,"+y+"px) translate(-50%,-50%)";
      node.dataset.tone=m.tone;
      if(!gpu){
        line.style.display="block";line.dataset.tone=m.tone;
        line.setAttribute("viewBox","0 0 "+w+" "+h);
        line.firstElementChild.setAttribute("d",Array.from({length:57},(_,n)=>{
          const p=screen(n/56*2*Math.PI);
          return (n?"L":"M")+p[0].toFixed(1)+" "+p[1].toFixed(1);
        }).join(""));
      }
    });
  };
}

function circuit(){
  const parts=[];
  const head={value:1},urgency={value:0},spark={value:1};
  function part(geometry,material,order){
    const m=new THREE.Mesh(geometry,material);
    m.userData.manikin="link";m.renderOrder=order;
    m.visible=false;parts.push(m);return m;
  }
  const luminous=(color,opacity)=>new THREE.MeshBasicMaterial({
    color,opacity,transparent:true,depthTest:false,depthWrite:false,toneMapped:false,
    blending:THREE.AdditiveBlending
  });
  for(const [i,radius] of [10,4.7,1.85].entries()){
    part(new THREE.TubeGeometry(curve,160,radius,9,false),new THREE.ShaderMaterial({
      uniforms:{head,urgency,spark,level:{value:i}},
      transparent:true,depthWrite:false,depthTest:false,blending:THREE.AdditiveBlending,
      vertexShader:`
        varying vec2 strip;
        varying vec3 n;
        void main(){
          strip=uv;n=normalMatrix*normal;
          gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        }`,
      fragmentShader:`
        varying vec2 strip;
        varying vec3 n;
        uniform float head,urgency,level,spark;
        void main(){
          float u=strip.x;
          float d=head-u;
          float a=abs(normalize(n).z);
          float dash=smoothstep(.16,.66,sin(u*207.-head*17.));
          float trail=smoothstep(-.003,.006,d)*(1.-smoothstep(.005,.19,d));
          float lit=smoothstep(0.,.02,d);
          float edge=1.-smoothstep(.943,.973,u);
          float strength=.27*lit+.08+.13*dash+.65*trail*spark;
          float halo=level<.5?.15*a*a:level<1.5?.29*a:.96;
          vec3 cyan=vec3(.13,.96,.89);
          vec3 base=mix(cyan, vec3(1.,.45,.135),urgency*smoothstep(.64,.99,u));
          gl_FragColor=vec4(base+vec3(.41*trail),strength*edge*halo);
        }`
    }),12+i);
  }
  const tip=part(new THREE.SphereGeometry(5.2,18,12),luminous(0xcbffef,1),18);
  const tail=part(new THREE.SphereGeometry(10.8,18,12),luminous(0x5bffdc,.31),17);
  const clock={value:0},level={value:0};
  packetStream(parts,head,clock,urgency);
  beacon(part,source,clock,level,0);
  beacon(part,band,clock,level,1);
  const flare=beacon(part,source,clock,level,2);
  const rings=[];
  for(const [i,point] of [source,band].entries()){
    for(let j=0;j<2;j++){
      const r=part(new THREE.TorusGeometry(1,j===0?.033:.013,6,70),
        luminous(i?0x7cffdd:0xffbe75,.92),16);
      r.position.copy(point);
      rings.push({r,i,j});
    }
  }
  const halos=[pulseHalo(0,part),pulseHalo(1,part)];
  return {parts,update({progress,alarm,signal,delivered,scale,playhead,marks}){
    clock.value=playhead;level.value=alarm?1:delivered?-1:0;
    head.value=progress;urgency.value=Number(alarm);spark.value=signal?1:.38;
    for(const item of parts)item.visible=true;
    halos.forEach((draw,i)=>draw(marks?.[i]));
    for(const {i,j,r} of rings){
      if(marks&&i&&j){r.visible=false;continue;}
      const radius=(i?39:16)+j*(i?7:6)+Math.sin(j*1.43+progress*2*Math.PI)*.8;
      r.scale.setScalar(radius);
      r.rotation.set(i?.23:0,i?.17:0,i?.12:0);
      r.material.opacity=(i?.73:.86)*(j===0?.98:j===1?.42:.24)*(i&&!signal&&scale>1.9?.36:1);
      if(i)r.material.color.setHex(alarm?0xff843e:delivered?0x63ffcd:0x88b5ff);
    }
    flare.visible=tip.visible=tail.visible=signal&&progress<.965;
    if(tip.visible){curve.getPointAt(progress,tip.position);tail.position.copy(tip.position);flare.position.copy(tip.position);}
  }};
}

// Line ends are projected from the actual model and follow orbit and zoom.
// Fall back to a projected route on a software-rendered atlas.
function projection(host){
  const label=(name,title)=>{
    const box=document.createElement("div");
    box.className="fl-label fl-"+name;
    box.innerHTML=`<span>${title}</span><b></b><i></i>`;
    host.append(box);
    return {box,value:box.querySelector("b"),line:box.querySelector("i")};
  };
  const tickets=ticketProjection(host);
  const origin=label("heart","Aortic source"),target=label("display","Virtual band · Packet");
  const tmp=vector(),center=vector();
  const fallback=document.createElementNS("http://www.w3.org/2000/svg","svg");
  fallback.classList.add("fl-fallback");fallback.setAttribute("aria-hidden","true");
  fallback.innerHTML='<path fill="none" stroke="#72f5d2" stroke-width="2" stroke-dasharray="6 3"/><circle r="4.5" fill="#b1ffed"/>';
  host.append(fallback);
  return (camera,screenW,screenH,state,gpu)=>{
    if(!state)return;
    tickets(camera,screenW,screenH,state.marks,gpu);
    const {previous,packet,delivered,progress,signal,alarm}=state;
    fallback.style.display=gpu?"none":"block";
    if(!gpu){
      fallback.setAttribute("viewBox",`0 0 ${screenW} ${screenH}`);
      const coords=pt=>{tmp.copy(pt).project(camera);return [(1+tmp.x)*screenW/2,(1-tmp.y)*screenH/2];};
      fallback.firstChild.setAttribute("d",curve.getPoints(64).map((v,i)=>(i?"L":"M")+coords(v).join(" ")).join(""));
      const [cx,cy]=coords(curve.getPointAt(progress,center));
      fallback.lastChild.setAttribute("cx",cx);fallback.lastChild.setAttribute("cy",cy);
      fallback.lastChild.style.display=signal?"block":"none";
    }
    const put=(node,value)=>{if(node.textContent!==value)node.textContent=value;};
    put(origin.value,human(state.sourceQ)+" mmHg");
    put(target.value,String((delivered?packet:previous).seq).padStart(5,"0"));
    target.box.dataset.alert=alarm?"yes":delivered?"ok":"held";
    const pad=screenW>=510?18:10;
    function pin(mark,point,offset,distance){
      tmp.copy(point).project(camera);
      const x=(1+tmp.x)*screenW/2,y=(1-tmp.y)*screenH/2;
      const w=mark.box.offsetWidth,h=mark.box.offsetHeight;
      const right=state.camera==null?screenW-x>x+10:mark===origin;
      const tx=right?screenW-pad-w:pad;
      const reserve=state.focus&&mark===target?screenH*.52:62;
      const ty=Math.max(Math.min(reserve,screenH-h-66),Math.min(screenH-h-67,y+offset-h/2));
      const sx=right?0:w,dx=x-tx-sx,dy=y-ty-h/2;
      const gap=Math.hypot(dx,dy);
      const len=gap-distance*screenH*camera.zoom/(camera.top-camera.bottom);
      const hidden=x<0||x>screenW||y<12||y>screenH-10||len<10||(right?dx>=-10:dx<=10)||screenW<270;
      mark.box.style.visibility=hidden?"hidden":"visible";
      if(hidden)return;
      mark.box.style.transform=`translate(${tx}px,${ty}px)`;
      mark.line.style.left=sx+"px";mark.line.style.width=len+"px";
      mark.line.style.transform=`rotate(${Math.atan2(dy,dx)}rad)`;
    }
    pin(origin,source,-screenH*.08,23);
    pin(target,band,screenH<400?-7:-screenH*.05,49);
  };
}

const view={target:[32,-334,20],direction:[-.34,.12,1],field:height,width};
export function signalScene(host,data,tables,onManual){
  const project=projection(host),base=manikinLayers(null);
  const packet=reference(tables,3360,4),previous=reference(tables,3348,4);
  const highlights=circuit();
  let state,pose,gpu=false,anatomy=[];
  const layers={...base,maxZoom:11,views:{...base.views,signal:view},
    paint(info){
      if(!state)return;
      base.paint({...info,view:"figure",overview:anatomy});
      gpu=info.gpu;
      if(gpu)highlights.update(state);
    },
    project(camera,view,w,h){project(camera,w,h,state,gpu);}
  };
  const studio=createStudioScene(host,{layers,onManualCamera:onManual,onPose:p=>{pose=p;},
    loadOverview:async useGPU=>{
      const parts=anatomy=await manikinMeshes(useGPU);
      return useGPU?[...parts,...highlights.parts]:parts;
    }
  });
  const canvas=host.querySelector("canvas");
  canvas.setAttribute("aria-label","Synthetic aortic signal to the virtual wrist display. Drag or use the arrows to orbit. Plus and minus zoom.");
  studio.setView("signal",{animate:false});
  let lastCamera="";
  function aim(at){
    const w=host.clientWidth||1,h=host.clientHeight||1;
    const baseField=Math.max(height,width*h/w);
    const directing=state.directing&&at===1;
    const key=[at,w,h,state.focus,!!state.marks,directing||state.marks?state.playhead:0].join("/");
    if(lastCamera===key)return;
    lastCamera=key;
    const phase=Math.max(0,at),p=curve.getPointAt(phase),reach=ease(phase,.09,.74),near=ease(phase,.66,.99);
    const target=p.clone().lerp(vector(24,-299,40),1-ease(phase,0,.26));
    target.lerp(vector(253,-703,48),near);
    const direction=vector(-.44+.72*reach,.155+.12*Math.sin(phase*Math.PI),1);
    const arc=Math.sin(Math.PI*phase);
    let field=Math.max(303+245*arc-103*near,(333+130*arc-143*near)*h/w);
    let tilt=.16*(1-near);
    if(at<0){
      target.lerp(vector(...view.target),-at);
      direction.lerp(vector(...view.direction),-at);
      field=field*Math.pow(baseField/field,-at);
      tilt=tilt*(1+at)-(w/h>.75?.24:.11)*at;
    }
    if(directing){
      // A camera move only. The case clock and packet state stay on QNX time.
      const t=state.playhead-5.65;
      const blend=ease(t,0,2.5);
      direction.x+=blend*(.32*Math.sin(.483*t)-.19);
      direction.y+=blend*(.16*Math.cos(.61*t)-.05);
      tilt+=.13*blend*Math.sin(.32*t);
      field*=1+blend*(.145*Math.cos(.69*t)-.063);
    }
    if(state.marks&&at===1){
      field=Math.max(226,181*h/w);
      direction.x=.18+.18*Math.cos(state.playhead*.72);
      direction.y=.21+.14*Math.sin(state.playhead*.55);
      tilt=-.20+.045*Math.cos(state.playhead*.53);
    }
    if(state.focus&&w/h>1.13){
      target.x-=field*Math.min(.25,(w/h-1.13)*.27);
    }
    studio.applyPose({target:target.toArray(),position:direction.normalize().multiplyScalar(1350).add(target).toArray(),
      up:[Math.sin(tilt),Math.cos(tilt),0],zoom:baseField/field});
  }
  function render({model=3360,progress=1,signal=false,alarm=false,delivered=false,camera=-1,playhead=0,focus=false,directing=false,marks=null}){
    state={previous,packet,signal,progress,alarm,delivered,camera,playhead,focus,directing,marks,scale:camera==null?1:camera*3};
    const pose=bodyFrame(data,{ms:Math.round(model/4)*4,arm:"high",preset:"obstructed",mode:"time",flow:true});
    state.sourceQ=model<=3312?tables.heart.values[Math.round(model/4)%210]:packet.q;
    pose.focusBand=4;pose.packets=[];
    pose.packets[4]={seen:delivered?packet:previous,bad:alarm};
    if(camera!=null)aim(camera);else lastCamera="";
    studio.update(pose);
  }
  const size=new ResizeObserver(()=>{if(state&&state.camera!=null)aim(state.camera);});
  size.observe(host);
  return {render,savePose:()=>pose,restorePose(p){if(p)studio.applyPose(p);},reset(){lastCamera="";},dispose(){size.disconnect();studio.dispose();}};
}
