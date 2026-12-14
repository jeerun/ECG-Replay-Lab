// Reconstruct a synthetic frontal view from the *received* messages.
// No network or DOM access in this module. The browser and CLI share the
// same planes, quantized output, and pulse-minus-poll definition.
import {sha256} from "./organ-data.js";

export const projectionFile="qnx-projection.json";
export const projectionHash="3e007b5e31672d25e996881764bf37b4d26e4fe3e7b16ff948422236b25a8f81";
export const projectionSize=512;
export const windows={standard:[123,43],lung:[89,30],soft:[141,28]};
const N=projectionSize,S=N*N;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));

export async function hashBytes(bytes){
  const a=await globalThis.crypto.subtle.digest("SHA-256",bytes);
  return Array.from(new Uint8Array(a),v=>v.toString(16).padStart(2,"0")).join("");
}

export async function unpackProjection(text,packed){
  if(typeof text!=="string"||text.length>8192||await sha256(text.replaceAll("\r\n","\n"))!==projectionHash)
    throw Error("Unrecognized QNX projection record.");
  const m=JSON.parse(text);
  if(packed?.byteLength!==m.pack_bytes||await hashBytes(packed)!==m.pack_sha256)
    throw Error("Unexpected projection pack. Reload the matching recording.");
  if(!globalThis.DecompressionStream)throw Error("This browser cannot open gzip projections.");
  // Authenticate the compressed input before decompression, then authenticate
  // the complete, unpacked QNX stdout against both runs and the host.
  const stream=new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"));
  const planes=new Uint8Array(await new Response(stream).arrayBuffer());
  if(planes.length!==70*S)throw Error("Incomplete projection.");
  let start=0;
  for(const {phases} of m.layers){
    const end=start+phases*S;
    for(let i=start+S;i<end;i++)planes[i]+=planes[i-S];
    start=end;
  }
  const hash=await hashBytes(planes);
  if(hash!==m.planes_sha256||hash!==m.repeat_sha256||hash!==m.host_sha256||start!==planes.length)
    throw Error("Projection parity check failed.");
  return {manifest:m,planes};
}

// Separable running sums with replicated edge samples. The first pass covers
// rows, the second works on all columns together to keep memory access local.
function filters(){
  const tmp=new Float32Array(S),sum=new Float64Array(N);
  function box(a,b,r){
    const f=1/(r*2+1);
    for(let y=0;y<S;y+=N){
      let s=a[y]*(r+1);
      for(let x=1;x<=r;x++)s+=a[y+x];
      for(let x=0;x<N;x++){
        tmp[y+x]=s*f;
        s+=a[y+Math.min(x+r+1,N-1)]-a[y+Math.max(x-r,0)];
      }
    }
    for(let x=0;x<N;x++)sum[x]=(r+1)*tmp[x];
    for(let y=N;y<=r*N;y+=N)for(let x=0;x<N;x++)sum[x]+=tmp[y+x];
    for(let y=0;y<S;y+=N){
      const hi=Math.min(y+(r+1)*N,S-N),lo=Math.max(y-r*N,0);
      for(let x=0;x<N;x++){
        b[y+x]=sum[x]*f;
        sum[x]+=tmp[hi+x]-tmp[lo+x];
      }
    }
    return b;
  }
  function blur(a,b,r){
    box(a,b,r);
    return box(b,b,r);
  }
  return {box,blur};
}

function prepareLayers(planes){
  const {box,blur}=filters();
  const slice=k=>planes.subarray(k*S,(k+1)*S);
  const floats=()=>new Float32Array(S);
  const m=floats(),b=floats(),c=floats();
  const out=[];
  function plane(fn){
    // Keep at least 1/128 of a display level. Everything is signed for lungs.
    const p=new Int16Array(S);
    for(let i=0;i<S;i++)p[i]=Math.round(fn(i)*128);
    out.push(p);
  }
  blur(slice(0),m,4);
  blur(slice(2),b,3);
  blur(slice(3),c,2);
  plane(i=>.63*m[i]+.11*b[i]+.13*c[i]);
  const bone=slice(1);
  for(let t=0;t<9;t++){
    const rib=slice(4+t);
    for(let i=0;i<S;i++)m[i]=Math.sqrt(rib[i])*.53+.195*rib[i];
    blur(m,b,1);
    plane(i=>.49*m[i]+.27*b[i]+.14*bone[i]+Math.sqrt(bone[i])*.415);
  }
  for(let t=0;t<9;t++){
    blur(slice(13+t),m,3);
    plane(i=>.055*m[i]);
  }
  for(let t=0;t<9;t++){
    blur(slice(22+t),m,4);
    plane(i=>.17*m[i]);
  }
  for(let t=0;t<13;t++){
    const airway=slice(44+t),vessel=slice(57+t);
    blur(slice(31+t),m,3);
    for(let i=0;i<S;i++){
      b[i]=(Math.sqrt(vessel[i])*1.03+.026*vessel[i]-.051*airway[i])*Math.min(1,m[i]/66);
    }
    box(b,c,2);
    plane(i=>.69*b[i]+.72*c[i]-.556*m[i]);
  }
  return out;
}

function texture(){
  // A fixed, low-amplitude display grain. It cancels exactly for equal
  // frames and is never part of the QNX data or the attenuation calculation.
  let seed=20;
  const a=new Int8Array(S);
  for(let i=0;i<S;i++){
    seed^=seed<<13;
    seed^=seed>>>17;
    seed^=seed<<5;
    a[i]=Math.round(((seed&255)+(seed>>>8&255)+(seed>>>16&255)+(seed>>>24)-510)*.019);
  }
  return a;
}

function table(center,spread){
  const a=new Float32Array(32769);
  for(let i=0;i<a.length;i++)a[i]=249/(1+Math.exp(-(i/64-160-center)/spread));
  return a;
}

export function projectionPhase(data,frame){
  // Left ventricular volume is a synchronized model lookup. Only the two
  // lung deltas come from the frame's payload. Never use wall time here.
  const {seq,samples}=frame;
  const beat=data.pulse.heart.beats[7].samples;
  const lv=beat[(seq*5)%210].lv_ml;
  return {seq,left:clamp(samples[2]/38000,0,1),right:clamp(samples[3]/38000,0,1),
    contraction:clamp((118.487232-lv)/(118.487232-63.768068),0,1)};
}

function steps(v,n){
  const a=clamp(v,0,1)*n;
  const k=Math.min(n-1,Math.floor(a));
  return [k,a-k];
}

// Model right is the viewer's left. Blend only across the mediastinal seam.
// All interpolation is between *integrated rays*, not warped screen images.
function integrate(planes,rays,side,h,keepBones,begin,end,fade){
  const [i,r]=steps(side,8),[j,l]=steps(side,12),[k,c]=steps(h,8);
  const base=planes[0],b=planes[1+i],bn=planes[2+i],d=planes[10+i],dn=planes[11+i],
    v=planes[19+k],vn=planes[20+k],g=planes[28+j],gn=planes[29+j];
  for(let y=0;y<S;y+=N){
    for(let p=y+begin;p<y+end;p++){
      const skeleton=keepBones?b[p]+(bn[p]-b[p])*r:0;
      const ray=base[p]+skeleton+d[p]+(dn[p]-d[p])*r+v[p]+(vn[p]-v[p])*c+g[p]+(gn[p]-g[p])*l;
      if(fade&&p<y+N/2+24){
        const mix=(p-y-(N/2-24)+.5)/48;
        rays[p]+=(ray-rays[p])*mix*mix*(3-2*mix);
      }else rays[p]=ray;
    }
  }
}

export function projectionEngine(raw){
  const planes=prepareLayers(raw),grain=texture(),{blur}=filters();
  const curves=Object.fromEntries(Object.entries(windows).map(([k,v])=>[k,table(...v)]));
  const rays=new Float32Array(S),exposed=new Float32Array(S),large=new Float32Array(S);
  const mid=new Float32Array(S),fine=new Float32Array(S);
  function render(phase,{bones=true,window="standard"}={},pixels=new Uint8Array(S)){
    if(!Object.hasOwn(curves,window)||pixels.length!==S)throw Error("Invalid film settings.");
    const curve=curves[window];
    integrate(planes,rays,phase.right,phase.contraction,bones,0,N/2+24,false);
    integrate(planes,rays,phase.left,phase.contraction,bones,N/2-24,N,true);
    for(let i=0;i<S;i++)exposed[i]=curve[clamp(Math.round(rays[i]*.5)+10240,0,32768)];
    blur(exposed,large,15);
    blur(exposed,mid,4);
    blur(exposed,fine,1);
    for(let i=0;i<S;i++){
      const x=exposed[i];
      const v=x+(x-large[i])*.49+(x-mid[i])*.48+(x-fine[i])*.37;
      pixels[i]=clamp(Math.round(v*.87+fine[i]*.13)+grain[i],0,255);
    }
    return pixels;
  }
  return render;
}

export function filmDifference(a,b){
  if(a.length!==S||b.length!==S)throw Error("Expected two 512 × 512 films.");
  let sum=0,peak=0,index=0,changed=0;
  for(let i=0;i<S;i++){
    const v=Math.abs(a[i]-b[i]);
    if(v>peak){peak=v;index=i;}
    sum+=v;
    if(v)changed++;
  }
  return {mean:sum/S,peak,changed,index};
}

// Signed pulse-minus-poll brightness. Zero has no tint. The neutral gray
// reference is dimmed to let changes stand out. Saturate at ±48 levels.
export function differenceRGB(a,b,out){
  for(let i=0,j=0;i<S;i++,j+=4){
    const delta=a[i]-b[i],w=Math.min(1,Math.abs(delta)/48);
    const gray=(a[i]+b[i])*.16*(1-w);
    out[j]=Math.round(gray+(delta>=0?255:68)*w);
    out[j+1]=Math.round(gray+(delta>=0?168:193)*w);
    out[j+2]=Math.round(gray+(delta>=0?76:255)*w);
    out[j+3]=255;
  }
  return out;
}

export function filmProfile(a,b,y,seqE,seqP){
  if(!Number.isInteger(y)||y<0||y>=N)throw Error("Expected a row number between 0 and 511.");
  const rows=["x,y,pulse_sequence,poll_sequence,pulse_u8,poll_u8,pulse_minus_poll"];
  for(let x=0;x<N;x++){
    const i=y*N+x;
    rows.push([x,y,seqE,seqP,a[i],b[i],a[i]-b[i]].join(","));
  }
  return rows.join("\n")+"\n";
}

export function rejoined(run){
  // First common display sample after both backups have delivered at least
  // one message. The later receipt must still precede either next receipt.
  const {E,P}=run.workers;
  const start=Math.max(E.first.received,P.first.received);
  for(let i=0;i<E.frames.length;i++){
    const a=E.frames[i],b=P.bySeq.get(a.seq);
    if(!b||a.id!=="E"||b.id!=="P")continue;
    const ns=Math.max(a.received,b.received);
    if(ns<start||ns>=(E.frames[i+1]?.received??Infinity))continue;
    const j=P.frames.indexOf(b);
    if(j>=0&&ns<(P.frames[j+1]?.received??Infinity))return {ns,seq:a.seq};
  }
  return null;
}

// Shared visual gate. Only fixed recording identifiers and bounded integers
// reach the XML. A caller can distinguish an unchecked budget from a match.
export function pixelGate({recording,which,seqE,seqP,peak,changed,max}){
  if(!["A","B","K","K2","T","T2","local"].includes(recording)||
    !["early","late"].includes(which)||
    [seqE,seqP,peak,changed,max??0].some((v,i)=>!Number.isInteger(v)||v<0||v>[419,419,255,S,255][i]))
    throw Error("Invalid pixel check.");
  const pass=max===null||peak<=max;
  const failure=pass?"":`<failure message="Maximum absolute difference ${peak} exceeds ${max}">${changed} changed pixels</failure>`;
  const xml=`<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="QNX projection" tests="1" failures="${+!pass}">
  <testcase classname="projection.${recording}.${which}" name="pulse-${seqE}-poll-${seqP}">${failure}</testcase>
</testsuite>\n`;
  return {pass,xml};
}
