import * as THREE from "./three.module.js";

// The CPU path projects the same atlas vertices and poses as the WebGL scene.
// Keep the skeleton as a background reference, with opaque organ surfaces
// resolved by a depth buffer. No monitor or waveform depends on rendering time.
export function createCirculationRaster(canvas) {
  const ctx=canvas.getContext("2d");
  const clip=new THREE.Matrix4(),modelView=new THREE.Matrix4();
  const normals=new THREE.Matrix3(),rgb=new THREE.Color(),srgb=new THREE.Color();
  const cache=new WeakMap(),paletteCache=new WeakMap();
  let image,depth,underlay;
  function resize(width,height) {
    const scale=Math.min(1,640/width,600/height);
    canvas.width=Math.max(1,Math.round(width*scale));
    canvas.height=Math.max(1,Math.round(height*scale));
    image=ctx.createImageData(canvas.width,canvas.height);
    depth=new Float32Array(canvas.width*canvas.height);underlay=null;
  }
  function draw(mesh,camera,context,cut=null) {
    const geom=mesh.geometry,vertices=geom.attributes.position,idx=geom.index.array;
    const alpha=mesh.userData.pleura||0;
    let p=cache.get(geom);
    if(!p){p=new Float32Array(4*vertices.count);cache.set(geom,p);}
    const w=canvas.width,h=canvas.height, data=image.data;
    const m=modelView.multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld);
    const proj=clip.multiplyMatrices(camera.projectionMatrix,m).elements;
    const mat=normals.getNormalMatrix(m).elements;
    const base=vertices.array,n=geom.attributes.normal.array;
    const morphs=geom.morphAttributes.position;
    const a=morphs?.[0]?.array,b=morphs?.[1]?.array,c=morphs?.[2]?.array;
    const u=mesh.morphTargetInfluences?.[2]||0;
    const s=mesh.morphTargetInfluences?.[0] || 0,t=mesh.morphTargetInfluences?.[1] || 0;
    const cortex=geom.attributes.color?.array;
    const light=geom.attributes.skyVisibility?.array,exposed=mesh.userData.chamberExposure?.value??0;
    // These static atlas tints are in linear RGB. The original surfaces
    // carry a scalar occlusion field and keep their existing shade path.
    let palette=null;
    if(mesh.userData.tintRGB&&cortex){
      palette=paletteCache.get(geom);
      if(!palette){
        palette=Float32Array.from(cortex,v=>v<.0031308?v*12.92:1.055*Math.pow(v,1/2.4)-.055);
        paletteCache.set(geom,palette);
      }
    }
    for(let i=0,k=0;i<base.length;i+=3,k+=4){
      const x=base[i]+(a?a[i]*s+b[i]*t:0)+(c?c[i]*u:0),
            y=base[i+1]+(a?a[i+1]*s+b[i+1]*t:0)+(c?c[i+1]*u:0),
            z=base[i+2]+(a?a[i+2]*s+b[i+2]*t:0)+(c?c[i+2]*u:0);
      p[k]=(1+proj[0]*x+proj[4]*y+proj[8]*z+proj[12])*w/2;
      p[k+1]=(1-proj[1]*x-proj[5]*y-proj[9]*z-proj[13])*h/2;
      p[k+2]=proj[2]*x+proj[6]*y+proj[10]*z+proj[14];
      const nx=mat[0]*n[i]+mat[3]*n[i+1]+mat[6]*n[i+2];
      const ny=mat[1]*n[i]+mat[4]*n[i+1]+mat[7]*n[i+2];
      const nz=mat[2]*n[i]+mat[5]*n[i+1]+mat[8]*n[i+2];
      const d=Math.hypot(nx,ny,nz)||1;
      const bounce=light?.[2*(i/3)+exposed]??255;
      const bias=light?.67+.36*Math.sqrt(bounce/255):1;
      p[k+3]=(.49+.51*Math.max(0,(-.46*nx+.61*ny+.64*nz)/d))*(cortex&&!palette?cortex[i]:1)*bias;
    }
    if(context)rgb.set(0x46616a);
    else {
      rgb.copy(mesh.material.color);
      if(mesh.material.emissive)rgb.add(srgb.copy(mesh.material.emissive).multiplyScalar(mesh.material.emissiveIntensity || 0));
    }
    srgb.copy(rgb).convertLinearToSRGB();
    const r=Math.min(255,255*srgb.r),g=Math.min(255,255*srgb.g),blue=Math.min(255,255*srgb.b);
    const clipped=cut && mesh.userData.cuttable;
    for(let j=0;j<idx.length;j+=3){
      const i0=4*idx[j], i1=4*idx[j+1],i2=4*idx[j+2];
      const a=clipped?base[3*idx[j]+cut.n]-cut.offset:0,b=clipped?base[3*idx[j+1]+cut.n]-cut.offset:0,c=clipped?base[3*idx[j+2]+cut.n]-cut.offset:0;
      if(clipped && a>0 && b>0 && c>0)continue;
      const x0=p[i0], y0=p[i0+1],x1=p[i1],y1=p[i1+1],x2=p[i2],y2=p[i2+1];
      const dx1=x1-x0,dy1=y1-y0,dx2=x2-x0,dy2=y2-y0,det=dx1*dy2-dx2*dy1;
      if(Math.abs(det)<.045)continue;
      const xmin=Math.max(0,Math.ceil(Math.min(x0,x1,x2)-.5)),xmax=Math.min(w-1,Math.floor(Math.max(x0,x1,x2)-.5));
      const ymin=Math.max(0,Math.ceil(Math.min(y0,y1,y2)-.5)),ymax=Math.min(h-1,Math.floor(Math.max(y0,y1,y2)-.5));
      const z0=p[i0+2], dz1=p[i1+2]-z0, dz2=p[i2+2]-z0;
      for(let y=ymin;y<=ymax;y++){
        const u0=((xmin+.5-x0)*dy2-(y+.5-y0)*dx2)/det;
        const v0=((y+.5-y0)*dx1-(xmin+.5-x0)*dy1)/det;
        for(let x=xmin,u=u0,v=v0;x<=xmax;x++,u+=dy2/det,v-=dy1/det){
          if(u<0 || v<0 || u+v>1 || (clipped && a+u*(b-a)+v*(c-a)>0))continue;
          const z=z0+u*dz1+v*dz2,offset=y*w+x;
          if(z>=depth[offset])continue;
          depth[offset]=z;
          const shade=p[i0+3]*(1-u-v)+p[i1+3]*u+p[i2+3]*v;
          if(palette){
            const i=3*idx[j],q=3*idx[j+1],k=3*idx[j+2],base=1-u-v;
            data[4*offset]=r*shade*(palette[i]*base+palette[q]*u+palette[k]*v);
            data[4*offset+1]=g*shade*(palette[i+1]*base+palette[q+1]*u+palette[k+1]*v);
            data[4*offset+2]=blue*shade*(palette[i+2]*base+palette[q+2]*u+palette[k+2]*v);
          }else{
            data[4*offset]=r*shade;data[4*offset+1]=g*shade;data[4*offset+2]=blue*shade;
          }
          if(alpha){
            // Composite each front-most lung fragment over the opaque atlas.
            // The preserved background prevents double tinting shared edges.
            const k=4*offset,back=(1-alpha)*underlay[k+3]/255,out=alpha+back;
            for(let i=0;i<3;i++)data[k+i]=(alpha*data[k+i]+back*underlay[k+i])/out;
            data[k+3]=255*out;
          }else data[4*offset+3]=context?170:255;
        }
      }
    }
  }
  function render(scene,camera,meshes,cut){
    if(!image || !meshes.length)return;
    scene.updateMatrixWorld();camera.updateMatrixWorld();
    image.data.fill(0);depth.fill(Infinity);
    for(const mesh of meshes)if(mesh.visible && mesh.userData.context)draw(mesh,camera,true,cut);
    depth.fill(Infinity);
    for(const mesh of meshes)if(mesh.visible && !mesh.userData.context &&
      !mesh.userData.revealed&&!mesh.userData.pleura)draw(mesh,camera,false,cut);
    const pleura=meshes.filter(m=>m.visible&&m.userData.pleura);
    if(pleura.length){
      underlay??=new Uint8ClampedArray(image.data.length);underlay.set(image.data);
      for(const mesh of pleura)draw(mesh,camera,false,cut);
    }
    ctx.putImageData(image,0,0);
  }
  return {resize,render};
}

