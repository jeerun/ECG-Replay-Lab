// Host-side checks shared by the browser, the portable file and Node.
// Absolute CLOCK_MONOTONIC readings stay integers even after long uptimes.
// All interactive cursors are *relative* nanoseconds in this one recording.
import {requireEvidence as need,sameKeys} from "./native-pair.js";
import {sha256,sources} from "./organ-data.js";

export const continuityFile="qnx-continuity.json", slots=420, period=20000000;
export const tracedAgainHash="cc372eee9d9fbf532a86439178ec905dc98c42dee50a2edb89d2c1180f5f67df";
export const offsetAgainHash="007a87daebed9d068ebcd1ca62d0daae5622a1c8f69d3dfac37832b9d35331ad";
export const offsetFile="qnx-continuity-offset.json";
export const offsetHash="6a23e09cc2814110a5c057d2ebc8ff1c4cebc15e342326f76c9ebc6ab8476c1a";
export const offsetSourceHash="4d19668c30cc8ac585246ff9c94f247fff022612cb587718abb74e72ff0ccd57";
export const tracedFile="qnx-continuity-traced.json";
export const tracedHash="203f48139de27cc7ff1688b0360c2adc179fbf3cbfffd22e8ea8ed2e30d46b8d";
export const bundleHash="35fc85fb58dc6fc2984879c78af9b2876799f47c2e7766119b95d6c0e1840351";
export const repeatFile="qnx-continuity-repeat.json";
export const repeatHash="e9200c90d171c90197542aec342899f8f07b013481cb0e4a6b9400ad35203bd9";
export const sourceHash="dd49783c124440f746fb482dd2c8a5a8625eec1bea9a1eaeab09554b01924ef2";
const tableHash="c3bd5374ae82b65a9760c4147463cb15dc1a95b90e10358e01db638a58fc56cc";
export const recordings={
  A:[continuityFile,bundleHash],B:[repeatFile,repeatHash],
  K:[tracedFile,tracedHash],T:[offsetFile,offsetHash],
  K2:["qnx-continuity-traced-repeat.json",tracedAgainHash],
  T2:["qnx-continuity-offset-repeat.json",offsetAgainHash]
};
export const maxCapture=370000;
const platform="SYSTEM QNX 8.0.0 x86pc";
const roles=["M","E","P"];
const integer=/^(0|[1-9]\d{0,19})$/;
const hash=/^[a-f0-9]{64}$/;
const error="This is not a verified QNX continuity recording.";

export function continuityRows(data){
  const heart=data.pulse.heart.beats[7].samples,brain=data.pulse.high.beats[7].samples;
  const lung=data.ventilation.obstructed.samples;
  return Array.from({length:slots},(_,seq)=>{
    const beat=(5*seq)%210,b=lung[seq%250];
    return [heart[beat].ao_mmhg,brain[beat].bed_mmhg,b.left_ml,b.right_ml].map(v=>Math.floor(v*100+.5));
  });
}

export function parseContinuity(text,elf,rows,last,offsetNs=0){
  need(typeof text==="string"&&text.length<160000&&text.endsWith("\nEND\n")&&
    /^[\x20-\x7e\n]+$/.test(text)&&hash.test(elf)&&[252,295].includes(last),error);
  const lines=text.slice(0,-1).split("\n");
  let i=0;
  function expect(condition,hint){
    need(condition,"QNX "+(last===252?"early":"late")+" exit, row "+i+" · "+hint);
  }
  function read(tag,size,role){
    const fields=(lines[i++]??"").split(" ");
    expect(fields.length===size&&fields[0]===tag&&(!role||fields[1]===role),"Expected "+tag+(role?" "+role:"")+".");
    return fields;
  }
  const number=s=>{
    const v=Number(s);
    expect(integer.test(s)&&v<=2147483647,"Invalid integer.");
    return v;
  };
  expect(lines[i++]===platform&&lines[i++]==="ELF "+elf,"Check OS and binary hash.");
  const head=read("CONTINUITY",11);
  const [pid,channel,timer]=head.slice(2,5).map(number);
  expect(pid>0&&channel>0&&timer>=1073741824&&head[1]==="1"&&
    head.slice(5).join(" ")==="-35 0 2 "+slots+" "+last+" "+period,"Unknown probe or timing.");
  const workers={},pids=new Set([pid]),connections=new Set([timer]);
  for(const id of roles){
    const [worker,ch,coid]=read("WORKER",5,id).slice(2).map(number);
    expect(worker>0&&ch>0&&coid>=1073741824&&!pids.has(worker)&&!connections.has(coid),"Duplicate or invalid endpoint.");
    workers[id]={id,pid:worker,channel:ch,coid,line:i,frames:[],checks:[]};
    pids.add(worker);connections.add(coid);
  }
  const epoch=read("EPOCH",2)[1];
  expect(integer.test(epoch)&&BigInt(epoch)>0n&&BigInt(epoch)<2n**64n,"Invalid epoch.");
  const timestamp=s=>{
    expect(integer.test(s)&&BigInt(s)<2n**64n,"Invalid time.");
    const t=Number(BigInt(s)-BigInt(epoch));
    expect(t>=-100000000&&t<16000000000,"Outside probe window.");
    return t;
  };
  let previous=-100000000;
  const main=workers.M;
  function arm(worker){
    const values=read("ARM",6,worker.id);
    const first=number(values[2]),[sent,received,reply]=values.slice(3).map(timestamp);
    const initial=worker===main;
    expect(sent>=previous&&sent<=received&&received<=reply&&first<slots&&
      (initial?first===0&&received<0:first===Math.floor(received/period)+1&&first>last),"Invalid standby start.");
    previous=reply;
    worker.arm={sent,received,reply,first,line:i};
  }
  arm(main);
  while(i<lines.length&&!lines[i].startsWith("EXIT ")){
    const event=lines[i].split(" ",2);
    const [tag,id]=event;
    expect(roles.includes(id)&&["CHECK","DATA"].includes(tag),"Unknown event.");
    const worker=workers[id],frames=worker.frames;
    if(tag==="CHECK"){
      const entry=read("CHECK",8,id);
      const received=timestamp(entry[2]),checked=timestamp(entry[7]);
      const [value,found,flags]=entry.slice(4,7).map(number),gone=flags===2;
      const tick=(worker.checks.length+1)*1e9+offsetNs;
      expect(received>=previous&&received<=checked&&found===main.coid&&!worker.arm&&[0,2].includes(flags)&&
        (id==="E"?entry[3]==="-35"&&value===main.coid&&gone:
          id==="P"&&entry[3]==="0"&&value===0&&received>=tick),"Invalid pulse, poll or connection check.");
      worker.checks.push({received,checked,flags,code:Number(entry[3]),value,found,gone,line:i});
      previous=checked;
      if(gone){
        expect(main.frames.length===last+1,"Incomplete primary stream.");
        arm(worker);
      }
      continue;
    }
    const fields=read("DATA",11,id),seq=number(fields[2]);
    const samples=fields.slice(4,8).map(number);
    const [sent,received,reply]=fields.slice(8).map(timestamp);
    expect(worker.arm&&seq===worker.arm.first+frames.length&&seq<slots&&(id!=="M"||seq<=last)&&
      number(fields[3])===worker.pid&&samples.every((v,n)=>v===rows[seq][n]),"Frame sequence, PID or payload mismatch.");
    // A publisher blocks in MsgSend until the supervisor has replied. A
    // different publisher can already be waiting in the receive queue.
    const ready=frames.at(-1)?.reply??worker.arm.received;
    expect(sent>=seq*period&&sent>=ready&&sent<=received&&received>=previous&&received<=reply,
      "Invalid frame timing.");
    frames.push({id,seq,samples,sent,received,reply,line:i,due:seq*period,
      dispatch:sent-seq*period,transit:received-sent,delay:received-seq*period});
    previous=reply;
  }
  for(const id of roles){
    const w=workers[id],values=read("EXIT",4,id);
    const mark=timestamp(values[3]),status=number(values[2]);
    expect(status===(id==="M"?42:0)&&w.frames.at(-1)?.seq===(id==="M"?last:slots-1)&&
      mark>=w.frames.at(-1).reply,"Incomplete publisher or unexpected exit.");
    w.exit={mark,status,line:i};
  }
  expect(lines[i]==="END"&&lines.length===i+1,"Unexpected trailing records.");
  const mark=main.exit.mark,shared=main.frames.at(-1);
  for(const id of ["E","P"]){
    const w=workers[id],check=w.checks.at(-1),first=w.frames[0];
    expect(check?.gone&&check.received>=mark&&w.checks.every(c=>c.gone||c.received<=mark)&&
      (id!=="P"||w.checks.length>=6),"Exit and observer times disagree.");
    w.frames=[...main.frames,...w.frames];
    w.bySeq=new Map(w.frames.map(f=>[f.seq,f]));
    w.peak=w.frames.reduce((p,f)=>f.delay>p.delay?f:p);
    w.late=w.frames.filter(f=>f.delay>period);
    w.delivered=w.frames.length;w.missed=slots-w.delivered;
    w.notice=check.received-mark;w.confirm=check.checked-mark;
    w.resume=first.received-mark;w.interval=first.received-shared.received;
    w.first=first;w.check=check;
  }
  return {pid,channel,timer,epoch,mark,shared,workers,lines,last,
    end:Math.max(slots*period,...roles.map(id=>workers[id].exit.mark)),name:last===252?"early":"late"};
}

export async function verifyContinuity(raw,data,{bundled=true,repeat=false,traced=false,offset=false,profile=null,digest=sha256}={}){
  need(typeof raw==="string"&&raw.length<=maxCapture&&/^[\x20-\x7e\t\r\n]+$/.test(raw),error);
  const text=raw.replaceAll("\r\n","\n"),identity=await digest(text);
  const expected=profile??(offset?"T":traced?"K":repeat?"B":"A");
  need(!bundled||identity===recordings[expected]?.[1],"The bundled QNX trace has changed. Reload the original recording.");
  let doc;
  try{doc=JSON.parse(text);}catch{throw Error(error);}
  const inputs=Object.fromEntries(Object.values(sources).map(v=>[v.file,v.sha256]));
  need(sameKeys(doc,{schema:0,source:0,source_sha256:0,table_sha256:0,inputs:0,elf_sha256:0,runs:0})&&
    doc.schema==="ecg-continuity/v1"&&sameKeys(doc.inputs,inputs)&&
    Object.keys(inputs).every(k=>inputs[k]===doc.inputs[k])&&typeof doc.source==="string"&&
    [sourceHash,offsetSourceHash].includes(doc.source_sha256)&&await digest(doc.source)===doc.source_sha256&&
    typeof doc.elf_sha256==="string"&&hash.test(doc.elf_sha256)&&
    Array.isArray(doc.runs)&&doc.runs.length===2,error);
  const offsetNs=doc.source_sha256===offsetSourceHash?period/2:0;
  const rows=continuityRows(data),table=rows.map(r=>"{"+r.join(",")+"},\n").join("");
  need(doc.table_sha256===tableHash&&await digest(table)===tableHash,"The QNX waveform input table has changed.");
  const runs=await Promise.all(doc.runs.map(async(r,i)=>{
    need(sameKeys(r,{stdout:0,sha256:0})&&typeof r.stdout==="string"&&await digest(r.stdout)===r.sha256,
      "QNX transcript digest mismatch.");
    return parseContinuity(r.stdout,doc.elf_sha256,rows,i?295:252,offsetNs);
  }));
  need(BigInt(runs[1].epoch)-BigInt(runs[0].epoch)>BigInt(runs[0].workers.M.exit.mark)&&
    BigInt(runs[1].epoch)>BigInt(runs[0].epoch)+BigInt(Math.max(runs[0].workers.E.exit.mark,runs[0].workers.P.exit.mark)),
    "Expected two consecutive runs on the same boot.");
  const recording=Object.keys(recordings).find(key=>recordings[key][1]===identity)??"local";
  return {identity,doc,runs,rows,table,text,recording,offsetNs,bundled:recording!=="local"};
}

// The replay is a zero-order hold on received messages. No values come
// from the other receiver, or from the future, while one view is stalled.
export function frameAt(run,id,ns){
  const stream=run.workers[id].frames;
  let lo=0,hi=stream.length;
  while(lo<hi){
    const mid=(lo+hi)>>>1;
    if(stream[mid].received>ns)hi=mid;else lo=mid+1;
  }
  return stream[lo-1]??null;
}

export function stageAt(run,id,ns){
  const worker=run.workers[id];
  if(ns>=worker.first.received)return "resumed";
  if(ns>=worker.arm.reply)return "armed";
  if(ns>=worker.check.checked)return "confirmed";
  if(ns>=worker.check.received)return "notice";
  if(ns>=run.mark)return "waiting";
  return "shared";
}

// Choose a frame delivered only on the pulse path. Prefer a clear valve
// transition in the registered beat. When neither valve moves, maximize
// the difference in the *recorded* left and right lung payloads.
export function compareFrame(run,data){
  const {E,P}=run.workers;
  const beat=data.pulse.heart.beats[7].samples;
  const sample=f=>beat[f.seq*5%210];
  let best=null,maximum=-1;
  for(const f of E.frames){
    if(f.seq<=run.last||f.seq>=P.first.seq||f.received>=P.first.received)continue;
    const open=sample(f).aortic_open!==sample(run.shared).aortic_open;
    const score=open?100000+Math.abs(sample(f).aortic_ml_s-sample(run.shared).aortic_ml_s):
      Math.abs(f.samples[2]-run.shared.samples[2])+Math.abs(f.samples[3]-run.shared.samples[3]);
    if(score>maximum){
      maximum=score;best={ns:f.received,seq:f.seq,camera:open?"valve":"chest"};
    }
  }
  return best;
}

// The changing display is a staircase in supervisor time. End the
// comparison as soon as both standbys have published. The hold is an
// illustration of what a viewer would see, not an extra DATA message.
export const channels=["ao_mmhg","bed_mmhg","left_ml","right_ml"];

export function displayImpact(run){
  const {E,P}=run.workers;
  const begin=run.mark,end=Math.max(E.first.received,P.first.received);
  const receipts=[...E.frames,...P.frames].map(f=>f.received).filter(t=>t>begin&&t<end);
  const times=[begin,...new Set(receipts.sort((a,b)=>a-b)),end];
  const segments=[],peak=channels.map(()=>null);
  let split=0,maxSkew=0;
  for(let i=1;i<times.length;i++){
    const ns=times[i-1],until=times[i];
    if(until===ns)continue;
    const a=frameAt(run,"E",ns),b=frameAt(run,"P",ns);
    const delta=a.samples.map((v,k)=>v-b.samples[k]);
    const skew=(a.seq-b.seq)*period;
    const segment={ns,until,a,b,delta,skew};
    segments.push(segment);
    if(!skew)continue;
    split+=until-ns;
    maxSkew=Math.max(maxSkew,Math.abs(skew));
    for(let k=0;k<delta.length;k++){
      if(!peak[k]||Math.abs(peak[k].delta[k])<Math.abs(delta[k]))peak[k]=segment;
    }
  }
  return {begin,end,segments,peak,split,maxSkew};
}
