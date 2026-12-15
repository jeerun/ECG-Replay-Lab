import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,rmSync,writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {tmpdir} from "node:os";
import {digest} from "../tools/watchdog_io.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {verifyContinuity,frameAt,continuityRows} from "../web/continuity-data.js";
import {motionFile,motionHash,motionSourceHash,verifyMotion,poseAt,organOrder,routeFrame} from "../web/motion-data.js";
import {guideState} from "../web/motion-guide.js";
import {motionSummary,motionCSV,motionTrace,motionJUnit,motionSteps,motionSarif} from "../web/motion-report.js";
import {displayPose,fitMotion,compareBases,driveHeart,thoracicPose} from "../web/motion-scene.js";
import {valveStudy,valveCheck,valveCSV,valveJUnit} from "../web/motion-valve.js";
import {thorax,fitLungs} from "../web/continuity-scene.js";
import {lungGeometry} from "../web/organ-lungs.js";
import {localPlan,answerPlan,verifyPlan,safeQuestion} from "../web/motion-assistant.js";
import {prepareDebug,answerDebug} from "../cloudflare/policy.mjs";
import * as THREE from "../web/three.module.js";

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const read=name=>readFileSync(join(root,name),"utf8").replaceAll("\r\n","\n");
const evidence=file=>read("evidence/"+file);
const data=await decodeRecordings(evidence,digest);
const study=await verifyContinuity(evidence("qnx-continuity.json"),data,{digest});
const run=study.runs[0];
const raw=evidence(motionFile);
const batch=await verifyMotion(raw,data,{digest});
const {rejected:bad,retry:fixed,transactions}=batch;
const kernelEvents=batch.kernel.events;
const selected=run.workers.E.bySeq.get(routeFrame);
function mutate(fn){
  const copy=JSON.parse(raw);
  fn(copy);
  copy.kernel.events_sha256=digest(copy.kernel.events);copy.stdout_sha256=digest(copy.stdout);
  return verifyMotion(JSON.stringify(copy),data,{digest,bundled:false});
}
function replaceTX(doc,t,n,patch){
  const s=batch.lines[t.line-1],a=s.split(" ");
  a[n]=patch;
  doc.stdout=doc.stdout.replace(s,a.join(" "));
}

test("case guide compares two verified replies and identifies the displayed sender",()=>{
  const stages=[guideState(batch,179,false),guideState(batch,routeFrame,true),guideState(batch,routeFrame,false)];
  assert.deepEqual(stages.map(r=>r.step),[1,2,3]);
  for(const {rows,difference} of stages){
    assert.equal(difference,"126.82");
    assert.deepEqual(rows.map(r=>[r.name,r.pid,r.value,r.result,r.line]),[
      ["Left lung",bad.w.pid,"213.34","Rejected",bad.trace.start.line],
      ["Right lung",fixed.w.pid,"340.16","Accepted",fixed.trace.start.line]]);
    assert.equal(rows[0].ratio,21334/34016);
    assert.equal(rows[1].ratio,1);
  }
});
test("a new recording supplies its own process IDs and trace lines to the guide",()=>{
  const alternate=t=>({...t,w:{...t.w,pid:t.w.pid+100},trace:{...t.trace,start:{line:t.trace.start.line+80}}});
  const g=guideState({rejected:alternate(bad),retry:alternate(fixed)},routeFrame,true);
  assert.equal(g.rows[0].pid,bad.w.pid+100);
  assert.equal(g.rows[1].line,fixed.trace.start.line+80);
});

test("motion source, all displayed inputs, identities and kernel receipts agree",()=>{
  assert.equal(batch.identity,motionHash);
  assert.equal(batch.doc.source,read("native/motion.c"));
  assert.equal(motionSourceHash,digest(batch.doc.source));
  assert.deepEqual(batch.rows.map(r=>r.slice(0,4)),continuityRows(data));
  assert.equal(new Set([batch.pid,...Object.values(batch.workers).map(w=>w.pid)]).size,5);
  assert.equal(new Set(Object.values(batch.workers).map(w=>w.coid)).size,4);
  assert.equal(batch.poses.length,420);assert.equal(transactions.length,1681);
  assert.equal(transactions.filter(t=>!t.accepted).length,1);
  assert.equal(new Set(transactions.map(t=>t.trace.reply.line)).size,1681);
  for(const t of transactions){
    assert.equal(t.trace.start.pid,t.w.pid);
    assert.equal(t.trace.receipt.pid,t.w.pid);
    assert.equal(t.trace.reply.pid,batch.pid);
    assert.ok(t.trace.start.line<t.trace.receipt.line&&t.trace.receipt.line<t.trace.reply.line);
    assert.ok(t.trace.span>0&&t.trace.cycles>0);
    assert.equal(kernelEvents[t.trace.start.index].line,t.trace.start.line);
    assert.ok([t.a,t.b,t.c].every(n=>n>=0&&n<=10000));
  }
  assert.equal(batch.poses[0].R.c,9999,"peak inspiratory flow must not overflow int32");
  assert.equal(bad.w.pid,938012);assert.equal(fixed.w.pid,938013);
  assert.equal(bad.i,fixed.i);assert.equal(bad.index+1,fixed.index);
  assert.equal(bad.trace.start.line,16556);assert.equal(fixed.trace.start.line,16564);
  assert.equal(bad.trace.span,927);assert.equal(fixed.trace.span,1726);
  assert.equal(bad.value,21334);assert.equal(fixed.value,34016);
  assert.equal(bad.w.channel,fixed.w.channel);assert.notEqual(bad.w.coid,fixed.w.coid);
});

test("host rejects forged checks, repacked endpoints, payloads, clocks and source",async()=>{
  await assert.rejects(verifyMotion(raw+" ",data,{digest}),/Unexpected motion recording/);
  for(const [field,value] of [[1,"299"],[2,"L"],[3,"R"],[4,fixed.w.pid],[5,"99"],[6,fixed.w.coid],
    [7,fixed.w.pid],[8,999],[9,17],[10,"1"],[11,"1"],[12,"1"],[13,34016],[14,-123],[15,"0"],
    [16,0],[17,-7179],[18,0],[19,1]]){
    await assert.rejects(mutate(doc=>replaceTX(doc,bad,field,value)),/verification failed/);
  }
  await assert.rejects(mutate(d=>{d.source+=" ";d.source_sha256=digest(d.source);}),/Source/);
  await assert.rejects(mutate(d=>{d.table_sha256="0".repeat(64);}),/sample table/);
  await assert.rejects(mutate(d=>{d.kernel.unknown="extra";}),/Kernel digest/);
  await assert.rejects(mutate(d=>{d.stdout+="#";}),/row count/);
  await assert.rejects(mutate(d=>{d.elf_sha256="a".repeat(64);}),/program/);
  const alt=structuredClone(data);
  alt.ventilation.obstructed.samples[50].right_ml+=.5;
  await assert.rejects(verifyMotion(raw,alt,{digest}),/sample table/);
});

test("changing one event, CPU count or buffer fails correlation even with updated digests",async()=>{
  for(const e of [bad.trace.start,bad.trace.wait,bad.trace.receipt,bad.trace.reply,bad.trace.running]){
    await assert.rejects(mutate(d=>{
      const line=e.line+" "+e.raw;
      d.kernel.events=d.kernel.events.replace(line,line.replace("pid:"+e.pid,"pid:"+fixed.w.pid));
    }),/verification failed|kernel excerpt/);
    await assert.rejects(mutate(d=>{
      d.kernel.events=d.kernel.events.replace(e.line+" "+e.raw+"\n","");
    }),/verification failed|kernel excerpt/);
  }
  for(const [from,to] of [["TRACE_CPU_NUM:: 1","TRACE_CPU_NUM:: 2"],["sequence = 2,","sequence = 4,"]]){
    await assert.rejects(mutate(d=>{d.kernel.events=d.kernel.events.replace(from,to);}),/kernel excerpt/);
  }
});

test("wrong-policy pose is isolated to right lung #300 and never contaminates a held display",()=>{
  const prior=poseAt(batch,299);
  assert.equal(prior,poseAt(batch,299,true));
  const wrong=poseAt(batch,300,true),ok=poseAt(batch,300);
  assert.equal(wrong.R,bad);assert.equal(ok.R,fixed);
  for(const k of organOrder.slice(0,3))assert.equal(wrong[k],ok[k]);
  const time=selected.received,poll=frameAt(run,"P",time),pulse=frameAt(run,"E",time);
  assert.equal(poll.seq,252);assert.equal(pulse.seq,300);
  const a=displayPose(data,batch,poll.seq,true),b=displayPose(data,batch,pulse.seq,true);
  assert.equal(a.lung.right_ml,poll.samples[3]/100);
  assert.equal(a.motion.R.accepted,true);assert.equal(b.motion.R.accepted,false);
  assert.equal(b.lung.right_ml,213.34);assert.equal(b.expected.right_ml.toFixed(2),"340.16");
  assert.equal(displayPose(data,batch,pulse.seq).lung.right_ml,340.16);
  assert.throws(()=>poseAt(batch,-1));assert.throws(()=>poseAt(batch,420));
});

test("atrial contraction and torsion have separate drivers, both lung poses use fixed-point output",()=>{
  const mesh={morphTargetInfluences:[0,0,0]},v=()=>({material:{emissiveIntensity:0}});
  const atlas={heartMeshes:[mesh],cranial:v(),arteries:v(),aorta:v()};
  const f=displayPose(data,batch,4);
  driveHeart(atlas,f);
  assert.ok(mesh.morphTargetInfluences[2]>.75);
  driveHeart(atlas,displayPose(data,batch,17));
  assert.equal(mesh.morphTargetInfluences[2],0);
  assert.ok(mesh.morphTargetInfluences[0]>mesh.morphTargetInfluences[1]);
  assert.notDeepEqual(thoracicPose(bad),thoracicPose(fixed));
  for(const x of batch.poses)assert.ok(Math.abs(thoracicPose(x.R).flow)<=1);
});

test("pulse and polling disagree on the projected valve only on recorded intervals",()=>{
  const a=valveStudy(study,run,batch);
  assert.equal(a.split,239943952);
  assert.equal(a.count,12);
  assert.equal(a.rows.length,49);
  assert.equal(a.rows[0].ns,run.mark);
  assert.equal(a.rows.at(-1).until,run.workers.P.first.received);
  let elapsed=0;
  for(const [i,r] of a.rows.entries()){
    if(i)assert.equal(r.ns,a.rows[i-1].until);
    assert.ok(r.until>r.ns);
    const f=frameAt(run,"E",r.ns),g=frameAt(run,"P",r.until-1);
    assert.equal(r.pulse.frame,f);assert.equal(r.poll.frame,g);
    const state=item=>Boolean(data.pulse.heart.beats[7].samples[item.seq*5%210].aortic_open);
    assert.equal(r.pulse.open,state(f));assert.equal(r.poll.open,state(g));
    if(state(f)!==state(g))elapsed+=r.until-r.ns;
    for(const s of [r.pulse,r.poll]){
      assert.equal(s.tx,batch.poses[s.frame.seq].H);
      assert.equal(s.shape.free.length,126);
      assert.equal(s.shape.bp>0,s.open);
    }
  }
  assert.equal(elapsed,a.split);
  const below=valveCheck(a,239943),at=valveCheck(a,239944);
  assert.equal(below.pass,false);assert.equal(at.pass,true);
  assert.equal(at.pulse.projected_open_basis_points,4234);assert.equal(at.poll.projected_open_basis_points,0);
  assert.deepEqual([at.pulse.frame,at.poll.frame,at.selected_ns],[268,252,5361273782]);
  assert.equal(at.pulse.kernel_send_line,15115);
  assert.match(valveJUnit(below),/<failure /);assert.doesNotMatch(valveJUnit(at),/<failure /);
  assert.equal(valveCSV(a).trim().split("\n").length,50);
  const b=valveStudy(study,study.runs[1],batch);
  assert.ok(b.split===0&&valveCheck(b).pass);
  for(const v of [NaN,-1,.3,1e15])assert.throws(()=>valveCheck(a,v));
  assert.throws(()=>valveStudy(study,{...run},batch));
  assert.throws(()=>valveStudy(study,run,{...batch,rows:batch.rows.map(r=>[0,...r.slice(1)])}));
});
test("flow follows recorded output, wraps each beat and freezes with a held frame",()=>{
  const phase=i=>displayPose(data,batch,i).ejected;
  for(let j=0;j<42;j++){
    assert.equal(phase(j),phase(j+252));
    if(j>0)assert.ok(phase(j)>=phase(j-1));
  }
  assert.equal(phase(42),0);assert.ok(phase(27)>50);
  const ns=run.workers.E.bySeq.get(268).received;
  assert.ok(phase(frameAt(run,"E",ns).seq)>9);
  assert.equal(phase(frameAt(run,"P",ns).seq),0);
});

test("fitting the lobe envelopes preserves face orientation and thickness",async()=>{
  const blob=file=>Uint8Array.from(readFileSync(join(root,"web",file))).buffer;
  const wall=await thorax(blob("thorax.bin"),false);
  const lobes=lungGeometry(blob("lung-surfaces.bin")).map(g=>new THREE.Mesh(g));
  const reference=lobes.slice(0,5).map(({geometry:g})=>{
    const p=g.attributes.position.clone();
    for(let j=0;j<p.count;j++)p.setZ(j,p.getZ(j)-.235*p.getY(j));
    return p;
  });
  fitLungs(lobes,wall);
  const tri=new THREE.Triangle(),original=new THREE.Vector3(),fitted=new THREE.Vector3();
  let count=0;
  for(const [i,prior] of reference.entries()){
    const g=lobes[i].geometry,idx=g.index.array;
    for(let j=0;j<idx.length;j+=3){
      const face=p=>tri.setFromAttributeAndIndices(p,idx[j],idx[j+1],idx[j+2]);
      const area=face(prior).getArea();
      if(area<.00005)continue;
      tri.getNormal(original);
      const ratio=face(g.attributes.position).getArea()/area;
      assert.ok(ratio>.75&&ratio<1.35,"Avoid collapsing the lower surface onto the diaphragm");
      assert.ok(tri.getNormal(fitted).dot(original)>.85,"Fitting must preserve the outward side");
      count++;
    }
  }
  assert.ok(count>20000);
});

test("independent triangle cuts resolve the same base separation on GPU and fallback",async()=>{
  const blob=file=>Uint8Array.from(readFileSync(join(root,"web",file))).buffer;
  const wall=await thorax(blob("thorax.bin"),false);
  for(const gpu of [false,true]){
    const lobes=lungGeometry(blob("lung-surfaces.bin")).map(g=>new THREE.Mesh(g,
      gpu?new THREE.ShaderMaterial({uniforms:{}}):new THREE.MeshBasicMaterial()));
    fitLungs(lobes,wall);fitMotion(lobes,gpu);
    const comparison=compareBases(lobes,batch);
    assert.equal(comparison.distance.toFixed(2),"3.56");
    assert.equal(comparison.x,-78);
    for(const profile of [comparison.wrong,comparison.right]){
      assert.equal(profile.length,3);
      for(const group of profile){
        assert.ok(group.length>20);
        const points=group.flat().map(p=>p.map(x=>x.toFixed(4)).join(","));
        assert.equal(new Set(points).size*2,points.length);
      }
    }
    assert.equal(compareBases(lobes,batch,150),null);
  }
});

test("the C walkthrough distinguishes observations from inferred call sites across the batch",()=>{
  const source=batch.doc.source.split("\n");
  const anchors={103:"MsgReceive(",111:"MsgReply(",140:"ConnectServerInfo(",148:"MsgSend(",150:"row->seq_ok =",
    151:"row->accepted =",168:"inject ? LEFT : k",170:"dispatch(workers, i, k, k)"};
  for(const [line,token] of Object.entries(anchors))assert.ok(source[line-1].includes(token));
  assert.throws(()=>motionSteps(batch,{...fixed}),/different motion capture/);
  for(const tx of transactions){
    const steps=motionSteps(batch,tx);
    assert.equal(steps[0].from,tx===fixed?170:168);
    assert.equal(steps.at(-1).from,151);
    assert.ok(steps.every(s=>anchors[s.from]&&!s.detail.includes("undefined")&&(s.event===null)===(s.ns===null)));
    const observed=steps.filter(s=>s.event);
    assert.equal(observed[0].ns,0);
    assert.equal(observed.at(-1).ns,tx.trace.span);
    assert.deepEqual(observed.map(s=>s.event),tx.trace.events);
  }
  const sarif=motionSarif(batch,"sequence").runs[0];
  assert.equal(sarif.results.length,1);
  const fault=sarif.results[0];
  assert.equal(fault.locations[0].physicalLocation.region.startLine,150);
  assert.equal(fault.locations[0].physicalLocation.artifactLocation.uri,"native/motion.c");
  const path=fault.codeFlows[0].threadFlows[0].locations;
  assert.deepEqual(path.map(step=>step.properties.traceprinterLine??null),[null,null,16556,16557,16558,16559,16560,null]);
  assert.equal(motionSarif(batch,"route").runs[0].results.length,0);
});

test("JUnit, CSV and Perfetto preserve both replies and separate clocks",()=>{
  const fail=motionSummary(batch,"sequence"),pass=motionSummary(batch);
  assert.equal(fail.delta_centi_ml,-12682);assert.equal(pass.delta_centi_ml,0);
  assert.equal(fail.pass,false);assert.equal(pass.pass,true);
  assert.match(motionJUnit(fail),/failures="1"/);assert.doesNotMatch(motionJUnit(pass),/<failure /);
  assert.equal(motionCSV(batch).trim().split("\n").length,1682);
  const rows=motionTrace(batch).traceEvents.filter(e=>e.ph==="X");
  assert.equal(rows.length,3362);assert.ok(rows.every(e=>e.ts>=0&&e.dur>=0));
  const reject=rows.filter(e=>!e.args.route_ok);
  assert.equal(reject.length,2);assert.equal(reject[0].args.frame,300);
  assert.equal(reject[1].pid,bad.w.pid);assert.equal(reject[1].args.send_line,bad.trace.start.line);
});

test("replay gate exits 1 for the known fault, 0 for repair and 2 for invalid input or output",()=>{
  const scratch=mkdtempSync(join(tmpdir(),"motion-test-"));
  const cli=(...args)=>spawnSync(process.execPath,[join(root,"tools/check_motion.mjs"),...args],{cwd:scratch,encoding:"utf8"});
  try{
    const base=join(scratch,"check.json"),other=join(scratch,"local.json");
    writeFileSync(other,raw);
    const a=cli("--policy","sequence","--json",base,"--input",other);
    assert.equal(a.status,1,a.stderr);
    const result=readFileSync(base,"utf8");
    assert.equal(JSON.parse(result).displayed.pid,bad.w.pid);
    assert.equal(cli("--json",base).status,2);assert.equal(readFileSync(base,"utf8"),result);
    assert.equal(cli("--input",base).status,2);assert.equal(cli("--policy","unknown").status,2);
    assert.equal(cli("--policy","route","--csv","test.csv","--trace","test.trace.json","--junit","test.xml").status,0);
  }finally{rmSync(scratch,{recursive:true,force:true});}
});

test("offline questions choose real evidence and unsupported prompts abstain",()=>{
  const cases=[
    ["What went wrong with this lung?", "fault"],["Why did the bad request get through?", "fault"],
    ["Which worker replied?", "worker"],["What does QNX do?", "kernel"],["Why two timings?", "timing"],
    ["How do I fix the issue?", "guard"],["Where are verification checks for CI?", "verify"],
    ["Who owns the channel?", "worker"],["Why are frames frozen?", "delivery"],
    ["Which weights animate this view?", "motion"],["Is this patient data?", "limits"],
    ["Did polling miss a valve opening?", "valve"],["How long were the valves different?", "valve"],
    ["What is the weather?", "unknown"],["Invent a poem", "unknown"]
  ];
  for(const [question,expected] of cases)assert.ok(localPlan(question).includes(expected),question);
  assert.deepEqual(localPlan("Both endpoints use channel 1. Which process supplied the wrong lung, and what fixed it?"),["worker","guard"]);
  assert.deepEqual(localPlan("Can the kernel timings prove a hard real-time guarantee?"),["limits"]);
  assert.equal(safeQuestion("a@example.org"),false);
  assert.equal(safeQuestion("Bearer "+"x".repeat(30)),false);
  assert.equal(safeQuestion("x".repeat(301)),false);
  assert.equal(verifyPlan(["unknown","worker"]),false);
  assert.equal(verifyPlan(["guard","guard"]),false);
  const ctx={batch,t:bad,organ:"R",f:selected,run,hold:false,id:"E"};
  const answer=answerPlan(ctx,["fault","kernel"]);
  const v=answerPlan({...ctx,study},["valve"])[0];
  assert.match(v.body,/239\.944 ms/);assert.match(v.body,/#268/);
  assert.match(v.body,/#252/);assert.equal(v.refs[0][0],"valve");
  assert.match(answer[0].body,/126\.82/);
  assert.ok(answer[0].refs.some(r=>r[2]===fixed));
  assert.match(answer[1].body,/938012/);
  assert.match(answer[1].refs[0][1],/16556/);
  assert.throws(()=>answerPlan(ctx,["fake"]));
});

test("remote questions expose only constrained topics, never model-supplied text or numbers",()=>{
  const ask={question:"Why was the first response rejected?",organ:"R",state:"wrong"};
  const {body}=prepareDebug(ask);
  assert.equal(body.store,false);assert.deepEqual(JSON.parse(body.input),ask);
  assert.equal(body.text.format.strict,true);assert.equal(body.text.format.schema.additionalProperties,false);
  for(const v of [{model:"override"},{trace:"external"},{question:" "},{organ:"__proto__"},{state:"raw"},
    {organ:"L"},{question:"a@example.org"},{question:"x".repeat(301)}])assert.equal(prepareDebug({...ask,...v}),null);
  const msg=(primary,secondary,extra={})=>({status:"completed",output:[{type:"message",role:"assistant",
    content:[{type:"output_text",text:JSON.stringify({primary,secondary,...extra})}]}]});
  assert.deepEqual(answerDebug(msg("fault","guard"),"test"),{plan:["fault","guard"],model:"test"});
  for(const v of [msg("guard","guard"),msg("fault","unknown"),msg("unknown","kernel"),msg("worker",null),
    msg("unknown","none",{value:2}),msg("fake","none"),{status:"incomplete"},null])assert.equal(answerDebug(v,"test"),null);
});

test("all four model loops select only delivered frames and export trace provenance",async()=>{
  const {buildLoop,loopTable,nearestSample}=await import("../web/motion-loop.js");
  for(const organ of organOrder)for(const path of ["E","P"]){
    const loop=buildLoop(data,batch,organ,run,path);
    assert.equal(loop.rows.length,"HB".includes(organ)?42:250);
    assert.equal(loop.delivered.length,path==="E"?420:372);
    assert.ok(loop.rows.every(p=>p.u>=0&&p.u<=1&&p.v>=0&&p.v<=1));
    const csv=loopTable(loop).trim().split("\n");
    assert.equal(csv.length,loop.delivered.length+1);
    for(const p of loop.delivered){
      assert.ok(path==="E"||p.seq<253||p.seq>300);
      const found=nearestSample(loop,p.seq,p.u,p.v);
      assert.equal(found.seq,p.seq);
      assert.equal(found.tx.via,organ);
      assert.equal(found.tx.accepted,true);
      assert.ok(csv[found.index+1].endsWith(","+p.tx.trace.start.line+","+p.tx.trace.reply.line));
    }
  }
});

test("cardiac shading is pinned to the atlas and can expose interior vertices",async()=>{
  const {heartLight,attachHeartLight}=await import("../web/motion-scene.js");
  const bytes=Uint8Array.from(readFileSync(join(root,"web","heart-light.bin")));
  const layers=await heartLight(bytes.buffer);
  assert.equal(layers.length,38);
  assert.equal(layers.reduce((n,row)=>n+row.length/2,0),78817);
  assert.ok(layers[0].some((v,i)=>i%2===1&&v>layers[0][i-1]));
  assert.throws(()=>attachHeartLight([],layers,false));
  bytes[234]^=1;
  await assert.rejects(heartLight(bytes.buffer),/Unexpected cardiac light/);
});

test("offline report pins the policy and preserves local bytes independently of the bundled batch",async()=>{
  const {pinMotion}=await import("../web/motion-report.js");
  const doc='<html data-offline-start=""><meta name="motion-record" content="'+motionHash+'">'+
    '<script id="motion-import" type="application/octet-stream" data-digest=""></script></html>';
  const report=pinMotion(doc,batch,"sequence");
  assert.ok(decodeURIComponent(report).includes("&guard=0"));
  assert.throws(()=>pinMotion(report,batch));
  const other=await verifyMotion(raw+"\n",data,{digest,bundled:false});
  const local=pinMotion(doc,other,"route");
  assert.ok(decodeURIComponent(local).includes("&guard=1"));
  const match=local.match(/data-digest="([a-f0-9]{64})">([^<]+)</);
  assert.equal(match[1],other.identity);
  assert.equal(atob(match[2]),other.text);
  assert.throws(()=>pinMotion(doc.replace(motionHash,"wrong build"),batch),/fresh/);
});
