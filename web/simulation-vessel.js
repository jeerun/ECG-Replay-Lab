// Host-side, illustrative cutaway. Motion is an integral of one recorded
// aortic output curve, never a simulation of optical oxygen saturation.
import * as THREE from "./three.module.js";
import {advection} from "./simulation-data.js";

const tau=2*Math.PI,clamp=THREE.MathUtils.clamp;
const length=36;
const centerX=z=>1.36*Math.sin(z*.215)-.38*Math.sin(z*.45);
const centerY=z=>.82*Math.cos(z*.258)-.82;
const hash=n=>{const h=Math.sin(n*83.624+16.4)*6543.321;return h-Math.floor(h);};

// Two staggered annuli. Rings are separated by more than a cell diameter.
// The centre lane moves faster. The ten-beat recording wraps seamlessly.
export function cellLanes(){
  const cells=[];
  for(const [lanes,radius,count,travel] of [[4,1.17,12,1],[10,2.64,14,.5]]){
    for(let i=0;i<lanes;i++){
      const angle=tau*(i+.21)/lanes,phase=hash(i+lanes);
      for(let j=0;j<count;j++){
        const id=lanes*300+i*count+j%(count*travel)+1;
        cells.push({angle,radius,speed:travel,phase:(phase+j)/count,
          scale:.493+.134*hash(id+911),seed:hash(id+472)*tau,tilt:hash(id+109)*tau});
      }
    }
  }
  return cells;
}

export function placeCell(c,turns,out){
  const progress=c.phase+turns*c.speed/10;
  const z=(progress-Math.floor(progress))*length-33;
  const a=c.angle+.19*Math.sin(.44*z+c.radius)+.034*Math.sin(c.seed+.8*z);
  const r=c.radius+.052*Math.sin(c.tilt+z*.74);
  out.position.set(centerX(z)+r*Math.cos(a),centerY(z)+r*Math.sin(a),z);
  out.rotation.set(.72*Math.sin(z*.48+c.seed)+.26*Math.cos(c.tilt),
    c.tilt+z*(.18+.07*Math.cos(c.seed)),a+.51*Math.sin(z*.6+c.tilt));
  out.scale.setScalar(c.scale);
  out.updateMatrix();
  return out;
}

// Revolve a smooth biconcave profile. Duplicate the angular seam, not the
// normals, so a grazing highlight can run continuously around the rim.
export function cellGeometry(){
  const vertices=[],normals=[],indices=[],aSteps=44,bSteps=24;
  for(let j=0;j<=bSteps;j++){
    const b=(j/bSteps-.5)*Math.PI,r=Math.cos(b),s=Math.sin(b),r2=r*r;
    const f=.112+.855*r2-.465*r2*r2;
    const z=s*f,dz=r*f-s*s*2*r*(.855-.93*r2);
    const inv=1/Math.hypot(dz,s);
    for(let i=0;i<=aSteps;i++){
      const a=tau*i/aSteps,x=Math.cos(a),y=Math.sin(a);
      vertices.push(r*x,r*y,z);
      normals.push(inv*dz*x,inv*dz*y,inv*s);
      const k=j*(aSteps+1)+i,m=k+aSteps+1;
      if(i<aSteps&&j<bSteps)indices.push(k,k+1,m,m,k+1,m+1);
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));
  geo.setAttribute("normal",new THREE.Float32BufferAttribute(normals,3));
  geo.setIndex(indices);
  return geo;
}

// Pass between the two staggered cell rings while the cut opens.
// The wall, eye and cell paths share the same curved centreline.
export function vesselEye(t,out){
  const arc=t*Math.PI/2,z=10*(Math.cos(arc)-1),radius=12.2*Math.sin(arc);
  const smooth=THREE.MathUtils.smoothstep;
  const gap=(-.32+.23*smooth(radius,1.2,2.55))*(1-smooth(radius,3,7));
  return out.set(centerX(z)+radius*Math.cos(gap),centerY(z)+radius*Math.sin(gap),z);
}

function lumenGeometry(){
  const verts=[],indices=[],coords=[],around=96,depth=180;
  for(let j=0;j<=depth;j++){
    const z=5-41*j/depth;
    for(let i=0;i<=around;i++){
      const a=tau*i/around;
      const r=3.68+.062*Math.cos(11*a+z*.7)+.029*Math.sin(23*a-z*1.3)+.123*Math.sin(z*.9-3*a);
      verts.push(centerX(z)+r*Math.cos(a),centerY(z)+r*Math.sin(a),z);
      coords.push(a*3.68,z);
      const k=j*(around+1)+i,l=k+around+1;
      if(i<around&&j<depth)indices.push(k,k+1,l,l,k+1,l+1);
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(verts,3));
  g.setAttribute("uv",new THREE.Float32BufferAttribute(coords,2));
  g.setIndex(indices);g.computeVertexNormals();
  return g;
}

const vertex=`
varying vec3 N,P,L;
varying vec2 U;
void main(){
  #ifdef CELL
    float q=instanceMatrix[3].z+.38*instanceMatrix[3].x;
    vec2 bend=vec2(.085*sin(q),.057*cos(.73*q));
    vec3 local=position;
    local.z+=dot(bend,position.xy*position.xy);
    vec3 surface=normal;
    surface.xy-=normal.z*2.*bend*position.xy;
    vec4 p=instanceMatrix*vec4(local,1.);
    N=normalMatrix*mat3(instanceMatrix)*surface;
  #else
    vec4 p=vec4(position,1.);
    N=normalMatrix*normal;
  #endif
  vec4 eye=modelViewMatrix*p;
  P=eye.xyz;L=position;U=uv;
  gl_Position=projectionMatrix*eye;
}`;
const fragment=`
varying vec3 N,P,L;
varying vec2 U;
uniform float side;
uniform float pulse;
float hash21(vec2 p){
  vec3 p3=fract(p.xyx*vec3(.1031,.11369,.13787));
  p3+=dot(p3,p3.yzx+19.19);
  return fract((p3.x+p3.y)*p3.z);
}
float fb(vec2 p){
  vec2 u=fract(p),i=floor(p);u=u*u*(3.-2.*u);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),u.x),
             mix(hash21(i+vec2(0,1)),hash21(i+vec2(1)),u.x),u.y);
}
void main(){
  vec3 n=normalize(N),v=normalize(-P);
  vec3 key=normalize(vec3(-.67,.83,.52));
  vec3 rim=normalize(vec3(.47,.31,-.86));
  float z=-P.z;
  float energy=.94+.085*pulse;
  vec3 rgb;
  #ifdef CELL
    float edge=1.-max(0.,dot(n,v));
    float nv=clamp(dot(n,key),-1.,1.);
    float c=smoothstep(.13,.74,length(L.xy));
    float relief=fb(L.xy*24.+L.z*19.);
    float dimple=mix(.56,1.,c)+.042*relief;
    float wrap=pow(.5+.5*nv,1.5);
    float back=max(0.,dot(n,rim));
    float broad=pow(max(0.,dot(n,normalize(v+key))),13.);
    float spec=pow(max(0.,dot(n,normalize(v+key))),98.);
    float hot=pow(max(0.,dot(n,normalize(v+rim))),18.);
    rgb=vec3(.265,.013,.04)+vec3(.72,.16,.103)*wrap;
    rgb+=vec3(.38,.042,.027)*back+vec3(.17,.049,.021)*edge;
    rgb*=dimple;
    rgb+=vec3(.25,.19,.143)*broad+vec3(.65,.64,.57)*spec*(.59+.84*relief);
    rgb+=vec3(.78,.396,.192)*hot+vec3(.62,.34,.23)*pow(edge,4.);
    rgb+=.018*(fb(L.xy*89.+L.z*39.)-.5);
    rgb*=mix(1.,.49,smoothstep(5.,18.,z));
  #else
    float angle=U.x/3.68;
    float cut=cos(angle);
    float boundary=mix(1.06,.10,smoothstep(.015,.38,side));
    if(cut>boundary)discard;
    vec2 q=U*vec2(3.7,1.8);
    float a=fb(q);
    float b=fb(q*3.1+a);
    float c=fb(q*11.+b);
    float fibre=sin(7.*q.x+2.*a+1.8*b+1.2*sin(.46*q.y));
    float t=.9*a+.37*b+.20*c+.10*fibre;
    vec3 dx=dFdx(P),dy=dFdy(P);
    vec3 x=cross(dy,n),y=cross(n,dx);
    float det=dot(dx,x);
    vec3 gradient=sign(det)*(dFdx(t)*x+dFdy(t)*y);
    n=normalize(n*max(abs(det),.000001)-gradient*.052);
    vec3 light=normalize(vec3(-1.8,2.1,-4.)-P);
    float diffuse=clamp(dot(n,light),0.,1.);
    float glint=pow(max(0.,dot(n,normalize(light+v))),25.);
    float sheen=pow(max(0.,dot(n,normalize(key+v))),11.);
    rgb=mix(vec3(.127,.024,.055),vec3(.61,.164,.12),.16+.77*diffuse);
    rgb*=.53+.57*t;
    rgb+=vec3(.4,.24,.22)*glint+vec3(.32,.105,.066)*sheen;
    rgb+=vec3(.37,.075,.042)*pow(max(0.,dot(n,rim)),3.);
    rgb+=vec3(.98,.41,.2)*smoothstep(boundary-.045,boundary,cut);
    rgb*=mix(.68,1.,smoothstep(1.,6.,z));
  #endif
  float haze=mix(smoothstep(4.,30.,z),smoothstep(8.,18.,z)*.4,side);
  rgb=mix(rgb*energy,vec3(.12,.015,.039),haze);
  gl_FragColor=vec4(rgb,1.);
}`;


// Small depth-aware lens pass. Only neighbouring samples on the same side
// of an occluding edge are blurred together. Fall back to the direct pass
// on devices that cannot allocate a complete colour + depth framebuffer.
function lens(renderer,side){
  const target=new THREE.WebGLRenderTarget(1,1,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter});
  target.samples=renderer.capabilities.maxSamples>=4&&devicePixelRatio<=1.3?4:0;
  target.depthTexture=new THREE.DepthTexture(1,1,THREE.UnsignedIntType);
  const view=new THREE.Scene(),screen=new THREE.OrthographicCamera(-1,1,1,-1,0,1);
  const px=new THREE.Vector2();
  const plane=new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    depthTest:false,depthWrite:false,
    uniforms:{img:{value:target.texture},depth:{value:target.depthTexture},side,pixel:{value:px}},
    vertexShader:`varying vec2 p;void main(){p=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`
      varying vec2 p;
      uniform vec2 pixel;
      uniform sampler2D img,depth;
      uniform float side;
      float distanceAt(vec2 uv){return 5.4/(54.-texture2D(depth,uv).r*53.9);}
      void main(){
        vec4 focus=texture2D(img,p);
        if(focus.a<=.1){gl_FragColor=focus;return;}
        float d=distanceAt(p);
        float blur=abs(1.-mix(4.6,10.7,side)/d);
        float size=clamp(blur*.006,.00084,.012);
        vec2 stepSize=pixel*(size/pixel.y);
        vec2 ray=vec2(1.,0.);
        mat2 spin=mat2(-.7374,.6755,-.6755,-.7374);
        vec3 sum=focus.rgb*1.65;
        float weight=1.65;
        float shade=0.;
        for(int i=0;i<12;i++){
          float radius=sqrt((float(i)+.38)/12.);
          vec2 samplePos=p+stepSize*radius*ray;
          float s=distanceAt(samplePos);
          float w=1.-.94*smoothstep(.2,.9,abs(d-s))*smoothstep(1.8,3.4,d);
          sum+=w*texture2D(img,samplePos).rgb;weight+=w;
          float behind=d-distanceAt(p+pixel*(.021/pixel.y)*radius*ray);
          shade+=smoothstep(.03,.37,behind)*(1.-smoothstep(.6,2.4,behind));
          ray=spin*ray;
        }
        vec3 rgb=sum/weight;
        float vignette=dot(p-.5,p-.5);
        rgb*=1.-.48*vignette-.052*shade;
        rgb+=vec3(.019,.006,.007);
        gl_FragColor=vec4(rgb,1.);
      }`
  }));
  view.add(plane);
  let enabled=true;
  return {
    resize(){
      if(!enabled)return;
      const gl=renderer.getContext();
      renderer.getDrawingBufferSize(px);
      target.setSize(px.x,px.y);px.set(1/px.x,1/px.y);
      renderer.setRenderTarget(target);
      enabled=gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE;
      renderer.setRenderTarget(null);
    },
    draw(scene,camera){
      if(enabled)renderer.setRenderTarget(target);
      renderer.render(scene,camera);
      if(enabled){renderer.setRenderTarget(null);renderer.render(view,screen);}
    },
    dispose(){plane.geometry.dispose();plane.material.dispose();target.dispose();}
  };
}

function createGraphics(canvas,cells){
  const gl=canvas.getContext("webgl2",{alpha:true,antialias:true,powerPreference:"high-performance"});
  if(!gl)return null;
  const renderer=new THREE.WebGLRenderer({canvas,context:gl,alpha:true,antialias:true});
  const scene=new THREE.Scene();
  const uniforms={side:{value:0},pulse:{value:0}};
  const material=defines=>new THREE.ShaderMaterial({defines,uniforms,vertexShader:vertex,fragmentShader:fragment});
  const wall=new THREE.Mesh(lumenGeometry(),material({}));
  const blood=new THREE.InstancedMesh(cellGeometry(),material({CELL:1}),cells.length);
  blood.frustumCulled=false;
  blood.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(wall,blood);
  const optics=lens(renderer,uniforms.side);
  return {
    resize(w,h,ratio){renderer.setPixelRatio(ratio);renderer.setSize(w,h,false);optics.resize();},
    draw(camera,objects,side,flow){
      uniforms.side.value=+side;
      uniforms.pulse.value=clamp(flow/420,0,1);
      for(let i=0;i<objects.length;i++)blood.setMatrixAt(i,objects[i].matrix);
      blood.instanceMatrix.needsUpdate=true;
      optics.draw(scene,camera);
    },
    dispose(){
      optics.dispose();
      for(const mesh of [blood,wall]){mesh.geometry.dispose();mesh.material.dispose();}
      blood.dispose();renderer.dispose();
    }
  };
}

// The fallback uses the same advected centres, orientations and projection.
// It is marked as a simplified view and does not substitute stock footage.
function createFlat(canvas){
  const ctx=canvas.getContext("2d"),v=new THREE.Vector3(),axis=new THREE.Vector3();
  let w,h;
  return {
    resize(width,height,ratio){
      w=width;h=height;canvas.width=w*ratio;canvas.height=h*ratio;
      ctx.setTransform(ratio,0,0,ratio,0,0);
    },
    draw(camera,objects,side){
      const bg=ctx.createRadialGradient(w*.52,h*.46,w*.04,w*.52,h*.46,w*.75);
      bg.addColorStop(0,"#290f19");bg.addColorStop(.7,"#962f31");bg.addColorStop(1,"#39131d");
      ctx.fillStyle=bg;ctx.fillRect(0,0,w,h);
      const visible=[];
      for(const object of objects){
        v.copy(object.position).applyMatrix4(camera.matrixWorldInverse);
        if(v.z>=-.55)continue;
        const size=-object.scale.x*h*camera.projectionMatrix.elements[5]/v.z*.5;
        v.applyMatrix4(camera.projectionMatrix);
        if(Math.abs(v.x)>2||Math.abs(v.y)>2)continue;
        axis.set(0,0,1).applyQuaternion(object.quaternion).transformDirection(camera.matrixWorldInverse);
        visible.push({x:(v.x+1)*w/2,y:(1-v.y)*h/2,z:v.z,size,tilt:Math.abs(axis.z),
          angle:Math.atan2(-axis.y,axis.x)+Math.PI/2});
      }
      visible.sort((a,b)=>b.z-a.z);
      for(const {x,y,size,angle,tilt} of visible){
        ctx.save();ctx.translate(x,y);ctx.rotate(angle);ctx.scale(size,size*(.27+.73*tilt));
        const g=ctx.createRadialGradient(0,0,.15,0,-.054,1.06);
        g.addColorStop(0,"#7c101c");g.addColorStop(.49,"#cb2332");g.addColorStop(.76,"#fc6952");
        g.addColorStop(.91,"#bd1726");g.addColorStop(1,"#690d1d");ctx.fillStyle=g;
        ctx.beginPath();ctx.arc(0,0,1,0,tau);ctx.fill();ctx.restore();
      }
    },dispose(){}
  };
}

export function createVessel(host,samples){
  let canvas=document.createElement("canvas");
  const cells=cellLanes(),distance=advection(samples);
  const objects=cells.map(()=>new THREE.Object3D());
  const camera=new THREE.PerspectiveCamera(60,1,.1,54);
  let graphics=null,side=false,yaw=0,pitch=0,zoom=1,last=null;
  const motion=matchMedia("(prefers-reduced-motion: reduce)");
  const inside=new THREE.Vector3(-.8,.2,-10),centre=new THREE.Vector3(centerX(-10),centerY(-10),-10);
  const target=new THREE.Vector3();
  let progress=0,animation=0;
  try{graphics=createGraphics(canvas,cells);}catch{canvas=document.createElement("canvas");}
  host.dataset.renderer=graphics?"webgl":"simplified";
  canvas.setAttribute("aria-label","Illustrative red cells. Drag to look around, plus and minus to zoom.");
  canvas.setAttribute("role","img");canvas.tabIndex=0;
  host.append(canvas);
  graphics??=createFlat(canvas);
  let w=0,h=0;
  function draw(){
    if(!w||!h||!last||host.hidden)return;
    const {ms,heart}=last;
    camera.aspect=w/h;camera.zoom=zoom;
    camera.fov=clamp(62/Math.sqrt(camera.aspect),46,72);
    camera.updateProjectionMatrix();
    if(progress>0&&progress<1){
      vesselEye(progress,camera.position);
      camera.lookAt(target.lerpVectors(inside,centre,THREE.MathUtils.smoothstep(progress,0,.6)));
    }else if(progress===1){
      const gap=12.2;
      camera.position.set(centre.x+gap*Math.cos(yaw),centre.y+gap*pitch,centre.z+gap*Math.sin(yaw));
      camera.lookAt(centre);
    }else{
      camera.position.set(0,0,0);
      camera.lookAt(-.08+yaw,.02+pitch,-1);
    }
    camera.updateMatrixWorld();
    const travel=distance(ms);
    for(let i=0;i<cells.length;i++)placeCell(cells[i],travel,objects[i]);
    graphics.draw(camera,objects,progress,heart.aortic_ml_s);
  }
  function resize(){
    w=host.clientWidth;h=host.clientHeight;
    if(!w||!h)return;
    graphics.resize(w,h,Math.min(1.75,Math.max(1.15,devicePixelRatio||1),1664/Math.max(w,h)));
    draw();
  }
  function finish(){
    cancelAnimationFrame(animation);animation=0;progress=Number(side);
  }
  function changeView(cutaway){
    cancelAnimationFrame(animation);animation=0;
    const from=progress,to=Number(cutaway),duration=1350*Math.abs(to-from);
    yaw=pitch=0;zoom=1;side=cutaway;
    if(!last||motion.matches||duration<100){finish();return;}
    const start=performance.now();
    function glide(now){
      if(host.hidden||motion.matches||now>=start+duration){finish();draw();return;}
      const f=THREE.MathUtils.smootherstep(now-start,0,duration);
      progress=from+(to-from)*f;
      draw();animation=requestAnimationFrame(glide);
    }
    animation=requestAnimationFrame(glide);
  }
  function rotate(x,y){finish();yaw=clamp(yaw+x,-.61,.61);pitch=clamp(pitch+y,-.41,.41);draw();}
  function scale(factor){finish();zoom=clamp(zoom*factor,.75,1.85);draw();}
  function reset(){finish();yaw=pitch=0;zoom=1;draw();}
  const pointers=new Map();
  const spread=()=>{
    const [a,b]=pointers.values();return Math.max(1,Math.hypot(a.x-b.x,a.y-b.y));
  };
  canvas.addEventListener("pointerdown",e=>{
    if(e.button!==0)return;
    canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
  });
  canvas.addEventListener("lostpointercapture",e=>pointers.delete(e.pointerId));
  canvas.addEventListener("pointermove",e=>{
    const origin=pointers.get(e.pointerId);if(!origin)return;
    const prev=pointers.size===2?spread():0;
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(prev)scale(spread()/prev);
    else rotate((origin.x-e.clientX)/w,(e.clientY-origin.y)/h);
  });
  canvas.addEventListener("keydown",e=>{
    if(e.key==="0")reset();
    else if(e.key==="+"||e.key==="=")scale(1.12);
    else if(e.key==="-")scale(1/1.12);
    else if(e.key==="ArrowRight")rotate(.09,0);
    else if(e.key==="ArrowLeft")rotate(-.09,0);
    else if(e.key==="ArrowUp")rotate(0,.09);
    else if(e.key==="ArrowDown")rotate(0,-.09);
    else return;
    e.preventDefault();e.stopPropagation();
  });
  canvas.addEventListener("wheel",e=>{e.preventDefault();scale(Math.exp(-e.deltaY*.001));},{passive:false});
  const observer=new ResizeObserver(resize);observer.observe(host);resize();
  return {reset,save:()=>({yaw,pitch,zoom}),restore(pose){
    finish();({yaw,pitch,zoom}=pose);draw();
  },update(pose,cutaway){
    if(side!==cutaway)changeView(cutaway);
    last=pose;
    if(!animation)draw();
  },dispose(){finish();observer.disconnect();graphics.dispose();canvas.remove();}};
}
