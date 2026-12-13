import assert from "node:assert/strict";
import {test} from "node:test";
import {spawnSync} from "node:child_process";
import {mkdtemp,readFile,readdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {decodeRecordings} from "../web/organ-data.js";
import {closestChange,confirmOrders,defaultTrial,diagnose,observations,orderFiles,policies,
  rank,readObservations,readOrder,reportFor,swap} from "../web/organ-order.js";
import {orderCSV,orderJUnit,orderTest,orderTrace} from "../web/organ-order-tools.js";
import {packageOrder,unpackOrder} from "../web/organ-order-report.js";
import {digest} from "../tools/probe_files.mjs";

const read=f=>readFile(new URL("../evidence/"+f,import.meta.url),"utf8");
const data=await decodeRecordings(read,digest);
const raw=await Promise.all(orderFiles.map(([f])=>read(f)));
const parse=(s,hash=null)=>readOrder(data,s,hash,digest);
const runs=confirmOrders(...await Promise.all(raw.map((s,i)=>parse(s,orderFiles[i][1]))));
const [first,second]=runs;
const reports=Object.fromEntries(policies.map(p=>[p,reportFor(first,p)]));
const cli=fileURLToPath(new URL("../tools/check_order.mjs",import.meta.url));
const env={...process.env};
delete env.NODE_TEST_CONTEXT;
const run=(...args)=>spawnSync(process.execPath,args,{encoding:"utf8",timeout:30000,env});
const inTemp=async fn=>{
  const folder=await mkdtemp(join(tmpdir(),"reply-order-"));
  try{await fn(name=>join(folder,name),folder);}finally{await rm(folder,{recursive:true,force:true});}
};

test("two independent QNX captures cover each order once with six concurrent clients",()=>{
  assert.throws(()=>confirmOrders(first,first));
  for(const other of [{server:first.server},{clients:first.clients},{elf:"1".repeat(64)},{hash:first.hash}])
    assert.throws(()=>confirmOrders(first,{...second,...other}));
  for(const study of runs){
    assert.equal(study.trials.length,720);
    assert.equal(new Set(study.trials.map(t=>t.order)).size,720);
    for(const [i,t] of study.trials.entries()){
      assert.equal(rank(t.order),i+1);
      assert.ok(t.calls.every(c=>c.received<=t.calls[0].release));
      assert.ok(t.calls.every(c=>BigInt(c.rcvid)>BigInt(Number.MAX_SAFE_INTEGER)));
      for(let j=0;j<5;j++){
        const other=study.trials[swap(t.order,j)-1];
        assert.equal(swap(other.order,j),i+1);
        assert.notEqual(other.n,t.n);
        assert.ok(t.calls[j].observed<=t.calls[j+1].release);
      }
    }
  }
  for(const order of ["01234","011345","12345x",12345,null])assert.throws(()=>rank(order));
  for(const at of [undefined,"3",.5,-1,5])assert.throws(()=>swap("012345",at));
});

test("recomputed hashes cannot bypass the timing, waveform and native history checks",async()=>{
  const doc=JSON.parse(raw[0]);
  const firstLines=doc.stdout.trim().split("\n").map(s=>s.split(" "));
  for(const [row,col,value] of [
    [0,2,"9.0"],[3,3,firstLines[3][4]],[3,1,firstLines[3][4]],[4,2,"2"],[10,2,"111111"],
    [10,3,"012354"],[10,5,"123456"],[10,7,"000000"],[11,2,"0"],[11,3,firstLines[12][3]],
    [11,4,firstLines[15][3]],[12,4,firstLines[11][4]],[11,3,"9223372036854775808"],
    [11,8,(BigInt(firstLines[11][7])-1n).toString()],[12,7,(BigInt(firstLines[11][9])-1n).toString()],
    [18,5,(BigInt(firstLines[16][9])-1n).toString()],[5049,9,"9223372036854775807"]
  ]){
    const lines=doc.stdout.split("\n"),fields=lines[row].split(" ");
    fields[col]=value;
    lines[row]=fields.join(" ");
    const stdout=lines.join("\n");
    await assert.rejects(parse(JSON.stringify({...doc,stdout,stdout_sha256:digest(stdout)})));
  }
  await assert.rejects(parse(raw[1],orderFiles[0][1]));
  for(const change of [{schema:"other"},{source_sha256:{}},{extra:1},{stdout_sha256:"0".repeat(64)}])
    await assert.rejects(parse(JSON.stringify({...doc,...change})));
  await assert.rejects(parse(" ".repeat(1048577)));
  assert.equal((await parse(raw[0].replace(/\r?\n/g,"\r\n"),orderFiles[0][1])).capture,0);
});

test("a single adjacent swap changes the last screen while both orders mix along the way",()=>{
  assert.equal(defaultTrial,36);
  const a=first.trials[35],b=first.trials[34];
  assert.equal(a.order,"023541");
  assert.equal(b.order,"023514");
  assert.equal(swap(a.order,4),b.n);
  assert.deepEqual(first.rows.map(row=>row.text),["130.5","299.1","84.4","130.5","299.1","84.4"]);
  assert.deepEqual(a.screens.arrival,["AAA","AAA","BAA","BAB","BBB","BAB"]);
  assert.deepEqual(b.screens.arrival,["AAA","AAA","BAA","BAB","BAB","BBB"]);
  assert.deepEqual(a.screens.batch,["AAA","AAA","AAA","AAA","BBB","AAA"]);
  assert.deepEqual(a.screens.versioned,["AAA","AAA","AAA","AAA","BBB","BBB"]);
  assert.deepEqual(reports.arrival.results[35].flags,{mixed:3,backward:6,stale:6,early:0});
  assert.deepEqual(reports.arrival.results[34].flags,{mixed:3,backward:0,stale:0,early:0});
  assert.deepEqual(closestChange(first,reports.arrival,36,"stale"),{n:35,swaps:1});
  for(const [i,p] of policies.entries()){
    const r=reports[p];
    assert.equal(r.passed,[0,0,360,720][i]);
    assert.deepEqual(Object.values(r.counts),[[720,630,630,0],[720,0,0,0],[0,360,360,0],[0,0,0,0]][i]);
    assert.deepEqual(reportFor(second,p).results,r.results);
    const xml=orderJUnit(first,r);
    assert.equal(xml.split("<testcase ").length-1,720);
    assert.equal(xml.split("<failure ").length-1,720-r.passed);
  }
});

// Multi-source breadth-first distances, independent of the inversion count in the UI.
function distances(side){
  const d=new Map(side.map(n=>[n,0])),queue=[...side];
  for(const n of queue){
    for(let j=0;j<5;j++){
      const next=swap(first.trials[n-1].order,j);
      if(!d.has(next)){d.set(next,d.get(n)+1);queue.push(next);}
    }
  }
  return d;
}
test("nearest opposite result is minimal for all 720 selections",()=>{
  for(const [report,rule] of [[reports.arrival,"stale"],[reports.batch,"any"]]){
    const fails=n=>rule==="any"?!report.results[n-1].pass:!!report.results[n-1].flags[rule];
    for(const side of [true,false]){
      const targets=first.trials.map(t=>t.n).filter(n=>fails(n)===side),expected=distances(targets);
      for(const t of first.trials){
        if(fails(t.n)===side)continue;
        const other=closestChange(first,report,t.n,rule);
        assert.equal(fails(other.n),side);
        assert.equal(other.swaps,expected.get(t.n));
      }
    }
  }
  assert.equal(closestChange(first,reports.arrival,18,"mixed"),null);
  assert.equal(closestChange(first,reports.versioned,18,"any"),null);
  assert.throws(()=>closestChange(first,reports.arrival,11,"constructor"));
});

test("screen files are data, bound to the guest output and all 720 specific orders",()=>{
  const json=observations(first,reports.versioned),doc=JSON.parse(json);
  assert.equal(readObservations(first,doc).passed,720);
  assert.throws(()=>readObservations(second,doc));
  for(const mutate of [d=>{d.code="throw 42";},d=>d.trials.pop(),d=>d.trials.reverse(),
    d=>d.trials[12].frames.pop(),d=>d.trials[3].order.reverse(),
    d=>{d.trials[4].frames[1]="<script>";},d=>{d.trials[0].frames[0]=["ABC"];} ]){
    const copy=JSON.parse(json);mutate(copy);assert.throws(()=>readObservations(first,copy));
  }
  doc.trials[0].frames.fill("BBB");
  const report=readObservations(first,doc);
  assert.equal(report.passed,719);
  assert.deepEqual(report.counts,{mixed:0,backward:0,stale:0,early:1});
  assert.equal(report.results[0].first,1);
  assert.throws(()=>diagnose("012345",["AAA"]));
  assert.throws(()=>reportFor(first,"observed",[]));
  assert.throws(()=>orderTest(first,"observed"));
});

const template='<body data-offline-start=""><script id="order-report" type="application/octet-stream" data-digest=""></script>';
test("the portable report re-verifies raw evidence, host screens, selection and JUnit",async()=>{
  const local=await parse(JSON.stringify(JSON.parse(raw[1])));
  assert.equal(local.capture,-1);
  for(const s of [first,second,local]){
    const custom=readObservations(s,JSON.parse(observations(s,reportFor(s,"batch"))));
    for(const policy of ["arrival","observed"]){
      const view={policy,trial:36,step:5,tab:"map",filter:"stale"};
      const html=await packageOrder(template,s,view,policy==="observed"?custom:null,digest);
      const [,hash,text]=html.match(/data-digest="(\w+)">([^<]+)</);
      const restored=await unpackOrder(data,text,hash,runs,digest);
      assert.deepEqual(restored.view,view);
      assert.equal(restored.study.hash,s.hash);
      assert.equal(restored.custom?.passed,policy==="observed"?360:undefined);
      await assert.rejects(unpackOrder(data,text+"A",hash,runs,digest));
      const doc=JSON.parse(atob(text));
      for(const patch of [{view:{...view,step:7}},{view:{...view,trial:-1}},{capture:"0".repeat(64)},
        {result:"0".repeat(64)},{view:{...view,tab:"<script>"}}]){
        const bad=btoa(JSON.stringify({...doc,...patch}));
        await assert.rejects(unpackOrder(data,bad,digest(bad),runs,digest));
      }
    }
  }
});

test("every CSV row and Perfetto slice recovers the guest clocks and full receive IDs",()=>{
  const rows=orderCSV(first,reports.arrival).trim().split("\n").slice(1).map(line=>line.split(","));
  const spans=JSON.parse(orderTrace(first)).traceEvents.filter(e=>e.ph==="X");
  assert.equal(rows.length,4320);assert.equal(spans.length,8640);
  for(const [i,row] of rows.entries()){
    const trial=first.trials[Math.floor(i/6)],c=trial.calls[i%6];
    assert.equal(row[15],trial.screens.arrival[i%6]);
    assert.deepEqual(row.slice(10,15),[c.sent,c.received,c.release,c.returned,c.observed].map(String));
    const msg=spans[2*i],echo=spans[2*i+1];
    assert.equal(msg.pid,c.client);assert.equal(echo.pid,first.server);
    assert.equal(msg.args.rcvid,c.rcvid);assert.equal(echo.args.echo_rcvid,c.echo);
    assert.equal(msg.args.accepted,trial.accepted.indexOf(String(c.slot))+1);
    assert.equal(Math.round(msg.dur*1000),Number(c.returned-c.sent));
    assert.equal(Math.round(echo.dur*1000),Number(c.observed-c.release));
  }
});

test("standalone renderer tests reproduce the original, patched and regressed policies offline",()=>inTemp(async f=>{
  const js=f("renderer.test.mjs");
  for(const p of policies){
    const source=orderTest(first,p);
    await writeFile(js,source);
    const json=f(p+".json");
    const actual=run(js,"--save",json);
    assert.equal(actual.status,p==="versioned"?0:1,actual.stderr);
    assert.equal(await readFile(json,"utf8"),observations(first,reports[p]));
    if(p==="arrival"){
      const pair=run(js,"--focus","stale","36","35");
      assert.equal(pair.status,1);
      assert.match(pair.stdout,/1\/2 orders failed.*Order 36 step 6/);
      assert.match(pair.stdout,/Order 35 \| visible revisions/);
      assert.equal(run(js,"--focus","stale","35").status,0);
      assert.equal(run(js,"--focus","any","35").status,1);
      for(const args of [["mixed","0"],["stale","721"],["early","2","2"],["unknown","1"]])
        assert.notEqual(run(js,"--focus",...args).status,0);
    }
  }
  assert.equal(run("--test",js).status,0);
  const broken=orderTest(first,"versioned").replace(" && revision > screen[0]","");
  await writeFile(js,broken);
  const out=f("mutant.json");
  const result=run(js,"--save",out);
  assert.equal(result.status,1);assert.match(result.stdout,/360\/720 orders failed/);
  const xml=f("mutant.xml"),html=f("mutant.html"),lab=f("template.html");
  await writeFile(lab,template);
  const checked=run(cli,"--observed",out,"--junit",xml,"--html",html,"--template",lab);
  assert.equal(checked.status,1);assert.match(checked.stdout,/observed \| 360\/720 pass/);
  assert.equal(await readFile(xml,"utf8"),orderJUnit(first,readObservations(first,JSON.parse(await readFile(out,"utf8")))));
  assert.match(await readFile(html,"utf8"),/data-digest="[a-f0-9]{64}"/);
}));

test("host CLI validates options and output paths before writing and rejects unrelated frames",()=>inTemp(async (f,dir)=>{
  const file=f("placeholder.xml"),full=f("new.xml");
  await writeFile(file,"keep");
  for(const args of [[],["--list","--junit",full],["--policy","invalid"],
    ["--policy","versioned","--junit",full,"--test",file],
    ["--policy","batch","--junit",full,"--csv",file],
    ["--policy","versioned","--receipt",file],["--policy","batch","--policy","batch"],
    ["--policy","panel","--junit",full,"--csv",full],["--observed",file],
    ["--policy","arrival","--html",f("report.html")]]){
    assert.equal(run(cli,...args).status,2,args.join(" "));
  }
  assert.equal(await readFile(file,"utf8"),"keep");
  assert.deepEqual(await readdir(dir),["placeholder.xml"]);
  assert.equal(run(cli,"--list").status,0);
  const frames=f("frames.json"),receipt=fileURLToPath(new URL("../evidence/"+orderFiles[1][0],import.meta.url));
  const done=run(cli,"--policy","versioned","--receipt",receipt,"--save",frames,"--junit",full);
  assert.equal(done.status,0,done.stderr);
  assert.equal(await readFile(full,"utf8"),orderJUnit(second,reportFor(second,"versioned")));
  assert.equal(run(cli,"--observed",frames).status,0);
  assert.equal(run(cli,"--observed",frames,"--receipt",
    fileURLToPath(new URL("../evidence/"+orderFiles[0][0],import.meta.url))).status,2);
}));
