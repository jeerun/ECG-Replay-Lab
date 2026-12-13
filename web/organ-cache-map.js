// Each cell is a cold two-request experiment. X writes the slot, Y reads
// it. Its octal digit is the three writer decisions returned by the guest.
import {requireEvidence as check,matchesValue,sameKeys} from "./native-pair.js";
import {sha256} from "./organ-data.js";
import {pidOK} from "./organ-guest.js";
import {cacheSource,cacheRow} from "./organ-cache-guest.js";
import {keys,resolveSequence,sequenceSchema} from "./organ-trace.js";

export const mapSchema="ecg-qnx-cache-map/v1";
export const mapFile="qnx-cache-map.json";
const mapDigest="9bb342c93b84f600ad4efde179d95ba449f2ffed4d4bdb55126dad254bb8a382";
const chunk=5000;
const grids={
  heart:[["heart"],211,4],
  lungs:[["lungs/symmetric","lungs/obstructed"],251,20],
  brain:[["brain/low","brain/high"],211,4]
};
export const widgets=Object.keys(grids);
const validSHA=s=>typeof s==="string" && /^[a-f0-9]{64}$/.test(s);

export function gridReadings(data,widget){
  const [sources,rows,step]=grids[widget];
  const requests=sources.flatMap(signal=>Array.from({length:rows},(_,i)=>({signal,requested_ms:i*step})));
  return resolveSequence(data,{schema:sequenceSchema,requests});
}

function grid(data,widget,offset){
  const [sources,rows,step]=grids[widget];
  const readings=gridReadings(data,widget);
  const n=readings.length;
  return {widget,readings,n,rows,offset,step,sources,mask:new Uint8Array(n*n),
    failures:{text:[],time:[],identity:[]}};
}

export async function readCacheMap(data,raw,bundled=false,digest=sha256,progress=()=>{}){
  const error="Could not verify the QNX pair map.";
  check(typeof raw==="string" && raw.length<=1024*1024,error);
  const text=raw.replace(/\r\n/g,"\n");
  if(bundled)check(await digest(text)===mapDigest,"The bundled QNX pair map changed.");
  const record=JSON.parse(text);
  check(sameKeys(record,{schema:0,source_sha256:0,cross_built_elf_sha256:0,guest_elf_sha256:0,batches:0}) &&
    record.schema===mapSchema && matchesValue(cacheSource,record.source_sha256),error);
  const {guest_elf_sha256:elf,batches}=record;
  check(validSHA(elf) && elf===record.cross_built_elf_sha256 && Array.isArray(batches),error);
  const planes={};
  let total=0,number=0,encoded=[];
  for(const widget of widgets){
    const plane=grid(data,widget,total);
    planes[widget]=plane;
    total+=plane.n**2;
  }
  check(batches.length===Math.ceil(total/chunk),error);
  for(const plane of Object.values(planes)){
    const {readings,n,offset,failures,mask}=plane;
    const first=readings.map(item=>cacheRow(item,true)),second=readings.map(item=>cacheRow(item,false));
    for(let pos=0;pos<mask.length;pos++){
      const x=pos%n,y=Math.floor(pos/n),flat=offset+pos,index=flat%chunk;
      const size=Math.min(chunk,total-number*chunk);
      const batch=batches[number];
      if(!index){
        check(sameKeys(batch,{header:0,writers:0,stdout_sha256:0}) &&
          validSHA(batch.stdout_sha256) && typeof batch.writers==="string" && batch.writers.length===size &&
          Array.isArray(batch.header) && batch.header.length===4 && batch.header[0]==="SYSTEM QNX 8.0.0 x86pc" &&
          batch.header[1]==="ELF "+elf && typeof batch.header[3]==="string",error);
        const [name,pid,caller,server,channel,count,...rest]=batch.header[3].split(" ");
        check(name==="CACHE1" && [pid,caller,server].every(pidOK) && caller!==server &&
          /^(0|[1-9]\d{0,9})$/.test(channel) && count===String(2*size) && !rest.length,error);
        encoded=[String(2*size)];
      }
      encoded.push(first[x],second[y]);
      const a=readings[x],b=readings[y],label=a.text===b.text;
      const same=a.shown.pid===b.shown.pid && a.shown.waveform===b.shown.waveform && a.shown.index===b.shown.index;
      const expected=Number(label) | (Number(label && a.requested_ms===b.requested_ms)<<1) | (Number(same)<<2);
      const bits=batch.writers.charCodeAt(index)-48;
      if(bits!==expected)throw Error("Cache reply differs in batch "+(number+1)+", pair "+(index+1)+".");
      mask[pos]=bits;
      if(x!==y && bits)for(let i=0;i<keys.length;i++)if(bits & (1<<i))failures[keys[i]].push(pos);
      if(index===size-1){
        const hash=await digest(encoded.join("\n")+"\n");
        check(batch.header[2]==="ROWS "+hash,"Different input digest in batch "+(number+1)+".");
        progress(++number,batches.length);
      }
    }
  }
  check(number===batches.length,error);
  return {text,elf,batches,planes,total};
}

export function mapCase(map,widget,key,position){
  check(widgets.includes(widget) && keys.includes(key),"Choose a widget and a cache key.");
  const {n,readings,offset,mask}=map.planes[widget];
  check(Number.isInteger(position) && position>=0 && position<mask.length,"Choose a pair on the map.");
  const x=position%n,y=Math.floor(position/n),global=offset+position;
  const reused=!!(mask[position] & (1<<keys.indexOf(key)));
  const first=readings[x],target=readings[y],reply=reused?first:target;
  const requests=[first,target].map(({signal,requested_ms})=>({signal,requested_ms}));
  const batch=Math.floor(global/chunk),record=map.batches[batch],pair=global%chunk;
  return {key,widget,position,x,y,first,target,reply,reused,passed:!reused || x===y,global,
    input:{schema:sequenceSchema,requests},batch,pair,record,pid:record.header[3].split(" ")[1]};
}

export function mapPosition(plane,input){
  if(input?.requests?.length!==2)return -1;
  const [x,y]=input.requests.map(r=>plane.readings.findIndex(a=>a.signal===r.signal && a.requested_ms===r.requested_ms));
  return x<0 || y<0?-1:y*plane.n+x;
}

export function mapSummary(map,key,widget=null){
  check(keys.includes(key) && (widget===null || widgets.includes(widget)),"Choose a widget and a cache key.");
  const results=(widget?[widget]:widgets).map(name=>{
    const plane=map.planes[name],wrong=plane.failures[key];
    return {widget:name,total:plane.mask.length,count:wrong.length,
      example:wrong.length?mapCase(map,name,key,wrong[0]):null};
  });
  return {key,results,total:results.reduce((n,r)=>n+r.total,0),wrong:results.reduce((n,r)=>n+r.count,0)};
}

export function mapXML(summary){
  const {results,key}=summary;
  const failures=results.filter(r=>r.count).length;
  const items=results.map(({widget,total,count,example:a})=>{
    const problem=a?`<failure type="CacheCollision" message="${count} incorrect bindings in ${total} pairs">`+
      `First counterexample: ${a.first.signal} at ${a.first.requested_ms} ms then ${a.target.signal} at ${a.target.requested_ms} ms. `+
      `Batch ${a.batch+1}, pair ${a.pair+1}.</failure>`:"";
    return `  <testcase classname="qnx.cache_map.${key}" name="${widget}">${problem}<system-out>${total-count}/${total} correct pairs</system-out></testcase>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="Cache map" tests="${results.length}" failures="${failures}" errors="0">\n`+
    items.join("\n")+"\n</testsuite>\n";
}
