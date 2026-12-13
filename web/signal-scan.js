// A preview drawn from registered surface samples. The moving light is
// decorative. No model values, alarms or QNX timestamps originate here.
const digest="4ad9b787229c4e24be8b306f4cc5ad9e86c1b348b8a0fc7101172ccf12231ba7";
let samples;
async function loadScan(){
  const data=await fetch(new URL("./signal-scan.bin",import.meta.url),{priority:"high"});
  if(!data.ok)throw Error("Scan unavailable");
  const raw=await new Response(data.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
  const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",raw));
  if(Array.from(hash,n=>n.toString(16).padStart(2,"0")).join("")!==digest)throw Error("Unknown scan");
  return scanPoints(raw);
}

export function scanPoints(buffer){
  const view=new DataView(buffer);
  if(view.getUint32(0)!==0x5343414e||view.getUint8(4)!==49)throw Error("Unsupported scan");
  let p=5,count=0;
  const vertices=new Int16Array(4*buffer.byteLength);
  for(let tissue=0;tissue<8;tissue++){
    const length=view.getUint32(p,true);p+=4;
    if(length>buffer.byteLength-p)throw Error("Scan too short");
    let index=0;
    for(let i=0;i<length;i++){
      let bits=0,byte;
      do{
        if(bits>21)throw Error("Invalid scan point");
        byte=view.getUint8(p++);
        index+=(byte&127)<<bits;bits+=7;
      }while(byte>=128);
      if(index>=309*320*128)throw Error("Invalid scan bounds");
      // Coordinates in half millimetres.
      vertices[count++]=(Math.floor(index/128)%320-160)*5;
      vertices[count++]=(Math.floor(index/(320*128))-276)*6;
      vertices[count++]=(index%128-60)*5;
      vertices[count++]=tissue;
    }
  }
  if(p!==view.byteLength)throw Error("Scan contains extra data");
  return vertices.subarray(0,count);
}

const vertex=`#version 300 es
precision highp float;
layout(location=0) in vec4 samplePoint;
uniform vec2 screen;
uniform float time,unit;
out vec4 ink;
const vec4 tissue[8]=vec4[8](
  vec4(.74,.69,.59,.16),vec4(.65,.61,.57,.10),vec4(.94,.38,.22,.53),
  vec4(.68,.63,.57,.17),vec4(.73,.43,.39,.29),vec4(.76,.72,.59,.35),
  vec4(.84,.24,.14,.22),vec4(.78,.44,.32,.11));
void main(){
  vec3 p=samplePoint.xyz*.5;
  int tag=int(samplePoint.w);
  float beat=pow(.5+.5*cos(time*5.35),4.);
  vec3 centre=vec3(41.,-318.,49.);
  if(tag==6)p=mix(p,centre,.091*beat);
  if(tag==4)p.y+=3.7*sin(1.3*time)*smoothstep(200.,370.,-p.y);
  float sweep=98.-mod(245.*time+60.,1012.);
  float d=abs(p.y-sweep);
  float wave=exp(-.0011*d*d);
  float line=1.-smoothstep(0.,5.,d);
  float angle=.54*sin(.66*time-.74);
  float x=p.x*cos(angle)+p.z*sin(angle),z=p.z*cos(angle)-p.x*sin(angle);
  float y=p.y+348.-.115*z;
  float tilt=.055*sin(.53*time);
  float size=unit*(.98+z*.00043);
  vec2 xy=mat2(cos(tilt),sin(tilt),-sin(tilt),cos(tilt))*vec2(x,y);
  gl_Position=vec4((2.*xy*size)/screen,0.,1.);
  gl_PointSize=clamp((3.15+1.5*wave)*size,1.25,9.);
  ink=tissue[tag];
  float fade=smoothstep(-797.,-565.,p.y)*.80+.20;
  float light=smoothstep(-105.,110.,z);
  ink.a*=fade*(.20+1.07*light+.6*wave+.95*line);
  ink.rgb *= .74+.52*light;
  ink.rgb+=mix(vec3(.0,.0,.0),vec3(.65,.98,1.),.62*line);
  if(tag==6){
    float wall=smoothstep(-14.,96.,z);
    ink.rgb*=.56+.46*wall;
    ink.rgb+=vec3(.04,.19,.08)*wall*wall;
    ink.a*=.93+.23*beat;
  }
  if(tag==2){
    float edge=(mod(450.*time+116.,1220.)+p.y-118.)/60.;
    float streak=exp(-edge*edge);
    ink.rgb+=vec3(.12,.57,.66)*streak;
    ink.a+=.3*streak;
  }
  if(tag==2||tag==6)ink.rgb+=vec3(0.,.36,.18)*wave;
  else ink.rgb+=vec3(.16,.29,.16)*wave+vec3(.5)*line;
}`;
const fragment=`#version 300 es
precision highp float;
in vec4 ink;
out vec4 colour;
void main(){
  vec2 uv=gl_PointCoord*2.-1.;
  float alpha=1.-smoothstep(.03,.97,dot(uv,uv));
  colour=vec4(ink.rgb,ink.a*alpha);
}`;

function renderer(canvas,points){
  const gl=canvas.getContext("webgl2",{alpha:true,antialias:false,depth:false,powerPreference:"low-power"});
  if(!gl)return raster(canvas,points);
  const program=gl.createProgram();
  for(const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
    const shader=gl.createShader(type);
    gl.shaderSource(shader,source);gl.compileShader(shader);
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,points,gl.STATIC_DRAW);
  gl.vertexAttribPointer(0,4,gl.SHORT,false,0,0);gl.enableVertexAttribArray(0);
  gl.enable(gl.BLEND);gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
  const location=name=>gl.getUniformLocation(program,name);
  const size=location("screen"),time=location("time"),unit=location("unit");
  return {
    draw(t,w,h,scale){
      gl.viewport(0,0,w,h);gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform2f(size,w,h);gl.uniform1f(unit,scale);gl.uniform1f(time,t);
      gl.drawArrays(gl.POINTS,0,points.length/4);
    },
    dispose(){
      gl.deleteBuffer(buffer);gl.deleteProgram(program);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  };
}

// The same coordinates remain usable when WebGL is disabled.
function raster(canvas,points){
  const ctx=canvas.getContext("2d");
  const palette=[[42,108,147],[59,148,169],[246,126,68],[161,170,211],[60,210,216],[156,245,255],[255,87,47],[190,117,80]];
  let bitmap;
  return {
    draw(t,w,h,scale){
      if(!bitmap||bitmap.width!==w||bitmap.height!==h)bitmap=ctx.createImageData(w,h);
      const bytes=bitmap.data;
      bytes.fill(0);
      const a=.54*Math.sin(.66*t-.74),s=Math.sin(a),c=Math.cos(a);
      for(let i=0;i<points.length;i+=4){
        const x=points[i]*.5,y=points[i+1]*.5,z=points[i+2]*.5;
        const xf=Math.round(w/2+(x*c+z*s)*scale),yf=Math.round(h/2-(y+348-(z*c-x*s)*.115)*scale);
        if(xf<0||xf>=w||yf<0||yf>=h)continue;
        const pos=(yf*w+xf)*4,tag=points[i+3];
        const light=Math.abs(y-98+210*t%1012)<18?1.85:1;
        for(let k=0;k<3;k++)bytes[pos+k]=palette[tag][k]*light;
        bytes[pos+3]+=((tag===0||tag===1)?48:109)*light;
      }
      ctx.putImageData(bitmap,0,0);
    },dispose(){}
  };
}

export function startScan(host){
  const canvas=document.createElement("canvas");
  canvas.setAttribute("aria-hidden","true");
  let stopped=false,animation,view;
  function stop(immediate=false){
    if(stopped)return;
    stopped=true;cancelAnimationFrame(animation);
    const remove=()=>{canvas.remove();view?.dispose();};
    if(immediate||!canvas.isConnected)remove();
    else{canvas.style.opacity="0";setTimeout(remove,470);}
  }
  samples??=loadScan().catch(error=>{samples=undefined;throw error;});
  samples.then(points=>{
    if(stopped||!host.isConnected)return;
    view=renderer(canvas,points);
    host.append(canvas);
    let last=-100;
    const start=performance.now();
    function draw(time){
      if(stopped||!canvas.isConnected)return;
      animation=requestAnimationFrame(draw);
      if(time-last<38)return;
      last=time;
      const width=host.clientWidth,height=host.clientHeight;
      if(width<1||height<1)return;
      const ratio=Math.min(devicePixelRatio,1.7,1330/Math.max(width,height));
      const w=Math.round(width*ratio),h=Math.round(height*ratio);
      if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}
      view.draw((time-start)/1000,w,h,Math.min(w/645,h/926));
      canvas.style.opacity="1";
    }
    draw(start);
  }).catch(()=>stop(true)); // The full scene and its clocks load independently.
  return stop;
}
