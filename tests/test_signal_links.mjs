import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {digest} from "../tools/watchdog_io.mjs";
import {decodeRecordings} from "../web/organ-data.js";
import {sensorTables} from "../web/organ-sensor-data.js";
import {verifyLinks,linkHash,linkFile,linkPosition,linkParams,joinFrame,leakList,latestGood,
  PREROLL,INPUT,MATCH,BINDING,UPSTREAM,allowed,blocked,events,step} from "../web/signal-link-data.js";
import {copyLags,pairsAt} from "../web/signal-link-pairs.js";
import {linkReport,linkCSV,linkJUnit,pinLinks} from "../web/signal-link-report.js";

const read=path=>readFileSync(new URL("../"+path,import.meta.url),"utf8").replaceAll("\r\n","\n");
const evidence=name=>read("evidence/"+name);
const tables=sensorTables(await decodeRecordings(evidence,digest));
const guard=read("native/sensor_guard.c"),raw=evidence(linkFile);
const proof=await verifyLinks(raw,guard,tables,{digest});
const {faults,clean}=proof.runs;
const at=(ms,run=faults)=>run.rows[ms/step];

test("all 4,400 QNX sends have matching blocking states, receives, replies and application records",()=>{
  assert.equal(proof.hash,linkHash);
  assert.equal(proof.code.includes('#include "sensor_core.h"'),false);
  assert.equal(proof.code.includes('#include "sensor_rows.h"'),false);
  assert.equal(JSON.parse(raw).source,read("native/signal_links.c"));
  for(const run of [faults,clean]){
    assert.equal(run.kernel.count,8800);
    const tx=run.rows.flatMap(r=>r.opticalId?[r.busIPC,r.bandIPC]:[r.busIPC]);
    assert.equal(tx.length,2200);
    assert.equal(new Set(tx.flatMap(t=>[t.send.line,t.wait.line,t.receive.line,t.reply.line])).size,8800);
    for(const tx of run.rows){
      assert.equal(tx.bandIPC,at(tx.ms-tx.ms%84,run).bandIPC);
      for(const [t,pid] of [[tx.busIPC,run.bus],[tx.bandIPC,run.band]]){
        assert.equal(t.send.pid,Number(run.server));
        assert.equal(t.receive.tag,t.send.tag);
        assert.equal(t.wait.pid,Number(pid));assert.equal(t.reply.pid,Number(pid));
        assert.ok(t.span>0);
      }
    }
  }
});

test("all seven packet fields pass while an oxygen packet points to the previous beat",()=>{
  const r=at(6720);
  assert.equal(r.line,1684);
  assert.deepEqual(r.masks,[0,0,0,0,0,0,0]);
  assert.deepEqual(r.results,[0,0,0,0,BINDING]);
  assert.deepEqual(r.o,{seq:80,wristId:490,pct:98,valid:1});
  assert.deepEqual(r.ref,{seq:80,wristId:560,pct:98,valid:1});
  assert.equal(at(5880).o.pct,r.o.pct);
  assert.equal(at(5880).seen[4].q,r.seen[4].q);
  assert.equal(at(5880).seen[4].seq,r.o.wristId);
  assert.equal(at(6720,clean).results[4],MATCH);
  for(let t=6720;t<6804;t+=4){
    assert.equal(at(t).results[4],BINDING);
    assert.equal(allowed(at(t),4,"fields"),true);
    assert.equal(allowed(at(t),4,"linked"),false);
  }
  assert.equal(at(6804).results[4],MATCH);
  assert.equal(at(6800,clean).seen[4].seq,566);
  assert.equal(at(6800,clean).o.wristId,560);
  assert.equal(at(6800,clean).results[4],MATCH);
});

test("a failed aortic source propagates on each subscriber's own clock and clears",()=>{
  for(const [index,start,end,reason] of [[0,1244,1324,INPUT],[1,1296,1380,UPSTREAM],
    [4,1344,1428,UPSTREAM],[2,1372,1456,UPSTREAM]]){
    assert.equal(at(start-4).results[index],MATCH);
    for(let t=start;t<end;t+=4)assert.equal(at(t).results[index],reason);
    assert.equal(at(end).results[index],MATCH);
  }
  assert.deepEqual(at(1456).results,[0,0,0,0,0]);
  assert.equal(at(3360).results[4],UPSTREAM);
  assert.equal(at(4200).results[4],MATCH);
  assert.equal(at(4200).results[2],INPUT);
  for(const e of events)assert.ok(at(e.start).results.some(blocked),e.id);
});

test("quality failure keeps raw input private to inspection and withholds derived labels",()=>{
  for(let t=7560;t<7812;t+=4){
    const r=at(t);
    assert.equal(latestGood(faults.rows,t,6),7476);
    assert.equal(r.masks[6],64);
    assert.equal(pairsAt(faults.rows,r)[4].right.value,"—");
    assert.equal(allowed(r,4,"fields"),false);
  }
  assert.equal(at(7812).o.valid,1);
  assert.equal(at(7812).results[4],MATCH);
  assert.equal(pairsAt(faults.rows,at(2380))[3].title,"Sum withheld");
});

test("normal multi-rate holds do not fail and time before zero is never read",()=>{
  for(const r of clean.rows){
    assert.ok(r.masks.every(v=>v===0));
    assert.deepEqual(r.results,[0,r.ms<48?PREROLL:0,r.ms<112?PREROLL:0,0,r.ms<84?PREROLL:0]);
    for(const [i,v] of r.results.entries())for(const policy of ["numbers","fields","linked"])
      assert.equal(allowed(r,i,policy),!v);
    const pairs=pairsAt(clean.rows,r);
    assert.equal(pairs[4].left.t,r.ms-r.ms%84);
    if(r.ms>=48)assert.equal(pairs[1].left.value,pairs[1].right.value);
  }
  assert.equal(latestGood(clean.rows,0,6),null);
});

test("a changed origin or a wrong wrist tag fails even with untouched individual checks",()=>{
  const r=structuredClone(at(6720,clean));
  assert.equal(joinFrame(clean.rows,r)[4],MATCH);
  r.o.wristId=559;
  assert.equal(joinFrame(clean.rows,r)[4],BINDING);
  r.seen[5].q++;
  assert.equal(joinFrame(clean.rows,r)[2],BINDING);
  r.seen[0].row++;r.seen[3].seq++;
  assert.equal(joinFrame(clean.rows,r)[0],BINDING);
  assert.equal(joinFrame(clean.rows,r)[3],BINDING);
});

test("value-only lag search reports ties and uses equal support without reading IDs",()=>{
  assert.deepEqual(copyLags(clean.rows,4),{channel:"wrist",count:560,exact:560,delays_ms:[48,888]});
  assert.deepEqual(copyLags(clean.rows,5),{channel:"ankle",count:240,exact:240,delays_ms:[112,952]});
  const stripped=clean.rows.map(r=>({ms:r.ms,seen:r.seen.map(p=>({q:p.q}))}));
  assert.deepEqual(copyLags(stripped,4),copyLags(clean.rows,4));
  assert.deepEqual(copyLags(faults.rows,4).delays_ms,[48]);
  assert.deepEqual(copyLags(faults.rows,5),{channel:"ankle",count:235,exact:235,delays_ms:[112]});
  assert.throws(()=>copyLags(clean.rows,6));
});

test("the same frames count as joins, not 777 separate incidents",()=>{
  for(const [id,count,n] of [["numbers",591,5],["fields",294,3],["linked",0,0]]){
    const r=linkReport(faults,id);
    assert.equal(r.rejected,777);assert.equal(r.preroll,61);
    assert.equal(r.leaks,count);assert.equal(r.pass,count===0);
    assert.equal(linkReport(clean,id).leaks,0);
    assert.equal(linkJUnit(r).split("<failure ").length-1,n);
    assert.equal(leakList(faults,id).reduce((acc,w)=>acc+(w.end-w.start)/step,0),count);
    const rows=linkCSV(faults,id).trimEnd().split("\n").map(t=>t.split(","));
    assert.equal(rows.length,2101);
    assert.ok(rows.every(a=>a.length===rows[0].length));
    assert.equal(rows[1681][rows[0].indexOf("optical_send_line")],String(at(6720).bandIPC.send.line));
    assert.equal(rows[1891][rows[0].indexOf("quality_ok")],"0");
  }
});

test("deep links pin a checked run with canonical replay times and safe optional imports",()=>{
  const base=linkPosition(new URLSearchParams());
  for(const display of ["timeline","pairs"]){
    const s={...base,display,policy:"fields",slot:0,ms:0};
    assert.deepEqual(linkPosition(linkParams(s)),s);
  }
  for(const item of ["ms=1","ms=080","ms=8400","ms=-4","channel=spo","mode=guest","policy=none","display=bad"])
    assert.throws(()=>linkPosition(new URLSearchParams(item)));
  const page='<html data-offline-start=""><meta name="signal-links-record" content="'+linkHash+'">'+
    '<script id="links-import" type="application/octet-stream" data-digest=""></script></html>';
  assert.match(pinLinks(page,proof,base),/ms%3D6720/);
  assert.throws(()=>pinLinks(page+page,proof,base));
  assert.throws(()=>pinLinks(page.replace(linkHash,"oops"),proof,base));
  const pin=pinLinks(page,{hash:digest("</script>"),text:"</script>"},base);
  assert.equal(pin.match(/<\/script>/g).length,1);
});

test("rehashing modified capture rows cannot rescue wrong values, clocks or kernel identities",async()=>{
  for(const change of ["source","guard","field","tag","mask","pid","rcvid","clock","order","lost","wait","reply","tail","shape"]){
    const doc=JSON.parse(raw),r=doc.runs[0],t=r.kernel;
    const lines=r.stdout.split("\n"),rec=lines[1683].split(" ");
    let source=guard;
    if(change==="guard")source+=" ";
    if(change==="source"){doc.source+=" ";doc.source_sha256=digest(doc.source);}
    if(change==="field")rec[1]=rec[2];
    if(change==="tag")rec[7]="80:560:98:1";
    if(change==="mask")rec[19]="0";
    if(change==="pid")lines[2]=lines[2].replace(faults.band,faults.bus);
    if(change==="rcvid")rec[20]="9";
    if(change==="clock")rec[22]="1";
    if(change==="shape")doc.unknown="x";
    if(change==="order")doc.runs.reverse();
    if(change==="lost")t.events=t.events.split("\n").filter(x=>!x.startsWith(at(6720).bandIPC.receive.line+" ")).join("\n");
    if(change==="wait")t.events=t.events.replace(at(6720).bandIPC.wait.raw,at(6720).bandIPC.wait.raw.replace(faults.band,faults.bus));
    if(change==="reply")t.events=t.events.replace(at(6720).busIPC.reply.raw,at(6720).busIPC.reply.raw.replace(faults.bus,faults.band));
    if(change==="tail")lines.push("untrusted");
    lines[1683]=rec.join(" ");r.stdout=lines.join("\n");r.sha256=digest(r.stdout);
    t.events_sha256=digest(t.events);
    await assert.rejects(verifyLinks(JSON.stringify(doc),source,tables,{digest,bundled:false}),undefined,change);
  }
});
