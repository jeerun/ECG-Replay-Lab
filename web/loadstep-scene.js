import * as THREE from "./three.module.js";
import {createPumpHeart,createPumpBeatSampler} from "./pump-heart.js";

// Intersect the *baseline* posed LV wall with the same anatomical plane as the
// current beat. Vertex motion in this atlas is linear in its two morph weights;
// the pump couples twist to shortening at a fixed ratio for every load.
function sectionEdges(wall, plane) {
  const geometry=wall.geometry, vertices=geometry.attributes.position;
  const [shortening,twist]=geometry.morphAttributes.position;
  const base=vertices.array;
  const motion=new Float32Array(base.length);
  const distance=new Float64Array(vertices.count), slope=new Float64Array(vertices.count);
  const point=new THREE.Vector3();
  for(let i=0;i<vertices.count;i++) {
    const at=3*i;
    for(let k=0;k<3;k++)motion[at+k]=shortening.array[at+k]+.85*twist.array[at+k];
    distance[i]=plane.distanceToPoint(point.fromBufferAttribute(vertices,i));
    slope[i]=point.fromArray(motion,at).dot(plane.normal);
  }
  const candidates=[], index=geometry.index.array;
  for(let i=0;i<index.length;i+=3) {
    const a=index[i],b=index[i+1],c=index[i+2];
    const d0=distance[a],d1=distance[b],d2=distance[c];
    const e0=d0+1.13*slope[a],e1=d1+1.13*slope[b],e2=d2+1.13*slope[c];
    if(Math.min(d0,d1,d2,e0,e1,e2)<=0 && Math.max(d0,d1,d2,e0,e1,e2)>=0)candidates.push(a,b,c);
  }
  const output=new Float32Array(candidates.length*2);
  let write=0;
  function intersect(a,b,da,db,weight) {
    if((da<0)===(db<0))return;
    const fraction=da/(da-db);
    for(let k=0;k<3;k++) {
      const pa=base[a*3+k]+motion[a*3+k]*weight;
      const pb=base[b*3+k]+motion[b*3+k]*weight;
      output[write++]=pa+(pb-pa)*fraction;
    }
  }
  return {output,build(weight) {
    write=0;
    for(let i=0;i<candidates.length;i+=3) {
      const a=candidates[i], b=candidates[i+1], c=candidates[i+2];
      const da=distance[a]+weight*slope[a], db=distance[b]+weight*slope[b], dc=distance[c]+weight*slope[c];
      intersect(a,b,da,db,weight);intersect(b,c,db,dc,weight);intersect(c,a,dc,da,weight);
    }
    return write;
  }};
}

// Scan the posed section across the long axis. Between consecutive pairs of
// myocardial intersections, the bounded inner gap is the ventricular cavity.
// Fill a conservative subregion below the annulus; unbounded/open rows are skipped.
function makeDyeWindow(world,plane,basis) {
  const rings=32,columns=13,positions=new Float32Array(rings*columns*3);
  const colors=new Float32Array(rings*columns*4),indices=new Uint16Array((rings-1)*(columns-1)*6);
  for(let j=0;j<rings;j++)for(let k=0;k<columns;k++){
    const radial=Math.sqrt(Math.max(0,1-(2*k/(columns-1)-1)**2)),i=(j*columns+k)*4;
    colors[i]=.07+.03*radial;colors[i+1]=.68+.22*radial;colors[i+2]=.60+.14*radial;colors[i+3]=.07+.78*radial;
  }
  const shape=new THREE.BufferGeometry();
  const attr=new THREE.BufferAttribute(positions,3).setUsage(THREE.DynamicDrawUsage);
  shape.setAttribute("position",attr);
  shape.setAttribute("color",new THREE.BufferAttribute(colors,4));
  const index=new THREE.BufferAttribute(indices,1).setUsage(THREE.DynamicDrawUsage);shape.setIndex(index);shape.setDrawRange(0,0);
  const material=new THREE.MeshBasicMaterial({color:0xffffff,vertexColors:true,transparent:true,opacity:0,side:THREE.DoubleSide,depthTest:true,depthWrite:false,toneMapped:false});
  const mesh=new THREE.Mesh(shape,material);mesh.name="Mixed ventricular tracer";mesh.renderOrder=52;mesh.frustumCulled=false;world.add(mesh);
  const origin=plane.projectPoint(basis.origin,new THREE.Vector3()).addScaledVector(plane.normal,.038);
  const v=new THREE.Vector3(), u=basis.right, up=basis.up, len=basis.length;
  const intersections=Array.from({length:rings},()=>[]);
  const limits=new Float32Array(rings*2);
  function rebuild(points,count) {
    const top=-.11*len,dy=.73*len/(rings-1);
    for(const row of intersections)row.length=0;
    for(let i=0;i<count;i+=6){
      v.fromArray(points,i).sub(origin);const xa=v.dot(u),ya=v.dot(up);
      v.fromArray(points,i+3).sub(origin);const xb=v.dot(u),yb=v.dot(up);
      if(Math.abs(yb-ya)<1e-10)continue;
      const from=Math.max(0,Math.floor((top-Math.max(ya,yb))/dy));
      const to=Math.min(rings-1,Math.ceil((top-Math.min(ya,yb))/dy));
      for(let j=from;j<=to;j++){
        const y=top-j*dy;
        if((ya>y)!==(yb>y))intersections[j].push(xa+(xb-xa)*(y-ya)/(yb-ya));
      }
    }
    limits.fill(NaN);
    for(let j=0;j<rings;j++){
      const cuts=intersections[j].sort((a,b)=>a-b);
      let left,right,best=Infinity;
      for(let i=1;i+1<cuts.length;i+=2){
        const a=cuts[i],b=cuts[i+1],width=(b-a)/len,center=(a+b)/(2*len);
        const score=Math.abs(center-.065);
        if(width>.012 && width<.9 && score<.25 && score<best){left=a;right=b;best=score;}
      }
      if(left!==undefined){limits[2*j]=left;limits[2*j+1]=right;}
    }
    let indexCount=0;
    for(let j=0;j<rings;j++){
      const left=limits[2*j],right=limits[2*j+1];
      if(!Number.isFinite(left))continue;
      let edge=0;
      while(edge<4 && j-edge>=0 && j+edge<rings &&
        Number.isFinite(limits[2*(j-edge)]) && Number.isFinite(limits[2*(j+edge)]))edge++;
      const taper=Math.sin(Math.min(1,(edge-.75)/3.25)*Math.PI/2);
      const mid=(left+right)/2, half=(right-left)*.48*taper;
      for(let k=0;k<columns;k++){
        v.copy(origin).addScaledVector(u,mid+(2*k/(columns-1)-1)*half).addScaledVector(up,top-j*dy);
        v.toArray(positions,(j*columns+k)*3);
      }
      if(j===0 || !Number.isFinite(limits[2*(j-1)]))continue;
      for(let k=0;k<columns-1;k++){
        const a=(j-1)*columns+k,b=j*columns+k;
        indices[indexCount++]=a;indices[indexCount++]=a+1;indices[indexCount++]=b;
        indices[indexCount++]=b;indices[indexCount++]=a+1;indices[indexCount++]=b+1;
      }
    }
    attr.needsUpdate=true;index.needsUpdate=true;shape.setDrawRange(0,indexCount);
  }
  return {mesh,material,rebuild};
}

function sectionOverlay(world,wall,plane,basis,reference,concentration) {
  const edges=sectionEdges(wall,plane), refShape=new THREE.BufferGeometry();
  const refPositions=new THREE.BufferAttribute(new Float32Array(edges.output.length),3).setUsage(THREE.DynamicDrawUsage);
  refShape.setAttribute("position",refPositions);refShape.setDrawRange(0,0);
  const line=new THREE.LineSegments(refShape,new THREE.LineBasicMaterial({
    color:0x8fdbef,transparent:true,opacity:.93,depthTest:false,depthWrite:false,toneMapped:false
  }));
  line.name="Baseline ventricular section";line.frustumCulled=false;line.renderOrder=60;world.add(line);
  const dye=makeDyeWindow(world,plane,basis);
  let refWeight=null,dyeWeight=null;
  return {update(cut,frame) {
    const base=reference(), amount=concentration();
    line.visible=Boolean(cut && base);
    if(line.visible && base.shortening!==refWeight){
      refWeight=base.shortening;
      const count=edges.build(refWeight);refPositions.array.set(edges.output.subarray(0,count));
      refPositions.needsUpdate=true;refShape.setDrawRange(0,count/3);
    }
    dye.mesh.visible=Boolean(cut && amount>0);
    if(dye.mesh.visible){
      dye.material.opacity=.80*Math.sqrt(amount);
      if(frame.shortening!==dyeWeight){
        dyeWeight=frame.shortening;dye.rebuild(edges.output,edges.build(dyeWeight));
      }
    }
  }};
}

// Three narrow streams share the mitral/aortic guide. Distance travelled on the
// illustrative route is driven by transported volume, including previous beats.
function flowTracers(group,curve,color,valve,concentration) {
  const lanes=3, count=5, vertices=new Float32Array(lanes*count*2*3);
  const shape=new THREE.BufferGeometry();
  const positions=new THREE.BufferAttribute(vertices,3).setUsage(THREE.DynamicDrawUsage);
  shape.setAttribute("position",positions);
  const pigments=new Float32Array(vertices.length);
  const dye=new THREE.Color(0x39e6bb), nativeColor=new THREE.Color(color);
  const tint=new THREE.Color(),head=new THREE.Color(),tail=new THREE.Color(),white=new THREE.Color(0xffffff);
  const colors=new THREE.BufferAttribute(pigments,3).setUsage(THREE.DynamicDrawUsage);
  shape.setAttribute("color",colors);
  let previousTint=-1;
  const arrowMaterials=new Set();group.traverse(node=>{if(node.material)arrowMaterials.add(node.material);});
  const streaks=new THREE.LineSegments(shape,new THREE.LineBasicMaterial({
    vertexColors:true,transparent:true,opacity:.93,depthTest:false,depthWrite:false,toneMapped:false
  }));
  streaks.name="Valve flow tracers";streaks.renderOrder=58;streaks.frustumCulled=false;group.add(streaks);
  const p=new THREE.Vector3(), tangent=new THREE.Vector3(), side=new THREE.Vector3(), axis=new THREE.Vector3(0,0,1);
  const binormal=new THREE.Vector3(), jetPoint=new THREE.Vector3();
  const jet=valve==="aortic"?createJet(group):null;
  return {update(flow){
    const amount=valve==="aortic"?concentration()??0:0;
    if(amount!==previousTint){
      previousTint=amount;
      tint.copy(nativeColor).lerp(dye,amount);
      head.copy(tint).lerp(white,.36);tail.copy(tint).multiplyScalar(.38);
      for(let i=0;i<lanes*count;i++){
        tail.toArray(pigments,i*6);head.toArray(pigments,i*6+3);
      }
      colors.needsUpdate=true;
      for(const material of arrowMaterials){material.color.copy(tint);material.emissive?.copy(tint);}
    }
    const strength=Math.sqrt(Math.min(1.5,flow.q/450));
    if(jet){
      jet.mesh.visible=amount>0;
      if(jet.mesh.visible){
        jet.material.opacity=.72*Math.sqrt(amount);
        for(let j=0;j<=jet.rings;j++){
          const u=j/jet.rings;
          curve.getPoint(u,p);curve.getTangent(u,tangent);side.crossVectors(tangent,axis).normalize();binormal.crossVectors(tangent,side);
          const r=(.013+.022*strength)*Math.sin(Math.PI*u)**.55;
          const band=.70+.30*Math.cos(Math.PI*2*(u*5-flow.travel/19));
          for(let k=0;k<jet.sides;k++){
            const at=j*jet.sides+k;
            jetPoint.copy(p).addScaledVector(side,jet.circle[2*k]*r).addScaledVector(binormal,jet.circle[2*k+1]*r);
            jet.positions.setXYZ(at,jetPoint.x,jetPoint.y,jetPoint.z);
            jet.colors.setXYZ(at,.06*band,band,band*.76);
          }
        }
        jet.positions.needsUpdate=true;jet.colors.needsUpdate=true;
      }
    }
    for(let lane=0;lane<lanes;lane++)for(let i=0;i<count;i++){
      const tip=(flow.travel/95+(i+lane*.27)/count)%1;
      const length=.022+.046*strength;
      for(let end=0;end<2;end++){
        const u=end?tip:Math.max(0,tip-length);
        curve.getPoint(u,p);curve.getTangent(u,tangent);side.crossVectors(tangent,axis).normalize();
        p.addScaledVector(side,(lane-1)*(.010+.021*strength)*Math.sin(Math.PI*u));
        positions.setXYZ(2*(lane*count+i)+end,p.x,p.y,p.z);
      }
    }
    positions.needsUpdate=true;
  }};
}

function createJet(group) {
  const rings=28,sides=8,shape=new THREE.BufferGeometry(),indices=[],circle=[];
  for(let k=0;k<sides;k++){const a=2*Math.PI*k/sides;circle.push(Math.cos(a),Math.sin(a));}
  for(let j=0;j<rings;j++)for(let k=0;k<sides;k++){
    const a=j*sides+k,b=j*sides+(k+1)%sides;indices.push(a,b,a+sides,b,b+sides,a+sides);
  }
  const positions=new THREE.BufferAttribute(new Float32Array((rings+1)*sides*3),3).setUsage(THREE.DynamicDrawUsage);
  const colors=new THREE.BufferAttribute(new Float32Array((rings+1)*sides*3),3).setUsage(THREE.DynamicDrawUsage);
  shape.setAttribute("position",positions);shape.setAttribute("color",colors);shape.setIndex(indices);
  const material=new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide,transparent:true,depthWrite:false,toneMapped:false});
  const mesh=new THREE.Mesh(shape,material);mesh.frustumCulled=false;mesh.renderOrder=55;mesh.name="Tracer in open aortic stream";group.add(mesh);
  return {rings,sides,circle,positions,colors,mesh,material};
}

export function createLoadScene(host) {
  host.classList.add("loadstep-scene");
  host.innerHTML=`<div class="ls-heart-viewport" aria-label="Interactive ventricular anatomy">
    <div class="ls-volume-readout"><div>LV volume</div><strong data-read="volume">—</strong><small> mL</small>
      <span data-read="delta"></span></div></div>
    <div class="ls-heart-tools" role="group" aria-label="Anatomy display">
      <div class="ls-heart-modes"><button type="button" data-mode="section" aria-pressed="true">Cutaway</button>
      <button type="button" data-mode="surface" aria-pressed="false">Surface</button></div>
      <button type="button" data-view="baseline" aria-pressed="false" title="Compare the LV wall with the baseline beat at the same beat time"><i></i>Baseline outline</button>
      <button type="button" data-view="orbit" aria-pressed="false" title="Sweep the camera around the anatomy">Orbit</button>
      <button type="button" data-view="reset" title="Restore the initial anatomical camera">Reset view</button>
    </div>`;
  const viewport=host.querySelector(".ls-heart-viewport"), tools=host.querySelector(".ls-heart-tools");
  const volume=host.querySelector('[data-read="volume"]'), delta=host.querySelector('[data-read="delta"]');
  const section=tools.querySelector('[data-mode="section"]'), surface=tools.querySelector('[data-mode="surface"]');
  const baseline=tools.querySelector('[data-view="baseline"]'), orbit=tools.querySelector('[data-view="orbit"]');
  const reset=tools.querySelector('[data-view="reset"]');
  const motion=matchMedia("(prefers-reduced-motion: reduce)");
  let referenceBeat, sampleBaseline, referenceFrame, mode="section", compare=false, playOrbit=0, disposed=false;
  let lastTime=0,activeBeat, prefixSequence, origins=[], tracerFraction=null;
  const heart=createPumpHeart(viewport,null,{
    zoom:1.04,tissueTexture:true,tracerFraction:()=>tracerFraction,
    createTracers(group,curve,color,valve){return flowTracers(group,curve,color,valve,()=>tracerFraction);},
    createSectionOverlay(world,wall,plane,basis){return sectionOverlay(world,wall,plane,basis,()=>compare?referenceFrame:null,()=>tracerFraction);},
    onFrame(frame,time){
      referenceFrame=sampleBaseline?.(time);
      const current=frame.volume.toFixed(1);
      if(volume.textContent!==current)volume.textContent=current;
      let change="";
      if(referenceFrame){
        const diff=+(frame.volume-referenceFrame.volume).toFixed(1);
        change=(diff>0?"+":"")+diff.toFixed(1)+" mL vs baseline";
      }
      if(delta.textContent!==change)delta.textContent=change;
    }
  });
  function stopOrbit() {
    if(playOrbit)cancelAnimationFrame(playOrbit);
    playOrbit=0;orbit.setAttribute("aria-pressed","false");
  }
  function syncControls(){
    const available=viewport.dataset.render==="anatomy";
    surface.disabled=!available;
    baseline.disabled=!available || mode!=="section" || !referenceBeat;
    baseline.setAttribute("aria-pressed",String(compare && !baseline.disabled));
    orbit.disabled=!available;
    reset.disabled=!available;
    if(!available)stopOrbit();
  }
  const observer=new MutationObserver(syncControls);
  observer.observe(viewport,{attributes:true,attributeFilter:["data-render"]});
  function setCutaway(cut) {
    mode=cut?"section":"surface";
    section.setAttribute("aria-pressed",String(cut));surface.setAttribute("aria-pressed",String(!cut));
    heart.setMode(mode);syncControls();
  }
  function resetView(){stopOrbit();heart.reset();}
  section.addEventListener("click",()=>setCutaway(true));surface.addEventListener("click",()=>setCutaway(false));
  baseline.addEventListener("click",()=>{
    compare=!compare;syncControls();heart.seek(lastTime);
  });
  orbit.addEventListener("click",()=>{
    if(playOrbit){stopOrbit();return;}
    const started=performance.now();let previous=0;
    orbit.setAttribute("aria-pressed","true");
    function sweep(now){
      const angle=.34*Math.sin((now-started)*.00053);
      heart.turnBy(angle-previous);previous=angle;
      playOrbit=requestAnimationFrame(sweep);
    }
    playOrbit=requestAnimationFrame(sweep);
  });
  viewport.addEventListener("pointerdown",stopOrbit);reset.addEventListener("click",resetView);
  function visibility(){if(document.hidden)stopOrbit();}
  document.addEventListener("visibilitychange",visibility);
  motion.addEventListener("change",stopOrbit);
  syncControls();
  return {setBeat(beat,reference,sequence){
    if(!beat)return;
    if(reference!==referenceBeat){referenceBeat=reference;sampleBaseline=reference?createPumpBeatSampler(reference):null;}
    if(sequence && sequence!==prefixSequence){
      prefixSequence=sequence;
      let mitral=0,aortic=0;
      origins=sequence.map(entry=>{
        const start={mitral,aortic};mitral+=entry.summary.cycle_inflow_ml;aortic+=entry.summary.cycle_outflow_ml;
        return start;
      });
    }
    activeBeat=beat;heart.setCase(beat,sequence?origins[beat.index]:undefined);syncControls();
  },setTracer(fraction){
    tracerFraction=Number.isFinite(fraction)?Math.max(0,Math.min(1,fraction)):null;
  },seek(timeMs){
    if(!activeBeat || disposed)return;
    lastTime=Math.min(activeBeat.period_ms,Math.max(0,timeMs));heart.seek(lastTime);
  },setCutaway,reset:resetView,dispose(){
    disposed=true;stopOrbit();observer.disconnect();document.removeEventListener("visibilitychange",visibility);
    motion.removeEventListener("change",stopOrbit);heart.dispose();host.replaceChildren();
  }};
}
