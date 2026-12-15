// Register the fitted chest and the wrist in the same atlas. The camera
// never chooses a source packet. Anatomy always depicts the reference run.
import * as THREE from "./three.module.js";
import {createStudioScene} from "./studio-scene.js";
import {surfaceBytes} from "./organ-assets.js";
import {manikinMeshes,manikinLayers,sensorPoints} from "./organ-manikin.js";
import {thorax,pulmonary,fitLungs} from "./continuity-scene.js";
import {heartLight,attachHeartLight} from "./motion-scene.js";
import {cuspShape,detailedValve} from "./continuity-valve.js";
import {bodyFrame} from "./organ-body-data.js";
import {linkOf,blocked} from "./signal-link-data.js";
import {tissueLayer,lungFocus} from "./simulation-data.js";
import {readStudio,lightAnatomy,archSurface} from "./simulation-materials.js";
import {createVessel} from "./simulation-vessel.js";

function chestLayers(host,project){
  const base=manikinLayers(project);
  const wrist=new THREE.Vector3(249,-713,27),smooth=THREE.MathUtils.smoothstep;
  let lungs,wall,tree,light,atlas,chambers,parts,valve,studio,release;
  const sideFocus={value:0},torso={value:0};
  let lighting;
  function getStudio(gpu){
    if(!gpu)return null;
    // Keep optional lighting off the critical path on a slow connection.
    // Both consumers must see the same verdict, even if the request returns late.
    return lighting??=new Promise(resolve=>{
      const timer=setTimeout(()=>resolve(null),6000);
      readStudio().catch(()=>null).then(data=>{clearTimeout(timer);resolve(data);});
    });
  }
  async function loadOverview(gpu){
    [parts,wall,tree,light,studio]=await Promise.all([manikinMeshes(gpu),
      surfaceBytes("./thorax.bin").then(b=>thorax(b,gpu)),
      surfaceBytes("./pulmonary.bin").then(pulmonary),
      surfaceBytes("./heart-light.bin").then(heartLight),getStudio(gpu)]);
    lungs=parts.filter(m=>!m.userData.manikin);
    fitLungs(lungs,wall);
    // Focus is an inspection aid. Apply it to both the studio and standard
    // materials, after the identical breathing transform and pleural shader.
    if(gpu)for(const m of lungs.slice(0,5)){
      const mat=m.material;
      mat.uniforms.inspection={value:0};
      mat.fragmentShader="uniform float inspection;\n"+mat.fragmentShader.replace(
        "gl_FragColor=vec4(color,alpha);",`gl_FragColor=vec4(color,alpha);
          if(inspection<0.){
            gl_FragColor.a*=mix(.40,.47,open);
            gl_FragColor.rgb=mix(gl_FragColor.rgb,vec3(.16,.23,.26),.52);
          }else if(inspection>0.){
            vec3 ink=inspection==2.?vec3(.33,.88,.79):vec3(.45,.78,.99);
            gl_FragColor.a=min(.998,gl_FragColor.a+.125*open+.16*rim);
            gl_FragColor.rgb+=.39*rim*ink;
          }`);
    }
    return [...parts,...wall,...tree];
  }
  const layers={...base,
    views:{...base.views,
      chest:{target:[2,-286,22],direction:[-.24,.11,1],field:312,width:351},
      wrist:{target:[249,-713,27],direction:[.57,.2,1],up:[.52,1,0],field:139,width:182},
      heart:{target:[28,-317,47],direction:[-.41,.21,1],field:201,width:222},
      brain:{target:[0,-6,2],direction:[-.91,.26,.53],field:221,width:237}},
    cuspShape,
    async aorticSurface(gpu){
      const data=await getStudio(gpu);
      return data?archSurface(data):null;
    },
    dispose(){release?.();},
    valveRoot(info){valve=detailedValve(info);return valve;},
    mount(info){
      atlas=info;
      base.mount({...info,meshes:info.meshes.filter(m=>!m.userData.thorax&&!m.userData.pulmonary)});
    },
    paint(info){
      const {view,cut,current:f,visible,gpu}=info;
      if(!f)return;
      // Retain the surrounding body until the travelling camera reaches
      // the next region. Reversing a trip uses the actual atlas target.
      const moving=host.dataset.camera==="moving"&&!cut&&view!=="valve";
      const hand=info.target.distanceTo(wrist);
      const context=moving&&info.target.y< -345&&hand>25;
      const wristZoom=moving&&hand<=25;
      const chest=view==="chest"||moving&&info.target.y< -72&&info.target.y> -526&&view!=="heart";
      const frame=moving?{...f,
        wristFocus:1-smooth(hand,16,146),
        wristSkin:(1-smooth(hand,44,209))*(host.dataset.skin==="true"?1:0),
        focusBand:hand<270?4:5}:f;
      const shown=wristZoom?"wrist":context?"figure":chest?"chest":view;
      if(valve){
        valve.morphTargetInfluences[0]=THREE.MathUtils.smoothstep(f.heart.ao_mmhg,102,132);
        valve.userData.flowField?.value.set(f.ejected||0,Math.min(1,f.heart.aortic_ml_s/400));
      }
      base.paint({...info,overview:parts||[],current:frame,view:shown,
        reveal:context||chest?true:wristZoom?host.dataset.skin!=="true":info.reveal});
      if(!parts)return;
      if(atlas&&!chambers){
        chambers=attachHeartLight(atlas.heartMeshes,light,gpu);
        if(gpu&&studio)release=lightAnatomy(atlas,lungs,tree,studio,sideFocus,torso);
        host.dataset.lighting=release?"studio":"standard";
      }
      if(chambers)chambers.value=Number(view==="heart"&&info.reveal);
      if(atlas&&!cut)atlas.arteries.visible=view!=="heart";
      if(chest){
        for(const mesh of parts)if(mesh.userData.manikin==="axial")mesh.visible=false;
        for(const m of atlas?.bodyContext||[])if(m.userData.context)m.visible=false;
      }
      const left=(f.lung.left_ml-140)/350,right=(f.lung.right_ml-140)/350;
      const selected=chest&&!moving?Number(host.dataset.focus):0;
      sideFocus.value=selected===2?1:selected===3?-1:0;
      torso.value=Number(chest&&!moving);
      const surface=chest&&host.dataset.layer==="surface";
      // Use the hollow branching airway atlas in place of the smaller overview model.
      for(const [i,m] of lungs.entries()){
        if(chest&&i>=5)m.visible=false;
        if(i<5){
          const side=i<2?2:3,inspect=selected?(selected===side?side:-1):0;
          if(gpu){
            const u=m.material.uniforms;
            u.isolate.value=chest?.84:0;
            u.inspection.value=inspect;
            if(chest)u.open.value=Number(!surface);
          }else{
            // Software pleura belongs only to the final pass over the opaque anatomy.
            m.userData.context=false;
            m.userData.pleura=inspect<0?.11:surface?0:inspect>0?.58:chest?.36:.46;
          }
        }
      }
      for(const m of tree){
        m.visible=visible&&chest&&!cut;
        if(!m.visible)continue;
        m.morphTargetInfluences[0]=left;m.morphTargetInfluences[1]=right;
      }
      for(const [i,m] of wall.entries()){
        m.visible=visible&&chest&&!cut;
        if(!m.visible)continue;
        if(gpu){
          m.material.uniforms.air.value.set(left,right);
          m.material.uniforms.exposure.value=.77;
        }else{
          m.morphTargetInfluences[0]=left;m.morphTargetInfluences[1]=right;
          m.userData.context=i!==4;
          if(i===2||i===3)m.visible=false;
        }
      }
    }
  };
  return {layers,loadOverview};
}

export function mountAnatomy(host,flowHost,pins,onStatus){
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  let scene,vessel,last,current,manual=false,visibility,spin=null,turn=0,orbit,transit=null;
  const anchor=sensorPoints.map(p=>new THREE.Vector3(...p)),point=new THREE.Vector3();
  anchor[1].set(29,-314,62);
  function project(camera,view,w,h){
    const ready=host.dataset.overview==="ready"&&["ready","fallback"].includes(host.dataset.anatomy);
    for(const [k,pin] of pins){
      const visible=ready&&view==="chest"&&!host.hidden&&host.dataset.camera!=="moving"&&w>=492&&h>=304;
      if(!visible){pin.hidden=true;continue;}
      point.copy(anchor[k]).project(camera);
      const x=(point.x+1)*w*.5,y=(1-point.y)*h*.5;
      const left=k===3;
      const dx=left?18:w-18;
      const dy=h*(k===1?.71:k===2?.29:.35);
      // A hidden button reports zero width. Measure it on the first paused
      // projection too, or the leader ends a whole label away from the lobe.
      pin.hidden=false;
      const sx=dx+(left?1:-1)*pin.offsetWidth;
      const len=Math.hypot(x-sx,y-dy);
      pin.hidden=x<10||x>w-10||y<20||y>h-20||len<25||len>w*.56||Math.abs(Math.atan2(y-dy,left?x-sx:sx-x))>1.43;
      if(pin.hidden)continue;
      pin.style.top=dy+"px";
      pin.style.setProperty("--line",len+"px");
      pin.style.setProperty("--angle",Math.atan2(y-dy,x-sx)+"rad");
    }
  }
  function status(){
    const {anatomy,overview,section}=host.dataset;
    const ready=overview==="ready"&&["ready","fallback"].includes(anatomy);
    const error=anatomy==="error"||overview==="unavailable"||section==="error";
    const flow=current?.camera==="vessel";
    const state=flow?flowHost.dataset.renderer:error?"error":!ready||section==="loading"?"loading":anatomy;
    if(visibility!==state){visibility=state;onStatus(state);}
  }
  try{
    const opts=chestLayers(host,project);
    scene=createStudioScene(host,{...opts,valveCloseup:true,onPose:pose=>{orbit=pose;},onManualCamera(){manual=true;}});
    host.querySelector("canvas").setAttribute("aria-label","Reference anatomy. Drag or use arrow keys to orbit. Plus and minus zoom. Zero resets.");
    const observer=new MutationObserver(status);
    observer.observe(host,{attributes:true,attributeFilter:["data-anatomy","data-overview","data-section"]});
    host.addEventListener("keydown",event=>{
      if(event.key==="0"){event.preventDefault();event.stopPropagation();reset();}
    },true);
  }catch{host.dataset.anatomy="error";}
  function reset(){
    if(current?.camera==="vessel"){finishTransit();vessel?.reset();}
    else if(current)focus(current,true);
  }
  function finishTransit(){
    if(!transit)return;
    transit.onfinish=null;transit.cancel();transit=null;
    if(flowHost.inert){flowHost.hidden=true;flowHost.inert=false;}
    else host.hidden=true;
    delete flowHost.dataset.arriving;
  }
  flowHost.addEventListener("pointerdown",finishTransit);
  function focus(state,reset=false){
    const {camera,detail,cut=3}=state;
    const key=camera+":"+detail;
    const side=String(lungFocus(state));
    if(host.dataset.focus!==side)host.dataset.focus=side;
    const layer=camera==="chest"?tissueLayer(state):"";
    if(host.dataset.layer!==layer){
      host.dataset.layer=layer;
      if(camera==="chest")scene?.setReveal(layer==="inside");
    }
    if(last===key&&!reset){
      current.layer=layer;
      if(current.cut!==cut&&detail&&camera==="brain")scene?.setSection({axis:"coronal",offset:cut});
      current.cut=cut;
      return;
    }
    finishTransit();
    const flow=camera==="vessel",outside=flowHost.hidden;
    const leaving=!flow&&!outside&&scene&&!reduced.matches&&!reset;
    flowHost.hidden=!flow&&!leaving;host.hidden=flow;
    if(leaving){
      // Let the next atlas projection draw behind the last vessel frame.
      // During the dissolve only the incoming camera accepts input.
      flowHost.inert=true;flowHost.dataset.arriving="1";
      transit=flowHost.animate([{opacity:1},{opacity:1,offset:.2},{opacity:0}],
        {duration:340,easing:"ease-in-out"});
      transit.onfinish=finishTransit;
    }
    if(flow&&!detail&&["chest","valve"].includes(current?.camera)&&
      scene&&host.dataset.anatomy==="ready"&&!reduced.matches&&!reset){
      // Push through the animated three-leaflet valve in model space, then
      // dissolve to the separate illustrative microscopic scene. A new
      // selection cancels the handoff, and never changes the time cursor.
      host.hidden=false;flowHost.dataset.arriving="1";
      scene.setView("valve",{animate:true});
      transit=flowHost.animate([{opacity:0},{opacity:0,offset:.6},{opacity:1}],
        {duration:current.camera==="valve"?340:980,easing:"linear"});
      transit.onfinish=finishTransit;
    }
    if(!flow&&scene){
      const animate=Boolean(last&&outside&&!reduced.matches&&!reset);
      host.dataset.skin=String(camera==="wrist"?!detail:current?.camera==="wrist"&&!current.detail);
      const view=camera==="chest"&&detail?"heart":camera;
      scene.setReveal(camera==="chest"?layer==="inside":camera==="wrist"?detail:camera!=="brain");
      if(camera==="brain"&&!detail)scene.preloadSection();
      if(camera==="brain"&&detail)scene.setSection({axis:"coronal",offset:cut},{animate,refocus:true});
      else scene.setView(view,{animate,contextField:view==="figure"?.25:.78});
    }
    if(flow)for(const [,pin] of pins)pin.hidden=true;
    manual=reset;spin=null;turn=0;last=key;current={camera,detail,cut,layer};
  }
  function update(data,row,state){
    focus(state);
    const pose=bodyFrame(data,{ms:row.ms,arm:"high",preset:"obstructed",mode:"time",flow:true});
    if(transit||state.camera==="valve"){
      // Trapezoidal integral of this beat, in mL. Seeking never accumulates
      // a second beat of motion or uses the measured kernel span as model time.
      const points=pose.heartBeat.samples;
      pose.ejected=0;
      for(let i=1;i<=pose.clock.beat/4;i++)pose.ejected+=.002*(points[i-1].aortic_ml_s+points[i].aortic_ml_s);
    }
    if(state.camera==="vessel"){
      vessel??=createVessel(flowHost,pose.heartBeat.samples);
      vessel.update(pose,state.detail);
    }
    if(scene&&(state.camera!=="vessel"||transit)){
      pose.packets=row.seen.map((seen,k)=>({seen,bad:Boolean(row.masks[k])||blocked(row.results[linkOf[k]])}));
      scene.update(pose);
      if(!manual&&!reduced.matches&&state.playing&&host.dataset.camera==="steady"&&
        host.dataset.anatomy==="ready"&&host.dataset.overview==="ready"&&state.camera==="chest"&&!state.detail){
        // A single, gentle approach. A drag or reset hands the camera to the operator.
        const now=performance.now();spin??=now;
        const next=.28*THREE.MathUtils.smootherstep(now-spin,0,4300);
        if(next!==turn)scene.rotate(next-turn);
        turn=next;
      }
    }
    status();
    return pose;
  }
  function save(){
    if(current?.camera==="vessel")return {vessel:vessel?.save()};
    return host.dataset.camera==="moving"?null:{orbit,manual:manual||turn!==0};
  }
  function restore(pose){
    finishTransit();
    if(pose?.vessel&&!flowHost.hidden)vessel?.restore(pose.vessel);
    if(scene&&pose?.orbit&&flowHost.hidden){
      scene.cancelCamera();scene.applyPose(pose.orbit);manual=pose.manual;
    }
  }
  return {update,reset,save,restore,preloadSection:()=>scene?.preloadSection()};
}
