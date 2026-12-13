// An illustrated software route between two atlas landmarks. The traced path
// shows a modeled packet delay. The QNX timeline has its own measured clock.
import * as THREE from "./three.module.js";
import {createStudioScene} from "./studio-scene.js";
import {manikinMeshes,manikinLayers,displayPoint} from "./organ-manikin.js";
import {bodyFrame} from "./organ-body-data.js";
import {reference,human} from "./organ-sensor-data.js";

const vector=(...args)=>new THREE.Vector3(...args);
const curve=new THREE.CatmullRomCurve3([
  [18,-297,65],[29,-251,73],[67,-210,64],[131,-210,45],[176,-251,35],
  [186,-320,32],[194,-409,24],[223,-511,33],[237,-562,48],
  [253,-631,57],[255,-675,61],displayPoint().toArray()
].map(p=>vector(...p)));
const source=curve.getPointAt(0),band=curve.getPointAt(1);
const ease=(t,a=0,b=1)=>THREE.MathUtils.smootherstep(t,a,b);
const height=980,width=715;

// The software ticket labels use short leaders attached to the display bezel.
// They follow its registered position on zoom and orbit. No timing is inferred
// from placement or movement of these labels.
function ticketProjection(host){
  let nodes;
  return (camera,w,h,marks)=>{
    if(!marks&&!nodes)return;
    if(!nodes)nodes=[41,42].map(id=>{
      const node=document.createElement("span");
      node.className="fl-ticket";node.setAttribute("aria-hidden","true");
      node.textContent=String(id);
      const line=document.createElementNS("http://www.w3.org/2000/svg","svg");
      line.classList.add("fl-ticket-path");line.setAttribute("aria-hidden","true");
      line.innerHTML='<path fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/><circle r="2.2" fill="currentColor"/>';
      host.append(node,line);
      return {node,line};
    });
    nodes.forEach(({node,line},i)=>{
      const mark=marks?.[i];
      node.hidden=true;line.style.display="none";
      if(!mark)return;
      const side=i?1:-1;
      const p=displayPoint(side*20,side*9).project(camera);
      const sx=(p.x+1)*w/2,sy=(1-p.y)*h/2;
      const length=THREE.MathUtils.clamp(h*.127,26,76);
      const x=sx+side*length,y=sy-side*length*.79;
      if(x<19||x>w-19||y<29||y>h-39||Math.abs(p.z)>1)return;
      node.hidden=false;node.style.transform="translate("+x+"px,"+y+"px) translate(-50%,-50%)";
      node.dataset.tone=line.dataset.tone=mark.tone;
      line.style.display="block";
      line.setAttribute("viewBox","0 0 "+w+" "+h);
      line.firstElementChild.setAttribute("d","M"+sx+" "+sy+" L"+(x-side*length*.25)+" "+y+" H"+x);
      line.lastElementChild.setAttribute("cx",sx);
      line.lastElementChild.setAttribute("cy",sy);
    });
  };
}

// A single projected tube and a moving packet show the route without changing
// anatomical illumination. The measured QNX events use a separate time axis.
function circuit(){
  const parts=[],head={value:1},spark={value:0};
  function part(geometry,material,order){
    const m=new THREE.Mesh(geometry,material);
    m.userData.manikin="link";m.renderOrder=order;
    m.visible=false;parts.push(m);return m;
  }
  const route=part(new THREE.TubeGeometry(curve,160,1.35,8,false),new THREE.ShaderMaterial({
    uniforms:{head,spark},transparent:true,depthWrite:false,depthTest:false,
    vertexShader:`
      varying float along;
      varying vec3 n;
      void main(){
        along=uv.x;n=normalMatrix*normal;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader:`
      varying float along;
      varying vec3 n;
      uniform float head,spark;
      void main(){
        float a=abs(normalize(n).z);
        float lit=smoothstep(-.001,.009,head-along);
        float dash=smoothstep(-.2,.25,cos(along*185.));
        float end=1.-smoothstep(.94,.97,along);
        vec3 c=mix(vec3(.62,.79,.83),vec3(.68,.96,.88),spark);
        gl_FragColor=vec4(c,(.15+.36*lit+.34*spark)*(.52+.48*dash)*a*end);
      }`
  }),13);
  const tip=part(new THREE.SphereGeometry(5,18,12),new THREE.MeshBasicMaterial({
    color:0xe0fff7,transparent:true,depthWrite:false,depthTest:false,toneMapped:false
  }),15);
  return {parts,update({progress,signal,scale,marks}){
    head.value=progress;spark.value=Number(signal);
    route.visible=signal||(!marks&&scale<2.84);
    tip.visible=signal&&progress<.964;
    if(tip.visible)curve.getPointAt(progress,tip.position);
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
  fallback.innerHTML='<path fill="none" stroke="#b5d4d8" stroke-width="2" stroke-dasharray="6 3"/><circle r="4.5" fill="#b1ffed"/>';
  host.append(fallback);
  return (camera,screenW,screenH,state,gpu)=>{
    if(!state)return;
    tickets(camera,screenW,screenH,state.marks);
    const {previous,packet,delivered,progress,signal,alarm}=state;
    fallback.style.display=gpu||!signal&&(state.marks||state.scale>=2.84)?"none":"block";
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
      direction.x=.34+.18*Math.cos(state.playhead*.72);
      direction.y=.21+.14*Math.sin(state.playhead*.55);
      tilt=-.085+.045*Math.cos(state.playhead*.53);
    }
    if(state.focus&&w/h>1.13){
      target.x-=field*Math.min(.25,(w/h-1.13)*.27);
    }
    studio.applyPose({target:target.toArray(),position:direction.normalize().multiplyScalar(1350).add(target).toArray(),
      up:[Math.sin(tilt),Math.cos(tilt),0],zoom:baseField/field});
  }
  function render({model=3360,progress=1,signal=false,alarm=false,delivered=false,camera=-1,playhead=0,focus=false,directing=false,marks=null,wristOpacity=1}){
    state={previous,packet,signal,progress,alarm,delivered,camera,playhead,focus,directing,marks,scale:camera==null?1:camera*3};
    const pose=bodyFrame(data,{ms:Math.round(model/4)*4,arm:"high",preset:"obstructed",mode:"time",flow:true});
    state.sourceQ=model<=3312?tables.heart.values[Math.round(model/4)%210]:packet.q;
    pose.focusBand=4;pose.packets=[];
    pose.wristFocus=camera===null?(marks?1:0):ease(camera,.77,.975);
    pose.wristSkin=wristOpacity*pose.wristFocus;
    pose.packets[4]={seen:delivered?packet:previous,bad:alarm};
    if(camera!=null)aim(camera);else lastCamera="";
    studio.update(pose);
  }
  const size=new ResizeObserver(()=>{if(state&&state.camera!=null)aim(state.camera);});
  size.observe(host);
  return {render,savePose:()=>pose,restorePose(p){if(p)studio.applyPose(p);},reset(){lastCamera="";},dispose(){size.disconnect();studio.dispose();}};
}
