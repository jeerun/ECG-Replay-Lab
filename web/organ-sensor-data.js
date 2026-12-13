// Six test channels share a logical 4 ms compositor. The two peripheral
// probes deliberately loop back the aortic recording with known delays.
// They are software fixtures. They make no peripheral pressure prediction.
import {requireEvidence as check} from "./native-pair.js";
import {spanMs,frameCount} from "./organ-body-data.js";
import {sources} from "./organ-data.js";

export const sensorFile="qnx-sensors.json",sensorSource="sensor-guard.txt";
export const unit=100000000;
export const maxTraffic=7200000;
export const probes=[
  {id:"brain",name:"Cerebral",field:"bed_mmhg",group:"high",step:4,lag:0,units:"mmHg",color:"#ffc674"},
  {id:"heart",name:"Aortic",field:"ao_mmhg",group:"heart",step:4,lag:0,units:"mmHg",color:"#ff987e"},
  {id:"left",name:"Left lung",field:"left_ml",group:"lung",step:20,lag:0,units:"mL",color:"#5de5cd"},
  {id:"right",name:"Right lung",field:"right_ml",group:"lung",step:20,lag:0,units:"mL",color:"#73c7ff"},
  {id:"wrist",name:"Left wrist",field:"ao_mmhg",group:"heart",step:12,lag:48,units:"mmHg",color:"#d3acff"},
  {id:"ankle",name:"Right ankle",field:"ao_mmhg",group:"heart",step:28,lag:112,units:"mmHg",color:"#b8da79"}
];
export const reasons=["Missing packet","Channel","Source PID","Sequence","Source row","Payload"];
export const faultBook=[
  ["source",344,424,0,"Wrong worker","A low-compliance recording replaces the selected high-compliance source. Check the recorded worker PID."],
  ["hold",1244,1324,1,"Frozen update","The aortic packet stays at its previous sequence. The first two values round to the same number."],
  ["swap",2380,2580,2,"Crossed channels","Both lung volumes come from the right timestamp. The left and right channel identities trade places."],
  ["cycle",3360,4200,4,"One beat late","An entire wrist cycle repeats. Its value, source row and PID are identical. Only its sequence gives it away."],
  ["drop",4200,4340,5,"Lost updates","Five ankle publications go missing. Each missing sample affects seven consecutive display ticks."],
  ["clock",5000,5260,2,"Clock drift","A six-beat reset selects stale lung rows. The publication sequence still advances on schedule."],
  ["bit",6080,6160,3,"Precision loss","The least significant bit of the fixed-point payload flips. Rounded chart values conceal the change."]
].map(([id,start,end,slot,title,detail])=>({id,start,end,slot,title,detail}));

const fixed=n=>Math.round(n*unit);
export const toDigit=q=>Math.floor((q+unit/20)/(unit/10));
export const human=q=>(toDigit(q)/10).toFixed(1);
export const full=q=>(q/unit).toFixed(8);
export const incidentAt=ms=>faultBook.find(item=>item.start<=ms&&ms<item.end);
export function sensorTables(data){
  const runs={heart:data.pulse.heart,high:data.pulse.high,low:data.pulse.low,lung:data.ventilation.obstructed};
  const tables={};
  for(const [key,run] of Object.entries(runs)){
    const rows=key==="lung"?run.samples:run.beats[7].samples;
    const columns=key==="lung"?["left_ml","right_ml"]:[key==="heart"?"ao_mmhg":"bed_mmhg"];
    const pid=Number(run.receipt.worker_pid);
    check(Number.isInteger(pid)&&pid>0&&pid<2147483648,"Invalid QNX sensor source.");
    for(const field of columns){
      const id=key==="lung"?field.slice(0,-3):key;
      const values=rows.slice(0,-1).map(row=>fixed(row[field]));
      check(values.length===(key==="lung"?250:210)&&values.every(n=>Number.isSafeInteger(n)&&n>=0&&n<1000*unit),
        "Unexpected fixed-point waveform.");
      tables[id]={pid,values};
    }
  }
  return tables;
}

export function sensorHeader(tables){
  const lines=["/* Generated from the verified synthetic QNX recordings.",
    " * pulse "+sources.pulse.sha256," * lungs "+sources.breath.sha256," * 10^-8 units, half-open replay cycles. */"];
  for(const key of ["high","low","heart","left","right"]){
    const {pid,values}=tables[key];
    lines.push("#define PID_"+key.toUpperCase()+" "+pid,"static const int64_t "+key+"_rows[] = {");
    for(let i=0;i<values.length;i+=5)lines.push("    "+values.slice(i,i+5).map(n=>n+"LL").join(", ")+",");
    lines.push("};");
  }
  return lines.join("\n")+"\n";
}

export function sensorCode(source,tables){
  const marker='#include "sensor_rows.h"';
  check(source.split(marker).length===2,"Unexpected sensor program.");
  return source.replaceAll("\r\n","\n").replace(marker,sensorHeader(tables).trimEnd());
}

// A renderer may legally keep the last published value across several
// compositor ticks. The sequence advances on the producer's own cadence.
export function reference(tables,ms,slot){
  const p=probes[slot],seq=Math.floor(ms/p.step),published=seq*p.step;
  const key=p.group==="lung"?p.id:p.group;
  const row=p.group==="lung"?published%5000/20:((published+840-p.lag)%840)/4;
  return {slot,pid:tables[key].pid,seq,row,q:tables[key].values[row]};
}

export function injected(tables,ms,k,r=reference(tables,ms,k)){
  const fault=incidentAt(ms)?.id;
  if(fault==="source"&&k===0)return {...r,pid:tables.low.pid,q:tables.low.values[r.row]};
  if(fault==="hold"&&k===1)return reference(tables,1240,1);
  if(fault==="swap"&&(k===2||k===3))return reference(tables,ms,5-k);
  if(fault==="cycle"&&k===4)return reference(tables,ms-840,k);
  if(fault==="drop"&&k===5)return null;
  if(fault==="clock"&&(k===2||k===3)){
    const row=Math.min(249,Math.floor(ms%5040/20));
    return {...r,row,q:tables[probes[k].id].values[row]};
  }
  if(fault==="bit"&&k===3)return {...r,q:r.q+(r.q%2===0?1:-1)};
  return r;
}

export function inspectPacket(ref,seen){
  if(!seen)return 1;
  return (seen.slot!==ref.slot?2:0)|(seen.pid!==ref.pid?4:0)|(seen.seq!==ref.seq?8:0)|
    (seen.row!==ref.row?16:0)|(seen.q!==ref.q?32:0);
}
export const hiddenMismatch=(r,s)=>Boolean(s&&toDigit(s.q)===toDigit(r.q));
export function reasonLabels(mask){return reasons.filter((_,i)=>mask&(1<<i));}
export function encodePacket(p){return p?[p.slot,p.pid,p.seq,p.row,p.q].join(":"):"-";}
export function packetLine(ms,row){return ms+" "+row.map(encodePacket).join(" ")+"\n";}

// Imported packets are observations, never new evidence. Retain no raw
// filename or untrusted free text. Reject oversized, reordered or malformed
// ledgers before showing a verdict or generating an export.
export function parsePackets(text){
  check(typeof text==="string"&&text.length<=maxTraffic,"Choose a packets file smaller than 7.2 MB.");
  const lines=text.replaceAll("\r\n","\n").split("\n");
  check(lines.pop()===""&&lines.length===frameCount,"Expected exactly 26,250 newline-terminated packet rows.");
  const limits=[6,2147483648,frameCount,250,1000*unit];
  return lines.map((line,i)=>{
    const bad="Invalid packets at "+4*i+" ms.";
    check(line.length<=260,bad);
    const cols=line.split(" ");
    check(cols.length===7&&cols.shift()===String(4*i),bad);
    return cols.map(s=>{
      if(s==="-")return null;
      const values=s.split(":").map(Number);
      check(values.length===5&&values.every((v,j)=>Number.isInteger(v)&&v>=0&&v<limits[j])&&values.join(":")===s,bad);
      const [slot,pid,seq,row,q]=values;
      return {slot,pid,seq,row,q};
    });
  });
}

export function observe(tables,ms,mode,slot,r=reference(tables,ms,slot)){
  return mode==="clean"?r:mode==="faults"?injected(tables,ms,slot,r):mode[ms/4][slot];
}
export function packetText(tables,mode){
  const lines=[];
  for(let t=0;t<spanMs;t+=4)lines.push(packetLine(t,probes.map((_,k)=>observe(tables,t,mode,k))));
  return lines.join("");
}

export function audit(tables,mode="faults"){
  const mask=new Uint8Array(frameCount*6),counts=new Uint32Array(6),rows=[],events=[];
  const histogram=new Uint32Array(64);
  let wrong=0,hidden=0,missing=0,ticks=0,invalid=0,wrongDisplayed=0;
  for(let i=0;i<frameCount;i++){
    const ms=i*4;
    let slots=0,row=String(ms),unseen=0;
    for(let k=0;k<6;k++){
      const r=reference(tables,ms,k),s=observe(tables,ms,mode,k,r);
      const m=inspectPacket(r,s);
      mask[i*6+k]=m;
      row+=" "+m;
      if(m){
        wrong++;counts[k]++;slots|=1<<k;
        if(m===1)missing++;
        if(hiddenMismatch(r,s)){hidden++;unseen++;histogram[m]++;}
        else wrongDisplayed++;
      }
    }
    rows.push(row+"\n");
    if(slots){
      ticks++;
      let last=events.at(-1);
      // Split on either a clean interval or a change of affected channels.
      if(!last||last.slots!==slots||last.end!==ms){
        const known=mode==="faults"?incidentAt(ms):null;
        last={slots,start:ms,end:ms,slot:known?.slot??Math.log2(slots&-slots),
          title:known?.title??"Packet mismatch",id:known?.id??"local",hidden:0,wrong:0};
        events.push(last);
      }
      last.end=ms+4;last.hidden+=unseen;
      for(let k=0;k<6;k++)if(slots&(1<<k))last.wrong++;
    }
    if(mode==="faults"&&Boolean(slots)!==Boolean(incidentAt(ms)))invalid++;
  }
  check(!invalid,"The scripted fault windows no longer match the detector.");
  return {wrong,hidden,missing,ticks,wrongDisplayed,total:mask.length,counts,mask,histogram,events,rows:rows.join("")};
}

export const sensorViews=["figure","both","chest","brain","abdomen","wrist","ankle"];
export function sensorPosition(p){
  const mode=p.get("mode")??"faults",cam=p.get("camera")??"figure",ms=p.get("ms")??"3360";
  const which=p.get("channel")??"wrist",slot=probes.findIndex(c=>c.id===which);
  check(["clean","faults"].includes(mode)&&sensorViews.includes(cam)&&slot!==-1&&
    Number.isInteger(+ms)&&+ms>=0&&+ms<spanMs&&+ms%4===0&&String(+ms)===ms,"Invalid sensor replay position.");
  return {ms:+ms,mode,cam,slot};
}
export function sensorParams({ms,mode,cam,slot}){
  check(mode==="faults"||mode==="clean","Imported packets stay local.");
  return new URLSearchParams({view:"sensors",mode,camera:cam,ms,channel:probes[slot].id});
}

export const sweeps=["loss","channel","pid","sequence","row","payload"];
export function sweepRows(name,enabled=63){
  const index=sweeps.indexOf(name);
  check(index>=0,"Unknown sensor mutation.");
  const suffix=(" "+((1<<index)&enabled)).repeat(6)+"\n";
  return Array.from({length:frameCount},(_,i)=>i*4+suffix).join("");
}
export function mutatePacket(p,index){
  switch(index){
    case 0:return null;
    case 1:return {...p,slot:(p.slot+1)%6};
    case 2:return {...p,pid:p.pid+1};
    case 3:return {...p,seq:(p.seq+1)%frameCount};
    case 4:return {...p,row:(p.row+1)%250};
    case 5:return {...p,q:p.q+(p.q%2===0?1:-1)};
    default:throw Error("Choose one field.");
  }
}

// The producer, time checks and every other field comparison stay identical.
export const sequenceLine="if (p->sequence != stamp / cadence[k]) mask |= SEQUENCE;";
export function omitSequence(code){
  check(code.split(sequenceLine).length===2,"Unexpected monitor source.");
  return code.replace(sequenceLine,"/* Deliberate regression: skip the sequence check. */");
}
