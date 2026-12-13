import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {mkdtemp,readFile,rm,writeFile,readdir} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

import {mapFile,readCacheMap,mapSummary,mapXML,mapCase,mapPosition,widgets} from "../web/organ-cache-map.js";
import {decodeRecordings} from "../web/organ-data.js";
import {hostCache,exampleSequence,inspectTrace,keys,observedXML,sequenceSchema} from "../web/organ-trace.js";
import {describePair,failureGroups,reduceFailure,replaySequence,writeSequence} from "../web/organ-reducer-data.js";
import {readCacheGuest,matchingBatch,recordings,cacheTrace,cacheEntry,entryReport} from "../web/organ-cache-guest.js";

const read=f=>readFile(new URL("../evidence/"+f,import.meta.url),"utf8");
const digest=s=>createHash("sha256").update(s).digest("hex");
const data=await decodeRecordings(read,digest);
const run=async name=>readCacheGuest(data,await read(recordings[name][0]),name,digest);
const short=await run("short"),stress=await run("stress");
const compact=await read(mapFile),map=await readCacheMap(data,compact,true,digest);
const inputs=exampleSequence().requests;
const entryJSON=(...args)=>JSON.stringify(entryReport(...args),null,2)+"\n";
const seq=(...requests)=>({schema:sequenceSchema,requests});
const lung=seq(inputs[21],inputs[22]);

test("all 30,192 IPC transactions preserve the Python schedule and independent cache states",()=>{
  assert.equal(short.calls.length,192);
  assert.equal(stress.calls.length,30000);
  assert.equal(short.elf,stress.elf);
  assert.notEqual(short.process,stress.process);
  assert.deepEqual(keys.map(k=>short.results[k][0].report.failures),[[9,22,43],[22],[]]);
  assert.deepEqual(keys.map(k=>stress.results[k][0].report.failures.length),[909,1,0]);
  assert.deepEqual(stress.results.time[0].report.failures,[9999]);
  assert.equal(stress.results.time[0].records[9999].writer,0);
  assert.equal(stress.results.identity[0].records[9999].writer,9999);
  for(const key of keys)assert.deepEqual(short.results[key][0].report.trace,hostCache(data,key));
});

test("one QNX write links 908 good reuses to the wrong last request, with exact relative clocks",()=>{
  const batch=stress.results.time[0],path=cacheEntry(batch,9999);
  assert.equal(path.calls.length,910);
  assert.equal(cacheEntry(batch,0),path);
  assert.equal(cacheEntry(batch,11),path);
  assert.deepEqual(path.wrong.map(c=>c.index),[9999]);
  const raw=entryJSON(stress,"time",1,10000),report=JSON.parse(raw);
  assert.equal(entryJSON(stress,"time",1,1),raw);
  assert.equal(entryJSON(stress,"time",1,12),raw);
  assert.equal(report.stdout_sha256,JSON.parse(stress.text).stdout_sha256);
  assert.equal(report.writer.request,1);
  assert.equal(report.writer.pid,42598504);
  assert.equal(report.writer.waveform,batch.report.results[0].shown.waveform);
  assert.deepEqual([report.correct_reads,report.wrong_reads],[908,1]);
  assert.deepEqual(report.reads.at(-1),{request:10000,signal:"lungs/obstructed",round_trip_ns:1640,
    since_writer_reply_ns:106091338,correct:false,expected_pid:42717288,expected_row:27,expected_time_ms:540,
    expected_waveform:batch.report.results[9999].expected.waveform});
  assert.notEqual(report.reads.at(-1).expected_waveform,report.writer.waveform);
  assert.equal(report.reads[0].request,12);
  for(const [i,read] of report.reads.entries()){
    const call=path.calls[i+1];
    assert.equal(read.request,call.index+1);
    assert.equal(read.since_writer_reply_ns,Number(call.received-path.calls[0].reply));
    assert.equal(read.correct,i!==908);
  }
});

test("cache entry traversal stops at each replacement and reset, even for the same source row",()=>{
  for(const guest of [short,stress]){
    for(const key of keys){
      for(const batch of guest.results[key]){
        const {records}=batch,visited=new Set();
        for(const r of records){
          if(r.writer!==r.index)continue;
          const {calls,wrong}=cacheEntry(batch,r.index);
          assert.equal(calls[0],r);
          assert.deepEqual(wrong,calls.filter(c=>!c.passed));
          for(const c of calls){
            assert.equal(c.mode,key);
            assert.equal(c.group,r.group);
            assert.equal(c.writer,r.index);
            assert.ok(!visited.has(c.index));
            visited.add(c.index);
          }
        }
        assert.equal(visited.size,records.length);
      }
    }
  }
  const fixed=JSON.parse(entryJSON(stress,"identity",1,10000));
  assert.equal(fixed.writer.request,10000);
  assert.deepEqual(fixed.reads,[]);
  assert.equal(JSON.parse(entryJSON(stress,"identity",1,1)).correct_reads,908);
  assert.deepEqual(JSON.parse(entryJSON(short,"time",6,1)).reads,[]);
  for(const args of [["time",1,0],["time",1,10001],["time",0,1],["toString",1,1],["time",2,1],["time",1,"2"]])
    assert.throws(()=>entryJSON(stress,...args),/Choose/);
});

test("a fresh two-action replay reproduces each complete binding and both deletions pass",()=>{
  for(const [guest,key,id,size] of [[short,"text",9,188],[short,"time",22,209],[short,"text",43,198],
    [stress,"time",9999,209],[stress,"text",12,186]]){
    const r=reduceFailure(data,guest.results[key][0].report,id,key);
    assert.equal(r.kind,"retained");
    assert.equal(writeSequence(r.input).length,size);
    assert.doesNotMatch(writeSequence(r.input),/pid|shown|waveform|fail|pass|expected|value/);
    const batch=matchingBatch(short,r.input);
    assert.ok(batch>0);
    for(const k of keys){
      for(const [i,replay] of r.tests[k].entries()){
        assert.deepEqual(replay.trace,short.results[k][batch-2+i].report.trace);
        if(i<2 || k==="identity")assert.ok(replay.passed);
      }
    }
    assert.deepEqual(r.tests[key][2].trace.observations[1],guest.results[key][0].report.trace.observations[id]);
    assert.deepEqual(r.tests[key].map(t=>t.passed),[true,true,false]);
  }
});

test("collapse 909 mismatches to two independent cases, preserve the first writer through 908 hits",()=>{
  const text=stress.results.text[0].report;
  const groups=failureGroups(data,text,"text");
  assert.deepEqual(groups.map(g=>[g.index,g.writer,g.count]),[[12,9,908],[9999,0,1]]);
  assert.deepEqual(groups[1].input,lung);
  assert.deepEqual(failureGroups(data,stress.results.time[0].report,"time"),groups.slice(1));
  assert.equal(failureGroups(data,stress.results.identity[0].report,"identity").length,0);
  assert.throws(()=>failureGroups(data,text,"time"),/full trace/);
  assert.equal(reduceFailure(data,text,9999,"text").checked,910);
});

test("reset slots on a different key, keep other widgets independent, and handle repeated cold tests",()=>{
  const [a,b]=lung.requests;
  const r=replaySequence(data,seq(a,inputs[0],a,inputs[2],b),"time");
  assert.deepEqual(r.writers,[0,1,0,3,0]);
  assert.equal(reduceFailure(data,r,4,"time").writer,0);
  const alternate=replaySequence(data,seq(a,inputs[19],a,b),"time");
  assert.equal(reduceFailure(data,alternate,3,"time").writer,2);
  assert.deepEqual(replaySequence(data,seq(a,inputs[19],b),"time").failures,[]);
  assert.equal(describePair(data,seq(b,a)).mode,"time");
  const refresh=describePair(data,seq(b,b));
  assert.deepEqual(refresh.candidates,[]);
  assert.equal(refresh.tests.text[2].writers[1],0);
});

test("a missing setup is labeled generated, a contradictory prefix never becomes evidence",()=>{
  const hit=short.results.time[0].report.trace.observations[22];
  const observed=observations=>inspectTrace(data,{schema:"ecg-organ-observations/v1",observations});
  const isolated=reduceFailure(data,observed([hit]),0);
  assert.equal(isolated.kind,"generated");
  assert.deepEqual(isolated.input,lung);
  const broken=structuredClone(short.results.time[0].report.trace.observations);
  broken[18].shown.pid++;
  assert.equal(reduceFailure(data,observed(broken),22,"time").kind,"generated");
  broken[18].shown.pid--;
  broken[0].shown.pid++;
  assert.equal(reduceFailure(data,observed(broken),22,"time").kind,"retained");
  assert.throws(()=>failureGroups(data,observed(broken),"time"),/full trace/);
});

test("do not manufacture a cache explanation for changed labels, mixed identifiers or clean rows",()=>{
  for(const mutate of [r=>r.text="299.0",r=>r.shown.pid++,r=>r.shown.value+=0.1,
    r=>r.shown.waveform="0".repeat(64),r=>r.requested_ms=560]){
    const trace=structuredClone(short.results.time[0].report.trace);
    mutate(trace.observations[22]);
    assert.equal(reduceFailure(data,inspectTrace(data,trace),22).kind,"unavailable");
  }
  const clean=short.results.identity[0].report;
  assert.equal(reduceFailure(data,clean,22).kind,"unavailable");
  assert.equal(reduceFailure(data,short.results.text[0].report,9,"time").kind,"unavailable");
  assert.throws(()=>reduceFailure(data,clean,48),/Choose/);
  assert.throws(()=>reduceFailure(data,clean,0,"anything"),/Unknown/);
});

test("sequence schema rejects any extra data, out-of-grid times, unknown signals and oversize sequences",()=>{
  for(const input of [null,{},seq(),{...lung,verdict:"PASS"},seq(null),seq({...inputs[21],shown:{}}),
    seq({signal:"heart",requested_ms:404.1}),seq({signal:"heart",requested_ms:844}),
    seq({signal:"brain/low",requested_ms:42}),seq({signal:"lungs/symmetric",requested_ms:5020}),
    seq({signal:"__proto__",requested_ms:0}),seq({signal:"brain",requested_ms:-4}),
    seq({signal:"heart",requested_ms:true}),seq(...Array(10001).fill(inputs[0]))])
    assert.throws(()=>replaySequence(data,input,"time"));
  assert.throws(()=>describePair(data,seq(inputs[0])));
  assert.throws(()=>replaySequence(data,lung,"bad"));
});

test("compare every archived row on all five grids with an immediate clean replay",()=>{
  const all=[];
  for(const signal of ["heart","brain/high","brain/low","lungs/symmetric","lungs/obstructed"]){
    const step=signal.startsWith("lungs")?20:4;
    for(let i=0;i<(step===4?211:251);i++)all.push({signal,requested_ms:i*step});
  }
  const r=replaySequence(data,seq(...all),"identity");
  assert.equal(r.results.length,1135);
  assert.ok(r.passed);
});

test("host vs guest clocks reject bad order, wrong writer and false sample IDs even after rehashing",async()=>{
  const signed=await read(recordings.short[0]);
  await assert.rejects(readCacheGuest(data,signed+" ","short",digest),/changed/);
  for(const change of [
    s=>s.guest_elf_sha256="0".repeat(64),s=>s.source_sha256["cache_target.c"]="0".repeat(64),
    s=>s.sequence=exampleSequence(),s=>s.extra=0,s=>s.stdout=s.stdout.replace("x86pc","other"),
    s=>s.stdout=s.stdout.replace("ROWS ","ROWS 0"),
    s=>s.stdout=s.stdout.trimEnd(),s=>s.stdout+=s.stdout.split("\n")[4]+"\n",
    ...[0,1,2,3,4,5,6,7,8].map(n=>s=>{
      const lines=s.stdout.split("\n"),fields=lines[4].split(" ");
      fields[n]=n<5?"50":n===8?"1":String(BigInt(fields[8])+1n);
      lines[4]=fields.join(" ");s.stdout=lines.join("\n");
    })
  ]){
    const raw=JSON.parse(signed);
    change(raw);raw.stdout_sha256=digest(raw.stdout);
    await assert.rejects(readCacheGuest(data,JSON.stringify(raw),null,digest));
  }
});

test("Perfetto preserves the original nanoseconds of each call and service interval",()=>{
  const file=JSON.parse(cacheTrace(short));
  assert.equal(file.traceEvents.length,386);
  const first=BigInt(file.otherData.zero_ns);
  for(const [i,c] of short.calls.entries()){
    const client=file.traceEvents[2+i*2],worker=file.traceEvents[3+i*2];
    assert.equal(client.tid,short.caller);assert.equal(worker.tid,short.server);
    assert.equal(client.name,"MsgSend");
    assert.equal(worker.name,c.writer===c.index?"Replace":"Reuse");
    assert.equal(Math.round(client.ts*1000),Number(c.sent-first));
    assert.equal(Math.round(worker.ts*1000),Number(c.received-first));
    assert.equal(Math.round(client.dur*1000),Number(c.returned-c.sent));
    assert.equal(Math.round(worker.dur*1000),Number(c.reply-c.received));
    assert.equal(client.args.writer,c.writer+1);
  }
});

const cli=fileURLToPath(new URL("../tools/replay_cache.mjs",import.meta.url));
function command(code,...args){
  const r=spawnSync(process.execPath,[cli,...args],{encoding:"utf8"});
  assert.equal(r.status,code,r.stderr||r.stdout);
  return r.stdout;
}

test("CLI follows a verified writer through readers, with a separate selection for a cold batch",async()=>{
  const d=await mkdtemp(join(tmpdir(),"entry "));
  try{
    const out=join(d,"entry.json"),path=name=>fileURLToPath(new URL("../evidence/"+recordings[name][0],import.meta.url));
    const args=["--follow",path("stress"),"--key","time","--at","10000","--out",out];
    const msg=command(0,...args);
    assert.match(msg,/writer #1 .*last read #10000/);
    assert.match(msg,/909 reads · 908 correct · 1 wrong/);
    assert.match(msg,/#10000 .*42717288 row 27 · 1640 ns/);
    command(2,...args);
    assert.equal(await readFile(out,"utf8"),entryJSON(stress,"time",1,1));
    assert.match(command(0,"--follow",path("short"),"--key","time","--at","2","--batch","7"),/1 read · 0 correct · 1 wrong/);
    for(const args of [[],["--at","0"],["--at","2","--batch","2"],["--at","1.5"],["--at","10001"]])
      command(2,"--follow",path("stress"),"--key","time",...args);
  }finally{await rm(d,{recursive:true,force:true});}
});

test("CLI exports two cold tests, reproduces one in CI, passes the fix, never overwrites inputs",async()=>{
  const d=await mkdtemp(join(tmpdir(),"cache case "));
  try{
    const path=f=>join(d,f);
    const full=path("original.json"),pair=path("requests.json"),results=path("result.xml");
    const capture=fileURLToPath(new URL("../evidence/qnx-cache-10k.json",import.meta.url));
    command(0,"--verify",capture,"--key","text","--readouts",full);
    command(0,"--suite",full,"--key","text","--out",path("cases"));
    assert.deepEqual((await readdir(path("cases"))).sort(),["01-heart.json","02-lungs.json"]);
    command(0,"--reduce",full,"--key","text","--at","10000","--out",pair);
    assert.equal(await readFile(pair,"utf8"),writeSequence(lung));
    assert.deepEqual(await readFile(pair),await readFile(path("cases/02-lungs.json")));
    command(1,"--replay",pair,"--key","time","--junit",results);
    assert.equal(await readFile(results,"utf8"),observedXML(replaySequence(data,lung,"time")));
    command(0,"--replay",pair,"--key","identity","--readouts",path("fixed.json"));
    command(1,"--reduce",path("fixed.json"),"--out",path("empty.json"));
    for(const args of [
        ["--suite",full,"--key","text","--out",path("cases")],
        ["--replay",pair,"--key","text","--junit",results],
        ["--reduce",full,"--at","1.5","--out",path("new.json")],
        ["--replay",pair,"--key","time","--junit",path("same"),"--readouts",path("./same")],
        ["--replay",pair,"--key","unknown"],["--replay",pair,"--key","time","--key","text"],
        ["--verify",pair],["--reduce",pair,"--out",path("invalid.json")],["--help",pair]
      ])command(2,...args);
    assert.deepEqual((await readdir(d)).sort(),["cases","fixed.json","original.json","requests.json","result.xml"]);
  }finally{await rm(d,{recursive:true,force:true});}
});

test("CLI only exports a hypothetical setup on explicit request",async()=>{
  const d=await mkdtemp(join(tmpdir(),"one cache read "));
  try{
    const obs=join(d,"input.json"),output=join(d,"pair.json");
    await writeFile(obs,JSON.stringify({schema:"ecg-organ-observations/v1",
      observations:[short.results.time[0].report.trace.observations[22]]}));
    assert.match(command(1,"--reduce",obs,"--out",output),/No matching captured prefix/);
    assert.deepEqual(await readdir(d),["input.json"]);
    assert.match(command(0,"--generate",obs,"--out",output),/Generated setup/);
    assert.equal(await readFile(output,"utf8"),writeSequence(lung));
  }finally{await rm(d,{recursive:true,force:true});}
});

test("all ordered pairs include self transitions and independently match all three guest decisions",()=>{
  assert.equal(map.total,474609);
  assert.equal(map.elf,short.elf);
  assert.equal(map.batches.length,95);
  assert.equal(map.batches.at(-1).writers.length,4609);
  assert.deepEqual(keys.map(k=>mapSummary(map,k).wrong),[9260,506,0]);
  assert.deepEqual(keys.map(k=>mapSummary(map,k).results.map(r=>r.count)),[[64,7342,1854],[0,502,4],[0,0,0]]);
  for(const widget of widgets){
    const plane=map.planes[widget],n=plane.n;
    assert.equal(n**2,plane.mask.length);
    for(let i=0;i<n;i++){
      assert.equal(plane.mask[i*n+i],7);
      for(let j=0;j<i;j++)assert.equal(plane.mask[i*n+j],plane.mask[j*n+i]);
    }
    for(const key of keys){
      for(const pos of plane.failures[key]){
        const pair=mapCase(map,widget,key,pos);
        const replay=replaySequence(data,pair.input,key);
        assert.equal(pair.passed,false);
        assert.equal(pair.reply,pair.first);
        assert.deepEqual(replay.trace.observations[1].shown,pair.reply.shown);
        assert.deepEqual(replay.failures,[1]);
        assert.equal(mapPosition(plane,pair.input),pos);
      }
    }
  }
});

test("a fresh two-action guest process reproduces the first brain collision in batch 67",async()=>{
  const single=await run("brain");
  const report=mapSummary(map,"time","brain");
  const first=report.results[0].example;
  assert.deepEqual([first.batch+1,first.pair+1,first.x+1,first.y+1],[67,3115,298,87]);
  assert.equal(single.elf,map.elf);
  assert.deepEqual(single.groups,[first.input]);
  assert.deepEqual(keys.map(k=>single.results[k][0].report.failures),[[1],[1],[]]);
  assert.deepEqual(map.planes.brain.failures.time.map(i=>mapCase(map,"brain","time",i).first.requested_ms),
    [344,756,344,756]);
  assert.equal(first.first.text,first.target.text);
  assert.notEqual(first.first.shown.value,first.target.shown.value);
  assert.equal(mapPosition(map.planes.heart,first.input),-1);
  assert.equal(mapCase(map,"brain","identity",first.position).reply,first.target);
  assert.equal(mapCase(map,"brain","time",first.x*422+first.y).first,first.target);
  assert.match(mapXML(report),/Batch 67, pair 3115/);
  assert.match(mapXML(mapSummary(map,"identity")),/tests="3" failures="0"/);
  assert.throws(()=>mapCase(map,"__proto__","time",0));
  assert.throws(()=>mapCase(map,"lungs","text",252004));
  assert.throws(()=>mapCase(map,"heart","invalid",0));
});

test("the reader checks every guest input and writer bit even for an unpinned imported map",async()=>{
  for(const alter of [
    s=>s.batches.pop(),s=>s.batches.reverse(),s=>s.extra=true,s=>s.guest_elf_sha256="b".repeat(64),
    s=>s.source_sha256={},s=>s.batches[0].header[2]="ROWS "+"0".repeat(64),
    s=>s.batches[0].header[3]="CACHE1 123 1 1 2 10000",
    s=>s.batches[0].writers="1"+s.batches[0].writers.slice(1),
    s=>s.batches.at(-1).writers=s.batches.at(-1).writers.slice(0,-1)+"3",
    s=>s.batches[0].stdout_sha256="bad"
  ]){
    const broken=JSON.parse(compact);alter(broken);
    await assert.rejects(readCacheMap(data,JSON.stringify(broken),false,digest));
  }
  await assert.rejects(readCacheMap(data,compact+" ",true,digest));
});

test("the pair map CI gate isolates the first counterexample and preserves a clean control",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"QNX pair map "));
  const invoke=(rc,...args)=>{
    const cmd=fileURLToPath(new URL("../tools/check_cache_map.mjs",import.meta.url));
    const job=spawnSync(process.execPath,[cmd,...args],{encoding:"utf8"});
    assert.equal(job.status,rc,job.stderr||job.stdout);
  };
  try{
    const input=join(dir,"brain.json"),xml=join(dir,"brain.xml"),none=join(dir,"none.json");
    invoke(1,"--key","time","--widget","brain","--first-failure",input,"--junit",xml);
    const summary=mapSummary(map,"time","brain");
    assert.equal(await readFile(input,"utf8"),writeSequence(summary.results[0].example.input));
    assert.equal(await readFile(xml,"utf8"),mapXML(summary));
    command(1,"--replay",input,"--key","time");
    command(0,"--replay",input,"--key","identity");
    invoke(0,"--key","identity","--first-failure",none);
    invoke(2,"--key","identity","--junit",xml);
    invoke(2,"--key","text","--verify",input,"--junit",none);
    invoke(2,"--key","text","--widget","unknown");
    assert.deepEqual((await readdir(dir)).sort(),["brain.json","brain.xml"]);
  }finally{await rm(dir,{recursive:true,force:true});}
});
