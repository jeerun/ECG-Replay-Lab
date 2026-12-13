import assert from "node:assert/strict";
import {test} from "node:test";
import {spawnSync} from "node:child_process";
import {mkdtemp,readFile,readdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {decodeRecordings} from "../web/organ-data.js";
import {closestChange,confirmOrders,defaultTrial,diagnose,observations,orderFiles,policies,
  holdOnePaint,rank,readObservations,readOrder,reportFor,swap} from "../web/organ-order.js";
import {orderCSV,orderJUnit,orderTest,orderTrace} from "../web/organ-order-tools.js";
import {compareScreens,readReferences,referenceFile} from "../web/organ-order-reference.js";
import {caseSource,frameCase,frameDiffFile,readFrameProof} from "../web/organ-order-case.js";
import {orderCTest} from "../web/organ-order-c.js";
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

test("recorded native runs bind all 34,560 screens, renderer sources, code and failure counts",async()=>{
  const text=await read(referenceFile),references=await readReferences(runs,text,digest);
  assert.deepEqual(references.map(group=>policies.map(k=>group[k].report.passed)),[[0,0,360,720],[0,0,360,720]]);
  for(const [i,group] of references.entries()){
    for(const key of policies){
      const comparison=compareScreens(reportFor(runs[i],key),group[key].report);
      assert.deepEqual(comparison,{changed:0,orders:0,first:null});
    }
  }
  assert.throws(()=>compareScreens(reports.arrival,references[1].arrival.report));
  assert.throws(()=>orderJUnit(first,reports.panel,references[1].panel));
  await assert.rejects(readReferences(runs,text+" ",digest));
  for(const change of [
    d=>d.runs.reverse(),d=>d.runs.pop(),d=>{d.runs[0].source_sha256="0".repeat(64);},
    d=>{d.runs[1].guest_elf_sha256=d.runs[0].guest_elf_sha256;},
    d=>{d.runs[0].screens="B"+d.runs[0].screens.slice(1);},
    d=>{d.runs[0].exit=0;},d=>{d.runs[2].stdout+="extra";},
    d=>{d.runs[1].screens=d.runs[1].screens.slice(3);},d=>{d.runs[0].extra="data";}
  ]){
    const doc=JSON.parse(text);change(doc);
    await assert.rejects(readReferences(runs,JSON.stringify(doc),digest,null));
  }
});

test("optional comparison fails a different but valid screen, and writes consistent JUnit",()=>inTemp(async f=>{
  const references=(await readReferences(runs,await read(referenceFile),digest))[0];
  assert.deepEqual(compareScreens(reports.batch,references.versioned.report),
    {orders:360,changed:360,first:{trial:10,step:6,visible:"AAA",reference:"BBB"}});
  const body=JSON.parse(observations(first,reports.versioned));
  // Keep A for one more callback in one order, then publish the complete B.
  const pick=body.trials.findIndex(t=>t.frames[4]==="BBB");
  body.trials[pick].frames[4]="AAA";
  body.trials[pick].frames.fill("AAA",0,4);
  const observed=readObservations(first,body);
  assert.equal(observed.passed,720);
  const diff=compareScreens(observed,references.versioned.report);
  assert.equal(diff.orders,1);
  const input=f("frames.json"),xml=f("different.xml"),proof=f("raw.json"),good=f("good.xml");
  await writeFile(input,JSON.stringify(body));
  await writeFile(proof,await read(referenceFile));
  const command=run(cli,"--observed",input,"--against","versioned","--junit",xml);
  assert.equal(command.status,1,command.stderr);
  assert.match(command.stdout,/720\/720 pass/);
  assert.ok(command.stdout.includes("First difference | order "+(pick+1)+" step "+diff.first.step));
  const output=await readFile(xml,"utf8");
  assert.equal(output,orderJUnit(first,observed,references.versioned));
  assert.match(output,/failures="1"/);
  assert.equal(output.match(/<failure /g).length,1);
  assert.equal(run(cli,"--list","--reference",proof).status,0);
  assert.equal(run(cli,"--policy","versioned","--against","versioned","--junit",good).status,0);
  assert.match(await readFile(good,"utf8"),/failures="0"/);
  for(const args of [["--policy","versioned","--against","unknown"],["--policy","arrival","--reference",proof],
    ["--policy","panel","--against","batch","--receipt",input]])assert.equal(run(cli,...args).status,2);
}));

test("the native source contains only validated samples and ranked reply orders",()=>inTemp(async f=>{
  const source=f("native renderer.c");
  const expected=orderCTest(second,"batch");
  assert.ok(expected.includes(second.hash));
  assert.throws(()=>orderCTest(first,"observed"));
  assert.throws(()=>orderCTest({...first,hash:"?"+first.hash},"panel"));
  assert.throws(()=>orderCTest({...first,trials:[...first.trials].reverse()},"arrival"));
  for(const patch of [{text:'"/*'},{signal:"heart\\n"},{shown:{...first.rows[0].shown,value:Infinity}},
    {shown:{...first.rows[0].shown,waveform:"0".repeat(64)+'"'}}])
    assert.throws(()=>orderCTest({...first,rows:[{...first.rows[0],...patch},...first.rows.slice(1)]},"batch"));
  const receipt=f("qnx.json");
  await writeFile(receipt,raw[1]);
  const batch=run(cli,"--receipt",receipt,"--policy","batch","--c-test",source);
  assert.equal(batch.status,1,batch.stderr);
  assert.equal(await readFile(source,"utf8"),expected);
  for(const args of [["--policy","arrival","--c-test",source],["--policy","panel","--c-test",f("test.js")],
    ["--observed",receipt,"--c-test",f("invalid.c")],["--policy","batch","--c-test",f("dup.c"),"--csv",f("dup.c")]]){
    assert.equal(run(cli,...args).status,2);
    assert.equal(await readFile(source,"utf8"),expected);
  }
}));

const template='<body data-offline-start=""><script id="order-report" type="application/octet-stream" data-digest=""></script>';
test("a portable delayed update can only describe the one injected host screen",async()=>{
  const view={policy:"observed",scenario:"hold",driver:"c",against:"versioned",
    trial:36,step:5,tab:"replay",filter:"any"};
  for(const study of runs){
    const held=holdOnePaint(study),reference=reportFor(study,"versioned");
    assert.equal(held.passed,720);
    assert.deepEqual(compareScreens(held,reference),
      {changed:1,orders:1,first:{trial:36,step:5,visible:"AAA",reference:"BBB"}});
    const html=await packageOrder(template,study,view,held,digest);
    const [,hash,payload]=html.match(/data-digest="([0-9a-f]+)">([^<]+)</);
    const opened=await unpackOrder(data,payload,hash,runs,digest);
    assert.deepEqual(opened.view,view);
    assert.deepEqual(opened.custom,held);
    await assert.rejects(packageOrder(template,study,view,reference,digest));
    for(const patch of [{against:"unknown"},{scenario:"other"},{scenario:true}])
      await assert.rejects(packageOrder(template,study,{...view,...patch},held,digest));
  }
});

test("the report restores the selected native driver and rejects unknown languages",async()=>{
  const view={policy:"batch",trial:36,step:5,tab:"host",filter:"stale",driver:"c"};
  const html=await packageOrder(template,first,view,null,digest);
  const [,hash,payload]=html.match(/data-digest="([0-9a-f]+)">([^<]+)</);
  assert.deepEqual((await unpackOrder(data,payload,hash,runs,digest)).view,view);
  for(const driver of [false,"native.exe",null,{},1])
    await assert.rejects(packageOrder(template,first,{...view,driver},null,digest));
});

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

test("C replay stops on the first difference of the selected order, including recovered screens",async()=>{
  const references=await readReferences(runs,await read(referenceFile),digest);
  for(const [i,study] of runs.entries()){
    const ref=references[i].versioned,delay=holdOnePaint(study);
    const diff=frameCase(study,delay,ref,36);
    assert.deepEqual([diff.first,diff.length,diff.prefix,diff.shared,diff.consistent],[5,5,"02354",1,1]);
    assert.equal(diff.actual[5],diff.expected[5]);
    const source=caseSource(study,delay,ref,36,"hold");
    assert.ok(!source.includes('"lungs/symmetric"'));
    assert.match(source,/if \(\+\+r->step == 5\) return previous;/);
    const normal=frameCase(study,delay,ref,35);
    assert.deepEqual([normal.length,normal.first],[6,0]);
    assert.equal(caseSource(study,delay,ref,35,"hold").includes("return previous;"),false);
    assert.match(caseSource(study,delay,ref,36),/recorded snapshots only/);
    const arrival=reportFor(study,"arrival");
    const immediate=frameCase(study,arrival,ref,361);
    assert.deepEqual([immediate.length,immediate.prefix,immediate.shared,immediate.consistent],[1,"3",120,120]);
    const frames=JSON.parse(observations(study,arrival));
    frames.trials[361].frames[0]="AAA";
    const custom=readObservations(study,frames);
    assert.equal(frameCase(study,custom,ref,361).consistent,119);
    assert.throws(()=>caseSource(study,custom,ref,36,"hold"));
    for(const policy of policies){
      const report=reportFor(study,policy);
      for(const [index,record] of report.results.entries()){
        const result=frameCase(study,report,ref,index+1);
        const first=record.frames.findIndex((s,k)=>s!==ref.report.results[index].frames[k])+1;
        assert.equal(result.length,first||6);
        assert.equal(result.shared,result.consistent);
      }
    }
    for(const number of [-1,0,721,1.5,"36",null])
      assert.throws(()=>caseSource(study,delay,ref,number));
    assert.throws(()=>caseSource(study,delay,references[1-i].versioned,36));
    const row={...ref.row,policy:"*/"};
    assert.throws(()=>caseSource(study,delay,{...ref,row},36));
    const broken=holdOnePaint(study);
    broken.results[35].frames[0]="A*/";
    assert.throws(()=>caseSource(study,broken,ref,36));
    const view={tab:"diff",organ:"brain",layer:0,depth:-12,tint:0,zoom:1,policy:"observed",scenario:"hold",trial:36,step:5,filter:"any"};
    const page=await packageOrder(template,study,view,delay,digest,references);
    const [,hash,payload]=page.match(/data-digest="([0-9a-f]+)">([^<]+)</);
    assert.deepEqual((await unpackOrder(data,payload,hash,runs,digest,references)).view,view);
    await assert.rejects(unpackOrder(data,payload,hash,runs,digest));
    for(const patch of [{against:"batch"},{trial:40},{step:6},{depth:51},{layer:2},{zoom:true},{tint:"0"}]){
      const changed=JSON.parse(atob(payload));
      Object.assign(changed.view,patch);
      const altered=btoa(JSON.stringify(changed));
      await assert.rejects(unpackOrder(data,altered,digest(altered),runs,digest,references));
    }
    await assert.rejects(packageOrder(template,study,{...view,organ:"constructor"},delay,digest,references));
    await assert.rejects(packageOrder(template,{...study,capture:-1},view,delay,digest));
  }
});

test("recorded QNX checks bind the exact C source and all six terminal outputs",async()=>{
  const refs=await readReferences(runs,await read(referenceFile),digest);
  const text=await read(frameDiffFile);
  const rows=await readFrameProof(runs,refs,text,digest);
  for(const row of rows)assert.deepEqual(row.checks.map(t=>t.exit),[0,1,0]);
  await assert.rejects(readFrameProof(runs,refs,text+" ",digest));
  for(const alter of [
    r=>r.checks[0].args="--until 5",r=>r.checks[1].exit=0,r=>r.checks[2].stdout+=" ",
    r=>r.checks.reverse(),r=>r.source_sha256="a".repeat(64),r=>r.guest_elf_sha256="b".repeat(64),
    r=>r.cross_built_elf_sha256="c".repeat(64),r=>r.checks[0].note="extra"
  ]){
    const doc=JSON.parse(text);
    alter(doc.runs[1]);
    await assert.rejects(readFrameProof(runs,refs,JSON.stringify(doc),digest,null));
  }
});

test("CLI generates a bounded C replay and offline view without narrowing the suite gate",()=>inTemp(async f=>{
  const html=f("diff.html"),base=f("template.html"),c=f("frame-repro.c"),control=f("same.c");
  await writeFile(base,template);
  const result=run(cli,"--scenario","hold","--run","2","--repro",c,"--html",html,"--template",base);
  assert.equal(result.status,1,result.stderr);
  assert.match(result.stdout,/1\/4320 screens differ/);
  assert.match(result.stdout,/order 36 \| 5\/6 replies/);
  const [,hash,payload]=(await readFile(html,"utf8")).match(/data-digest="([0-9a-f]+)">([^<]+)</);
  const references=await readReferences(runs,await read(referenceFile),digest);
  const {study,view,custom}=await unpackOrder(data,payload,hash,runs,digest,references);
  assert.equal(study.hash,second.hash);
  assert.deepEqual([view.tab,view.trial,view.step,view.scenario],["diff",36,5,"hold"]);
  const ref=references[1].versioned;
  assert.equal(await readFile(c,"utf8"),caseSource(study,custom,ref,36,"hold"));
  const heart=f("heart.html");
  assert.equal(run(cli,"--policy","arrival","--order","361","--repro",f("heart.c"),
    "--html",heart,"--template",base).status,1);
  const [,id,body]=(await readFile(heart,"utf8")).match(/data-digest="([0-9a-f]+)">([^<]+)</);
  const selected=await unpackOrder(data,body,id,runs,digest,references);
  assert.equal(selected.view.organ,"heart");
  assert.equal(selected.view.step,1);
  const matched=run(cli,"--scenario","hold","--order","35","--repro",control);
  assert.equal(matched.status,1);
  assert.match(matched.stdout,/order 35 \| 6\/6 replies \| match/);
  const path=f("check.json");await writeFile(path,await read(frameDiffFile));
  assert.equal(run(cli,"--list","--frame-proof",path).status,0);
  for(const args of [["--run","0"],["--run","3"],["--policy","batch"],["--observed",path],
    ["--receipt",path],["--repro",c],["--repro",f("out.cpp")],["--order","1"],["--scenario","hold"],
    ...["0","001","1.5","721","36 "].map(n=>["--order",n,"--repro",f("test.c")])])
      assert.equal(run(cli,"--scenario","hold",...args).status,2,args.join(" "));
  assert.equal(run(cli,"--list","--frame-proof",path,"--reference",path).status,2);
}));
