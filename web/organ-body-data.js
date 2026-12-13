// A coupled cardiac/cerebral beat and a separate respiratory recording.
// Replay at their own sample cadences. Neither waveform is resampled.
import {requireEvidence as check,sameKeys} from "./native-pair.js";
import {clockOK,pidOK} from "./organ-guest.js";
import {sha256,samples,sources} from "./organ-data.js";

export const clockFile="qnx-clocks.json",clockSource="clock-replay.txt";
const pinned="5cb2d3947415febf68ced4c7fcb5d53d75510cb723ee5a0ad859b1c27ba5cf3e";
export const spanMs=105000,frameCount=spanMs/4;
export const bodyViews=["body","chest","heart","valve","brain","section"];
export const bodyDefaults=Object.freeze({ms:101204,arm:"high",preset:"obstructed",camera:"body",
  mode:"time",lens:"section",depth:6,reveal:true,flow:true});
const bad="Could not verify the QNX clock experiment.";

// Half-open cycles. The final sample at the period boundary belongs to
// the next cycle. The intentionally flawed policy holds row 249 for 40 ms.
export function clocks(ms){
  check(Number.isInteger(ms)&&ms>=0&&ms<spanMs&&ms%4===0,"Choose a 4 ms tick within the replay.");
  const beat=ms%840,breath=ms%5000-ms%20,locked=Math.min(4980,ms%5040-ms%20);
  return {beat,breath,locked};
}

export function clockRows(){
  const rows=[];
  for(let ms=0;ms<spanMs;ms+=4){
    const {beat,breath,locked}=clocks(ms);
    rows.push(ms+" "+beat/4+" "+breath/20+" "+locked/20+" "+breath/20+"\n");
  }
  return rows.join("");
}

export function gradeClocks(raw){
  check(typeof raw==="string"&&raw.length<=786432,"Choose output from clocks --dump.");
  const rows=raw.replaceAll("\r\n","\n").split("\n");
  check(rows.pop()===""&&rows.length===frameCount,"Expected all 26,250 compositor ticks.");
  let wrong=0,first=null,lockedWrong=0,firstLocked=null;
  for(const [i,line] of rows.entries()){
    const [ms,beat,breath,locked,selected]=line.split(" ").map(Number);
    const c=clocks(4*i);
    check(ms===4*i&&beat===c.beat/4&&breath===c.breath/20&&locked===c.locked/20&&
      Number.isInteger(selected)&&selected>=0&&selected<250&&[ms,beat,breath,locked,selected].join(" ")===line,
      "Unexpected clock reference or index at "+(4*i)+" ms.");
    if(breath!==selected){wrong++;first??=ms;}
    if(breath!==locked){lockedWrong++;firstLocked??=ms;}
  }
  return {wrong,first,lockedWrong,firstLocked,total:rows.length};
}

export async function readClockProof(raw,source,digest=sha256){
  check(typeof raw==="string"&&raw.length<4096&&typeof source==="string"&&source.length<16384,bad);
  const text=raw.replaceAll("\r\n","\n"),code=source.replaceAll("\r\n","\n");
  check(await digest(text)===pinned,bad);
  const doc=JSON.parse(text);
  check(sameKeys(doc,{schema:0,system:0,source_sha256:0,executable_sha256:0,runs:0,stdout_sha256:0})&&
    doc.schema==="ecg-clock-replay/v1"&&doc.system==="QNX 8.0.0 x86pc"&&
    doc.source_sha256===await digest(code)&&/^[a-f0-9]{64}$/.test(doc.executable_sha256)&&
    Array.isArray(doc.runs)&&doc.runs.length===2,bad);
  const rows=clockRows(),hash=await digest(rows),grade=gradeClocks(rows),pids=new Set();
  let rawOutput="SYSTEM "+doc.system+"\nELF "+doc.executable_sha256+"\n",end=0n;
  const runs=doc.runs.map(r=>{
    check(sameKeys(r,{header:0,rows_sha256:0})&&r.rows_sha256===hash&&typeof r.header==="string",bad);
    const parts=r.header.split(" ");
    const [tag,parent,pulse,lung,channel,nPulse,nLung,t0,t1]=parts;
    check(parts.length===9&&tag==="CLOCK1"&&[parent,pulse,lung].every(pidOK)&&(channel==="0"||pidOK(channel))&&
      nPulse==="26250"&&nLung==="5250"&&clockOK(t0)&&clockOK(t1)&&BigInt(t0)>end&&BigInt(t1)>BigInt(t0)&&
      BigInt(t1)-BigInt(t0)<25000000000n,bad);
    end=BigInt(t1);[parent,pulse,lung].forEach(p=>pids.add(p));
    rawOutput+=r.header+"\n"+rows;
    return {parent,pulse,lung,channel,messages:+nPulse + +nLung,elapsed:Number(end-BigInt(t0))/1e6};
  });
  check(pids.size===6&&await digest(rawOutput)===doc.stdout_sha256&&grade.wrong===0,bad);
  return {runs,doc,text,code,hash,grade};
}

export function bodyPosition(p){
  const s={...bodyDefaults};
  const integer=(name,lo,hi,stride=1)=>{
    const text=p.get(name),n=Number(text);
    if(text===null)return;
    check(String(n)===text&&Number.isInteger(n)&&n>=lo&&n<=hi&&n%stride===0,"Invalid body replay position.");
    s[name]=n;
  };
  integer("ms",0,spanMs-4,4);integer("depth",-45,50);
  for(const [k,options] of Object.entries({arm:["low","high"],preset:["symmetric","obstructed"],
    mode:["time","locked"],camera:bodyViews,lens:["valve","chest","section"]})){
    if(!p.has(k))continue;
    check(options.includes(p.get(k)),"Invalid body replay setting.");s[k]=p.get(k);
  }
  for(const k of ["flow","reveal"]){
    if(!p.has(k))continue;
    check(["1","0"].includes(p.get(k)),"Invalid anatomy layer.");s[k]=p.get(k)==="1";
  }
  return s;
}

export function bodyParams(s){
  return new URLSearchParams({view:"body",ms:s.ms,arm:s.arm,preset:s.preset,camera:s.camera,mode:s.mode,
    lens:s.lens,depth:s.depth,reveal:Number(s.reveal),flow:Number(s.flow)});
}

export function bodyFrame(data,state){
  const {ms,arm,preset,mode}=state;
  const c=clocks(ms),active=mode==="locked"?c.locked:c.breath;
  const heartBeat=data.pulse.heart.beats[7],brainBeat=data.pulse[arm].beats[7],breath=data.ventilation[preset];
  return {ms,clock:c,heart:heartBeat.samples[c.beat/4],brain:brainBeat.samples[c.beat/4],
    lung:breath.samples[active/20],expected:breath.samples[c.breath/20],locked:breath.samples[c.locked/20],
    heartBeat,brainBeat,phase:c.beat/840,beat:8,period_ms:840,events:heartBeat.events,flow:state.flow};
}

export function bodySample(data,state,proof){
  const f=bodyFrame(data,state);
  const records=[data.pulse.heart,data.pulse[state.arm],data.ventilation[state.preset]];
  const rows=[f.heart,f.brain,f.lung];
  return JSON.stringify({schema:"ecg-body-sample/v1",position:bodyParams(state).toString(),model_ms:f.ms,
    waveform_hashes:[sources.pulse.sha256,sources.breath.sha256],clock_rows_sha256:proof.hash,
    policy:state.mode,expected_breath_ms:f.expected.time_ms,shown_breath_ms:f.lung.time_ms,
    match:f.expected.time_ms===f.lung.time_ms,
    panels:records.map((run,i)=>({source:["heart",state.arm,state.preset][i],worker:run.receipt.worker_pid,
      index:samples(run).indexOf(rows[i]),sample:rows[i]}))},null,2)+"\n";
}
