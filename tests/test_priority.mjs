import {test} from "node:test";
import assert from "node:assert/strict";
import {readFile,writeFile,mkdtemp,rm} from "node:fs/promises";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {resolve,join} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {sources} from "../web/organ-data.js";
import {packageExperiment,unpackExperiment} from "../web/organ-experiment.js";
import {verifyPriority,prioritySources,priorityFile,priorityRepeat,comparePriority,priorityAxis,
  pairPriority,patternAt,patternJUnit,priorityBands,bandsCSV,
  priorityTrace,priorityCSV,priorityJUnit} from "../web/organ-priority-data.js";

const root=fileURLToPath(new URL("..",import.meta.url));
const read=async file=>(await readFile(resolve(root,file),"utf8")).replace(/\r\n/g,"\n");
const hash=s=>createHash("sha256").update(s).digest("hex");
const heart=JSON.parse(await read("evidence/"+sources.pulse.file)).heart;
const raw=await read("evidence/"+priorityFile);
const study=await verifyPriority(raw,heart,true,hash);
const busy=comparePriority(study,"busy",4000);
const text=data=>JSON.stringify(data,null,2)+"\n";
const local=data=>verifyPriority(text(data),heart,false,hash);

function changed(index,column,value){
  const data=JSON.parse(raw),first=data.runs[0],lines=first.stdout.split("\n");
  const row=lines[index].split(" ");
  row[column]=typeof value==="function"?value(row):value;
  lines[index]=row.join(" ");
  first.stdout=lines.join("\n");first.stdout_sha256=hash(first.stdout);
  return data;
}

test("source digests, guest ELF, four orders and 128 matching replies",async()=>{
  for(const [name,digest] of Object.entries(prioritySources)){
    assert.equal(hash(await read("native/"+name)),digest);
  }
  assert.equal(study.elf,"8c001251d2794b5d4eb5be7146c25000025ef99fcd30db78bacf247e1ff7eb5d");
  assert.equal(study.runs.length,32);
  assert.equal(new Set(study.runs.map(r=>r.pid)).size,32);
  const counts=new Map();
  for(const run of study.runs){
    assert.equal(run.calls.length,4);
    for(const [i,c] of run.calls.entries()){
      const key=c.index+":"+i;
      counts.set(key,1+(counts.get(key)||0));
      assert.equal(c.pressure,130.511639);
      assert.equal(c.effective,c.policy==="fixed"?12:20);
      assert.equal(c.sender,20);
      assert.equal(c.peer>0,c.load==="busy");
      assert.equal(c.total,c.wait+c.service+Number(c.returned-c.replying));
    }
  }
  assert.equal(counts.size,16);
  assert.ok([...counts.values()].every(n=>n===8));
});

test("guest distributions, paired deltas and a load-free control",()=>{
  assert.equal(busy.fixed.median,9005951.5);
  assert.equal(busy.fixed.p95,9772666);
  assert.equal(busy.inherit.median,13074);
  assert.equal(busy.inherit.p95,157032);
  assert.equal(busy.inherit.max,216476);
  assert.equal(busy.inherit.worst,13);
  assert.equal(busy.pairedMedian,8963796);
  assert.equal(busy.fixed.overlaps,32);
  assert.equal(busy.inherit.overlaps,0);
  assert.ok(busy.inherit.calls.every(c=>c.start>=c.returned));
  assert.equal(busy.fixed.misses,32);
  assert.equal(busy.inherit.misses,0);
  assert.equal(comparePriority(study,"busy",9000).fixed.misses,16);
  assert.equal(comparePriority(study,"busy",10000).fixed.misses,0);
  const idle=comparePriority(study,"idle",4000);
  assert.equal(idle.fixed.median,2730.5);
  assert.equal(idle.inherit.median,13607);
  assert.equal(idle.inherit.misses+idle.fixed.misses,0);
  assert.equal(idle.fixed.overlaps+idle.inherit.overlaps,0);
});

test("budget equality passes and one nanosecond beyond it fails",async()=>{
  for(const delta of [0,1]){
    const input=changed(3,15,row=>String(BigInt(row[12])+3000n+BigInt(delta)));
    const adjusted=await local(input);
    const suite=priorityJUnit(adjusted,"idle","fixed",3);
    const first=suite.xml.split("</testcase>")[0];
    assert.equal(first.includes("<failure"),Boolean(delta));
    assert.equal(priorityCSV(adjusted,3).split("\n")[1].split(",")[22],delta?"MISS":"PASS");
  }
});

test("reject rehashed order, priority, CPU, model, timing and thread mutations",async()=>{
  for(const [line,col,value] of [
    [0,1,"Linux"],[1,1,"a".repeat(64)],[2,2,"3"],[2,3,"RR"],[2,7,"0"],
    [3,1,"1"],[3,2,"4096"],[3,3,"1"],[3,4,"0"],[3,5,"1"],[3,6,"3"],[3,7,"13"],
    [3,8,"16"],[3,9,"20"],[3,10,"9223372036854775808"],[3,12,r=>r[10]],
    [3,13,r=>r[15]],[3,15,r=>r[12]],[3,16,"1"],[3,19,"400"],[3,20,"130.511640"],
    [4,4,"99"],[4,10,"100"],[4,13,"01"],[5,6,"2"],[5,9,"12"],[5,18,"7999999"],
    [6,16,r=>r[17]],[6,18,"490000000"]
  ])await assert.rejects(local(changed(line,col,value)),undefined,"line "+line+" column "+col);
  await assert.rejects(verifyPriority(raw,{...heart,step_pct:125},true,hash));
  await assert.rejects(verifyPriority(raw+" ",heart,false,hash));
});

test("local four-run captures are distinct from the pinned archive",async()=>{
  const input=JSON.parse(raw);
  input.runs.length=4;
  const external=await local(input);
  assert.equal(external.bundled,false);
  assert.equal(external.runs.length,4);
  await assert.rejects(verifyPriority(text(input),heart,true,hash));
  for(const edit of [
    d=>d.runs.pop(),d=>d.runs.push(...d.runs),d=>d.runs[0].stdout+="X",
    d=>d.source_sha256["priority_target.c"]="0".repeat(64),d=>d.foreign="x",
    d=>d.guest_elf_sha256="1".repeat(64),
    d=>{
      const [a,b]=d.runs;
      b.stdout=b.stdout.replace(/PRIORITY1 \d+/,"PRIORITY1 "+a.stdout.split("\n")[2].split(" ")[1]);
      b.stdout_sha256=hash(b.stdout);
    }
  ]){
    const copy=structuredClone(input);
    edit(copy);await assert.rejects(local(copy));
  }
});

test("JUnit, CSV and Perfetto preserve the guest clock and original order",()=>{
  const report=priorityJUnit(study,"busy","fixed",4000);
  assert.equal(report.failures,32);
  assert.equal(report.xml.match(/<failure /g).length,32);
  assert.match(report.xml,/4145917 ns late/);
  assert.equal(priorityJUnit(study,"busy","inherit",4000).failures,0);
  const rows=priorityCSV(study,4000).trimEnd().split("\n").slice(1);
  assert.equal(rows.length,128);
  assert.equal(rows.filter(row=>row.includes(",MISS,")).length,32);
  for(const [i,run] of study.runs.entries()){
    const trace=JSON.parse(priorityTrace(study,i+1,4000));
    const events=trace.traceEvents.filter(e=>e.ph==="X");
    assert.equal(events.length,10);
    assert.equal(trace.otherData.stdout_sha256,run.record.stdout_sha256);
    const zero=BigInt(trace.otherData.origin_monotonic_ns);
    const calls=events.filter(e=>e.name.startsWith("MsgSend / "));
    assert.equal(calls.length,4);
    for(const [j,c] of run.calls.entries()){
      const e=calls[j],row=rows[i*4+j].split(",");
      assert.equal(row[11],String(c.sent));
      assert.equal(row[14],String(c.returned));
      assert.equal(row[19],String(c.overlap));
      assert.equal(row[20],String(c.total));
      assert.equal(e.args.cell,c.index);
      assert.equal(e.args.server_priority,c.effective);
      assert.equal(e.pid,c.pid);assert.equal(e.tid,c.caller);
      assert.equal(Math.round(e.dur*1000),c.total);
      assert.equal(zero+BigInt(Math.round(e.ts*1000)),c.sent);
    }
  }
});

const template='<html data-offline-start=""><script id="experiment" type="application/octet-stream" data-digest=""></script></html>';

test("a focused offline inspection binds its selected run, clocks, load and gate",async()=>{
  const view={test:"priority",record:"original",run:1,policy:"inherit",budget:4000,load:"busy",at:53950,zoom:"first"};
  assert.equal(priorityAxis(study.runs[0].cases.busy,4000000,"first"),69056);
  const page=await packageExperiment(template,study,view,hash);
  const [,digest,base64]=page.match(/data-digest="([a-f\d]+)">([^<]+)/);
  const data={pulse:{heart}};
  const restored=await unpackExperiment(data,base64,digest,hash);
  assert.deepEqual(restored.view,view);assert.equal(restored.study.text,raw);
  await assert.rejects(unpackExperiment(data,base64,"0".repeat(64),hash));
  for(const mutation of [{policy:"fixed"},{load:"idle"},{run:2},{budget:5},{additional:true},
    {zoom:"unknown"},{at:70000},{at:-1},{at:0.01},{run:0},{budget:0}]){
    const input=JSON.parse(atob(base64));
    Object.assign(input.view,mutation);
    const revised=btoa(JSON.stringify(input));
    await assert.rejects(unpackExperiment(data,revised,hash(revised),hash));
  }
  await assert.rejects(packageExperiment("empty",study,view,hash));
});

test("limits are strict integers for public exports",()=>{
  for(const n of [-1,0,1.4,"9",NaN,20001]){
    assert.throws(()=>comparePriority(study,"busy",n));
    assert.throws(()=>priorityTrace(study,1,n));
    assert.throws(()=>priorityCSV(study,n));
  }
  assert.throws(()=>priorityTrace(study,33,4000));
  assert.throws(()=>priorityJUnit(study,"idle","toString",4000));
  assert.throws(()=>comparePriority(study,"fast",4000));
});

test("host gate separates a budget miss from invalid evidence and protects outputs",async t=>{
  const folder=await mkdtemp(join(tmpdir(),"qnx-priority-"));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const file=name=>join(folder,name);
  const run=(...args)=>spawnSync(process.execPath,["tools/check_priority.mjs",...args],{cwd:root,encoding:"utf8"});
  const trace=file("trial.json"),xml=file("miss.xml"),csv=file("all.csv");
  const failing=run("--policy","fixed","--run","13","--trace",trace,"--csv",csv,"--junit",xml);
  assert.equal(failing.status,1,failing.stderr);
  assert.match(failing.stdout,/FAIL fixed \/ busy/);
  assert.equal(await read(trace),priorityTrace(study,13,4000));
  assert.equal(await read(xml),priorityJUnit(study,"busy","fixed",4000).xml);
  assert.equal(await read(csv),priorityCSV(study,4000));
  assert.equal(run().status,0);
  assert.equal(run("--policy","fixed","--load","idle").status,0);
  for(const args of [["--junit",xml],["--budget-us","01"],["--run","1"],["--policy","inherit","--policy","fixed"],
    ["--run","33","--trace",file("new")],["--junit",file("new"),"--trace",file("new")],["--verify",trace],
    ["--verify",folder],["--budget-us","1.0"],["--policy","constructor"]]){
    assert.equal(run(...args).status,2,String(args));
  }
  await assert.rejects(read(file("new")));
  assert.equal(await read(xml),priorityJUnit(study,"busy","fixed",4000).xml);
  const input=JSON.parse(raw);input.runs.length=4;
  await writeFile(file("local.json"),text(input));
  const result=run("--verify",file("local.json"));
  assert.equal(result.status,0);assert.match(result.stdout,/origin unverified.*4 runs.*16 MsgSend/);
});

const repeatRaw=await read("evidence/"+priorityRepeat);
const repeat=await verifyPriority(repeatRaw,heart,true,hash,"repeat");
const pair=pairPriority(study,repeat);

test("same ELF, later guest times and 64 distinct processes for the two captures",async()=>{
  const again=comparePriority(repeat,"busy",4000);
  assert.equal(again.fixed.median,8722330.5);
  assert.equal(again.inherit.median,11369);
  assert.equal(again.fixed.overlaps,32);
  assert.equal(again.inherit.overlaps,0);
  assert.equal(pair.items.length,256);
  assert.equal(new Set(pair.items.map(x=>x.call.pid)).size,64);
  assert.equal(pair.original.first,394);assert.equal(pair.original.last,8145);
  assert.equal(pair.repeat.first,352);assert.equal(pair.repeat.last,8125);
  assert.equal(pair.low,394);assert.equal(pair.high,8125);
  await assert.rejects(verifyPriority(repeatRaw,heart,true,hash));
  await assert.rejects(verifyPriority(raw,heart,true,hash,"repeat"));
  assert.throws(()=>pairPriority(repeat,study));
  assert.throws(()=>pairPriority(study,study));
  const copy=await verifyPriority(raw,heart,false,hash);
  assert.throws(()=>pairPriority(study,copy));
  const newer=await verifyPriority(repeatRaw,heart,false,hash);
  assert.equal(pairPriority(study,newer).bundled,false);
  assert.throws(()=>pairPriority(study,{...newer,elf:"1".repeat(64)}));
  newer.runs[0].pid=study.runs[0].pid;
  assert.throws(()=>pairPriority(study,newer));
  newer.runs[0].pid=repeat.runs[0].pid;
  newer.runs[0].calls[0].ready=study.runs.at(-1).calls.at(-1).ready;
  assert.throws(()=>pairPriority(study,newer));
});

test("every integer threshold agrees with direct classification of all 256 calls",()=>{
  const bands=priorityBands(pair);
  assert.equal(bandsCSV(pair).trimEnd().split("\n").length,bands.length+1);
  assert.equal(bands[0].first,1);
  assert.equal(bands.at(-1).last,20000);
  let next=1;
  for(const b of bands){
    assert.equal(b.first,next);
    assert.ok(b.last>=b.first);
    for(let us=b.first;us<=b.last;us++){
      for(const key of ["original","repeat"]){
        let wrong=0;
        for(const {call:c} of pair[key].items){
          const late=c.total>us*1000;
          if(late!==(c.load==="busy"&&c.policy==="fixed"))wrong++;
        }
        assert.equal(wrong,b[key]);
      }
      assert.equal(b.original+b.repeat===0,us>=394 && us<=8125);
    }
    next=b.last+1;
  }
});

test("a response three nanoseconds over the shared edge invalidates the next whole microsecond",()=>{
  assert.equal(patternJUnit(pair,4000).failures,0);
  assert.equal(patternAt(pair,8125).exceptions.length,0);
  assert.equal(patternAt(pair,393).original,1);
  assert.equal(patternAt(pair,393).repeat,0);
  for(const budget of [8126,8145]){
    const mismatch=patternAt(pair,budget);
    assert.equal(mismatch.original,0);
    assert.equal(mismatch.repeat,1);
    const [witness]=mismatch.exceptions;
    assert.equal(witness.run,11);
    assert.equal(witness.call.total,8125003);
    assert.equal(witness.call.total-8125000,3);
    assert.equal(witness.call.policy,"fixed");
    assert.equal(witness.call.load,"busy");
    assert.equal(witness.expectLate,true);
    assert.equal(patternJUnit(pair,budget).failures,1);
  }
  assert.equal(patternAt(pair,8146).original,1);
  assert.equal(patternAt(pair,8146).repeat,1);
  assert.equal(patternAt(pair,20000).exceptions.length,64);
});

test("the sweep exposes an empty interval if the three controls cannot be separated",()=>{
  const trial=structuredClone(repeat);
  trial.runs[0].calls.find(c=>c.index===0).total=12345678;
  const crossed=pairPriority(study,trial);
  assert.ok(crossed.low>crossed.high);
  assert.ok(priorityBands(crossed).every(b=>b.repeat>0));
  assert.equal(patternAt(crossed,4000).repeat,1);
});

test("an offline pair binds both captures and the focused comparison",async()=>{
  const view={test:"priority",record:"pair",budget:8145,focus:"edge",exception:1};
  const page=await packageExperiment(template,pair,view,hash);
  const [,digest,base64]=page.match(/data-digest="([a-f\d]+)">([^<]+)/);
  const data={pulse:{heart}};
  const restored=await unpackExperiment(data,base64,digest,hash);
  assert.deepEqual(restored.view,view);
  assert.equal(restored.study.original.study.text,raw);
  assert.equal(restored.study.repeat.study.text,repeatRaw);
  const payload=JSON.parse(atob(base64));
  payload.text=JSON.stringify([raw,raw]);
  const edited=btoa(JSON.stringify(payload));
  await assert.rejects(unpackExperiment(data,edited,hash(edited),hash));
  for(const v of [{exception:2},{budget:20001},{focus:"x"},{record:"repeat"},{extra:5}]){
    await assert.rejects(packageExperiment(template,pair,{...view,...v},hash));
  }
});

test("paired CLI distinguishes the experiment pattern from the timing gate",async t=>{
  const folder=await mkdtemp(join(tmpdir(),"qnx-pattern-"));
  t.after(()=>rm(folder,{recursive:true,force:true}));
  const file=name=>join(folder,name);
  const cli=(...args)=>spawnSync(process.execPath,["tools/check_priority.mjs",...args],{cwd:root,encoding:"utf8"});
  const xml=file("pair.xml"),csv=file("bands.csv");
  const result=cli("--record","pair","--budget-us","8145","--junit",xml,"--csv",csv);
  assert.equal(result.status,1,result.stderr);
  assert.match(result.stdout,/repeat run 11 \/ busy \/ fixed \/ 8125003 ns/);
  assert.equal(await read(xml),patternJUnit(pair,8145).xml);
  assert.equal(await read(csv),bandsCSV(pair));
  assert.equal(cli("--record","pair").status,0);
  assert.equal(cli("--record","repeat","--policy","fixed").status,1);
  assert.equal(cli("--record","repeat","--policy","inherit").status,0);
  for(const args of [["--record","pair","--policy","fixed"],["--record","pair","--trace",file("new")],
    ["--record","pair","--verify","evidence/"+priorityFile],["--record","other"]]){
    assert.equal(cli(...args).status,2,String(args));
  }
  assert.equal(cli("--record","pair","--verify","evidence/"+priorityRepeat).status,0);
});
