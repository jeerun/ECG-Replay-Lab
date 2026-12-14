// Illustrative detail for the optical cutaway. The source contour is
// sampled in millimetres from the clipped atlas. It anchors the outer lip.
// The lumen, fibrous texture and shallow folds are rendered explanations.
import * as THREE from "./three.module.js";

const smooth=THREE.MathUtils.smoothstep;
const clamp=THREE.MathUtils.clamp;

// Curved, slightly asymmetric coaptation lines. Adjacent free edges share
// the same boundary for every opening fraction. The hinge (r=1) is fixed.
export function cuspShape(pos,i,k,u,r,a,arch,radius,z,w,h,open){
  const free=1-r,arc=arch*free;
  const bow=Math.sin(Math.PI*radius);
  const twist=.165*bow*(1-open)+.038*free*Math.sin(3*a+.92);
  const angle=a+twist;
  const s=Math.sin(2*angle+.56),inner=free*free;
  const fold=.06*Math.sin(2*Math.PI*u+.41*k)+.038*Math.cos(5*Math.PI*u+k);
  const rr=radius+arc*open*(.048+.048*s+.055*Math.cos(2*Math.PI*u))
    +bow*free*.025*Math.cos(3*angle-.36);
  // Keep the central contact point together in the closed position.
  const x=rr*Math.cos(angle)+.032*free*(1-open);
  const y=rr*Math.sin(angle)-.044*free*(1-open);
  const height=z+.087*free*bow*(1+.64*s)+arc*fold*(.4+.6*open)
    +.068*inner*open*s+.07*inner*(1-open)*Math.exp(-18*radius*radius);
  pos.setXYZ(i,w*x,h*y,h*height);
}

function grain(material,scale,leaf,field){
  const prior=material.onBeforeCompile;
  material.onBeforeCompile=function(shader,renderer){
    prior.call(material,shader,renderer);
    if(!leaf)shader.uniforms.valveFlow=field;
    const coords=leaf?"varying vec2 fibers;\n":"varying vec3 bore;\n";
    shader.vertexShader=coords+(leaf?"":"attribute vec3 lumen;\n")+"varying vec3 tissuePos;\n"+shader.vertexShader.replace("#include <begin_vertex>",
      "#include <begin_vertex>\ntissuePos=position*"+scale.toFixed(5)+";"+(leaf?"fibers=uv;":"bore=lumen;"));
    shader.fragmentShader=coords+(leaf?"":"uniform vec2 valveFlow;\n")+`
      varying vec3 tissuePos;
      float fleck(vec3 p){
        p=fract(p*vec3(.1031,.11369,.13787));
        p+=dot(p,p.yzx+19.19);
        return fract((p.x+p.y)*p.z);
      }
      float tissueNoise(vec3 p){
        vec3 q=floor(p),f=fract(p),d=vec3(1.,0.,0.);
        f=f*f*(3.-2.*f);
        return mix(mix(mix(fleck(q),fleck(q+d),f.x),
                       mix(fleck(q+d.yxy),fleck(q+d.xxy),f.x),f.y),
                   mix(mix(fleck(q+d.yyx),fleck(q+d.xyx),f.x),
                       mix(fleck(q+d.yxx),fleck(q+1.),f.x),f.y),f.z)-.5;
      }
    `+shader.fragmentShader.replace("#include <color_fragment>",`
      #include <color_fragment>
      vec3 t=tissuePos;
      float p=tissueNoise(t*.47);
      float u=tissueNoise(t*2.1+1.6*p);
      float fine=tissueNoise(t*8.)*(1.-smoothstep(.045,.29,length(fwidth(t))));
      float band=sin(5.4*t.x+1.8*t.y+17.*p+1.4*u);
      float fold=pow(.5+.5*band,4.);
      float variation=.18*p+.14*u+.045*fine+.052*fold;
      diffuseColor.rgb*=1.+vec3(.64,.92,1.)*variation;
      ${leaf?`float arch=sin(fibers.x*3.14159);
        float v=fibers.y-.10*arch+.012*u+.008*p;
        float margin=1.-smoothstep(.01,.22,fibers.y);
        float detail=1.-smoothstep(.002,.021,fwidth(v));
        float tissue=detail*pow(.5+.5*sin(v*138.+1.2*arch),5.);
        diffuseColor.rgb*=mix(vec3(1.),vec3(.93,.76,.68),margin*.77);
        diffuseColor.rgb*=1.+vec3(.09,.11,.15)*(tissue+u*.62);
        diffuseColor.rgb*=.76+.24*smoothstep(.0,.14,arch);`:
        `diffuseColor.rgb*=1.-vec3(.05,.13,.11)*smoothstep(.21,.39,p+u*.39);`}
    `).replace("#include <roughnessmap_fragment>",`
      #include <roughnessmap_fragment>
      roughnessFactor=clamp(roughnessFactor+.075*u+.066*p,.27,.7);
    `);
    // The root is a cutaway. Reduce highlights at the reconstructed
    // end of its lumen, where the surrounding wall occludes direct light.
    if(!leaf)shader.fragmentShader=shader.fragmentShader.replace("#include <opaque_fragment>",`
      float occlusion=1.-smoothstep(.009,.148,vColor.r);
      outgoingLight=mix(outgoingLight,vec3(.010,.0011,.0008)+.50*diffuseColor.rgb,occlusion*.997);
      // Depth layers in the reconstructed lumen. The material travels with
      // the integrated recorded flow, not a frame timer or random animation.
      float fluid=(1.-smoothstep(.58,.94,length(bore.xy)))*smoothstep(5.8,10.8,-bore.z);
      if(fluid>.001&&valveFlow.y>0.){
        vec2 p0=bore.xy;
        float phase=valveFlow.x*.15;
        float swirl=.25*phase+.92*dot(p0,p0);
        vec2 v=mat2(cos(swirl),sin(swirl),-sin(swirl),cos(swirl))*p0;
        float core=1.-smoothstep(.15,.95,length(v));
        vec3 parcel=vec3(4.*v,.28*bore.z-phase*(.33+core*.67));
        float ripple=tissueNoise(parcel);
        float eddy=tissueNoise(1.84*parcel+1.33*ripple);
        float grain=tissueNoise(5.3*parcel+2.*eddy);
        float body=clamp(.58+.48*ripple+.40*eddy+.28*grain,.16,1.);
        vec3 red=mix(vec3(.026,.0014,.002),vec3(.24,.015,.012),body*body);
        outgoingLight=mix(outgoingLight,red*(.43+.46*core),fluid*sqrt(valveFlow.y));
      }
      #include <opaque_fragment>
    `);
  };
  material.customProgramCacheKey=()=>"ct-tissue-"+scale.toFixed(3)+"-"+(+leaf);
}

function contour({wall,center,axis,width,height},u,v){
  const positions=wall.attributes.position,local=new THREE.Vector3();
  const lip=[];
  for(let i=0;i<positions.count;i++){
    local.fromBufferAttribute(positions,i).sub(center);
    if(Math.abs(local.dot(axis)-3)>.002)continue;
    const a=local.dot(u)/width,b=local.dot(v)/height;
    lip.push([Math.atan2(b,a),Math.hypot(a,b)]);
  }
  return angle=>{
    let total=0,weights=0;
    for(const [theta,r] of lip){
      const weight=Math.exp(29*(Math.cos(theta-angle)-1));
      weights+=weight;total+=weight*r;
    }
    return clamp(weights?total/weights:1.41,1.19,1.70);
  };
}

// Build a smooth radial section through the measured rim. The hinge stays
// fixed where the three existing moving cusps attach to the wall.
export function detailedValve(info){
  const {axis,center,width,height,leaf,gpu}=info;
  const u=new THREE.Vector3(0,0,1).addScaledVector(axis,-axis.z).normalize();
  const v=axis.clone().cross(u),profile=contour(info,u,v);
  const verts=[],colors=[],indices=[],pulse=[],bore=[],q=new THREE.Vector3();
  const n=152,spans=5;
  let lineCount;
  for(let i=0;i<n;i++){
    const a=i*2*Math.PI/n,x=Math.cos(a),y=Math.sin(a);
    const three=Math.sin(3*a+.14),fold=.025*Math.sin(7*a+1.32)+.014*Math.sin(2*a-.4);
    const wall=profile(a)*.86+.18+fold;
    const rise=.62*three+.17*Math.sin(5*a);
    // Dimensionless radial position, axial depth, diffuse tissue tone.
    const section=[
      [0,-13.5,.012],[.49,-12.9,.016],[.83,-11.7,.055],
      [.94,-9.2,.115],[1.02,-6.5,.26],[.974,-3.8,.49],
      [.974,-1.5,.53],[1,0,.66],[1.032,.39,.88],
      [1.067,.47,1.02],[1.12,.86+rise*.25,.77],
      [wall*.86,2.54+rise*.67,.66],[wall*.94,3.14+rise,.93],
      [wall,2.51+rise,1.10],[wall*1.03,.28+rise,.79],
      [wall*1.08,-3.7,.45],[wall*1.07,-7.1,.22],
      [wall*.96,-11.5,.11],[.86,-13.9,.023],[0,-14.7,.009]
    ];
    const curve=new THREE.CatmullRomCurve3(section.map(k=>new THREE.Vector3(...k)));
    const slices=(section.length-1)*spans;
    lineCount=slices+1;
    for(let j=0;j<=slices;j++){
      const t=j/spans;
      let {x:r,y:z,z:light}=curve.getPoint(j/slices);
      const deep=smooth(-z,1,6);
      const fiber=Math.sin(22*a+.82*z)+.42*Math.sin(37*a-1.8*z+three);
      r+=deep*smooth(r,0,.87)*(.018*fiber+.034*three);
      q.copy(center).addScaledVector(u,r*x*width).addScaledVector(v,r*y*height).addScaledVector(axis,z);
      verts.push(q.x,q.y,q.z);
      bore.push(r*x,r*y,z);
      const drift=(1-smooth(Math.abs(z),5,12))*smooth(Math.abs(t-7),.5,6)*r;
      q.copy(u).multiplyScalar(x).addScaledVector(v,y).multiplyScalar(.17*drift);
      pulse.push(q.x,q.y,q.z);
      const hinge=Math.exp(-.68*(t-8.24)**2),outer=smooth(t,12,15);
      const strength=Math.max(.006,light*(1+.13*three+.05*fiber-.12*Math.cos(5*a+z*.55)));
      colors.push((.39+hinge*.27-.08*outer)*strength,
        (.088+hinge*.20-.047*deep)*strength,(.066+hinge*.11-.038*deep)*strength);
      if(j<slices){
        const b=i*lineCount+j,c=((i+1)%n)*lineCount+j;
        indices.push(b,b+1,c,c,b+1,c+1);
      }
    }
  }
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute("position",new THREE.Float32BufferAttribute(verts,3));
  geometry.setAttribute("color",new THREE.Float32BufferAttribute(colors,3));
  geometry.setIndex(indices);geometry.computeVertexNormals();
  geometry.morphTargetsRelative=true;
  geometry.morphAttributes.position=[new THREE.Float32BufferAttribute(pulse,3),
    new THREE.Float32BufferAttribute(new Float32Array(pulse.length),3)];
  const material=new THREE.MeshPhysicalMaterial({vertexColors:true,roughness:.55,metalness:0,
    clearcoat:.19,clearcoatRoughness:.33,side:THREE.DoubleSide});
  // Blend the unfinished support ring into the reconstructed annulus.
  for(const item of leaf.group.children[0].children)if(item.geometry.type==="TorusGeometry"){
    item.material.color.setHex(0xb68166);item.material.roughness=.68;
  }
  const flowField={value:new THREE.Vector2()};
  if(gpu){
    geometry.setAttribute("lumen",new THREE.Float32BufferAttribute(bore,3));
    grain(material,1,false,flowField);
  }
  leaf.group.traverse(item=>{
    if(!item.isMesh||!item.geometry.hasAttribute("color"))return;
    const m=item.material;
    item.userData.tintRGB=true;
    m.color.setHex(0xe1aa87);m.roughness=.40;m.clearcoat=.35;m.clearcoatRoughness=.32;
    if(gpu)grain(m,width/.108,true);
  });
  const mesh=new THREE.Mesh(geometry,material);
  mesh.userData.tintRGB=true;mesh.userData.flowField=flowField;
  return mesh;
}
