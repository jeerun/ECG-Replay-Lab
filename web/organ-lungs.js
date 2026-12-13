import {surfaceBytes} from "./organ-assets.js";
import * as THREE from "./three.module.js";
import {OrbitControls} from "./OrbitControls.js";

// Five lobes, left/right bronchi, trachea with carina, then cartilage.
// All surfaces share a millimetre frame. Keep their original glTF normals.
export function lungGeometry(buffer) {
  const bytes=new DataView(buffer);
  if(bytes.getUint32(0)!==0x454c4d31) throw Error("Unsupported HRA lung surfaces");
  const result=[];
  let start=4;
  for(let i=0;i<9;i++){
    const n=bytes.getUint32(start,true),faces=bytes.getUint32(start+4,true);
    start+=8;
    const values=new Int16Array(buffer,start,6*n),v=new Float32Array(3*n),norm=new Float32Array(3*n);
    for(let j=0;j<n;j++) for(let a=0;a<3;a++){
      v[3*j+a]=values[6*j+a]*.01;
      norm[3*j+a]=values[6*j+a+3]/32767;
    }
    const g=new THREE.BufferGeometry();
    g.setAttribute("position",new THREE.BufferAttribute(v,3));
    g.setAttribute("normal",new THREE.BufferAttribute(norm,3));
    start+=12*n;
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(buffer,start,faces),1));
    result.push(g);
    start+=faces*2;
  }
  if(start!==buffer.byteLength)throw Error("Incomplete lung atlas");
  const exposure=shadeLobes(result.slice(0,5));
  exposure.forEach((a,i)=>result[i].setAttribute("sky",new THREE.BufferAttribute(a,1)));
  return result;
}

// Approximate short-range ambient occlusion from the five registered lobes.
// Each face contributes its projected area. Smooth once across mesh neighbours
// to avoid speckle in the fissures. This changes only light, never the surface.
export function shadeLobes(lobes){
  const radius=22,grid=new Map();
  const cell=(x,y,z)=>Math.floor(x/radius)+Math.floor(y/radius)*256+Math.floor(z/radius)*65536;
  const neighbors=[];
  for(let i=-1;i<=1;i++)for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++)neighbors.push(i+j*256+k*65536);
  for(const g of lobes){
    const v=g.attributes.position.array,ids=g.index.array;
    for(let j=0;j<ids.length;j+=3){
      const a=ids[j]*3,b=ids[j+1]*3,c=ids[j+2]*3;
      const x=(v[a]+v[b]+v[c])/3,y=(v[a+1]+v[b+1]+v[c+1])/3,z=(v[a+2]+v[b+2]+v[c+2])/3;
      const u=v[b]-v[a],s=v[b+1]-v[a+1],t=v[b+2]-v[a+2];
      const p=v[c]-v[a],q=v[c+1]-v[a+1],r=v[c+2]-v[a+2];
      const nx=(s*r-t*q)*.5,ny=(t*p-u*r)*.5,nz=(u*q-s*p)*.5;
      const key=cell(x,y,z);
      if(!grid.has(key))grid.set(key,[]);
      grid.get(key).push(x,y,z,nx,ny,nz,Math.sqrt(nx*nx+ny*ny+nz*nz));
    }
  }
  return lobes.map(g=>{
    const pos=g.attributes.position,n=g.attributes.normal.array,v=pos.array;
    const raw=new Float32Array(pos.count);
    for(let j=0;j<raw.length;j++){
      const i=3*j,x=v[i],y=v[i+1],z=v[i+2],key=cell(x,y,z);
      let sum=0;
      for(const offset of neighbors){
        const f=grid.get(key+offset);
        if(!f)continue;
        for(let k=0;k<f.length;k+=7){
          const dx=f[k]-x,dy=f[k+1]-y,dz=f[k+2]-z;
          const d2=dx*dx+dy*dy+dz*dz;
          if(d2>radius*radius||d2<.001)continue;
          const incidence=dx*n[i]+dy*n[i+1]+dz*n[i+2];
          const projected=-(dx*f[k+3]+dy*f[k+4]+dz*f[k+5]);
          if(incidence<=0||projected<=0)continue;
          const weight=1-d2/(radius*radius);
          sum+=weight*weight*incidence*projected/(d2*(Math.PI*d2+f[k+6]));
        }
      }
      raw[j]=Math.exp(-1.75*sum);
    }
    const ids=g.index.array,smoothed=raw.slice(),samples=new Uint16Array(raw.length);
    for(let j=0;j<ids.length;j+=3){
      for(let k=0;k<3;k++){
        smoothed[ids[j+k]]+=raw[ids[j+(k+1)%3]]+raw[ids[j+(k+2)%3]];
        samples[ids[j+k]]+=2;
      }
    }
    return smoothed.map((x,i)=>.42*raw[i]+.58*x/(1+samples[i]));
  });
}

// Display-space lighting for both the standalone panel and the body atlas.
// Stable object-space texture is illustrative, like the movement of the surface.
export const pleura=`
  varying float openness;
  float lobuleHash(vec3 x){
    x=fract(x*vec3(.1031,.1030,.0973));
    x+=dot(x,x.yzx+33.33);
    return fract((x.x+x.y)*x.z);
  }
  float lobuleNoise(vec3 x){
    vec3 base=floor(x);
    vec3 p=fract(x);p=p*p*(3.-2.*p);
    vec2 offset=vec2(0.,1.);
    return mix(
      mix(mix(lobuleHash(base),lobuleHash(base+offset.yxx),p.x),
          mix(lobuleHash(base+offset.xyx),lobuleHash(base+offset.yyx),p.x),p.y),
      mix(mix(lobuleHash(base+offset.xxy),lobuleHash(base+offset.yxy),p.x),
          mix(lobuleHash(base+offset.xyy),lobuleHash(base+offset.yyy),p.x),p.y),p.z)-.5;
  }
  vec3 lobeLight(vec3 p,vec3 n,float inside,float variation){
    float key=dot(n,normalize(vec3(-.49,.7,.63)));
    float fill=max(0.,dot(n,normalize(vec3(.75,-.24,.74))));
    float up=.5+.5*n.y;
    float edge=pow(1.-clamp(n.z,0.,1.),3.);
    float light=.032+.64*clamp((key+.20)/1.20,0.,1.)+.17*fill+.15*up;
    float broad=lobuleNoise(.082*p);
    float fine=lobuleNoise(.54*p)*(1.-smoothstep(1.1,3.,length(fwidth(p))));
    float speck=lobuleNoise(1.54*p)*(1.-smoothstep(.42,1.3,length(fwidth(p))));
    float textureTone=.075*broad+.078*fine+.082*speck;
    vec3 base=mix(vec3(.38,.155,.175),vec3(.96,.709,.637),light+variation+textureTone);
    vec3 deeper=mix(vec3(.24,.13,.17),vec3(.84,.55,.505),light+variation+textureTone);
    vec3 color=mix(base,deeper,inside);
    float spec=pow(clamp(dot(n,normalize(vec3(-.33,.39,1.))),0.,1.),29.);
    float wash=pow(clamp(dot(n,normalize(vec3(.56,.09,.88))),0.,1.),18.);
    float gloss=(.74+fine*.58+speck*.66)*(.165*spec+.064*wash);
    color+=vec3(.85,.8,.78)*gloss+vec3(.15,.157,.16)*edge;
    color*=mix(vec3(.58,.43,.48),vec3(1.),openness);
    return color;
  }
`;

function material(index) {
  const tissue=index<5,airway=index<7 && !tissue;
  return new THREE.ShaderMaterial({
    uniforms:{inside:{value:true},difference:{value:0},inflation:{value:0},color:{value:index%3*.055},travel:{value:0},strength:{value:0}},
    defines:{TISSUE:Number(tissue),BRONCHUS:Number(airway),CARTILAGE:Number(index===8)},
    vertexShader:`
      uniform bool inside;
      uniform float inflation;
      #if TISSUE
        attribute float sky;
        varying float openness;
      #endif
      varying vec3 n;
      varying vec3 p;
      void main(){
        p=position;
        vec3 pt=position;
        // Smooth displacement below the carina. Both main bronchi stay attached.
        float t=clamp((pt.y+68.)*.01,0.,1.);
        float weight=1.-t*t*(3.-2.*t);
        float slope=-.06*inflation*t*(1.-t);
        vec3 nn=normal;
        nn.xz/=1.+inflation*weight*.046;
        nn.y=(nn.y-dot(nn.xz,pt.xz)*.046*slope)/(1.-12.*slope);
        #if TISSUE
          openness=sky;
        #endif
        pt.xz*=1.+inflation*weight*.046;
        pt.y-=inflation*weight*12.;
        vec4 v=modelViewMatrix*vec4(pt,1.);
        gl_Position=projectionMatrix*v;
        #if TISSUE
          if(inside)gl_Position.z=.5*(gl_Position.z+gl_Position.w);
        #else
          if(inside)gl_Position.z=.5*(gl_Position.z-gl_Position.w);
        #endif
        n=normalMatrix*normalize(nn);
      }`,
    fragmentShader:`
      varying vec3 n;
      varying vec3 p;
      uniform bool inside;
      uniform float color;
      uniform float difference;
      uniform float travel;
      uniform float strength;
      #if TISSUE
        ${pleura}
      #endif
      void main(){
        vec3 N=normalize(n);
        float a=max(0.,dot(N,normalize(vec3(-.44,.82,.51))));
        float b=max(0.,dot(N,normalize(vec3(.6,-.1,.55))));
        float rim=pow(1.-clamp(N.z,0.,1.),2.4);
        float sheen=pow(max(0.,dot(N,normalize(vec3(-.32,.5,1.)))),21.);
        #if TISSUE
          vec3 c=lobeLight(p,N,inside?1.:0.,color*.24);
          // Optional comparison tint. Geometry is driven solely by the recorded volumes.
          vec3 warm=mix(vec3(.15,.055,.04),vec3(1.,.64,.32),.13+.62*a+.26*b);
          warm+=vec3(.42,.30,.19)*rim+vec3(.18,.13,.12)*sheen;
          gl_FragColor=vec4(mix(c,warm,difference),1.);
        #else
          vec3 light=vec3(.96,.89,.75);
          vec3 dark=vec3(.38,.29,.27);
          #if BRONCHUS
            if(inside){dark=vec3(.46,.28,.245);light=vec3(1.,.94,.79);}
          #elif CARTILAGE
            dark=vec3(.53,.43,.4);light=vec3(1.,.98,.87);
          #endif
          vec3 c=mix(dark,light,.15+.61*a+.27*b)+.16*sheen+.16*rim;
          #if BRONCHUS
            // Direction markers along the branch tree, not a measured velocity map.
            float dist=length(p-vec3(-3.,27.,-2.));
            float band=pow(max(0.,cos(.28*dist-travel)),9.);
            c+=vec3(.14,.15,.135)*strength*band;
          #endif
          gl_FragColor=vec4(c,1.);
        #endif
      }`
  });
}

export async function mountLungs(host,onView) {
  let mirroring=false,difference=0;
  let canvas=document.createElement("canvas"),webgl;
  let row,preset,inside=true,closed=false,raf=0,orbit,scene,camera,drawLungs;
  const meshes=[];
  function schedule(){ if(!closed && !raf)raf=requestAnimationFrame(draw); }
  function draw(){
    raf=0;
    const w=host.clientWidth,h=host.clientHeight;
    if(!w || !h || !row || closed)return;
    if(!webgl){
      drawLungs?.(canvas,{leftMl:row.left_ml,rightMl:row.right_ml,leftMlS:row.left_ml_s,rightMlS:row.right_ml_s,
        obstructed:preset==="obstructed",flowOverlay:true,airwayCutaway:inside});
      return;
    }
    for(const [i,mesh] of meshes.entries()){
      const u=mesh.material.uniforms;
      u.inside.value=inside;
      if(i<7){
        const side=(i<2 || i===5)?"left":"right";
        const volume=row[side+"_ml"];
        u.inflation.value=(volume-160)/350;
        u.difference.value=side==="left"?difference:0;
        u.travel.value=volume*.075;
        u.strength.value=Math.min(1,Math.abs(row[side+"_ml_s"])/200);
      }
    }
    webgl.render(scene,camera);
  }
  function fit(){
    const w=host.clientWidth,h=host.clientHeight;
    if(!w || !h)return;
    if(webgl && camera){
      const field=Math.max(300,289*h/w);
      camera.left=-field*w/h/2;camera.right=-camera.left;
      camera.top=field/2;camera.bottom=-camera.top;
      camera.updateProjectionMatrix();
      webgl.setPixelRatio(Math.min(2,window.devicePixelRatio||1));
      webgl.setSize(w,h,false);
    }
    schedule();
  }
  function reset(){
    if(!orbit)return;
    camera.position.set(32,4,600);camera.up.set(0,1,0);camera.zoom=1;
    camera.updateProjectionMatrix();orbit.target.set(0,-2,0);
    orbit.update();schedule();
  }
  async function fallback(){
    if(closed || host.dataset.renderer==="projection")return;
    host.dataset.renderer="projection";
    orbit?.dispose();orbit=null;
    webgl?.dispose();webgl=null;
    canvas=document.createElement("canvas");host.replaceChildren(canvas);
    ({drawLungs}=await import("./lung-scene.js"));schedule();
  }
  try{
    const context=canvas.getContext("webgl2",{alpha:true,antialias:true});
    if(!context)throw Error("No WebGL");
    const parts=lungGeometry(await surfaceBytes("./lung-surfaces.bin"));
    webgl=new THREE.WebGLRenderer({canvas,context,antialias:true,alpha:true});
    scene=new THREE.Scene();
    camera=new THREE.OrthographicCamera(-150,150,150,-150,1,1200);
    for(const [i,g] of parts.entries()){
      const item=new THREE.Mesh(g,material(i));
      scene.add(item);meshes.push(item);
    }
    orbit=new OrbitControls(camera,canvas);
    orbit.enablePan=false;orbit.minZoom=.7;orbit.maxZoom=3;orbit.rotateSpeed=.64;
    orbit.addEventListener("change",()=>{
      schedule();
      if(onView && !mirroring)onView(camera.position,camera.zoom);
    });
    reset();
    canvas.addEventListener("webglcontextlost",e=>{e.preventDefault();void fallback();});
    host.replaceChildren(canvas);
    host.dataset.renderer="webgl";
  }catch{await fallback();}
  const observer=new ResizeObserver(fit);
  observer.observe(host);fit();
  return {
    reset,
    showAirways(active){inside=active;schedule();},
    setView(position,zoom){
      if(!orbit)return;
      mirroring=true;
      camera.position.copy(position);camera.zoom=zoom;camera.updateProjectionMatrix();
      orbit.update();schedule();mirroring=false;
    },
    seek(sample,model,tint=0){
      row=sample;preset=model;difference=tint;
      host.dataset.timeMs=String(row.time_ms);schedule();
    },
    dispose(){closed=true;observer.disconnect();cancelAnimationFrame(raf);orbit?.dispose();
      for(const m of meshes){m.geometry.dispose();m.material.dispose();}webgl?.dispose();canvas.remove();}
  };
}

// Context for the coupled cardiac/cerebral study only. No breath from the separate
// ventilation experiment is played here. Approximate fit inside the rib reference.
export async function lungContext(){
  const parts=lungGeometry(await surfaceBytes("./lung-surfaces.bin"));
  return parts.map((g,i)=>{
    const tissue=i<5;
    const mat=new THREE.ShaderMaterial({
      transparent:true,depthWrite:false,
      defines:{TISSUE:Number(tissue)},
      vertexShader:`varying vec3 n;
        void main(){n=normalMatrix*normal; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:`varying vec3 n;
        void main(){
          vec3 normal=normalize(n);
          float key=max(0.,dot(normal,normalize(vec3(-.55,.73,.64))));
          float rim=pow(1.-clamp(normal.z,0.,1.),2.3);
          #if TISSUE
          vec3 c=mix(vec3(.025,.16,.23),vec3(.22,.78,.8),key);
          gl_FragColor=vec4(c+rim*vec3(.15,.32,.33),.17+.20*key+.21*rim);
          #else
          gl_FragColor=vec4(mix(vec3(.085,.28,.35),vec3(.71,.94,.88),key),.53);
          #endif
        }`
    });
    const m=new THREE.Mesh(g,mat);
    m.scale.setScalar(.86);m.position.set(0,-280,10);
    m.renderOrder=tissue?4:3;
    return m;
  });
}
