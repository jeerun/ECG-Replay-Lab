import * as THREE from "./three.module.js";
import {bodyFrame} from "./organ-body-data.js";
import {poseAt,organNames} from "./motion-data.js";

const smooth=THREE.MathUtils.smoothstep;
export function displayPose(data,batch,sequence,unsafe=false){
  const frame=bodyFrame(data,{ms:sequence*20,arm:"high",preset:"obstructed",mode:"time",flow:true});
  const motion=poseAt(batch,sequence,unsafe),{H,B,L,R}=motion;
  // Integrate the replayed aortic samples within this 42-frame beat.
  // Looking back from the selected frame makes a seek and a pause identical
  // to sequential playback. The shader visualizes bulk flow, not particle speed.
  let ejected=0;
  for(let i=sequence-sequence%42+1;i<=sequence;i++)
    ejected+=(batch.poses[i-1].H.rate+batch.poses[i].H.rate)/10000;
  return {...frame,motion,ejected,correct:batch.poses[sequence],
    heart:{...frame.heart,lv_ml:H.value/100,aortic_ml_s:H.rate/100},
    brain:{...frame.brain,bed_mmhg:B.value/100,inflow_ml_s:B.rate/100},
    lung:{...frame.lung,left_ml:L.value/100,right_ml:R.value/100,left_ml_s:L.rate/100,right_ml_s:R.rate/100}};
}

export function thoracicPose(t){
  const expansion=t.a/10000-.4,base=t.b/10000-.4,flow=t.c/5000-1;
  return {expansion,base,flow};
}

// Preserve the fitted atlas. Three independent displacements share the same
// basis on the GPU, CPU and pointer ray. The lung root moves little. The
// diaphragm follows the smoothed volume, the anterior surface the flow.
export function fitMotion(lungs,gpu){
  for(const [i,m] of lungs.entries()){
    if(i>=7&&i<9)continue;
    const g=m.geometry;
    if(i<7){
      const p=g.attributes.position;
      const fields=Array.from({length:3},()=>new Float32Array(p.count*3));
      const [expansion,base,flow]=fields;
      for(let j=0,n=0;j<p.count;j++,n+=3){
        const x=p.getX(j),y=p.getY(j),z=p.getZ(j);
        const w=1-smooth(y,-92,26),lower=smooth(-y,0,112);
        const outer=smooth(Math.abs(x),13,103),front=smooth(z,-58,67);
        const upper=smooth(y,-48,81)*outer;
        expansion[n]=x*(.056*w+.024*upper);
        expansion[n+1]=upper*(1.6+1.3*front);
        expansion[n+2]=z*.056*w+2.2*upper*front;
        base[n+1]=-15*w*(.93+.09*outer);
        base[n+2]=1.1*lower*front;
        flow[n]=.56*outer*front*Math.sign(x);
        flow[n+1]=-.46*lower;
        flow[n+2]=.91*outer*front;
      }
      g.morphTargetsRelative=true;
      g.morphAttributes.position=fields.map(field=>new THREE.BufferAttribute(field,3));
      for(const [j,attr] of g.morphAttributes.position.entries())g.setAttribute("displace"+j,attr);
      g.computeBoundingSphere();
    }
    m.updateMorphTargets();
    if(gpu){
      const mat=m.material;
      mat.uniforms.drive={value:new THREE.Vector3()};
      mat.vertexShader=`attribute vec3 displace0,displace1,displace2;
        uniform vec3 drive;
        `+mat.vertexShader.replace("p.xz*=1.+.056*air*base;","p+=displace0*drive.x+displace1*drive.y+displace2*drive.z;")
          .replace("p.y-=air*base*15.;","");
      mat.needsUpdate=true;
    }
  }
}

export function moveLobes(lungs,frame,gpu,ghostVisible){
  const inspectWrong=!frame.motion.R.accepted;
  for(const [i,m] of lungs.entries()){
    if(i===7||i===8)continue;
    const ghost=i>=9,part=ghost?i-9:i;
    if(ghost)m.visible=inspectWrong&&part>=2&&ghostVisible;
    if(!m.visible)continue;
    const side=part<2||part===5?"L":"R";
    const t=(ghost?frame.correct:frame.motion)[side];
    const {expansion,base,flow}=thoracicPose(t);
    const a=m.morphTargetInfluences;
    a[0]=expansion;a[1]=base;a[2]=flow;
    if(gpu){
      const u=m.material.uniforms;
      u.drive.value.set(expansion,base,flow);
      u.air.value=expansion;
    }
  }
}

export function driveHeart(atlas,frame){
  if(!atlas||!frame.motion)return;
  const {H,B}=frame.motion;
  for(const mesh of atlas.heartMeshes){
    const a=mesh.morphTargetInfluences;
    a[0]=H.a*.000085;
    a[1]=H.b*.000082;
    if(a.length>=3)a[2]=H.c*.000093;
  }
  // Modulate the tissue itself. The delays are illustrative, not measured
  // transit times. Pausing a receipt also freezes its vascular illumination.
  atlas.aorta.material.emissiveIntensity=.026+.121*H.rate/40020;
  atlas.arteries.material.emissiveIntensity=.035+.21*B.b/10000;
  atlas.cranial.material.emissiveIntensity=.041+.23*B.c/10000;
}

export function branchLight(mesh){
  const kind=mesh.userData.pulmonary,mat=mesh.material;
  const wave={value:new THREE.Vector3()};
  mat.onBeforeCompile=shader=>{
    shader.uniforms.mvLight=wave;
    shader.vertexShader="varying vec3 branch;\n"+shader.vertexShader
      .replace("#include <begin_vertex>","#include <begin_vertex>\nbranch=position;");
    shader.fragmentShader="varying vec3 branch;\nuniform vec3 mvLight;\n"+shader.fragmentShader
      .replace("#include <emissivemap_fragment>",`
        #include <emissivemap_fragment>
        float distanceFromRoot=length((branch-vec3(0.,-248.,0.))*vec3(.85,1.,.86));
        float weight=smoothstep(-17.,17.,branch.x);
        float amount=mix(mvLight.y,mvLight.x,weight);
        float crest=exp(-.0028*pow(abs(distanceFromRoot-mvLight.z),2.));
        totalEmissiveRadiance+=${kind==="airways"?"vec3(.105,.074,.053)":kind==="arteries"?"vec3(.055,.113,.19)":"vec3(.18,.041,.024)"}*amount*(.14+.86*crest);
      `);
  };
  mat.customProgramCacheKey=()=>"mv-branch-"+kind;
  mat.needsUpdate=true;
  return f=>{
    const {H,L,R}=f.motion;
    if(kind==="airways"){
      const lc=L.c/5000-1,rc=R.c/5000-1;
      wave.value.set(Math.sqrt(Math.abs(lc)),Math.sqrt(Math.abs(rc)),(L.a+R.a)*.0082);
    }else{
      const t=(f.heart.time_ms+(kind==="veins"?480:620))%840;
      const progress=t/840,strength=(H.rate/40100+.29)*Math.sin(Math.PI*progress);
      wave.value.set(strength,strength,progress*234);
    }
  };
}

// Resolve triangles only for a tap, never on every orbit or pointer move.
// All references are to visible meshes after the most recent render.
export function organPicker(host,select){
  const ray=new THREE.Raycaster(),point=new THREE.Vector2(),anchor=new THREE.Vector3();
  let scene,down,projected=null,kind="both",targets=[],lobes=[],enabled=false,pins=false;
  const tags=[],origins={H:[48,-328,72],B:[-38,2,46],L:[83,-253,33],R:[-82,-287,45]};
  function tag(id){
    const el=document.createElement("button");
    el.type="button";el.className="mv-pin";el.dataset.organ=id;el.hidden=true;
    const label=document.createElement("span"),line=document.createElement("i");
    label.textContent=organNames[id];el.append(label,line);
    el.setAttribute("aria-label","Inspect QNX worker for "+organNames[id].toLowerCase());
    el.addEventListener("click",()=>select(id));
    host.parentElement.append(el);
    tags.push({id,el,line,point:new THREE.Vector3(...origins[id])});
  }
  if(select)for(const id of Object.keys(origins))tag(id);
  function place(){
    if(!projected||!tags.length)return;
    const [camera,w,h]=projected;
    for(const {id,el,line,point:p} of tags){
      el.hidden=true;
      if(!enabled||!pins||w<345||h<300||camera.zoom>1.4||kind==="film")continue;
      if(kind!=="both"&&!(kind==="chest"&&id!=="B")&&!(kind==="lungs"&&"LR".includes(id)))continue;
      anchor.copy(p).project(camera);
      const x=w*(1+anchor.x)*.5,y=h*(1-anchor.y)*.5,left=x<w*.5;
      const offset=w<435?10:16,sw=w<435?68:81;
      const sx=left?offset:w-offset-sw,sy=y+(id==="H"?36:id==="B"?0:-30);
      const dx=x-(left?sx+sw:sx),dy=y-sy;
      if(y<18||y>h-15||sy<43||sy>h-44||x<0||x>w||Math.abs(dx)<11||(left?dx<0:dx>0))continue;
      el.hidden=false;el.dataset.left=String(left);el.style.width=sw+"px";
      el.style.transform=`translate(${sx}px,${sy-14}px)`;
      line.style.width=Math.hypot(dx,dy)+"px";
      line.style.transform="rotate("+Math.atan2(dy,dx)+"rad)";
    }
  }
  function pick(ev){
    if(!projected||!enabled||!scene)return;
    const box=host.getBoundingClientRect(),camera=projected[0];
    point.set((ev.clientX-box.left)*2/box.width-1,1-(ev.clientY-box.top)*2/box.height);
    ray.setFromCamera(point,camera);
    const visible=targets.filter(m=>m.visible&&(kind!=="lungs"||lobes.includes(m)||m.userData.pulmonary));
    const hits=ray.intersectObjects(visible,false);
    if(!hits.length)return;
    let chosen=hits[0];
    if(kind==="both"||kind==="chest"){
      const heart=hits.find(x=>x.object.userData.motionRole==="H"&&x.object.parent!==scene.cranial.parent);
      if(heart&&heart.distance-chosen.distance<70)chosen=heart;
    }
    const hit=chosen.object;
    select(hit.userData.motionRole||(chosen.point.x>=0?"L":"R"));
  }
  if(select){
    host.addEventListener("pointerdown",ev=>{
      down=ev.isPrimary&&ev.button===0?{id:ev.pointerId,x:ev.clientX,y:ev.clientY}:null;
    },true);
    host.addEventListener("pointermove",ev=>{
      if(down&&Math.hypot(ev.clientX-down.x,ev.clientY-down.y)>6)down=null;
    },true);
    host.addEventListener("pointercancel",()=>{down=null;},true);
    host.addEventListener("pointerup",ev=>{
      const touch=down;down=null;
      if(touch?.id===ev.pointerId&&Math.hypot(ev.clientX-touch.x,ev.clientY-touch.y)<=6)pick(ev);
    },true);
  }
  return {
    mount(info){
      scene=info;
      for(const m of [info.left,info.right,info.cranial,info.arteries]){m.userData.motionRole="B";targets.push(m);}
      for(const m of [...info.heartMeshes,info.aorta]){m.userData.motionRole="H";targets.push(m);}
    },
    surface(lungs,tree){
      lobes=lungs.slice(0,5);
      lobes.forEach((m,i)=>{m.userData.motionRole=i<2?"L":"R";});
      targets.push(...lobes,...tree);
    },
    project(camera,view,w,h){kind=view;projected=[camera,w,h];place();},
    enable(value,options={}){
      if(enabled===value&&pins===options.pins)return;
      enabled=value;pins=options.pins;host.dataset.pick=String(value);place();
    }
  };
}

// A true coronal intersection through the three right lung lobes. The camera
// may orbit independently. Both alternatives use exactly the same plane and
// mesh registration. All distances are illustrative model millimetres.
export function lungSection(meshes,tx,zPlane=45){
  const {expansion,base,flow}=thoracicPose(tx),weights=[expansion,base,flow];
  const groups=[];
  for(const m of meshes.slice(2,5)){
    const g=m.geometry,p=g.attributes.position.array,idx=g.index.array;
    const delta=g.morphAttributes.position.map(a=>a.array);
    const scale=m.scale.toArray(),offset=m.position.toArray(),points=new Float64Array(p.length);
    for(let j=0;j<p.length;j++){
      let x=p[j];
      for(let a=0;a<3;a++)x+=delta[a][j]*weights[a];
      points[j]=x*scale[j%3]+offset[j%3];
    }
    const segments=[];
    for(let j=0;j<idx.length;j+=3){
      const ab=[];
      for(let e=0;e<3;e++){
        const a=3*idx[j+e],b=3*idx[j+(e+1)%3];
        const za=points[a+2],zb=points[b+2];
        if((za<zPlane)===(zb<zPlane))continue;
        const fraction=(zPlane-za)/(zb-za);
        ab.push([points[a]+fraction*(points[b]-points[a]),
          points[a+1]+fraction*(points[b+1]-points[a+1])]);
      }
      if(ab.length===2)segments.push(ab);
    }
    groups.push(segments);
  }
  return groups;
}

export function compareBases(lungs,batch,x=-78){
  if(!lungs||lungs.length<5)return null;
  const wrong=lungSection(lungs,batch.rejected),right=lungSection(lungs,batch.retry);
  function boundary(group){
    let low=Infinity;
    for(const segments of group)for(const [[x1,y1],[x2,y2]] of segments){
      if((x1<x)===(x2<x))continue;
      low=Math.min(low,y1+(x-x1)/(x2-x1)*(y2-y1));
    }
    return low;
  }
  const a=boundary(wrong),b=boundary(right);
  return Number.isFinite(a)&&Number.isFinite(b)?{wrong,right,x,a,b,distance:Math.abs(b-a)}:null;
}

export function plotBases(canvas,profiles,unsafe,wide=false){
  if(!profiles)return;
  const ctx=canvas.getContext("2d"),w=canvas.width,h=canvas.height;
  const {wrong,right,x,a,b,distance}=profiles;
  const center=wide?-286:(a+b)/2+4,s=wide?h/180:w/57;
  const px=v=>w/2+(v-(wide?-68:x))*s,py=v=>h/2-(v-center)*s;
  ctx.fillStyle="#071923";ctx.fillRect(0,0,w,h);
  ctx.lineWidth=1;ctx.strokeStyle="#1c3746";
  ctx.beginPath();
  for(let i=-450;i<=140;i+=5){
    if(i>=-140){ctx.moveTo(px(i),0);ctx.lineTo(px(i),h);}
    ctx.moveTo(0,py(i));ctx.lineTo(w,py(i));
  }
  ctx.stroke();ctx.lineCap="round";
  function path(lines,color,active){
    ctx.strokeStyle=color;ctx.globalAlpha=active?1:.70;
    ctx.lineWidth=wide?active?3.8:2.4:active?4.3:2.7;
    ctx.beginPath();
    for(const segments of lines)for(const [p,q] of segments){
      ctx.moveTo(px(p[0]),py(p[1]));ctx.lineTo(px(q[0]),py(q[1]));
    }
    ctx.stroke();
  }
  const amber="#ffb570",mint="#74e4cc";
  // Fill only closed loops. Never interpolate over a gap in an atlas.
  if(wide)for(const group of (unsafe?wrong:right)){
    const key=p=>p[0].toFixed(5)+"/"+p[1].toFixed(5);
    const chain=new Map();
    for(const [p,q] of group)for(const [u,v] of [[p,q],[q,p]]){
      if(!chain.has(key(u)))chain.set(key(u),[]);
      chain.get(key(u)).push(v);
    }
    const seen=new Set();
    for(const [start] of group){
      if(seen.has(key(start)))continue;
      ctx.beginPath();ctx.moveTo(px(start[0]),py(start[1]));
      let point=start,prev="";
      while(!seen.has(key(point))){
        const links=chain.get(key(point));
        if(links?.length!==2)break;
        seen.add(key(point));
        const next=links.find(v=>key(v)!==prev);
        if(!next)break;
        prev=key(point);point=next;
        ctx.lineTo(px(point[0]),py(point[1]));
      }
      if(key(point)===key(start)){
        ctx.fillStyle=unsafe?"#ffbb7621":"#75ecd326";ctx.closePath();ctx.fill();
      }
    }
  }
  if(unsafe){path(right,mint,false);path(wrong,amber,true);}
  else{path(wrong,amber,false);path(right,mint,true);}
  ctx.globalAlpha=1;
  ctx.strokeStyle="#e1f4ff";ctx.lineWidth=2.5;
  ctx.beginPath();ctx.moveTo(px(x),py(a));ctx.lineTo(px(x),py(b));ctx.stroke();
  for(const [v,color] of [[a,amber],[b,mint]]){
    ctx.fillStyle=color;ctx.beginPath();ctx.arc(px(x),py(v),wide?6:5,0,2*Math.PI);ctx.fill();
  }
  if(wide){
    ctx.fillStyle="#c0dce4";ctx.font="20px monospace";ctx.fillText("20 mm",19,37);
    ctx.fillRect(19,50,20*s,3);ctx.fillStyle="#e9f6ff";
    ctx.fillText(distance.toFixed(2)+" mm",px(x)+13,py(b)+22);
    ctx.font="17px monospace";ctx.fillStyle="#a4becb";ctx.fillText("z = 45 mm",w-132,37);
  }
}

// Ambient visibility sampled on the exact heart topology. The two channels
// represent an intact heart and the chamber reveal. They are material inputs,
// independent of motion, worker state and clinical measurements.
const lightSHA="825e157aa8e994bc394d09118d4aaf48c1cf5b56a782d4d0cab1bb1e19d77ccb";
export async function heartLight(bytes){
  const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  if(Array.from(hash,x=>x.toString(16).padStart(2,"0")).join("")!==lightSHA)throw Error("Unexpected cardiac light field.");
  const view=new DataView(bytes),count=view.getUint32(4,true);
  if(view.getUint32(0)!==0x48564c31||count!==38)throw Error("Cardiac light layers changed.");
  let offset=8+4*count;
  const arrays=Array.from({length:count},(_,i)=>{
    const size=view.getUint32(8+4*i,true);
    const a=new Uint8Array(bytes,offset,size*2);offset+=size*2;return a;
  });
  if(offset!==bytes.byteLength)throw Error("Incomplete cardiac field.");
  return arrays;
}

function tissueShader(mat,reveal){
  const apply=mat.onBeforeCompile;
  mat.onBeforeCompile=(shader,renderer)=>{
    apply.call(mat,shader,renderer);
    shader.uniforms.chamberExposure=reveal;
    shader.vertexShader="attribute vec2 skyVisibility;\nvarying vec2 heartVisibility;\n"+shader.vertexShader
      .replace("#include <begin_vertex>","#include <begin_vertex>\nheartVisibility=skyVisibility;");
    shader.fragmentShader=`
      varying vec2 heartVisibility;
      uniform float chamberExposure;
      float tissueHash(vec3 p){
        p=fract(p*vec3(.1031,.11369,.13787));
        p+=dot(p,p.yzx+31.32);
        return fract((p.x+p.y)*p.z);
      }
      float tissueNoise(vec3 p){
        vec3 cell=floor(p);vec3 t=fract(p);t=t*t*(3.-2.*t);
        vec2 e=vec2(0.,1.);
        return mix(
          mix(mix(tissueHash(cell),tissueHash(cell+e.yxx),t.x),mix(tissueHash(cell+e.xyx),tissueHash(cell+e.yyx),t.x),t.y),
          mix(mix(tissueHash(cell+e.xxy),tissueHash(cell+e.yxy),t.x),mix(tissueHash(cell+e.xyy),tissueHash(cell+e.yyy),t.x),t.y),t.z)-.5;
      }
    `+shader.fragmentShader.replace("#include <roughnessmap_fragment>",`
      #include <roughnessmap_fragment>
      float access=mix(heartVisibility.x,heartVisibility.y,chamberExposure);
      float coarseness=length(fwidth(localAnatomy));
      float closeDetail=1.-smoothstep(.009,.032,coarseness);
      float mottling=tissueNoise(localAnatomy*14.);
      float fineTissue=tissueNoise(localAnatomy*66.+mottling*1.8)*closeDetail;
      float fibers=(.14*grain+.095*toneVariation)*muscle;
      float specTexture=.066*fineTissue+.027*mottling+.032*fibers;
      float sky=.44+.64*sqrt(access);
      vec3 tint=vec3(1.03,.985,.97)+vec3(.09,.16,.12)*mottling;
      diffuseColor.rgb*=tint*sky*(1.+.19*fineTissue+fibers*.57);
      roughnessFactor=clamp(roughnessFactor-.06+specTexture+.1*(1.-access),.31,.74);
    `).replace("#include <normal_fragment_maps>",`
      #include <normal_fragment_maps>
      float coat=specTexture*closeDetail;
      vec3 qx=dFdx(-vViewPosition),qy=dFdy(-vViewPosition);
      vec3 gx=cross(qy,normal),gy=cross(normal,qx);
      float area=dot(qx,gx);
      vec3 relief=(dFdx(coat)*gx+dFdy(coat)*gy)*sign(area);
      normal=normalize(normal-.32*relief/max(.0001,abs(area)));
    `);
  };
  mat.customProgramCacheKey=()=>"motion-tissue-1";
  mat.needsUpdate=true;
}

export function attachHeartLight(meshes,arrays,gpu){
  if(meshes.length!==arrays.length||meshes.some((m,i)=>m.geometry.attributes.position.count*2!==arrays[i].length))
    throw Error("The light field does not match the heart atlas.");
  const exposure={value:0};
  meshes.forEach((m,i)=>{
    m.geometry.setAttribute("skyVisibility",new THREE.BufferAttribute(arrays[i],2,true));
    m.userData.chamberExposure=exposure;
    if(gpu)tissueShader(m.material,exposure);
  });
  return exposure;
}
