import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync} from "node:fs";
import {tmpdir} from "node:os";
import {dirname,join} from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {digest} from "../tools/watchdog_io.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {attachKernel,kernelSummary,kernelCSV,kernelTrace,verifyKernel,kernelHash,offsetKernelHash} from "../web/continuity-kernel.js";
import {kernelStart,phaseRows} from "../web/continuity-inspector.js";
import {bodyFrame} from "../web/organ-body-data.js";
import {displayImpact,verifyContinuity,parseContinuity,continuityRows,frameAt,stageAt,compareFrame,
  sourceHash,bundleHash,repeatHash,slots,period,maxCapture} from "../web/continuity-data.js";
import {impactCSV,investigation,continuityReport,continuityCSV,continuityTrace,continuityJUnit,continuityFiles,continuityKit}
  from "../web/continuity-report.js";
import {atStep,observedSteps} from "../web/continuity-debug.js";
import {handoffEvents,pinReplay} from "../web/continuity-tools.js";
import {lungGeometry} from "../web/organ-lungs.js";
import {thorax,motionWeights,pulmonary,fitLungs} from "../web/continuity-scene.js";
import {cuspShape,detailedValve} from "../web/continuity-valve.js";
import {leafletAssembly} from "../web/pump-heart.js";
import * as THREE from "../web/three.module.js";

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const read=name=>readFileSync(join(root,name),"utf8").replaceAll("\r\n","\n");
const data=await decodeRecordings(name=>read("evidence/"+name),digest);
const raw=read("evidence/qnx-continuity.json");
const A=await verifyContinuity(raw,data,{digest});
const B=await verifyContinuity(read("evidence/qnx-continuity-repeat.json"),data,{digest,repeat:true});
const [early,late]=A.runs;
const K=await attachKernel(await verifyContinuity(read("evidence/qnx-continuity-traced.json"),data,{digest,traced:true}),
  read("evidence/qnx-kernel.json"),{digest});
const T=await attachKernel(await verifyContinuity(read("evidence/qnx-continuity-offset.json"),data,{digest,offset:true}),
  read("evidence/qnx-kernel-offset.json"),{digest});
const parse=text=>parseContinuity(text,A.doc.elf_sha256,A.rows,252);
const unpinned=text=>verifyContinuity(text,data,{bundled:false,digest});

test("both QNX recordings use the same source, executable and exact waveform table",()=>{
  assert.deepEqual([A.identity,B.identity],[bundleHash,repeatHash]);
  assert.equal(A.doc.source,read("native/continuity.c"));
  assert.equal(digest(A.doc.source),sourceHash);
  assert.equal(A.doc.elf_sha256,B.doc.elf_sha256);
  assert.equal(A.doc.table_sha256,digest(A.table));
  assert.deepEqual(continuityRows(data),B.rows);
  for(const run of [...A.runs,...B.runs]){
    const {M,E,P}=run.workers;
    assert.equal(new Set([run.pid,M.pid,E.pid,P.pid]).size,4);
    assert.equal(new Set([run.timer,M.coid,E.coid,P.coid]).size,4);
    assert.equal(M.exit.status,42);
    assert.equal(E.check.code,-35);
    assert.equal(E.check.value,M.coid);
    assert.equal(P.check.code,0);
    assert.deepEqual(P.checks.map(c=>c.flags),[0,0,0,0,0,2]);
    for(const w of [E,P]){
      assert.equal(w.check.found,M.coid);
      assert.equal(w.check.flags,2);
      assert.equal(w.first.seq,w.arm.first);
      assert.equal(w.first.seq,Math.floor(w.arm.received/period)+1);
      assert.equal(w.first.received-run.shared.received,w.interval);
      assert.equal(w.frames.at(-1).seq,419);
      assert.equal(w.frames.filter(f=>f.id==="M").length,run.last+1);
    }
    assert.equal(E.delivered,slots);
    assert.equal(P.first.seq,301);
    assert.equal(P.missed,run.last===252?48:5);
  }
  assert.deepEqual([early.workers.E.notice,early.workers.E.confirm,early.workers.E.resume],
    [37103,37657,20161583]);
  assert.deepEqual(A.runs.map(r=>[r.workers.E.interval,r.workers.P.interval]),
    [[20172944,980120124],[19758356,120126377]]);
});

test("all replay samples on the atlas correspond to the four numbers sent through MsgSend",()=>{
  for(const f of early.workers.E.frames){
    const row=bodyFrame(data,{ms:f.seq*20,arm:"high",preset:"obstructed",mode:"time",flow:false});
    assert.deepEqual([row.heart.ao_mmhg,row.brain.bed_mmhg,row.lung.left_ml,row.lung.right_ml]
      .map(v=>Math.floor(v*100+.5)),f.samples,"slot "+f.seq);
  }
});

test("seek is inclusive on receipt and never interpolates across a lost sample",()=>{
  for(const run of [...A.runs,...B.runs])for(const id of ["E","P"]){
    const w=run.workers[id];
    assert.equal(frameAt(run,id,0),null);
    let prev=null;
    for(const f of w.frames){
      assert.equal(frameAt(run,id,f.received-1),prev);
      assert.equal(frameAt(run,id,f.received),f);
      prev=f;
    }
    assert.equal(stageAt(run,id,run.mark-1),"shared");
    for(const [at,stage] of [[run.mark,"waiting"],[w.check.received,"notice"],[w.check.checked,"confirmed"],
      [w.arm.reply,"armed"],[w.first.received,"resumed"]])assert.equal(stageAt(run,id,at),stage);
    assert.equal(frameAt(run,id,w.first.received-1),run.shared);
    assert.equal(frameAt(run,id,run.end).seq,419);
  }
  const gap=compareFrame(early,data),short=compareFrame(late,data);
  assert.deepEqual([gap.seq,gap.camera,short.seq,short.camera],[268,"valve",300,"chest"]);
  assert.equal(frameAt(early,"P",gap.ns).seq,252);
  assert.equal(frameAt(early,"E",gap.ns).seq,268);
  const sample=id=>data.pulse.heart.beats[7].samples[frameAt(early,id,gap.ns).seq*5%210];
  assert.ok(sample("E").aortic_open&&!sample("P").aortic_open);
  assert.equal(sample("P").aortic_ml_s,0);
  assert.equal(compareFrame({...early,workers:{E:early.workers.P,P:early.workers.P}},data),null);
});

test("long-running targets retain nanosecond precision beyond the JS safe integer range",()=>{
  const time={EPOCH:[1],ARM:[3,4,5],DATA:[8,9,10],CHECK:[2,7],EXIT:[3]};
  const shift=2n**61n;
  const moved=A.doc.runs[0].stdout.split("\n").map(line=>{
    const v=line.split(" ");
    for(const i of time[v[0]]??[])v[i]=String(BigInt(v[i])+shift);
    return v.join(" ");
  }).join("\n");
  const high=parse(moved);
  assert.equal(BigInt(high.epoch)-BigInt(early.epoch),shift);
  assert.deepEqual(high.workers,early.workers);
  assert.deepEqual(continuityTrace(high),continuityTrace(early));
});

test("valid structure is separate from proof of origin, malformed captures fail closed",async()=>{
  assert.equal((await unpinned(raw.replaceAll("\n","\r\n"))).recording,"A");
  const local=await unpinned(JSON.stringify(A.doc));
  assert.equal(local.recording,"local");
  assert.ok(!local.bundled);
  await assert.rejects(verifyContinuity(JSON.stringify(A.doc),data,{digest}),/bundled/);
  await assert.rejects(verifyContinuity(A.text,data,{repeat:true,digest}),/bundled/);
  for(const text of ["{","[]","",null," ".repeat(maxCapture+1),raw+"\u200B",
    JSON.stringify({...A.doc,other:0}),JSON.stringify({...A.doc,source:A.doc.source+" "}),
    JSON.stringify({...A.doc,table_sha256:digest("bad")}),JSON.stringify({...A.doc,inputs:{}}),
    JSON.stringify({...A.doc,elf_sha256:digest("other")}),JSON.stringify({...A.doc,runs:[A.doc.runs[0]]}),
    JSON.stringify({...A.doc,runs:[A.doc.runs[0],A.doc.runs[0]]})])
    await assert.rejects(unpinned(text));
  const doc=structuredClone(A.doc),r=doc.runs[0];
  r.stdout=r.stdout.replace("DATA M 0 ","DATA M 1 ");
  await assert.rejects(unpinned(JSON.stringify(doc)),/digest mismatch/);
  r.sha256=digest(r.stdout);
  await assert.rejects(unpinned(JSON.stringify(doc)),/Frame sequence/);
});

test("rehashed rows cannot invent a dead connection, an early send or a new payload",()=>{
  const text=A.doc.runs[0].stdout;
  function changed(prefix,index,value){
    const lines=text.split("\n"),i=lines.findIndex(s=>s.startsWith(prefix));
    assert.ok(i!==-1);
    const fields=lines[i].split(" ");
    assert.notEqual(fields[index],String(value));
    fields[index]=String(value);
    lines[i]=fields.join(" ");
    return lines.join("\n");
  }
  for(const mutation of [
    ["CONTINUITY ",6,1],["CONTINUITY ",8,400],["WORKER P ",2,early.workers.M.pid],
    ["WORKER E ",4,early.timer],["EPOCH ",1,2n**64n],["ARM E ",2,261],
    ["CHECK E ",3,0],["CHECK E ",4,early.workers.P.coid],["CHECK E ",5,early.workers.P.coid],
    ["CHECK E ",6,0],["CHECK E ",6,3],["CHECK P ",3,-35],["CHECK P ",4,1],
    ["DATA M 0 ",2,"00"],["DATA M 15 ",2,16],["DATA M 1 ",3,early.workers.P.pid],
    ["DATA E 253 ",4,0],["DATA P 301 ",6,0],["DATA P 301 ",7,"-1"],
    ["DATA M 0 ",8,BigInt(early.epoch)-1n],["DATA M 0 ",10,early.epoch],
    ["DATA E 253 ",9,early.epoch],["EXIT M ",2,0],["EXIT M ",3,early.epoch],["EXIT P ",2,42]
  ])assert.throws(()=>parse(changed(...mutation)),/QNX/,mutation.join(" "));
  const {E}=B.runs[0].workers;
  const before=E.peak.reply-1;
  assert.ok(before>E.bySeq.get(280).due);
  const next=E.bySeq.get(280);
  const absolute=n=>String(BigInt(B.runs[0].epoch)+BigInt(n));
  const invalid=B.doc.runs[0].stdout.replace(absolute(next.sent),absolute(before));
  assert.throws(()=>parse(invalid),/Invalid frame timing/);
  for(const bad of [text+"END\n",text.replace(/^DATA M 5 .*\n/m,""),text.replace("END\n",""),text.replace("CHECK E ","CHECK X ")])
    assert.throws(()=>parse(bad));
});

test("missing and late gates produce independent results on the same binary",()=>{
  assert.ok(continuityReport(A).pass);
  const report=continuityReport(B);
  assert.deepEqual(report.cases.map(c=>[c.pulse.late,c.pulse.worst_seq,c.pulse.worst_delay_ns]),
    [[6,279,45079465],[5,31,49333794]]);
  assert.equal(report.cases[0].pulse.dispatch_ns,45068409);
  assert.equal(report.cases[0].pulse.transit_ns,11056);
  assert.equal(report.cases[0].pulse.missing_seq,null);
  assert.deepEqual(report.cases[1].poll.missing_seq,[296,300]);
  assert.ok(!report.pass&&continuityReport(B,"pulse",0,null).pass);
  assert.ok(!continuityReport(B,"pulse",0,49).pass&&continuityReport(B,"pulse",0,50).pass);
  assert.ok(continuityReport(A,"poll",48).pass&&!continuityReport(A,"poll",47).pass);
  assert.ok(!continuityReport(B,"poll",48,20).pass);
  assert.ok(continuityReport(B,"poll",48,null).pass);
  assert.match(continuityJUnit(report),/failures="2"[\s\S]*LateFrames[\s\S]*#279 at 45.079465 ms/);
  assert.match(continuityJUnit(continuityReport(A,"poll",5)),/failures="1"[\s\S]*MissingFrames/);
  assert.doesNotMatch(continuityJUnit(continuityReport(A)),/<failure /);
  for(const o of [["constructor"],["poll",420],["pulse",3.2],["pulse",-1],["poll",0,-1],["pulse",0,1001]])
    assert.throws(()=>continuityReport(B,...o));
});

test("a missing frame has no fabricated values, a shared frame has only one IPC exchange",()=>{
  for(const run of [...A.runs,...B.runs]){
    const csv=continuityCSV(run).trim().split("\n").map(row=>row.split(","));
    assert.equal(csv.length,841);
    assert.ok(csv.every(row=>row.length===16));
    assert.deepEqual(csv[421].slice(1),csv[1].slice(1));
    assert.deepEqual(csv[421+run.last+1].slice(3),["0",...Array(12).fill("")]);
    for(const [i,id] of ["E","P"].entries()){
      for(const f of run.workers[id].frames){
        const row=csv[1+i*420+f.seq];
        assert.deepEqual([row[4],row[6],row[12],row[15]].map(Number),[run.workers[f.id].pid,f.received,f.line,f.delay]);
      }
    }
    const events=continuityTrace(run).traceEvents;
    const received=events.filter(e=>e.name.startsWith("Receive "));
    assert.equal(received.length,run.lines.filter(line=>line.startsWith("DATA ")).length);
    assert.equal(received.filter(e=>e.args.seq===run.last).length,1);
    assert.equal(events.filter(e=>e.name==="_PULSE_CODE_COIDDEATH").length,1);
    assert.equal(events.filter(e=>e.name==="Poll timer").length,6);
    for(const item of events.filter(e=>e.ph!=="M")){
      assert.ok(item.ts>=0&&(!("dur" in item)||item.dur>=0));
      assert.equal(Math.round(item.ts*1000)-100000000,item.args.at_ns);
    }
    const steps=handoffEvents(run);
    assert.equal(steps.length,9);
    for(const [i,event] of steps.entries()){
      assert.ok(i===0||event.at>=steps[i-1].at);
      assert.ok(run.lines[event.line-1]&&A.doc.source.includes(event.code),event.title);
    }
  }
});

test("CI targets select the failed measurement, not simply the first recording",()=>{
  const target=(x,r=0,...args)=>investigation(x.runs[r],data,continuityReport(x,...args));
  const loss=target(A,0,"poll");
  assert.ok(loss.paired&&!loss.timing&&loss.camera==="valve");
  assert.equal(frameAt(early,loss.id,loss.ns).seq,252);
  assert.equal(frameAt(early,"E",loss.ns).seq,268);
  for(const i of [0,1]){
    const peak=target(B,i);
    assert.ok(!peak.paired&&peak.timing&&peak.camera==="chest");
    assert.equal(frameAt(B.runs[i],peak.id,peak.ns).seq,i===0?279:31);
    assert.ok(!target(B,i,"pulse",0,null).timing);
  }
});

test("portable replay preserves the selected nanosecond and keeps imports separate",async()=>{
  const slot='data-offline-start=""',importSlot='<script id="continuity-import" type="application/octet-stream" data-digest=""></script>';
  const query="view=continuity&recording=B&ns=5361273782&compare=1";
  const page="<body "+slot+">"+importSlot+"</body>";
  const pinned=pinReplay(page,{query,study:B});
  assert.ok(pinned.includes(encodeURIComponent(query))&&pinned.includes(importSlot));
  const local=await unpinned(JSON.stringify(A.doc));
  const imported=pinReplay(page,{query:"view=continuity&recording=local",study:local});
  assert.ok(imported.includes(local.identity)&&imported.includes(btoa(local.text)));
  assert.throws(()=>pinReplay(page+slot,{query,study:B}));
  assert.throws(()=>pinReplay(slot,{query,study:local}));
});

test("host CLI returns 0 / 1 / 2 and writes the same portable evidence as the browser",async t=>{
  const out=mkdtempSync(join(tmpdir(),"ecg-continuity-"));
  t.after(()=>rmSync(out,{recursive:true,force:true}));
  const run=(status,...args)=>{
    const r=spawnSync(process.execPath,[join(root,"tools/check_continuity.mjs"),...args],
      {encoding:"utf8",cwd:out,timeout:16000});
    assert.equal(r.status,status,r.error?.message??r.stderr+r.stdout);
    return r;
  };
  const load=s=>readFileSync(join(out,s),"utf8");
  assert.match(run(0).stdout,/20.172944 ms/);
  assert.match(run(1,"--policy","poll").stdout,/missed frames: pulse 0, poll 48/);
  run(0,"--recording","B","--max-delay-ms","off");
  run(1,"--recording","B","--case","late","--json","r.json","--junit","r.xml","--kit","ct.zip",
    "--trace","out.json","--csv","out.csv","--header","rows.h");
  const files=continuityFiles(B);
  assert.equal(load("r.json"),files["result.json"]);
  assert.equal(load("r.xml"),files["continuity.junit.xml"]);
  assert.equal(load("out.json"),files["late.trace.json"]);
  assert.equal(load("out.csv"),files["late.csv"]);
  assert.equal(load("rows.h"),B.table);
  assert.equal(digest(readFileSync(join(out,"ct.zip"))),digest(await continuityKit(files,digest)));
  assert.ok(!("SHA256SUMS" in files));
  writeFileSync(join(out,"local.json"),JSON.stringify(A.doc));
  assert.match(run(0,"--input","local.json").stdout,/imported, unattested/);
  writeFileSync(join(out,"t.html"),'<body data-offline-start=""><script id="continuity-import" type="application/octet-stream" data-digest=""></script></body>');
  run(1,"--recording","B","--template","t.html","--case","late","--html","B.html");
  const query=new URLSearchParams(decodeURIComponent(load("B.html").split('"')[1]));
  assert.equal(query.get("recording"),"B");
  assert.equal(query.get("panel"),"timing");
  assert.equal(+query.get("ns"),B.runs[1].workers.E.peak.received);
  run(1,"--input","local.json","--policy","poll","--template","t.html","--html","L.html");
  assert.ok(load("L.html").includes(btoa(load("local.json"))));
  run(2,"--template","L.html","--html","unused");
  run(2,"--template","t.html");
  run(0,"--recording","K","--kernel-csv","K.csv","--kernel-trace","K.json");
  assert.equal(load("K.csv"),kernelCSV(K.runs[0].kernel));
  assert.deepEqual(JSON.parse(load("K.json")),kernelTrace(K.runs[0].kernel));
  run(1,"--recording","T","--reject-queued","--junit","T.xml","--template","t.html","--html","offset.html");
  assert.equal(load("T.xml"),continuityJUnit(continuityReport(T,"pulse",0,20,true)));
  assert.match(decodeURIComponent(load("offset.html")),/panel=kernel&reject=1&policy=pulse.*stream=poll/);
  run(2,"--reject-queued");
  run(2,"--recording","A","--kernel-csv","no.csv");
  run(2,"--input",join(root,"evidence/qnx-continuity-traced.json"),"--kernel",join(root,"evidence/qnx-kernel-offset.json"));
  assert.equal(existsSync(join(out,"no.csv")),false);
  for(const args of [["--input","local.json","--recording","A"],["--max-delay-ms","-1"],
    ["--policy","bad"],["--case","2"],["--max-missed","420"],["--input","rows.h"],
    ["--json","unused","--kit","ct.zip"],["--csv","unused","--trace","unused"]])run(2,...args);
  assert.ok(!existsSync(join(out,"unused")));
});

test("the five chest layers and their motion fields agree across software and GPU modes",async()=>{
  const bytes=new Uint8Array(readFileSync(join(root,"web/thorax.bin"))).buffer;
  const cpu=await thorax(bytes,false),gpu=await thorax(bytes,true);
  assert.deepEqual(cpu.map(m=>m.userData.thorax),["ribs","support","intercostal","muscle","diaphragm"]);
  for(const [i,mesh] of cpu.entries()){
    const g=mesh.geometry,h=gpu[i].geometry;
    assert.equal(g.index.count%3,0);
    assert.equal(g.attributes.normal.count,g.attributes.position.count);
    assert.ok(g.index.array.every(k=>k<g.attributes.position.count));
    assert.ok(g.attributes.normal.array.every(Number.isFinite));
    assert.deepEqual(g.morphAttributes.position[0].array,h.attributes.inflateL.array);
    assert.deepEqual(g.morphAttributes.position[1].array,h.attributes.inflateR.array);
  }
  assert.equal(motionWeights(-88,-340,60,0)[0][1],0);
  assert.equal(motionWeights(88,-340,60,0)[1][1],0);
  assert.ok(motionWeights(63,-340,60,0)[0][1]>0);
  assert.ok(motionWeights(63,-367,60,4)[0][1]<0);
  new Uint8Array(bytes)[400]^=1;
  await assert.rejects(thorax(bytes,true),/Unexpected reference/);
});

test("valve detail stays attached at the annulus and the adjacent leaflets meet without a seam",()=>{
  const center=new THREE.Vector3(),axis=new THREE.Vector3(0,1,0);
  const leaf=leafletAssembly(center,axis,new THREE.Vector3(0,0,1),3,.108,.104,true,cuspShape);
  const leaves=leaf.group.children[0].children.filter(m=>m.geometry.hasAttribute("color"));
  assert.equal(leaves.length,3);
  let rest,opening;
  const vec=(mesh,i)=>new THREE.Vector3().fromBufferAttribute(mesh.geometry.attributes.position,i);
  for(const value of [0,.12,.45,.96,1,0]){
    leaf.update(value);
    for(const [k,leaflet] of leaves.entries()){
      const next=leaves[(k+1)%3],uv=leaflet.geometry.attributes.uv;
      const last=uv.count-1;
      const radial=uv.array.findIndex((v,i)=>i%2===0&&v>0)/2;
      assert.ok(radial>1&&leaflet.geometry.attributes.normal.array.every(Number.isFinite));
      for(let i=0;i<radial;i++)assert.ok(vec(leaflet,last-radial+1+i).distanceTo(vec(next,i))<1e-6);
    }
    const hinge=vec(leaves[0],leaves[0].geometry.attributes.position.count-1);
    if(rest)assert.ok(hinge.distanceTo(rest)<1e-8);
    rest=hinge;
    const r=vec(leaves[0],0).length();
    if(value===0)opening=r;
    else assert.ok(r>opening);
  }
  const wall=new THREE.BufferGeometry();
  wall.setAttribute("position",new THREE.Float32BufferAttribute([0,3,12,13,3,0,-13,3,0,0,3,-12],3));
  const collar=detailedValve({center,axis,wall,width:10,height:9,leaf,gpu:true});
  assert.ok(collar.geometry.attributes.position.array.every(Number.isFinite));
  assert.ok(collar.geometry.attributes.color.array.every(Number.isFinite));
  assert.ok(collar.geometry.morphAttributes.position[0].array.some(n=>Math.abs(n)>.02));
});

test("pulmonary branch registration stays inside the projected outer lung envelope",async()=>{
  const readBytes=name=>new Uint8Array(readFileSync(join(root,"web/"+name+".bin"))).buffer;
  const bytes=readBytes("pulmonary"),tree=await pulmonary(bytes);
  const lobes=lungGeometry(readBytes("lung-surfaces")).map(g=>new THREE.Mesh(g));
  fitLungs(lobes,await thorax(readBytes("thorax"),false));
  assert.deepEqual(tree.map(m=>m.userData.pulmonary),["airways","arteries","veins"]);
  assert.deepEqual(tree.map(m=>m.geometry.attributes.position.count),[39763,28056,13513]);
  for(const m of tree){
    const g=m.geometry;
    assert.ok(g.attributes.color.array.every(v=>v>=0&&Number.isFinite(v)));
    assert.ok(g.attributes.normal.array.every(Number.isFinite));
    assert.ok(g.index.array.every(i=>i<g.attributes.position.count));
    for(const attr of g.morphAttributes.position)assert.ok(attr.array.every(Number.isFinite));
  }
  // A visual fit test, not a segmentation. Ignore the central airway and
  // vessel roots. Check each lateral group against 148 projection planes.
  for(const sign of [-1,1]){
    const shell=[],distal=[],q=new THREE.Vector3();
    for(const m of (sign===1?lobes.slice(0,2):lobes.slice(2,5))){
      const p=m.geometry.attributes.position;
      for(let i=0;i<p.count;i++)shell.push(q.fromBufferAttribute(p,i).multiply(m.scale).add(m.position).clone());
    }
    for(const m of tree){
      const g=m.geometry,p=g.attributes.position;
      for(let i=0;i<p.count;i++){
        q.fromBufferAttribute(p,i);
        if(sign*q.x<34)continue;
        assert.equal(Math.abs(g.morphAttributes.position[sign===1?1:0].getY(i)),0);
        distal.push(q.clone());
      }
    }
    assert.ok(distal.length>25000);
    for(let j=0;j<148;j++){
      const a=j*2.399963,z=(j+.5)/74-1,r=Math.sqrt(1-z*z);
      const n=new THREE.Vector3(r*Math.cos(a),r*Math.sin(a),z);
      let boundary=-Infinity,tip=-Infinity;
      for(const point of shell)boundary=Math.max(boundary,point.dot(n));
      for(const point of distal)tip=Math.max(tip,point.dot(n));
      assert.ok(tip<boundary-1,"lateral projection "+j);
    }
  }
  new Uint8Array(bytes)[184]^=1;
  await assert.rejects(pulmonary(bytes),/Unexpected reference/);
});

test("display divergence starts at receipt and stops before the second standby's first frame",()=>{
  const {segments,split,peak,maxSkew}=displayImpact(early);
  assert.equal(split,959947180);
  assert.equal(maxSkew,960000000);
  assert.equal(segments.length,49);
  assert.equal(segments[0].skew,0);
  assert.equal(segments[0].a,early.shared);
  assert.equal(segments[0].b,early.shared);
  assert.equal(segments.at(-1).until,early.workers.P.first.received);
  assert.equal(segments.at(-1).b.seq,252);
  assert.deepEqual(peak.map(p=>p.a.seq),[272,266,300,300]);
  assert.deepEqual(peak.map((p,k)=>p.delta[k]),[2413,-442,18537,29356]);
  assert.equal(continuityReport(A).cases[0].display_impact.peaks.right_ml.pulse_minus_poll,293.56);
  for(const r of [...A.runs,...B.runs]){
    const impact=displayImpact(r),files=impactCSV(r).trim().split("\n").slice(1);
    assert.equal(files.length,1+r.workers.P.missed);
    let t=r.mark;
    for(const [i,segment] of impact.segments.entries()){
      assert.equal(segment.ns,t);
      assert.equal(segment.a,frameAt(r,"E",segment.until-1));
      assert.equal(segment.b,frameAt(r,"P",segment.ns));
      assert.ok(segment.until>t);
      const row=files[i].split(",").map(Number);
      assert.deepEqual(row.slice(0,3),[t,segment.until,segment.until-t]);
      assert.deepEqual(row.slice(5,7),[segment.a.line,segment.b.line]);
      assert.deepEqual(row.slice(8),segment.delta.map(n=>n/100));
      t=segment.until;
    }
    assert.equal(t,impact.end);
    const swapped=displayImpact({...r,workers:{E:r.workers.P,P:r.workers.E}});
    assert.equal(swapped.split,impact.split);
    assert.deepEqual(swapped.peak.map((p,i)=>p.delta[i]),impact.peak.map((p,i)=>-p.delta[i]));
  }
  const same=displayImpact({...late,workers:{E:late.workers.E,P:late.workers.E}});
  assert.equal(same.split,0);
  assert.ok(same.peak.every(x=>x===null));
});

test("the C stepper maps observations to actual clock readings and the correct source statements",()=>{
  const source=A.doc.source.split("\n");
  for(const r of [...A.runs,...B.runs]){
    const steps=observedSteps(r);
    assert.equal(steps.length,1639);
    assert.equal(atStep(steps,-1),-1);
    assert.equal(atStep(steps,r.end),steps.length-1);
    for(const [i,s] of steps.entries()){
      assert.ok(r.lines[s.line-1].split(" ").includes(String(BigInt(r.epoch)+BigInt(s.at))),s.title);
      assert.ok(source[s.src-1].includes("now()"),s.title);
      assert.ok(!i||steps[i-1].at<s.at);
      assert.equal(atStep(steps,s.at-1),i-1);
      assert.equal(atStep(steps,s.at),i);
    }
    const tagged=k=>steps.filter(s=>s.tags.includes(k));
    assert.equal(tagged("backup").length,2);
    assert.equal(tagged("gap")[0].at,r.workers.P.first.received);
    assert.equal(tagged("pulse")[0].at,r.workers.E.check.received);
    assert.equal(tagged("confirm").length,2);
    const i=atStep(steps,r.workers.E.first.received);
    assert.equal(steps[i-1].src,99);
    assert.equal(steps[i].src,178);
    assert.equal(steps[i+1].src,209);
    assert.equal(frameAt(r,"E",steps[i-1].at).seq,r.last);
    assert.equal(frameAt(r,"E",steps[i].at).seq,r.last+1);
  }
  const repeated=observedSteps(B.runs[0]);
  const peak=repeated[atStep(repeated,B.runs[0].workers.E.peak.received)];
  assert.equal(peak.line,295);
  assert.ok(peak.tags.includes("late"));
});

test("every instrumented receive joins one application line and its own QNX sender",()=>{
  assert.equal(K.kernel.identity,kernelHash);
  assert.equal(T.kernel.identity,offsetKernelHash);
  assert.equal(K.doc.elf_sha256,A.doc.elf_sha256);
  assert.notEqual(T.doc.elf_sha256,A.doc.elf_sha256);
  assert.equal(T.doc.source,A.doc.source.replace("stamp(epoch + SECOND)","stamp(epoch + SECOND + PERIOD / 2)"));
  for(const s of [K,T]){
    assert.equal(s.offsetNs,s===T?1e7:0);
    for(const r of s.runs){
      const k=r.kernel,tx=k.transactions;
      assert.equal(k.hz,2369731462);
      assert.equal(tx.length,539);
      assert.equal(new Set(tx.map(t=>t.frame.line)).size,539);
      assert.equal(new Set(tx.map(t=>t.reply.index)).size,539);
      assert.equal(k.frames.get(r.shared).frame.seq,r.last);
      assert.ok(k.events.every((e,i)=>!i||e.cycles>=k.events[i-1].cycles));
      assert.ok(k.events.at(-1).cycles>2**32*4);
      for(const t of tx){
        assert.equal(t.start.pid,r.pid);
        assert.equal(t.wait.pid,r.workers[t.frame.id].pid);
        assert.equal(t.reply.pid,t.wait.pid);
        assert.equal(t.receive.tag,t.start.tag);
        assert.ok(t.receive.cycles<=t.reply.cycles&&t.wait.cycles<t.receive.cycles);
        assert.equal(t.queued,t.wait.name==="THSEND");
        assert.ok(r.lines[t.frame.line-1].startsWith("DATA "+t.frame.id+" "+t.frame.seq+" "));
      }
      assert.equal(k.pulses.E.start.tag,"scoid:0x"+r.workers.M.coid.toString(16));
      assert.ok(k.pulses.E.readyNs<=k.pulses.E.span);
      assert.equal(k.pulses.P.start.tag,k.pulses.P.receive.tag);
      assert.equal(kernelCSV(k).trim().split("\n").length,540);
      const trace=kernelTrace(k);
      assert.equal(trace.traceEvents.filter(e=>e.args?.seq===300&&e.args.worker==="E").length,3);
      assert.equal(trace.traceEvents.filter(e=>e.ph!=="M").length,k.events.length);
      assert.ok(trace.traceEvents.every(e=>e.ph!=="X"||e.dur>=0));
    }
  }
});

test("traceprinter keeps separate kernel and application clocks and follows real SEND transitions",()=>{
  const {kernel:k,workers:w}=K.runs[0];
  assert.equal(k.pulses.E.readyNs,71374);
  assert.equal(k.pulses.E.span,72397);
  assert.notEqual(k.pulses.E.span,w.E.notice);
  assert.equal(k.longest.frame.seq,111);
  assert.equal(k.longest.span,105864);
  assert.equal(k.queued[0].frame,w.E.bySeq.get(300));
  assert.deepEqual(k.queued[0].events.map(x=>x.name),
    ["SND_MESSAGE","THSEND","THRUNNING","THREPLY","REC_MESSAGE","REPLY_MESSAGE"]);
  assert.equal(k.frames.get(w.E.bySeq.get(299)).queued,false);
  assert.deepEqual(kernelSummary(k).queued,[{worker:"E",seq:300,first_line:14268,last_line:14273,
    send_to_reply_ns:5450,send_block_ns:3629}]);
  assert.deepEqual(kernelStart(T.runs[0]),{id:"P",ns:T.runs[0].workers.P.bySeq.get(315).received});
  assert.deepEqual(kernelStart(T.runs[1]),{id:"E",ns:T.runs[1].workers.E.check.received});
});

test("moving the first timer tick by half a period changes which publisher queues",()=>{
  const cases=phaseRows(K,T);
  assert.deepEqual(cases.map(c=>c.overlaps_activation),[true,false,true,false]);
  assert.deepEqual(cases.map(c=>c.pulse_300_send_block_ns),[3629,0,2375,0]);
  assert.deepEqual(cases.map(c=>c.poll_missed),[48,48,5,5]);
  assert.deepEqual(cases.map(c=>c.send_blocks.map(t=>[t.worker,t.seq])),[[["E",300]],[["P",315]],[["E",300]],[]]);
  assert.equal(cases[1].send_blocks[0].ns,11219);
  assert.ok(cases.every(c=>c.poll_first_seq===301));
});

test("SEND is a separate all-publisher assertion. Loss and receipt checks keep their meaning",()=>{
  assert.ok(continuityReport(K).pass&&continuityReport(T).pass);
  assert.throws(()=>continuityReport(A,"pulse",0,20,true));
  const report=continuityReport(T,"pulse",0,20,true);
  assert.deepEqual(report.cases.map(c=>c.pass),[false,true]);
  assert.match(continuityJUnit(report),/SendBlocked.*#315/);
  assert.deepEqual(investigation(T.runs[0],data,report),{
    label:"Inspect SEND block at #315",id:"P",ns:T.runs[0].workers.P.bySeq.get(315).received,
    case:"early",timing:false,paired:false,kernel:true,camera:"lungs"
  });
  assert.ok(investigation(T.runs[0],data,continuityReport(T,"pulse",0,0,true)).timing);
  const files=continuityFiles(T,"pulse",0,20,true);
  assert.equal(files["kernel.json"],T.kernel.text);
  assert.equal(files["late.kernel.csv"],kernelCSV(T.runs[1].kernel));
  assert.equal(files["early.kernel.txt"],T.runs[0].kernel.raw.events);
  assert.deepEqual(JSON.parse(files["result.json"]),report);
});

test("untrusted trace excerpts fail closed on wrong pairs, altered clocks and missing message evidence",async()=>{
  await assert.rejects(verifyKernel(K.kernel.text,T,{bundled:false,digest}));
  await assert.rejects(verifyKernel("{}",K,{digest}));
  assert.equal((await verifyKernel(K.kernel.text.replaceAll("\n","\r\n"),K,{digest})).identity,kernelHash);
  const corrupt=async fn=>{
    const doc=JSON.parse(K.kernel.text),r=doc.runs[0];
    const events=fn(r.events);
    assert.notEqual(events,r.events);
    r.events=events;r.events_sha256=digest(events);
    await assert.rejects(verifyKernel(JSON.stringify(doc),K,{bundled:false,digest}),/kernel excerpt/i);
  };
  await corrupt(s=>s.replace("TRACE_CPU_NUM:: 1","TRACE_CPU_NUM:: 2"));
  await corrupt(s=>s.replace("sequence = 3,","sequence = 2,"));
  await corrupt(s=>s.replace("msb:0x00000017","msb:0x00000014"));
  await corrupt(s=>s.replace("SND_PULSE_DEA","SND_PULSE_EXE"));
  await corrupt(s=>s.replace(/^14269 .+\n/m,""));
  await corrupt(s=>s.replace(/^14272 .+\n/m,""));
  await corrupt(s=>s.replace(/^14273 .+\n/m,""));
  await corrupt(s=>s.replace("scoid:0x40000002","scoid:0x40000003"));
  await corrupt(s=>s.replace("THRUNNING","<script>"));
});

test("repeat on one boot uses the same two executables and rechecks the original waiting frame",async()=>{
  const control=await verifyContinuity(read("evidence/qnx-continuity-traced-repeat.json"),data,{digest,profile:"K2"});
  const shifted=await verifyContinuity(read("evidence/qnx-continuity-offset-repeat.json"),data,{digest,profile:"T2"});
  await attachKernel(control,read("evidence/qnx-kernel-traced-repeat.json"),{digest});
  await attachKernel(shifted,read("evidence/qnx-kernel-offset-repeat.json"),{digest});
  assert.equal(control.doc.elf_sha256,K.doc.elf_sha256);
  assert.equal(shifted.doc.elf_sha256,T.doc.elf_sha256);
  assert.ok([K,T,control,shifted].every(s=>s.doc.table_sha256===A.doc.table_sha256));
  assert.deepEqual(phaseRows(control,shifted).map(c=>c.pulse_300_send_block_ns),[1665,0,2075,0]);
  assert.ok(!continuityReport(control,"pulse",0,20,true).pass);
  assert.ok(continuityReport(shifted,"pulse",0,20,true).pass);
});
