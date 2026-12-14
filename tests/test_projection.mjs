import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import {inflateSync} from "node:zlib";
import {digest} from "../tools/watchdog_io.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {recordings,verifyContinuity,displayImpact,frameAt} from "../web/continuity-data.js";
import {projectionEngine,projectionFile,projectionPhase,unpackProjection,filmProfile,
  filmDifference,differenceRGB,rejoined,pixelGate,projectionHash} from "../web/projection.js";

import {displayIntervals,scanProjection,scanCSV,scanGate,scanReport,durationRGB,parseMilliseconds,milliseconds} from "../web/projection-scan.js";

const file=name=>fileURLToPath(new URL("../"+name,import.meta.url));
const read=name=>readFileSync(file("evidence/"+name),"utf8").replaceAll("\r\n","\n");
const text=read(projectionFile),packed=readFileSync(file("web/projection.bin"));
const {manifest,planes}=await unpackProjection(text,packed);
const render=projectionEngine(planes);
const data=await decodeRecordings(read,digest);
const study=profile=>verifyContinuity(read(recordings[profile][0]),data,{digest,profile});
const run=(await study("A")).runs[0];
const gap=displayImpact(run).peak[3];
const draw=(f,style)=>render(projectionPhase(data,f),style);
const a=draw(gap.a),b=draw(gap.b);
const tool=(...args)=>spawnSync(process.execPath,[file("tools/check_projection.mjs"),...args],{encoding:"utf8",timeout:30000});

test("unpack the two QNX plane runs and compare with the host reference",()=>{
  assert.equal(planes.length,18350080);
  assert.equal(digest(planes),manifest.planes_sha256);
  assert.equal(manifest.host_sha256,manifest.repeat_sha256);
  assert.equal(manifest.repeat_sha256,digest(planes));
  assert.equal(manifest.layers.reduce((n,row)=>n+row.triangles,0),974130);
  assert.equal(manifest.layers.reduce((n,row)=>n+row.phases*row.triangles,0),5213986);
  assert.equal(digest(readFileSync(file("native/projection.c"),"utf8").replaceAll("\r\n","\n")),manifest.source_sha256);
});

test("a changed timing, compressed byte or plane count is not accepted",async()=>{
  const altered=packed.slice().map(n=>n);
  altered[366]^=1;
  await assert.rejects(unpackProjection(text.replace("45579932","45579931"),packed),/record/);
  await assert.rejects(unpackProjection(text.replace('"phases": 13','"phases": 12'),packed),/record/);
  await assert.rejects(unpackProjection(text,altered),/pack/);
  await assert.rejects(unpackProjection(text,packed.subarray(1)),/pack/);
});

test("the stale pair reproduces the exact pixel profile with a frozen poll frame",()=>{
  assert.deepEqual([gap.ns,gap.a.seq,gap.b.seq],[6001180957,300,252]);
  assert.equal(digest(a),"3e3384c39d46330921601ca36a77a03ad1fdee46d29e3159241dda8130afe11b");
  assert.equal(digest(b),"53d53823d9c48443c5dd40b8d0956659e624a5f4ee5360a8dd396c6cd1f7ccbc");
  const earlier=frameAt(run,"P",run.workers.E.first.received);
  assert.equal(digest(draw(earlier)),digest(b));
  const actual=filmDifference(a,b);
  assert.deepEqual(actual,{mean:3.014453887939453,peak:94,changed:100261,index:188008});
  const line=filmProfile(a,b,367,gap.a.seq,gap.b.seq).trim().split("\n");
  assert.equal(line.length,513);
  assert.equal(line[105],"104,367,300,252,62,156,-94");
  assert.throws(()=>filmProfile(a,b,512,0,0),/row/);
  const colors=differenceRGB(a,b,new Uint8Array(4*a.length));
  assert.deepEqual([...colors.slice(4*actual.index,4*actual.index+4)],[68,193,255,255]);
  assert.deepEqual(filmDifference(a,a),{mean:0,peak:0,changed:0,index:0});
});

test("both histories select the first overlapping backup receipts in all twelve runs",async()=>{
  for(const code of Object.keys(recordings)){
    for(const run of (await study(code)).runs){
      const {ns,seq}=rejoined(run),e=frameAt(run,"E",ns),p=frameAt(run,"P",ns);
      assert.equal(e.seq,seq);assert.equal(p.seq,seq);
      assert.equal(e.id,"E");assert.equal(p.id,"P");
      assert.equal(ns,Math.max(e.received,p.received));
      assert.notEqual(frameAt(run,"E",ns-1).seq,frameAt(run,"P",ns-1).seq);
      assert.deepEqual(projectionPhase(data,e),projectionPhase(data,p));
    }
  }
  assert.deepEqual(rejoined(run),{ns:6021311374,seq:301});
});

test("windowing, bone suppression and signed difference preserve a shared frame",()=>{
  const left=draw(gap.a,{window:"lung"}),soft=draw(gap.a,{bones:false});
  assert.notEqual(digest(a),digest(left));assert.notEqual(digest(soft),digest(a));
  assert.throws(()=>draw(gap.a,{window:"constructor"}),/settings/);
  const pixels=differenceRGB(a,a,new Uint8Array(a.length*4));
  assert.ok(!pixels.some((v,k)=>k%4===0&&(v!==pixels[k+1]||v!==pixels[k+2])));
  // Synthetic right-lung change affects only the left part of the image
  // and the central blend. It cannot move the far left lung.
  const phase=projectionPhase(data,gap.a),onlyRight=render({...phase,right:0});
  let leftSum=0,rightSum=0;
  for(let i=0;i<a.length;i++){
    const x=i%512;
    if(x<185)rightSum+=Math.abs(a[i]-onlyRight[i]);
    if(x>331)leftSum+=Math.abs(a[i]-onlyRight[i]);
  }
  assert.ok(rightSum>300000);
  assert.equal(leftSum,0);
});

function checkPNG(file,expected){
  const bytes=readFileSync(file);
  assert.equal(bytes.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
  assert.equal(bytes.readUInt32BE(16),512);assert.equal(bytes.readUInt32BE(20),512);
  const raw=inflateSync(bytes.subarray(41,41+bytes.readUInt32BE(33)));
  assert.equal(raw.length,512*513);
  const pixels=Buffer.alloc(512*512);
  for(let y=0;y<512;y++){
    assert.equal(raw[513*y],0);
    raw.copy(pixels,y*512,513*y+1,513*y+513);
  }
  assert.equal(digest(pixels),digest(expected));
}

test("CLI exports the same native-backed images, a failing gap and a passing rejoin",t=>{
  const base=mkdtempSync(join(tmpdir(),"ecg-film-"));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const out=join(base,"gap");
  const first=tool("--out",out,"--max-pixel-delta","0");
  assert.equal(first.status,1,first.stderr);
  const get=name=>readFileSync(join(out,name),"utf8");
  assert.match(get("result.junit.xml"),/failures="1"/);
  const report=JSON.parse(get("result.json"));
  assert.equal(report.pulse.pixels_sha256,digest(a));
  assert.deepEqual(report.peak_xy,[104,367]);
  assert.equal(get("profile.csv"),filmProfile(a,b,367,300,252));
  checkPNG(join(out,"pulse.png"),a);checkPNG(join(out,"poll.png"),b);
  const sums=get("SHA256SUMS");
  for(const line of sums.trim().split("\n")){
    const [hash,name]=line.split("  ");
    assert.equal(hash,digest(readFileSync(join(out,name))));
  }
  assert.equal(tool("--out",out).status,2);
  assert.equal(get("SHA256SUMS"),sums);
  const next=tool("--at","rejoin","--max-pixel-delta","0");
  assert.equal(next.status,0,next.stderr);assert.match(next.stdout,/#301 vs poll #301 \| 0\/262144/);
});

test("CLI rejects ambiguous cursors, invalid options and out of range inputs",()=>{
  for(const args of [["--recording","constructor"],["--at","rejoin","--ns","10"],["--row","512"],
    ["--window","toString"],["--max-pixel-delta","256"],["--ns","0"],["--ns","8400000001"]]){
    assert.equal(tool(...args).status,2,args.join(" "));
  }
});

test("pixel checks are inclusive and the pinned HTML reopens the same settings",t=>{
  const ctx={recording:"A",which:"early",seqE:300,seqP:252,peak:94,changed:100261};
  assert.equal(pixelGate({...ctx,max:93}).pass,false);
  assert.equal(pixelGate({...ctx,max:94}).pass,true);
  assert.throws(()=>pixelGate({...ctx,max:256}));
  assert.throws(()=>pixelGate({...ctx,recording:'A"' ,max:0}));
  const base=mkdtempSync(join(tmpdir(),"ecg-pixel-html-"));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const page=join(base,"film.html"),template=join(base,"template.html");
  const args=["--html",page,"--max-pixel-delta","93","--template",template];
  writeFileSync(template,'<html data-offline-start=""></html>');
  assert.equal(tool(...args).status,2);
  writeFileSync(template,'<html data-offline-start=""><meta name="projection-record" content="'+projectionHash+'"></html>');
  assert.equal(tool(...args).status,1);
  const pinned=readFileSync(page,"utf8").match(/data-offline-start="([^"]+)"/);
  const q=new URLSearchParams(decodeURIComponent(pinned[1]));
  assert.deepEqual([q.get("camera"),q.get("compare"),q.get("subtract"),q.get("ns"),q.get("pixel"),
    q.get("pixel_limit"),q.get("test")],["film","1","1","6001180957","188008","93","projection"]);
});

test("all receipt boundaries are represented once even when deliveries share a timestamp",async()=>{
  for(const name of Object.keys(recordings)){
    for(const r of (await study(name)).runs){
      const pieces=displayIntervals(r);
      assert.equal(pieces[0].ns,r.workers.M.frames[0].received);
      assert.equal(pieces.at(-1).until,r.end);
      const unique=new Set(["E","P"].flatMap(id=>r.workers[id].frames.map(f=>f.received)));
      assert.equal(pieces.length,unique.size);
      for(const [index,piece] of pieces.entries()){
        assert.ok(piece.until>piece.ns);
        if(index)assert.equal(pieces[index-1].until,piece.ns);
        assert.equal(piece.a,frameAt(r,"E",piece.until-1));
        assert.equal(piece.b,frameAt(r,"P",piece.until-1));
      }
    }
  }
});

test("a different frame can render identically and several pixels must not multiply the elapsed time",async()=>{
  const shared={id:"M",seq:0,received:10};
  const worker=(id,events)=>{
    const frames=[shared,...events.map(([seq,received])=>({id,seq,received}))];
    return {frames,first:frames[1],bySeq:new Map(frames.map(f=>[f.seq,f]))};
  };
  const E=worker("E",[[1,20],[2,30],[3,5000000030],[4,5000000050]]);
  const P=worker("P",[[3,5000000030],[4,5000000051]]);
  const fixture={workers:{E,P},end:5000000060};
  const pixels=f=>{
    const out=new Uint8Array(512*512);
    if(f.seq===2||f.seq===4)out.set([8,9,9]);
    return out;
  };
  const seen=[];
  const scan=await scanProjection(fixture,pixels,{limit:8,progress:(n,total)=>seen.push([n,total])});
  assert.deepEqual(seen.at(-1),[6,6]);
  assert.equal(scan.summary.over_intervals,2);
  assert.equal(scan.summary.over_ns,5000000001);
  assert.equal(scan.summary.longest_ns,5000000000);
  assert.equal(scan.summary.after_match_ns,1);
  assert.equal(scan.rows[1].over,0);
  assert.equal(scan.rows[2].over,2);
  assert.equal(scan.rows[2].index,1);
  assert.equal(scan.rows[scan.post].start_ns,5000000050);
  assert.deepEqual([...scan.time.slice(0,3)],[0,5000000001,5000000001]);
  assert.equal(scan.when[1],2);
  assert.equal(scan.index,1);
  const equal=await scanProjection(fixture,pixels,{limit:9});
  assert.equal(equal.summary.over_ns,0);
  assert.equal(equal.summary.max_pixel_xy,null);
  assert.equal(equal.first,-1);assert.equal(equal.widest,-1);assert.equal(equal.post,-1);
  await assert.rejects(scanProjection(fixture,pixels,{limit:-1}));
  await assert.rejects(scanProjection(fixture,()=>[]),/films/);
  await assert.rejects(scanProjection(fixture,pixels,{progress:()=>{throw Error("cancel");}}),/cancel/);
});

test("the whole-run result integrates short disagreements after frame 301",async()=>{
  const cache=new Map();
  const pixels=f=>{
    if(!cache.has(f.seq))cache.set(f.seq,draw(f));
    return cache.get(f.seq);
  };
  const scan=await scanProjection(run,pixels);
  const s=scan.summary;
  assert.equal(s.intervals,539);assert.equal(s.over_intervals,167);
  assert.equal(s.over_ns,963002232);
  assert.equal(s.after_match_ns,2996628);
  assert.equal(s.longest_ns,960005604);
  assert.equal(s.first_match_ns,6021311374);
  assert.equal(s.touched_pixels,111942);
  assert.deepEqual(s.max_pixel_xy,[311,358]);
  assert.equal(scan.rows[scan.first].start_ns,5061305770);
  assert.equal(scan.rows[scan.widest].over,100261);
  assert.equal(scan.rows[scan.post].start_ns,6281162670);
  assert.equal(scan.time[scan.index],962094082);
  const scan8=await scanProjection(run,pixels,{limit:8});
  assert.equal(scan8.summary.over_ns,960129356);
  assert.equal(scan8.summary.after_match_ns,182176);
  assert.equal(scan8.summary.over_intervals,59);
  assert.equal(scan8.summary.touched_pixels,33629);
  assert.deepEqual(scan8.summary.max_pixel_xy,[230,288]);
  // Independent pixel totals from the actual raster samples at each arrival.
  for(const index of [0,1,188008,scan.index,scan8.index,512*512-1]){
    const spans=displayIntervals(run).filter(p=>p.a.seq!==p.b.seq);
    const total=spans.reduce((sum,p)=>sum+(Math.abs(pixels(p.a)[index]-pixels(p.b)[index])>8?p.until-p.ns:0),0);
    assert.equal(scan8.time[index],total);
    assert.ok(scan.time[index]>=total);
  }
  const map=durationRGB(scan8,b);
  const px=scan8.index*4;
  assert.deepEqual([...map.slice(px,px+4)],[255,111,66,255]);
  assert.equal(map[0],map[1]);assert.equal(map[1],map[2]);
  assert.equal(scanCSV(scan8).trim().split("\n").length,540);
  const options={study:await study("A"),run,style:{window:"standard",bones:true},planesHash:manifest.planes_sha256};
  const off=scanReport(scan8,{...options,budget:null});
  assert.equal(off.pass,null);assert.match(off.xml,/skipped="1"/);
  assert.equal(scanReport(scan8,{...options,budget:960129355}).pass,false);
  assert.equal(scanReport(scan8,{...options,budget:960129356}).pass,true);
  assert.throws(()=>scanGate(scan8,{recording:"x",which:"early",budget:0}));
});

test("CLI parses decimal milliseconds into exact integer nanoseconds",()=>{
  for(const value of ["0","0.000001","0.1","960.129356","16000"])assert.equal(milliseconds(parseMilliseconds(value)),value);
  for(const value of ["","-1","1e2","01",".2","16001","1.0000001","NaN","true",null])assert.equal(parseMilliseconds(value),null);
  for(const opts of [["--max-duration-ms","2"],["--scan","--at","peak"],["--scan","--ns","500"],
    ["--scan","--row","1"],["--scan","--max-duration-ms","1.0000001"],["--scan","--max-duration-ms","1e-6"]])
    assert.equal(tool(...opts).status,2,opts.join(" "));
});

test("offline duration reports pin the scan and export a repeatable failure",t=>{
  const base=mkdtempSync(join(tmpdir(),"ecg-intervals-"));
  t.after(()=>rmSync(base,{recursive:true,force:true}));
  const out=join(base,"whole"),page=join(base,"test.html"),template=join(base,"template.html");
  const header='<html data-offline-start=""><meta name="projection-record" content="'+projectionHash+'">';
  const args=["--scan","--max-pixel-delta","8","--max-duration-ms","960","--html",page,"--template",template,"--out",out];
  writeFileSync(template,header);
  assert.equal(tool(...args).status,2);
  writeFileSync(template,header+'<meta name="projection-scan" content="1"></html>');
  const failure=tool(...args);
  assert.equal(failure.status,1,failure.stderr);
  assert.match(failure.stdout,/FAIL.*960\.129356 ms/);
  const query=new URLSearchParams(decodeURIComponent(readFileSync(page,"utf8").match(/data-offline-start="([^"]+)"/)[1]));
  assert.equal(query.get("test"),"scan");
  assert.equal(query.get("scan_limit"),"8");
  assert.equal(query.get("duration_ms"),"960");
  const get=k=>readFileSync(join(out,k),"utf8");
  const r=JSON.parse(get("result.json"));
  assert.equal(r.schema,"ecg-projection-scan/v1");
  assert.equal(r.pass,false);
  assert.equal(r.summary.over_ns,960129356);
  assert.equal(get("intervals.csv").trim().split("\n").length,540);
  assert.match(get("result.junit.xml"),/failures="1"/);
  const sums=get("SHA256SUMS");
  assert.equal(sums.trim().split("\n").length,4);
  for(const line of sums.trim().split("\n")){
    const [hash,name]=line.split("  ");
    assert.equal(hash,digest(readFileSync(join(out,name))));
  }
  const match=tool("--scan","--case","late","--max-pixel-delta","16","--max-duration-ms","0");
  assert.equal(match.status,0,match.stderr);
  assert.match(match.stdout,/PASS.*total 0 ms/);
});
