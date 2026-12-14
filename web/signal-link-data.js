// Two QNX publishers share a logical replay clock. Host reconstruction
// never treats lung volume or an aortic loopback as measured oxygen.
import {matchesValue,sameKeys,requireEvidence as check} from "./native-pair.js";
import {sha256,sources} from "./organ-data.js";
import {parseKernelRows} from "./continuity-kernel.js";
import {clockOK,pidOK} from "./organ-guest.js";
import {probes,faultBook,sensorCode,observe,reference,inspectPacket,encodePacket,toDigit,human,full} from "./organ-sensor-data.js";

export const linkFile="qnx-signal-links.json",maxLinkBytes=4000000;
export const linkHash="bbcd01319d8014f3896b0be7f6b505fbc590d2da8d8072cbacb766831bc1df88",sourcePin="bb7a52c36f12c30de7669a7276142d62cf36c5361c0d1878ce9cccb9710636c2",guardPin="df9498aad24df575b6fb35cc64bd6795dc6fc908296a606c01df78878ac63807";
export const endMs=8396,step=4,opticalStep=84;
export const channels=[...probes,{id:"oxygen",name:"Wrist SpO₂",units:"%",step:opticalStep,lag:0,color:"#79dfed"}];
export const joins=[
  {name:"Brain & aorta",id:"phase",slots:[0,1]},
  {name:"Aorta to wrist",id:"wrist",slots:[4]},
  {name:"Aorta to ankle",id:"ankle",slots:[5]},
  {name:"Left & right lung",id:"lungs",slots:[2,3]},
  {name:"Wrist & SpO₂",id:"oxygen",slots:[6]}
];
export const linkOf=[0,0,3,3,1,2,4];
export const events=[...faultBook,
  {id:"binding",start:6720,end:6804,slot:6,title:"Wrong wrist ID",
    detail:"The oxygen sample points one beat back. Both percentages are 98%."},
  {id:"contact",start:7560,end:7812,slot:6,title:"Contact lost",
    detail:"Three consecutive optical packets carry an invalid quality flag. Hide the value until contact returns."}
];
export const MATCH=0,INPUT=1,BINDING=2,PREROLL=4,UPSTREAM=8;
export const linkLabels={0:"Match",1:"Check input",2:"Wrong ID",4:"Warming up",8:"Source failed"};
export const blocked=result=>result!==MATCH&&result!==PREROLL;
export const opticalAt=ms=>ms-ms%opticalStep;
export const sourceMs=(ms,k)=>ms-ms%channels[k].step-channels[k].lag;
export const eventAt=ms=>events.find(e=>e.start<=ms&&ms<e.end);

export function linkCode(guard,tables,source){
  // Reuse the original producer and packet checker verbatim. Keep their
  // recorded source file intact so the 105 s evidence stays reproducible.
  const prefix=sensorCode(guard,tables).split("\n#ifdef __QNXNTO__\n")[0]
    .replace(/^static struct flags logbook\[N\];\n/m,"")
    .replace(/^static const char \*const profiles\[\] = .+;\n/m,"").trimEnd();
  const marker='#include "sensor_core.h"';
  check(prefix.endsWith("return f;\n}")&&source.split(marker).length===2,"Unexpected guard source.");
  return source.replaceAll("\r\n","\n").replace(marker,()=>prefix);
}

export function opticalPacket(ms,mode){
  const n=Math.floor(ms/opticalStep),wrong=mode==="faults"&&n===80;
  const pct=[98,99,99,98,97,96,97,98,98,97][Math.floor(n/10)];
  return {seq:n,wristId:n*7-(wrong?70:0),pct,valid:mode==="faults"&&n>=90&&n<93?0:1};
}

function delayed(rows,frame,k){
  if(frame.masks[k])return INPUT;
  const ms=sourceMs(frame.ms,k);
  if(ms<0)return PREROLL;
  const a=rows[ms/step],b=frame.seen[k];
  if(a.masks[1])return UPSTREAM;
  const p=a.seen[1];
  return p.pid===b.pid&&p.row===b.row&&p.q===b.q?MATCH:BINDING;
}

export function joinFrame(rows,frame){
  const {masks:m,seen:s,ms,o}=frame,stamp=opticalAt(ms);
  const head=m[0]||m[1]?INPUT:s[0].row===s[1].row?MATCH:BINDING;
  const chest=m[2]||m[3]?INPUT:s[2].seq===s[3].seq&&s[2].row===s[3].row?MATCH:BINDING;
  const wrist=delayed(rows,frame,4),ankle=delayed(rows,frame,5);
  // Bind to the wrist at the optical publication. Later 4 ms repaints
  // can legitimately contain a newer wrist ID.
  const pair=stamp===ms?frame:rows[stamp/step];
  const upstream=stamp===ms?wrist:pair.results[1];
  const band=m[6]?INPUT:upstream===PREROLL?PREROLL:upstream!==MATCH?UPSTREAM:
    o.wristId!==pair.seen[4].seq?BINDING:MATCH;
  return [head,wrist,ankle,chest,band];
}

export function makeRows(tables,mode){
  check(mode==="faults"||mode==="clean","Unknown signal profile.");
  const rows=[];
  for(let ms=0;ms<=endMs;ms+=step){
    const expected=probes.map((_,k)=>reference(tables,ms,k));
    const seen=expected.map((p,k)=>observe(tables,ms,mode,k,p));
    const masks=expected.map((p,k)=>inspectPacket(p,seen[k]));
    const o=opticalPacket(ms,mode),ref=opticalPacket(ms,"clean");
    masks.push((o.seq!==ref.seq?8:0)|(o.pct!==ref.pct?32:0)|(o.valid!==1?64:0));
    const frame={ms,expected,seen,masks,o,ref};
    frame.results=joinFrame(rows,frame);
    rows.push(frame);
  }
  return rows;
}

export function rowText(row){
  const {o}=row;
  return [row.ms,...row.seen.map(encodePacket),[o.seq,o.wristId,o.pct,o.valid].join(":"),...row.masks,...row.results].join(" ");
}

export function displayMatches(row,k){
  if(k===6)return row.o.pct===row.ref.pct;
  return Boolean(row.seen[k]&&toDigit(row.seen[k].q)===toDigit(row.expected[k].q));
}

// Which joins would a display release if it skipped the cross-source
// checks? The optical packet's local test does not check its foreign ID.
export function allowed(row,index,policy){
  if(row.results[index]===PREROLL)return false;
  if(policy==="linked")return row.results[index]===MATCH;
  const slots=joins[index].slots;
  if(policy==="fields")return slots.every(k=>row.masks[k]===0);
  if(policy==="numbers")return slots.every(k=>displayMatches(row,k));
  throw Error("Unknown display policy.");
}

// The two senders may block in either order. Match a send by the actual
// receive ID, then the receiver's fixed join order and the reply target.
// Both clocks are local to this run. Never subtract trace time from stdout.
function kernelRows(run,raw){
  const {events,hz,packets}=parseKernelRows(raw,{pid:+run.server,workers:[
    {pid:+run.bus,id:"sensors"},{pid:+run.band,id:"optical"}
  ]},1200000);
  const pending=new Map(),waiting=new Map();
  let n=0;
  function take(){
    while(events[n]?.name==="SND_MESSAGE"){
      const send=events[n++];
      check(send.id==="S"&&!pending.has(send.tag)&&pending.size<2,"Unexpected QNX sender or duplicate receive ID.");
      const wait=events[n++];
      check(["THSEND","THREPLY"].includes(wait?.name)&&wait.id!=="S"&&!waiting.has(wait.id)&&
        ![...pending.values()].some(p=>p.wait.id===wait.id),"Missing or duplicate QNX sender state.");
      pending.set(send.tag,{send,wait});
    }
    return events[n++];
  }
  function receive(id,rcvid){
    const tag="rcvid:0x"+rcvid.toString(16).padStart(8,"0");
    const found=take(),pair=pending.get(tag);
    check(pair?.wait.id===id&&found?.name==="REC_MESSAGE"&&found.id==="S"&&found.tag===tag&&!waiting.has(id),
      "Unexpected QNX receipt for "+id+" "+tag+".");
    pending.delete(tag);
    waiting.set(id,{...pair,receive:found});
  }
  function reply(id){
    const found=take(),pair=waiting.get(id);
    check(found?.name==="REPLY_MESSAGE"&&found.id===id&&pair&&found.cycles>pair.send.cycles,
      "Unexpected QNX reply to "+id+".");
    waiting.delete(id);
    return {...pair,reply:found,span:Math.round((found.cycles-pair.send.cycles)*1e9/hz)};
  }
  for(const row of run.rows){
    receive("sensors",row.busId);
    if(row.opticalId){
      receive("optical",row.opticalId);
      row.bandIPC=reply("optical");
    }else row.bandIPC=run.rows[opticalAt(row.ms)/step].bandIPC;
    row.busIPC=reply("sensors");
  }
  check(n===events.length&&n===8800&&!pending.size&&!waiting.size,"Incomplete or unexpected QNX messages.");
  return {hz,packets,count:n};
}

const invalid="The QNX signal recording did not match the reference. Reload the original files.";
const digestOK=x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
export async function verifyLinks(raw,guard,tables,{digest=sha256,bundled=true}={}){
  check(typeof raw==="string"&&raw.length<=maxLinkBytes&&typeof guard==="string"&&guard.length<18000,invalid);
  const text=raw.replaceAll("\r\n","\n"),original=guard.replaceAll("\r\n","\n");
  const hash=await digest(text);
  check((!bundled||hash===linkHash)&&await digest(original)===guardPin,invalid);
  const d=JSON.parse(text);
  check(sameKeys(d,{schema:0,inputs:0,source:0,source_sha256:0,program_sha256:0,elf_sha256:0,runs:0})&&
    d.schema==="ecg-signal-links/v1"&&typeof d.source==="string"&&d.source.length<20000&&
    d.source_sha256===sourcePin&&await digest(d.source)===sourcePin&&digestOK(d.elf_sha256)&&
    Array.isArray(d.runs)&&d.runs.length===2&&matchesValue(d.inputs,Object.fromEntries(
      Object.values(sources).map(s=>[s.file,s.sha256]))),invalid);
  const code=linkCode(original,tables,d.source);
  check(await digest(code)===d.program_sha256,invalid);
  const pids=new Set(),runs={};
  let end=0n;
  for(const [j,mode] of ["faults","clean"].entries()){
    const rec=d.runs[j];
    check(sameKeys(rec,{stdout:0,sha256:0,kernel:0})&&typeof rec.stdout==="string"&&
      rec.stdout.length<710000&&await digest(rec.stdout)===rec.sha256,invalid);
    const t=rec.kernel;
    check(sameKeys(t,{kev_sha256:0,decoded_sha256:0,events_sha256:0,events:0})&&
      digestOK(t.kev_sha256)&&digestOK(t.decoded_sha256)&&typeof t.events==="string"&&
      t.events.length<=1200000&&await digest(t.events)===t.events_sha256,invalid);
    const lines=rec.stdout.split("\n");
    check(lines.length===2105&&lines[0]==="SYSTEM QNX 8.0.0 x86pc"&&lines[1]==="ELF "+d.elf_sha256&&
      lines.at(-1)===""&&lines.at(-2)==="END",invalid);
    const head=lines[2].split(" ");
    const [label,v,profile,server,bus,ch,band,och,count,samples,start]=head;
    check(head.length===11&&label==="LINKS"&&v==="1"&&profile===mode&&[server,bus,band].every(pidOK)&&
      [ch,och].every(s=>s==="0"||pidOK(s))&&ch!==och&&count==="2100"&&samples==="100"&&
      clockOK(start)&&BigInt(start)>end,invalid);
    for(const pid of [server,bus,band])pids.add(pid);
    const rows=makeRows(tables,mode);
    let last=0;
    rows.forEach((row,i)=>{
      const line=lines[i+3],[busId,bandId,stamp]=line.split(" ").slice(-3);
      check(pidOK(busId)&&(i%21===0?pidOK(bandId)&&bandId!==busId:bandId==="0")&&
        clockOK(stamp)&&Number(stamp)>=last&&Number(stamp)<20000000000&&line===[rowText(row),busId,bandId,stamp].join(" "),
        "Unexpected QNX "+mode+" receipt at "+row.ms+" ms.");
      row.busId=+busId;row.opticalId=+bandId;
      row.ns=last=Number(stamp);
      row.line=i+4;
    });
    end=BigInt(start)+BigInt(last);
    runs[mode]={server,bus,ch,band,och,start,elapsed:last,mode,rows,lines,sha256:rec.sha256};
    runs[mode].kernel=kernelRows(runs[mode],t.events);
  }
  check(pids.size===6,invalid);
  return {text,hash,code,runs,elf:d.elf_sha256};
}

export function linkPosition(params){
  const raw=params.get("ms")??"6720",ms=Number(raw);
  const slot=channels.findIndex(c=>c.id===(params.get("channel")??"oxygen"));
  const mode=params.get("mode")??"faults",policy=params.get("policy")??"linked";
  check(Number.isInteger(ms)&&ms>=0&&ms<=endMs&&ms%4===0&&String(ms)===raw&&slot>=0&&
    ["clean","faults"].includes(mode)&&["linked","fields","numbers"].includes(policy),"Unknown signal replay position.");
  const display=params.get("display")??"timeline";
  check(display==="timeline"||display==="pairs","Unknown signal display.");
  return {ms,slot,mode,policy,display};
}
export function linkParams({ms,slot,mode,policy,display}){
  const params=new URLSearchParams({view:"sensors",replay:"sync",ms,channel:channels[slot].id,mode});
  if(display==="pairs")params.set("display",display);
  if(policy!=="linked")params.set("policy",policy);
  return params;
}

export function relationAt(row,k){
  if(k===6)return {k:4,ms:opticalAt(row.ms)};
  if(k===4||k===5)return {k:1,ms:sourceMs(row.ms,k)};
  const peer=[1,0,3,2][k];
  return {k:peer,ms:sourceMs(row.ms,k)};
}

// Jump from an affected consumer to the actual publication it should have
// joined. Negative origins are unavailable until the history buffer fills.
export function latestGood(rows,ms,k){
  const dt=channels[k].step;
  for(let t=sourceMs(ms,k)+channels[k].lag-dt;t>=0;t-=dt){
    const r=rows[t/step];
    if(r.results[linkOf[k]]===MATCH)return t;
  }
  return null;
}

export function leakList(run,policy){
  const spans=[];
  for(const [index,j] of joins.entries()){
    let span=null;
    for(const r of run.rows){
      if(!blocked(r.results[index])||!allowed(r,index,policy)){span=null;continue;}
      if(!span){
        span={index,start:r.ms,end:r.ms,slot:j.slots.find(k=>r.masks[k])??j.slots[0]};
        spans.push(span);
      }
      span.end=r.ms+step;
    }
  }
  return spans.sort((a,b)=>a.start-b.start||a.index-b.index);
}

export function describe(rows,r,k){
  const sec=ms=>(ms/1000).toFixed(3)+" s";
  const result=r.results[linkOf[k]],bad=blocked(result),peer=relationAt(r,k);
  const a=r.seen[k],expected=r.expected[k],at=sourceMs(r.ms,k);
  const info=(title,text,one,x,two,y)=>({title,text,one,x,two,y,peer});
  if(result===PREROLL)return info("Waiting for history","The source falls before the start of the replay. Wait for a complete pair.",
    "Source time",sec(k===6?-48:at),"First pair",sec(k===6?84:channels[k].lag));
  if(k===6){
    const {o,ref}=r;
    if(!o.valid){
      const last=latestGood(rows,r.ms,6);
      return info("Wrist contact lost","The quality flag is off. The last valid percentage stays hidden until a new valid packet arrives.",
        "Last good sample",last===null?"None":sec(last),"Time since then",last===null?"—":(r.ms-last)+" ms");
    }
    const delta=(ref.wristId-o.wristId)*12;
    const message=result===BINDING?
      ["Right value, wrong beat","The oxygen reading matches the expected "+o.pct+"%. Its wrist ID is one beat ("+delta+"\u00a0ms) too old."]:
      result===UPSTREAM?["Wrist check failed","The oxygen packet is valid on its own. Its wrist source failed, so the pair is withheld."]:
      ["Oxygen tag matches","The simulated "+o.pct+"% reading is tied to the wrist at "+sec(peer.ms)+". Newer wrist updates can arrive in between."];
    return info(...message,"Wrist ID received","#"+o.wristId,"Wrist ID expected","#"+ref.wristId);
  }
  if(k===4||k===5){
    const ch=channels[k],name=k===4?"wrist":"ankle";
    const src=rows[at/step]?.seen[1];
    if(!a)return info("Ankle packet missing","A new ankle packet was due. The old value is hidden to keep it from looking current.",
      "Expected ID","#"+expected.seq,"Last good sample",sec(latestGood(rows,r.ms,k)));
    if(r.masks[k])return info("One beat late","The "+name+" value still reads "+human(a.q)+" mmHg. The sample ID is "+((expected.seq-a.seq)*ch.step)+" ms behind.",
      "Received ID","#"+a.seq,"Expected ID","#"+expected.seq);
    if(result===UPSTREAM)return info("Aorta update missing","The "+name+" packet passed its own checks. Its aortic source was frozen "+ch.lag+" ms upstream.",
      "Aorta ID received","#"+src.seq,"Expected ID","#"+(at/4));
    return info("Delayed copy matches","The "+name+" loopback repeats an aortic sample after "+ch.lag+" ms. This is a software delay.",
      "Aorta at "+sec(at),human(src.q)+" mmHg",(k===4?"Wrist":"Ankle")+" at "+sec(at+ch.lag),human(a.q)+" mmHg");
  }
  if(k===2||k===3){
    const l=r.seen[2],b=r.seen[3],slot=r.masks[2]?2:3;
    if(!bad)return info("Both lungs in step","Left and right volume changes share a breath sample. Together they add up to "+human(l.q+b.q)+" mL.",
      "Left lung",human(l.q)+" mL","Right lung",human(b.q)+" mL");
    const s=r.seen[slot],ref=r.expected[slot];
    if(s.slot!==slot)return info("Left and right swapped","The total still looks correct. Each channel came from the other side, so the pair is withheld.",
      "Left received","Right lung","Right received","Left lung");
    if(s.row!==ref.row)return info("Breath clock drift","Both sides used a 5.04 s reset. The breathing model repeats every 5.00 s.",
      "Received row","#"+s.row,"Expected row","#"+ref.row);
    return info("One bit changed","The right volume is off by 0.00000001 mL. A rounded display hides the test fault.",
      "Received mL",full(s.q),"Expected mL",full(ref.q));
  }
  if(bad){
    if(r.masks[0])return info("Wrong brain source","The brain pressure came from a different test worker. It cannot be paired with this aortic sample.",
      "Received PID",String(r.seen[0].pid),"Expected PID",String(r.expected[0].pid));
    return info("Aorta stopped updating","The aortic packet is "+(r.ms-r.seen[1].seq*4)+" ms old. Follow it to see which readings depend on it.",
      "Aorta ID received","#"+r.seen[1].seq,"Expected ID","#"+r.expected[1].seq);
  }
  return info("Same beat phase","Both channels are at "+r.seen[0].row*4+" ms in an 840 ms beat. Their pressures can differ.",
    "Aorta",human(r.seen[1].q)+" mmHg","Brain",human(r.seen[0].q)+" mmHg");
}
