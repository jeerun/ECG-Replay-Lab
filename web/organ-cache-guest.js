// Tie each reply to a freshly resolved input position. PID and row alone
// cannot distinguish a hit from a later write of the same recorded sample.
import {sameKeys,requireEvidence as check,matchesValue} from "./native-pair.js";
import {clockOK,pidOK} from "./organ-guest.js";
import {sha256} from "./organ-data.js";
import {exampleSequence,inspectTrace,keys,replaySlots,resolveSequence,sequenceSchema} from "./organ-trace.js";

export const guestSchema="ecg-qnx-cache/v1";
export const recordings={
  brain:["qnx-cache-brain.json","6b8134174338464bf2be21b7d88c47d822f037c8708a6929c464d7050dfc6af2"],
  short:["qnx-cache.json","3bdbc894640c9e684588ca7802e9fd4d3ac555e428e9a3576b813fe5dd94d02f"],
  stress:["qnx-cache-10k.json","b6c7b2bbd7af3e6f05fe3bfd8a336ee3f096d5faca36f2efe941520f9cd4d8e3"]
};
export const cacheSource={"cache_target.c":"9d207665af5f88a7c42b085eccf9ad695e5e26e59583ce1a98227ada1f7070d0"};
const sequence=requests=>({schema:sequenceSchema,requests});

function batches(explicit){
  if(explicit!==null)return [explicit];
  const full=exampleSequence(),groups=[full];
  for(const [i,j] of [[8,9],[21,22],[42,43],[15,0]]){
    const a=full.requests[i],b=full.requests[j];
    groups.push(sequence([a]),sequence([b]),sequence([a,b]));
  }
  return groups;
}

export function cacheRow({signal,shown:r},reset){
  const widget=["heart","lungs","brain"].indexOf(signal.split("/")[0]);
  const v=Math.round(r.value*1e8);
  check(v/1e8===r.value && v%1e7!==5e6,"Invalid cache sample.");
  return [Number(reset),widget,r.pid,r.waveform,r.index,r.time_ms,v].join(" ");
}

function wire(inputs,n){
  const rows=[String(n)];
  for(const batch of inputs)batch.forEach((item,i)=>rows.push(cacheRow(item,i===0)));
  return rows.join("\n")+"\n";
}

// The three measured schedules run in series. Preserve nanoseconds as
// integers through subtraction, including on guests with long uptimes.
export async function readCacheGuest(data,raw,example=null,digest=sha256){
  const fail="Could not verify the QNX cache replay.";
  check(typeof raw==="string" && raw.length<=8*1024*1024,fail);
  const text=raw.replace(/\r\n/g,"\n");
  if(example)check(Object.hasOwn(recordings,example) && await digest(text)===recordings[example][1],
    "The bundled cache replay changed.");
  const study=JSON.parse(text);
  check(sameKeys(study,{schema:0,sequence:0,source_sha256:0,cross_built_elf_sha256:0,
    guest_elf_sha256:0,stdout:0,stdout_sha256:0}) && study.schema===guestSchema &&
    matchesValue(study.source_sha256,cacheSource),fail);
  const {guest_elf_sha256:elf,stdout}=study;
  check(typeof elf==="string" && /^[0-9a-f]{64}$/.test(elf) && study.cross_built_elf_sha256===elf &&
    typeof stdout==="string" && stdout.endsWith("\n") && await digest(stdout)===study.stdout_sha256,fail);
  const groups=batches(study.sequence),inputs=groups.map(g=>resolveSequence(data,g));
  const n=inputs.reduce((acc,g)=>acc+g.length,0);
  const lines=stdout.slice(0,-1).split("\n");
  const wireHash=await digest(wire(inputs,n));
  check(lines.length===4+3*n && lines[0]==="SYSTEM QNX 8.0.0 x86pc" && lines[1]==="ELF "+elf &&
    lines[2]==="ROWS "+wireHash,fail);
  const [name,process,caller,server,channel,count,...rest]=lines[3].split(" ");
  check(name==="CACHE1" && [process,caller,server].every(pidOK) && caller!==server &&
    /^(0|[1-9]\d{0,9})$/.test(channel) && count===String(n) && !rest.length,fail);
  const calls=[],results={};
  let previous=0n;
  for(const [k,mode] of keys.entries()){
    let offset=0;
    results[mode]=inputs.map((batch,group)=>{
      const {trace,writers}=replaySlots(batch,mode);
      const observations=[];
      const records=trace.observations.map(({shown},i)=>{
        const j=offset+i,raw=lines[4+k*n+j];
        const [key,request,bound,pid,row,...clocks]=raw.split(" ");
        check(raw.length<150 && key===String(k) && request===String(j) && bound===String(offset+writers[i]) &&
          pid===String(shown.pid) && row===String(shown.index) && clocks.length===4 && clocks.every(clockOK),
          "QNX reply differs from the host at "+mode+" request "+(j+1)+".");
        const [sent,received,reply,returned]=clocks.map(BigInt);
        check(previous<=sent && sent<=received && received<=reply && reply<=returned &&
          returned>sent && returned-sent<2n**53n,"Invalid QNX cache clock order.");
        previous=returned;
        // Build the exported observation from the guest's returned index
        // into the recorded sample table, after validating it independently.
        const writer=Number(bound)-offset,binding=batch[writer].shown;
        observations.push({...batch[i],shown:{...binding}});
        const call={mode,group,index:i,writer,row:Number(row),pid:Number(pid),
          passed:matchesValue(binding,batch[i].shown),sent,received,reply,returned,raw};
        calls.push(call);
        return call;
      });
      offset+=batch.length;
      return {report:inspectTrace(data,{schema:trace.schema,observations}),records};
    });
  }
  check(calls.at(-1).returned-calls[0].sent<2n**53n,"QNX capture too long for an exact relative clock.");
  return {example,text,elf,wireHash,stdoutHash:study.stdout_sha256,process:Number(process),caller:Number(caller),server:Number(server),
    channel:Number(channel),calls,groups,results};
}

// Group replies by the verified writer in one cache run. The same PID and
// sample row can be written many times, including after a reset.
const paths=new WeakMap();
export function cacheEntry(batch,index){
  const records=batch?.records;
  check(Number.isInteger(index) && index>=0 && index<records?.length,"Choose a request in the selected QNX batch.");
  let entries=paths.get(records);
  if(!entries){
    entries=new Map();
    for(const r of records){
      if(r.index===r.writer)continue;
      let path=entries.get(r.writer);
      if(!path){
        path={calls:[records[r.writer]],wrong:[]};
        entries.set(r.writer,path);
      }
      path.calls.push(r);
      if(!r.passed)path.wrong.push(r);
    }
    paths.set(records,entries);
  }
  const r=records[index];
  return entries.get(r.writer)??{calls:[r],wrong:[]};
}

// Use one-based request and batch numbers in files, the CLI and the UI.
// Preserve the recorded zero-based sample row and subtract clocks before
// converting to Number. This report is derived from a verified capture.
export function entryReport(guest,key,batchNumber,request){
  check(keys.includes(key) && Number.isInteger(batchNumber) && batchNumber>0 &&
    batchNumber<=guest.results[key].length,"Choose a key and a recorded QNX batch.");
  check(Number.isInteger(request),"Choose a recorded request number.");
  const batch=guest.results[key][batchNumber-1],rows=batch.report.results;
  const {calls,wrong}=cacheEntry(batch,request-1);
  const first=calls[0],input=rows[first.index];
  const item=r=>({request:r.index+1,signal:rows[r.index].signal,round_trip_ns:Number(r.returned-r.sent)});
  return {schema:"ecg-cache-entry/v1",stdout_sha256:guest.stdoutHash,key,batch:batchNumber,
    writer:{...item(first),pid:first.pid,row:first.row,time_ms:input.shown.time_ms,waveform:input.shown.waveform},
    correct_reads:calls.length-1-wrong.length,wrong_reads:wrong.length,
    reads:calls.slice(1).map(r=>{
      const expected=rows[r.index].expected;
      return {...item(r),since_writer_reply_ns:Number(r.received-first.reply),correct:r.passed,
        expected_pid:expected.pid,expected_row:expected.index,expected_time_ms:expected.time_ms,
        expected_waveform:expected.waveform};
    })};
}

export function matchingBatch(guest,input){
  return guest.groups.findIndex(group=>matchesValue(group,input));
}

export function cacheTrace(guest){
  const {process:pid,caller,server,calls}=guest;
  const events=[];
  const zero=calls[0].sent;
  const track=(tid,name)=>events.push({ph:"M",name:"thread_name",pid,tid,args:{name}});
  track(caller,"Host requests");track(server,"Cache worker");
  const span=(tid,name,first,last,args)=>events.push({ph:"X",cat:"qnx.cache",pid,tid,name,
    ts:Number(first-zero)/1000,dur:Number(last-first)/1000,args});
  for(const c of calls){
    const info={key:c.mode,batch:c.group+1,request:c.index+1};
    span(caller,"MsgSend",c.sent,c.returned,{...info,writer:c.writer+1,source_pid:c.pid,row:c.row,
      verified:c.passed?1:0,total_ns:Number(c.returned-c.sent)});
    span(server,c.writer===c.index?"Replace":"Reuse",c.received,c.reply,{...info,work_ns:Number(c.reply-c.received)});
  }
  return JSON.stringify({traceEvents:events,displayTimeUnit:"ns",
    otherData:{clock:"QNX CLOCK_MONOTONIC",zero_ns:String(zero),elf_sha256:guest.elf,input_sha256:guest.wireHash}})+"\n";
}
