// The motion batch and continuity publishers have independent QNX clocks.
// Join by verified input row and the displayed sequence, never by wall time.
import {requireEvidence as need,sameKeys} from "./native-pair.js";
import {sha256,sources} from "./organ-data.js";
import {continuityRows,slots} from "./continuity-data.js";
import {parseKernelRows} from "./continuity-kernel.js";

export const motionFile="qnx-motion.json";
export const motionHash="f661ac7596fe2941adef490f90d92d39cd233a28c116eda5b4746f9d03c97297";
export const motionSourceHash="2927cfdbaccfab7fca6e526f2b9f36940554461c9c9ad2b2f216f692d03f2443";
const tableHash="e0f2535526a20ab2155f6587f5c08a9dee39b499b3483773d49e997028dd313e";
export const maxMotion=2200000,routeFrame=300;
export const organNames=Object.freeze({H:"Heart",B:"Brain",L:"Left lung",R:"Right lung"});
export const organOrder=Object.keys(organNames);
const hash=/^[a-f0-9]{64}$/;
const failure="QNX motion verification failed. ";
const unit=(v,span)=>Math.max(0,Math.min(10000,Math.trunc(10000*v/span)));

export function motionRows(data){
  const heart=data.pulse.heart.beats[7].samples,brain=data.pulse.high.beats[7].samples;
  return continuityRows(data).map((sample,i)=>{
    const h=heart[i*5%210],b=brain[i*5%210],l=data.ventilation.obstructed.samples[i%250];
    const next=[h.lv_ml,h.aortic_ml_s,h.mitral_ml_s,b.inflow_ml_s,l.left_ml_s,l.right_ml_s];
    return [...sample,...next.map(v=>Math.floor(v*100+.5))];
  });
}

// An independent host reconstruction of the fixed-point C contract.
// Values and flow are hundredths. The three pose controls are basis points.
export function expectedMotion(rows,i,role){
  const v=rows[i],k=i%42,prev=rows[(k+41)%42],lag=rows[(k+39)%42];
  if(role==="H"){
    const window=k<9?unit(8-k,3):unit(k-38,4);
    return [v[4],v[5],unit(11850-v[4],5475),unit(35550-v[4]-prev[4]-lag[4],16425),
      Math.trunc(unit(v[6],18500)*window/10000)];
  }
  if(role==="B")return [v[1],v[7],...[v,prev,lag].map(row=>unit(row[7]-600,1640))];
  const n=role==="L"?2:3,rate=v[n+6];
  return [v[n],rate,unit(v[n],35000),unit(v[n]+rows[(i+248)%250][n],70000),unit(rate+125000,250000)];
}

function parseApplication(stdout,elf,rows){
  const lines=stdout.trimEnd().split("\n");
  let pos=0;
  function row(label,n){
    const cells=(lines[pos++]||"").split(" ");
    need(cells.length===n+1&&cells.shift()===label,failure+"Expected "+label+" at line "+pos+".");
    return cells;
  }
  const integer=s=>{
    need(/^(0|-?[1-9]\d{0,15})$/.test(s)&&Number.isSafeInteger(+s),failure+"Integer at line "+pos+".");
    return +s;
  };
  need(lines.length===7+slots*4+2&&lines[pos++]==="SYSTEM QNX 8.0.0 x86pc"&&
    lines[pos++]==="ELF "+elf&&stdout.endsWith("\nEND\n"),failure+"Unexpected program or row count.");
  const [version,pid,frames,injected]=row("MOTION",4).map(integer);
  need(version===1&&pid>0&&frames===slots&&injected===routeFrame,failure+"Unexpected experiment.");
  const workers={},pids=new Set([pid]),coids=new Set();
  for(const id of organOrder){
    const [key,...numbers]=row("WORKER",4),[worker,channel,coid]=numbers.map(integer);
    need(key===id&&worker>0&&worker<2**31&&!pids.has(worker)&&channel>0&&channel<2**31&&
      coid>=2**30&&coid<2**31&&!coids.has(coid),failure+"Worker registry at line "+pos+".");
    pids.add(worker);coids.add(coid);
    workers[id]={id,pid:worker,channel,coid,line:pos};
  }
  let last=0,rejected;
  const transactions=[],poses=[];
  function readTX(i,want,via){
    const [slot,dest,actual,...fields]=row("TX",19);
    const [endpoint,ch,coid,replyPid,replyCh,rcvid]=fields.slice(0,6).map(integer);
    const [sent,received,done]=fields.slice(6,9).map(x=>{
      need(/^[1-9]\d{0,19}$/.test(x)&&BigInt(x)<2n**64n,failure+"Timestamp at line "+pos+".");
      return BigInt(x);
    });
    const [value,rate,a,b,c,sequence,accept]=fields.slice(9).map(integer);
    const w=workers[via],where=" at TX line "+pos+".";
    need(integer(slot)===i&&dest===want&&actual===via&&endpoint===w.pid&&ch===w.channel&&
      coid===w.coid&&replyPid===w.pid&&replyCh===w.channel&&rcvid>0&&rcvid<2**31,
      failure+"Unexpected route"+where);
    need(sent>=last&&received>=sent&&done>=received&&done-sent<=5000000000n,
      failure+"Inconsistent application clocks"+where);
    last=done;
    const expected=expectedMotion(rows,i,via);
    need(expected.every((x,j)=>x===[value,rate,a,b,c][j]),failure+"Pose or flow mismatch"+where);
    need(sequence===1&&accept===Number(via===want),failure+"Incorrect route decision"+where);
    const tx={i,want,via,w,rcvid,value,rate,a,b,c,accepted:!!accept,line:pos,
      sent,received,done,roundtrip:Number(done-sent),index:transactions.length};
    transactions.push(tx);
    return tx;
  }
  for(let i=0;i<slots;i++){
    const pose={i};
    for(const id of organOrder){
      if(i===routeFrame&&id==="R")rejected=readTX(i,id,"L");
      pose[id]=readTX(i,id,id);
    }
    poses.push(pose);
  }
  need(pos===lines.length-1&&lines[pos]==="END",failure+"Unexpected end marker.");
  return {lines,workers,pid,transactions,poses,rejected,retry:poses[routeFrame].R};
}

function joinKernel(run,excerpt){
  const k=parseKernelRows(excerpt,run,1800000),events=k.events;
  const sends=events.filter(e=>e.name==="SND_MESSAGE");
  need(sends.length===run.transactions.length&&events.filter(e=>e.name==="REC_MESSAGE").length===sends.length,
    failure+"Incomplete kernel message count.");
  for(const t of run.transactions){
    const start=sends[t.index],end=sends[t.index+1]?.index??events.length;
    const wait=events[start.index+1];
    const where=failure+"traceprinter line "+start.line+". ";
    need(start.id===t.via&&start.tag==="rcvid:0x"+t.rcvid.toString(16).padStart(8,"0")&&
      wait?.id==="S"&&["THREPLY","THSEND"].includes(wait.name),where+"Unexpected endpoint or wait state.");
    const path=events.slice(start.index+1,Math.min(start.index+48,end));
    const receipt=path.find(e=>e.name==="REC_MESSAGE");
    const block=path.find(e=>e.name==="THREPLY"&&e.id==="S");
    const running=path.find(e=>e.name==="THRUNNING"&&e.id===t.via);
    const reply=path.find(e=>e.name==="REPLY_MESSAGE"&&e.id==="S");
    need(receipt?.id===t.via&&receipt.tag===start.tag&&block?.index<receipt.index&&running?.index<receipt.index&&
      reply?.index>receipt.index&&reply.cycles>start.cycles,where+"Unmatched receive or reply.");
    const span=Math.round((reply.cycles-start.cycles)*1e9/k.hz);
    need(span<=t.roundtrip+2000,where+"Kernel span inconsistent with application round trip.");
    t.trace={start,wait,block,running,receipt,reply,span,cycles:reply.cycles-start.cycles,
      events:events.slice(start.index,reply.index+1)};
  }
  return k;
}

export async function verifyMotion(raw,data,{bundled=true,digest=sha256}={}){
  need(typeof raw==="string"&&raw.length<=maxMotion&&/^[\x20-\x7e\t\r\n]+$/.test(raw),failure+"Invalid capture size.");
  const text=raw.replaceAll("\r\n","\n"),identity=await digest(text);
  need(!bundled||identity===motionHash,failure+"Unexpected motion recording.");
  const doc=JSON.parse(text);
  const inputs=Object.fromEntries(Object.values(sources).map(v=>[v.file,v.sha256]));
  need(sameKeys(doc,{schema:0,source:0,source_sha256:0,inputs:0,table_sha256:0,elf_sha256:0,
    stdout:0,stdout_sha256:0,kernel:0})&&doc.schema==="ecg-motion/v1"&&
    sameKeys(doc.inputs,inputs)&&Object.keys(inputs).every(k=>doc.inputs[k]===inputs[k])&&
    typeof doc.source==="string"&&doc.source_sha256===motionSourceHash&&await digest(doc.source)===motionSourceHash&&
    hash.test(doc.elf_sha256)&&typeof doc.stdout==="string"&&doc.stdout.length<=350000&&
    await digest(doc.stdout)===doc.stdout_sha256,failure+"Source, application or input digest.");
  const trace=doc.kernel;
  need(sameKeys(trace,{kev_sha256:0,decoded_sha256:0,events_sha256:0,events:0})&&
    hash.test(trace.kev_sha256)&&hash.test(trace.decoded_sha256)&&typeof trace.events==="string"&&
    await digest(trace.events)===trace.events_sha256,failure+"Kernel digest.");
  const rows=motionRows(data);
  need(doc.table_sha256===tableHash&&await digest(rows.map(v=>"{"+v.join(",")+"},\n").join(""))===tableHash,
    failure+"Unexpected sample table.");
  const run=parseApplication(doc.stdout,doc.elf_sha256,rows);
  const kernel=joinKernel(run,trace.events);
  return {...run,kernel,rows,identity,doc,text};
}

export function poseAt(run,i,unsafe=false){
  const pose=run.poses[i];
  need(pose&&pose.i===i,failure+"Frame outside recording.");
  return i===routeFrame&&unsafe?{...pose,R:run.rejected}:pose;
}
