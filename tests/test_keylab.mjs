import assert from "node:assert/strict";
import {test} from "node:test";
import {spawnSync} from "node:child_process";
import {mkdtemp,readFile,readdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {decodeRecordings} from "../web/organ-data.js";
import {keyFields,keyFiles,readKeyLab,compareRuns,testKey,examineKey,parseFields,
  selectedFields,defaultKey,identityKey,readCollision,firstCollision,keyTrace,keyJUnit,keyTestSource,keySweepSource,ipcOverview,ipcPhases} from "../web/organ-keylab.js";
import {digest} from "../tools/probe_files.mjs";

const read=f=>readFile(new URL("../evidence/"+f,import.meta.url),"utf8");
const data=await decodeRecordings(read,digest);
const raw=await Promise.all(keyFiles.map(([f])=>read(f)));
const [first,second]=compareRuns(...await Promise.all(raw.map((text,i)=>readKeyLab(data,text,keyFiles[i][1],digest))));
const masks=Array.from({length:32},(_,i)=>i);
const cli=fileURLToPath(new URL("../tools/check_keylab.mjs",import.meta.url));
const env={...process.env};
delete env.NODE_TEST_CONTEXT; // Launch the exported file as a fresh test process.
const run=(...args)=>spawnSync(process.execPath,args,{encoding:"utf8",timeout:30000,env});
const inTemp=async fn=>{
  const dir=await mkdtemp(join(tmpdir(),"key-lab-"));
  try{await fn(dir);}finally{await rm(dir,{recursive:true,force:true});}
};

test("two captures on different worker PIDs agree on every native counter",()=>{
  assert.equal(first.calls,2270);
  assert.equal(new Set([first.pid,...first.lanes,second.pid,...second.lanes]).size,6);
  assert.equal(first.elf,second.elf);
  assert.deepEqual(first.values,second.values);
  assert.notEqual(first.hash,second.hash);
  assert.throws(()=>compareRuns(first,first));
  assert.throws(()=>compareRuns(first,{...second,lanes:first.lanes}));
  assert.throws(()=>compareRuns(first,{...second,elf:"0".repeat(64)}));
  assert.throws(()=>compareRuns(first,{...second,values:[]}));
});

test("fields round-trip and reject ambiguous or unknown keys",()=>{
  for(const k of masks)assert.equal(parseFields(selectedFields(k).join(",")||"none"),k);
  assert.equal(parseFields("pid,waveform,index"),identityKey);
  assert.equal(parseFields("pid,time_ms"),defaultKey);
  for(const bad of [undefined,3,"","pid,pid","foo","None","text,","none,time_ms","pid, index","<script>"])
    assert.throws(()=>parseFields(bad));
  for(const bad of [null,-1,32,.1,"1",undefined,NaN]){
    assert.throws(()=>selectedFields(bad));
    assert.throws(()=>testKey(first,bad));
    assert.throws(()=>keyTestSource(first,bad));
  }
});

test("derive all 32 counts by independent grouping of projected rows",()=>{
  const {recorded,expanded}=first;
  assert.equal(recorded.pairs,474609);
  assert.equal(expanded.pairs,1898436);
  assert.equal(recorded.passing.length,18);
  assert.deepEqual(expanded.passing,[14,15,28,29,30,31]);
  assert.deepEqual(expanded.minimal,[14,28]);
  assert.deepEqual(expanded.tables.map(r=>r.misses[6]),[0,1004,844]);
  for(const report of [recorded,expanded]){
    for(const key of masks){
      const names=keyFields.filter((_,i)=>key&(1<<i));
      let wrong=0;
      for(const plane of Object.values(first.planes)){
        const groups=new Map();
        for(const sample of plane){
          if(report===recorded && sample.lane)continue;
          const f=name=>name==="pid" && report===recorded?sample.sourcePid:sample[name];
          const value=JSON.stringify(names.map(f));
          const n=groups.get(value)||0;
          wrong+=2*n;
          groups.set(value,n+1);
        }
      }
      assert.equal(report.misses[key],wrong);
    }
  }
});

test("three distinct witnesses are necessary and sufficient for this projection family",()=>{
  assert.deepEqual(first.expanded.required,[13,23,27]);
  const cases=first.cases.filter(t=>!t.hit);
  assert.equal(cases.length,3);
  for(const k of masks){
    const result=testKey(first,k);
    const identical=t=>selectedFields(k).every(f=>t.left[f]===t.right[f]);
    assert.equal(result.passed,result.cases.every(t=>identical(t)===t.hit));
    assert.equal(result.passed,!result.missed && !result.original);
    assert.equal(result.cases.at(-1).pass,true);
    for(const t of result.cases)assert.equal(t.reuse,identical(t));
  }
  for(const witness of cases){
    const fail=testKey(first,witness.mask).cases.filter(t=>!t.pass);
    assert.deepEqual(fail.map(t=>t.id),[witness.id]);
  }
});

test("focused tests stay fixed while interactive playback explores other rows",()=>{
  const key=defaultKey;
  const bad=examineKey(first,key,"waveform",27);
  assert.equal(bad.left.call,477);
  assert.equal(bad.right.call,979);
  assert.equal(bad.bound.signal,"lungs/symmetric");
  assert.equal(bad.right.signal,"lungs/obstructed");
  assert.equal(bad.left.text,bad.right.text);
  assert.equal(bad.reuse,true);
  assert.equal(bad.pass,false);
  assert.equal(examineKey(first,key|8,"waveform",27).bound.call,979);
  assert.equal(examineKey(first,1,"row",101).bound.time_ms,400);
  assert.equal(examineKey(first,1,"row",101).right.time_ms,404);
  assert.equal(examineKey(first,24,"worker",86).pass,false);
  assert.equal(examineKey(first,31,"repeat",86).reuse,true);
  for(const [id,n] of [["waveform",250],["row",210],["worker",210],["repeat",210]]){
    for(let i=id==="row"?1:0;i<=n;i++){
      const {pass,bound,right}=examineKey(first,identityKey,id,i);
      assert.equal(pass,true);
      assert.equal(bound,right);
    }
  }
  for(const [id,i] of [["row",0],["row",211],["worker",-1],["x",2],["repeat",.5],["waveform",251]])
    assert.throws(()=>examineKey(first,key,id,i));
  assert.equal(testKey(first,key).missed,1848);
});

test("both traces preserve all QNX phase durations and coordinate systems",()=>{
  for(const [study,p50,p99,max,number] of [[first,2510,191711,971489,1253],[second,2642,177198,645683,989]]){
    const overview=ipcOverview(study);
    assert.equal(overview.p50,p50);
    assert.equal(overview.p99,p99);
    assert.equal(overview.max,max);
    assert.equal(overview.slowest.call,number);
    assert.deepEqual(overview.groups.map(g=>g.end-g.start),[422,502,502,422,422]);
    const events=JSON.parse(keyTrace(study)).traceEvents;
    assert.equal(events.length,3+2270*2);
    assert.deepEqual(events.slice(0,3).map(e=>e.pid),[study.pid,...study.lanes]);
    for(const [i,r] of overview.calls.entries()){
      const [deliver,service,resume]=ipcPhases(r);
      assert.equal(deliver+service+resume,r.ns);
      const a=events[3+2*i],b=events[4+2*i];
      assert.equal(a.pid,study.pid);
      assert.equal(b.pid,r.pid);
      assert.equal(a.args.call,i+1);
      assert.equal(b.args.call,i+1);
      assert.equal(a.args.producer,b.pid);
      assert.equal(b.args.source_pid,r.sourcePid);
      assert.equal(a.args.signal,r.signal);
      assert.equal(b.args.row,r.index);
      assert.equal(Math.round(a.dur*1000),r.ns);
      assert.equal(Math.round(b.dur*1000),service);
      assert.equal(Math.round(1000*(b.ts-a.ts)),deliver);
      assert.equal(Math.round(1000*(a.ts+a.dur-b.ts-b.dur)),resume);
    }
  }
});

test("reject edited fields, clock order, untrusted totals and unsupported envelopes",async()=>{
  const verify=text=>readKeyLab(data,text,null,digest);
  const record=JSON.parse(raw[0]);
  for(const patch of [{guest_elf_sha256:"0".repeat(64)},{source_sha256:{}},{stdout_sha256:"x"},{unknown:true}])
    await assert.rejects(verify(JSON.stringify({...record,...patch})));
  for(const [n,i,value] of [[0,2,"8.0"],[1,1,"1".repeat(64)],[2,1,"2".repeat(64)],[3,1,first.lanes[0]],
    [3,5,"-1"],[3,6,"1"],[4,3,first.lanes[1]],[5,8,"1"],[6,9,"00"],[7,10,"9".repeat(20)],
    [8,4,"c".repeat(64)],[80,6,"12"],[502,5,"NaN"],[837,7,"99999"],[2274,3,"9"],[2279,11,"0"]]){
    const lines=record.stdout.split("\n"),tokens=lines[n].split(" ");
    tokens[i]=String(value);lines[n]=tokens.join(" ");
    const stdout=lines.join("\n");
    await assert.rejects(verify(JSON.stringify({...record,stdout,stdout_sha256:digest(stdout)})));
  }
  await assert.rejects(verify(" ".repeat(1<<20)));
  await assert.rejects(readKeyLab(data,raw[0],keyFiles[1][1],digest));
  assert.equal((await readKeyLab(data,raw[0].replace(/\r?\n/g,"\r\n"),keyFiles[0][1],digest)).pid,first.pid);
});

test("CLI, generated Node tests, JUnit and trace have consistent verdicts",()=>inTemp(async dir=>{
  const list=run(cli,"--list");
  assert.equal(list.status,0,list.stderr);
  assert.equal(list.stdout.split("\n").filter(s=>/^\d+ \|/.test(s)).length,32);
  assert.match(list.stdout,/0 \| 1848 \| time_ms,pid/);
  for(const [k,expected,study] of [[6,1,first],[28,0,second],[0,1,first]]){
    const base=join(dir,"case-"+k);
    const js=base+".test.mjs",xml=base+".xml",trace=base+".trace.json";
    const args=["--fields",selectedFields(k).join(",")||"none","--test",js,"--junit",xml,"--trace",trace];
    if(study===second)args.push("--receipt",fileURLToPath(new URL("../evidence/"+keyFiles[1][0],import.meta.url)));
    const job=run(cli,...args);
    assert.equal(job.status,expected,job.stderr);
    assert.equal(await readFile(js,"utf8"),keyTestSource(study,k));
    assert.equal(await readFile(xml,"utf8"),keyJUnit(study,k));
    assert.equal(await readFile(trace,"utf8"),keyTrace(study));
    const node=run("--test","--test-reporter=tap",js);
    assert.equal(node.status,expected,node.stderr);
    const failures=testKey(study,k).cases.filter(t=>!t.pass).length;
    assert.match(node.stdout,new RegExp("# fail "+failures+"\\b"));
    assert.match(node.stdout,/# tests 4\b/);
    assert.ok(keyJUnit(study,k).includes('failures="'+failures+'"'));
    assert.equal(run(cli,...args).status,2);
  }
}));

test("CLI refuses bad flags, duplicate paths and pre-existing files before writing",()=>inTemp(async dir=>{
  const path=join(dir,"keep.test.mjs");
  await writeFile(path,"original");
  const other=join(dir,"absent.test.mjs");
  for(const args of [[],["--fields","pid,pid"],["--fields","other"],["--list","--fields","none"],
    ["--fields","pid","--fields","time_ms"],["--fields","pid","--test","invalid.mjs"],
    ["--fields","pid","--test",other,"--full-test",other],["--fields","pid","--full-test","bad.txt"],
    ["--fields","pid","--test",other,"--trace",other],["--fields","pid","--receipt",path],
    ["--fields","pid","--test",other,"--junit",path],["--fields","none","--receipt",dir]]){
    const job=run(cli,...args);
    assert.equal(job.status,2,job.stderr);
  }
  assert.deepEqual(await readdir(dir),["keep.test.mjs"]);
  assert.equal(await readFile(path,"utf8"),"original");
}));

test("full sweep detects a wrapped counter that passes the four focused tests",()=>inTemp(async dir=>{
  const js=join(dir,"full.test.mjs"),short=join(dir,"short.test.mjs");
  const job=run(cli,"--fields","pid,waveform,index","--test",short,"--full-test",js);
  assert.equal(job.status,0,job.stderr);
  assert.equal(await readFile(js,"utf8"),keySweepSource(first,28));
  const execute=file=>run("--test","--test-reporter=tap",file);
  const good=execute(js);
  assert.equal(good.status,0,good.stderr);
  assert.match(good.stdout,/# tests 6\b/);
  const wrap=s=>s.replace("sample.index]","sample.index % 128]");
  for(const file of [js,short])await writeFile(file,wrap(await readFile(file,"utf8")));
  assert.equal(execute(short).status,0);
  const bad=execute(js);
  assert.equal(bad.status,1);
  assert.match(bad.stdout,/# fail 6\b/);
  assert.match(bad.stdout,/166 wrong pairs\. First collision/);
  assert.match(bad.stdout,/"index":128/);
  const urls=bad.stdout.match(/https:\/\/\S+/g);
  assert.equal(urls.length,6);
  for(const url of urls){
    const {searchParams:p}=new URL(url);
    assert.equal(p.get("run"),"1");
    assert.equal(p.get("capture"),first.hash.slice(0,16));
    const {left,right}=readCollision(first,p.get("pair"));
    assert.equal(left.index,0);
    assert.equal(right.index,128);
    assert.equal(left.pid,right.pid);
    assert.equal(left.waveform,right.waveform);
  }
  await writeFile(js,keySweepSource(first,6));
  const known=execute(js);
  assert.equal(known.status,1);
  assert.match(known.stdout,/# fail 2\b/);
  assert.match(known.stdout,/1004 wrong pairs/);
  assert.match(known.stdout,/844 wrong pairs/);
}));

test("matrix returns the first ordered collision per key and rejects cross-widget links",()=>{
  for(const study of [first,second]){
    for(const [mode,report] of [["original",study.recorded],["replay",study.expanded]]){
      for(const key of masks){
        const pair=firstCollision(study,mode,key);
        assert.equal(!!pair,!!report.misses[key]);
        if(!pair)continue;
        assert.equal(pair.same&key,key);
        assert.ok(pair.left.call<pair.right.call);
        assert.deepEqual(readCollision(study,pair.token),pair);
        if(mode==="original"){
          assert.equal(pair.left.pid,pair.left.sourcePid);
          assert.equal(pair.right.pid,pair.right.sourcePid);
        }
      }
    }
    assert.equal(firstCollision(study,"replay",6).token,"replay.423.925");
    assert.equal(firstCollision(study,"replay",0).token,"replay.1.2");
  }
  for(const bad of ["","original.1.1","replay.0.1","original.1.212","replay.422.423",
    "replay.01.3","x.1.2","replay.1.2.3","replay.2270.2271","original.1.1136"])
    assert.throws(()=>readCollision(first,bad));
  assert.throws(()=>firstCollision(first,"other",0));
});

test("custom capture test output never links to a bundled run with different samples",async()=>{
  const text=JSON.stringify(JSON.parse(raw[0]));
  const local=await readKeyLab(data,text,null,digest);
  assert.equal(local.capture,-1);
  assert.ok(!keySweepSource(local,6).includes("https://"));
  assert.ok(keySweepSource(second,6).includes("run=2&capture="+second.hash.slice(0,16)));
});
