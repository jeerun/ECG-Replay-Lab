// Hosted builds fill this registry with the two SHA-256 digests for each
// lossless mesh. Local and offline views already have the original assets.
const packedSurfaces={};
const surfaces=new Map();

async function download(url){
  const response=await fetch(url);
  if(!response.ok)throw Error("Anatomical geometry is unavailable.");
  return response.arrayBuffer();
}

async function verify(bytes,expected){
  const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  if(Array.from(hash,x=>x.toString(16).padStart(2,"0")).join("")!==expected)throw Error("Unexpected surface.");
  return bytes;
}

function base64(bytes){
  if(bytes.toBase64)return bytes.toBase64();
  let text="";
  for(let i=0;i<bytes.length;i+=8192)text+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return btoa(text);
}

function decimal(n){
  // Restore the original atlas spelling, including signed zero.
  if(n===-8388608)return "-0.0";
  if(n%100000===0)return (n/100000)+".0";
  if(Math.abs(n)<10)return n+"e-05";
  return String(n/100000);
}

// Only called after authenticating the compact bytes against the local registry.
// The output must also match the original downloaded surface, byte for byte.
async function unpack(compressed){
  const input=new Blob([compressed]).stream().pipeThrough(new DecompressionStream("gzip"));
  const data=new Uint8Array(await new Response(input).arrayBuffer());
  let i=data.indexOf(10)+1,pos=0;
  const [size,blocks]=JSON.parse(new TextDecoder().decode(data.subarray(0,i-1)));
  const result=new Uint8Array(size),encoder=new TextEncoder();
  function emit(bytes){result.set(bytes,pos);pos+=bytes.length;}
  for(const [kind,n,stride] of blocks){
    if(kind==="bytes"){emit(data.subarray(i,i+n));i+=n;continue;}
    const scaled=kind==="decimal",values=scaled?new Int32Array(n):new Uint16Array(n);
    for(let j=0;j<n;j++){
      let d=data[i+j]|data[i+n+j]<<8;
      if(scaled)d|=data[i+n*2+j]<<16;
      const value=d+(j<stride?0:values[j-stride]);
      values[j]=scaled?(value<<8)>>8:value;
    }
    i+=n*(scaled?3:2);
    const bytes=new Uint8Array(values.buffer);
    if(kind==="words")emit(bytes);
    else if(kind==="base64")emit(encoder.encode(base64(bytes)));
    else if(kind==="indices")emit(encoder.encode(values.join(",")));
    else if(scaled)emit(encoder.encode(Array.from(values,decimal).join(",")));
    else throw Error("Unsupported geometry encoding.");
  }
  if(pos!==size||i!==data.length)throw Error("Invalid surface length.");
  return result.buffer;
}

async function load(url){
  const entry=packedSurfaces[url.pathname.split("/").pop()];
  if(!entry||!globalThis.crypto?.subtle)return download(url);
  const [path,packed,original]=entry;
  if(globalThis.DecompressionStream){
    try{
      const bytes=await verify(await download(new URL(path,url)),packed);
      return await verify(await unpack(bytes),original);
    }catch{
      // A stale edge cache or unsupported codec must not block the study.
    }
  }
  return verify(await download(url),original);
}

// Coalesce concurrent downloads. Give each scene an independent copy before
// it builds mutable positions, indices or normals.
export async function surfaceBytes(name){
  const url=new URL(name,import.meta.url);
  if(!surfaces.has(url.href)){
    const task=load(url).catch(error=>{surfaces.delete(url.href);throw error;});
    surfaces.set(url.href,task);
  }
  return (await surfaces.get(url.href)).slice(0);
}
