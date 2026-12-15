// The atlas stores the Cycles response to nine different materials under
// one light rig. Look up by the current view-space normal, never by a screen
// coordinate. The moving geometry and both signal clocks stay independent.
import * as THREE from "./three.module.js";
import {surfaceBytes} from "./organ-assets.js";

export const studioFile="studio-light.bin";
export const studioHash="7bd90f5aad69876b013aa97335922f342aba567edb59430874b1143a6cf4d6bb";
const chambers=["left cardiac atrium","heart left ventricle","right cardiac atrium","heart right ventricle"];
export function decodeStudio(buffer){
  const bytes=new Uint8Array(buffer),v=new DataView(buffer);
  if(bytes.length<8||v.getUint32(0)!==0x45434c32||v.getUint16(4,true)!==108||v.getUint16(6,true)!==9)
    throw Error("Unexpected studio lighting format.");
  const size=108,count=size*size*9,rgba=new Uint8Array(count*4);
  let pos=8;
  for(let i=0;i<rgba.length;i+=4){
    rgba[i]=bytes[pos++];rgba[i+1]=bytes[pos++];rgba[i+2]=bytes[pos++];rgba[i+3]=255;
  }
  function count32(){
    if(pos+4>bytes.length)throw Error("Missing studio field.");
    const n=v.getUint32(pos,true);pos+=4;return n;
  }
  function field(){
    const n=count32();
    if(!n||pos+n>bytes.length)throw Error("Incomplete lighting field.");
    const data=bytes.subarray(pos,pos+n);pos+=n;return data;
  }
  const proximity=new Map(chambers.map(name=>[name,field()]));
  const cortex=Array.from({length:4},field);
  const nv=count32(),nt=count32();
  if(!nv||nv>65535||!nt||pos+6*(nv+nt)!==bytes.length)throw Error("Incomplete arch surface.");
  const vertices=Float32Array.from(new Int16Array(buffer.slice(pos,pos+nv*6)),v=>v*.025);
  const faces=new Uint16Array(buffer.slice(pos+nv*6));
  if(faces.some(i=>i>=nv))throw Error("Invalid arch index.");
  return {size,rgba,proximity,cortex,vertices,faces};
}

export async function readStudio(){
  const buffer=await surfaceBytes("./studio-light.bin");
  const sum=await globalThis.crypto.subtle.digest("SHA-256",buffer);
  if(Array.from(new Uint8Array(sum),b=>b.toString(16).padStart(2,"0")).join("")!==studioHash)
    throw Error("Unexpected studio light table.");
  return decodeStudio(buffer);
}

export function archSurface({vertices,faces}){
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.BufferAttribute(vertices,3));
  g.setIndex(new THREE.BufferAttribute(faces,1));
  g.computeVertexNormals();
  return g;
}

// A small repeatable volume gives the tissue a continuous texture across
// seams. Coordinates come from the reference position, before deformation.
function noiseVolume(){
  const n=48,bytes=new Uint8Array(n*n*n);
  let x=0x428a2f98;
  for(let i=0;i<bytes.length;i++){
    x^=x<<13;x^=x>>>17;x^=x<<5;bytes[i]=x>>>24;
  }
  const t=new THREE.Data3DTexture(bytes,n,n,n);
  t.format=THREE.RedFormat;t.wrapS=t.wrapT=t.wrapR=THREE.RepeatWrapping;
  t.magFilter=t.minFilter=THREE.LinearFilter;t.needsUpdate=true;return t;
}

const lighting=`
  uniform sampler2D ecgStudio;
  uniform highp sampler3D ecgGrain;
  uniform float ecgSide;
  uniform float ecgTorso;
  vec3 responseAt(vec3 n,float id){
    vec2 uv=.5+.478*n.xy;
    return texture2D(ecgStudio,vec2(uv.x,(uv.y+id)/9.)).rgb;
  }
  float grainAt(vec3 p){return texture(ecgGrain,p/48.).r-.5;}
  vec3 fineRelief(vec3 n,vec3 point,float grain,float gain){
    vec3 qx=dFdx(point),qy=dFdy(point);
    vec3 gx=cross(qy,n),gy=cross(n,qx);
    float area=dot(qx,gx);
    vec3 bump=(gx*dFdx(grain)+gy*dFdy(grain))*sign(area);
    return normalize(n-gain*bump/max(.00001,abs(area)));
  }
`;

const surface=`
 {
  vec3 ref=ecgRest;
  #ifdef ECG_NECK
    // The upper atlas continues above the chest framing. Omit the two
    // isolated neck stubs that enter at the very top in a front projection.
    if(ecgTorso>.5&&ref.y>-160.)discard;
  #endif
  float lod=length(fwidth(ref));
  float macro=grainAt(ref*.145);
  float detail=grainAt(ref*.74+1.15*macro)*(1.-smoothstep(1.,4.,lod));
  float fine=grainAt(ref*2.3)*(1.-smoothstep(.38,1.6,lod));
  float fibers=sin(ref.y*3.7+ref.x*1.36+ref.z*.55+macro*9.+.8*detail)*
    (1.-smoothstep(.25,1.15,lod));
  vec3 ns=fineRelief(normal,-vViewPosition,macro+.35*detail+.09*fine+.029*fibers,.125);
  vec3 lit=responseAt(ns,ecgLayer);
  float base=macro*.24+detail*.15+fine*.164;
  #ifdef ECG_MYOCARDIUM
    float access=mix(heartVisibility.x,heartVisibility.y,chamberExposure);
    float exposure=.385+.695*smoothstep(.01,.94,access);
    float bed=smoothstep(.135,.84,ecgBed+.26*detail+.133*macro+.12*fine);
    float strands=1.-smoothstep(.02,.086,abs(detail+.52*macro+.22*fine));
    strands*=1.-smoothstep(.48,1.45,lod);
    bed=clamp(bed+.22*strands*bed,0.,1.);
    vec3 connective=responseAt(ns,8.)*vec3(1.,.945,.91);
    lit=mix(lit*vec3(.902,.955,.975),connective,bed*.62);
    lit*=exposure*(.972+.86*base+.015*fibers);
    lit+=vec3(-.018,.003,.009)*smoothstep(.38,.8,lit.r)*(1.-lit.g);
    lit-=strands*vec3(.009,.018,.014);
    lit+=vec3(.035,.001,.004)*(1.-exposure);
  #elif defined(ECG_HEART)
    lit*=.415+.588*sqrt(mix(heartVisibility.x,heartVisibility.y,chamberExposure));
    lit*=1.+.42*base;
  #elif defined(ECG_BRANCH)
    float depth=clamp(max(vColor.r,max(vColor.b,vColor.g)),0.,.8);
    lit*=(.48+.69*sqrt(depth))*(1.+.415*base);
    float shadow=smoothstep(9.,34.,-ref.x*ecgSide);
    lit=mix(lit,lit*.19+vec3(.072,.12,.167),shadow);
  #elif defined(ECG_CORTEX)
    float sky=clamp(mix(ecgBed,vColor.r,.19),0.,1.);
    lit*=(.31+.745*pow(sky,.64))*(1.+.75*base);
    lit+=vec3(.048,.014,.008)*(1.-sky);
  #else
    lit*=1.+.4*base;
  #endif
  vec3 linearLit=pow(max(lit,vec3(.001)),vec3(2.2));
  outgoingLight=mix(outgoingLight,linearLit,.929)+.16*totalEmissiveRadiance;
  #if defined(ECG_VESSEL) || defined(ECG_NECK)
    outgoingLight*=vec3(.84,.945,.975);
  #endif
 }
`;

function shade(m,layer,mode,uniforms,bed){
  const mat=m.material,compile=mat.onBeforeCompile,key=mat.customProgramCacheKey();
  const muscle=mode==="MYOCARDIUM",field=Boolean(bed);
  if(field)m.geometry.setAttribute("ecgContact",new THREE.BufferAttribute(bed,1,true));
  mat.onBeforeCompile=(shader,renderer)=>{
    compile.call(mat,shader,renderer);
    Object.assign(shader.uniforms,uniforms,{ecgLayer:{value:layer}});
    const rest=`varying vec3 ecgRest;
      ${field?"varying float ecgBed;":""}
    `;
    shader.vertexShader=rest+(field?"attribute float ecgContact;\n":"")+shader.vertexShader
      .replace("#include <begin_vertex>",`#include <begin_vertex>
      ecgRest=position*${muscle||mode==="HEART"?"80.297874":"1."};
      ${field?"ecgBed=ecgContact;":""}`);
    shader.fragmentShader=rest+lighting+"uniform float ecgLayer;\n#define ECG_"+mode+"\n"+
      shader.fragmentShader.replace("#include <opaque_fragment>",surface+"\n#include <opaque_fragment>");
  };
  mat.customProgramCacheKey=()=>key+"-atlas-"+mode;
  mat.needsUpdate=true;
}

const lobe=`
  float lod=length(fwidth(source));
  float broad=grainAt(source*.09);
  float small=grainAt(source*.44+.6*broad);
  float granule=grainAt(source*1.7)*(1.-smoothstep(.38,1.7,lod));
  float close=grainAt(source*3.1)*(1.-smoothstep(.15,.86,lod));
  float stroma=1.-smoothstep(.012,.071+.06*min(lod,1.),abs(small+.45*broad));
  vec3 ln=fineRelief(n,ecgView,.63*small+.26*granule+.16*close,.182);
  vec3 light=responseAt(ln,5.);
  light*=(.435+.64*clamp(openness,0.,1.))*(1.+.25*broad+.208*small+.21*granule+.114*close);
  light-=vec3(.043,.038,.029)*stroma*(1.-smoothstep(.65,2.4,lod));
  light=mix(light,light*vec3(.9,.82,.89),open);
  color=mix(color,light,.84);
  if(isolate>.5){
    float fringe=smoothstep(55.,118.,abs(source.x))+.64*smoothstep(65.,110.,abs(source.y));
    float window=clamp(.165+.32*rim+.36*fringe+.05*small+.11*openness,.14,.82);
    alpha=mix(.994,window,open);
  }
  gl_FragColor=vec4(color,alpha);
`;

export function lightAnatomy(atlas,lungs,tree,data,sideFocus,torso){
  const {rgba,size,proximity,cortex}=data;
  const folds=atlas.meshes.filter(m=>m.material.vertexColors&&m.userData.cuttable&&m!==atlas.cranial);
  if(folds.length!==cortex.length||folds.some((m,i)=>m.geometry.attributes.position.count!==cortex[i].length))return null;
  for(const [name,bed] of proximity){
    const m=atlas.heartMeshes.find(m=>m.name===name);
    if(m?.geometry.attributes.position.count!==bed.length)return null;
  }
  const tex=new THREE.DataTexture(rgba,size,size*9,THREE.RGBAFormat);
  tex.minFilter=tex.magFilter=THREE.LinearFilter;tex.needsUpdate=true;
  const grain=noiseVolume();
  const uniforms={ecgStudio:{value:tex},ecgGrain:{value:grain},ecgSide:sideFocus,ecgTorso:torso};
  for(const m of atlas.heartMeshes){
    const name=m.name,bed=proximity.get(name);
    const layer=bed?(name.includes("atrium")?1:0):
      /pulmonary vein|artery|branch/.test(name)&&!name.includes("pulmonary artery")?2:
      /vein|venous|cava|coronary sinus|pulmonary trunk|pulmonary artery/.test(name)?3:
      name.includes("valve")?6:4;
    shade(m,layer,bed?"MYOCARDIUM":"HEART",uniforms,bed);
  }
  folds.forEach((m,i)=>shade(m,7,"CORTEX",uniforms,cortex[i]));
  const conduit=[atlas.cranial,atlas.aorta,atlas.arteries,...atlas.bodyContext.filter(
    m=>!m.userData.context&&m.parent===atlas.cranial.parent)];
  for(const m of new Set(conduit))shade(m,2,m===atlas.arteries?"NECK":"VESSEL",uniforms);
  for(const m of tree)shade(m,{airways:6,arteries:3,veins:2}[m.userData.pulmonary],"BRANCH",uniforms);
  for(const m of lungs.slice(0,5)){
    const mat=m.material;
    Object.assign(mat.uniforms,uniforms);
    const viewPoint="varying vec3 ecgView;\n";
    mat.vertexShader=viewPoint+mat.vertexShader.replace("gl_Position=","ecgView=(modelViewMatrix*vec4(p,1.)).xyz;gl_Position=");
    mat.fragmentShader=viewPoint+lighting+mat.fragmentShader.replace("gl_FragColor=vec4(color,alpha);",lobe);
    mat.needsUpdate=true;
  }
  return ()=>{tex.dispose();grain.dispose();};
}
