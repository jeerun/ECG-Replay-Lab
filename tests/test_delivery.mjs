import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {digest} from "../tools/watchdog_io.mjs";
import {parsePackets,packetCSV,parseDeliveryLog,runDelivery,deliveryProof,deliveryHash,
  referenceFlags,guardEngine,csvHeader,observedHeader,budgetUS,deliveryReport,deliveryJUnit,
  displayInput,compareDisplays,platformDifferences,displayChanges,displayPairText,savedDisplayPair,maxEmbedded,
  deliveryParams,pinDelivery,embedDelivery,matchDeliveryLog,maxFile,minimizeDelivery} from "../web/delivery-data.js";
import {createPacketRecorder,recorderFiles,deliveryKit,reducedKit,receiverFiles,verifyReceiverSource,receiverStarter,receiverKit,platformKit} from "../web/delivery-kit.js";

const read=name=>readFileSync(new URL("../"+name,import.meta.url),"utf8").replaceAll("\r\n","\n");
const raw=read("evidence/qnx-delivery.json");
const {source,sourceHash,records:{demo,bug,safe,bridge,regressed}}=await deliveryProof(raw,digest);
const trace=(text,obs=false)=>parsePackets((obs?observedHeader:csvHeader)+"\n"+text);

test("bundled QNX processes, executable and compilable source are pinned",async()=>{
  assert.equal(digest(raw),deliveryHash);
  assert.equal(source,read("native/delivery.c"));
  assert.equal(sourceHash,digest(source));
  for(const rec of [demo,bug,safe,bridge,regressed]){
    assert.equal(rec.info.os,"8.0.0");
    assert.equal(rec.info.elf,demo.info.elf);
    assert.notEqual(rec.info.sender,rec.info.monitor);
    assert(rec.ipc.every(n=>n>0));
    assert.deepEqual(parseDeliveryLog(rec.raw.replaceAll("\n","\r\n")),rec);
  }
  assert.equal(packetCSV(bridge.run),read("examples/packet-timing/browser.csv"));
  assert.equal(bridge.raw,read("examples/packet-timing/qnx-result.txt"));
  assert.equal(bridge.run.rows[19].age,281500);
  assert.equal(bridge.ipc[19],1288);
  assert.deepEqual(demo.run.rejected,[2,4,6]);
  assert.deepEqual(demo.run.counts,{late:2,duplicate:1,reordered:1,reversed:0});
  assert.deepEqual(demo.run.rows.map(r=>r.expected),[700,702,702,703,703,704,704,706]);
  await assert.rejects(deliveryProof(raw.replace("END 8 3","END 8 2"),digest),/verify/);
});

test("an actual display can pass while the transport fails",()=>{
  assert.equal(safe.run.pass,true);assert.equal(bug.run.pass,false);
  for(const {run} of [safe,bug]){
    const transport=runDelivery(run);
    assert.equal(transport.pass,false);
    assert.deepEqual(transport.rejected,[2]);
    assert.equal(transport.rows[2].flags,5);
    assert.equal(runDelivery(run,500000).rows[2].flags,4);
    assert.equal(transport.peak,160000);
    assert.equal(transport.p95,160000);
    assert.deepEqual(parsePackets(packetCSV(run)),trace(packetCSV(run).split("\n").slice(1).join("\n"),true));
  }
  const report=deliveryReport(bug.run);
  assert.deepEqual(report.first,{csv_line:4,sequence:71,sent_us:12000,received_us:172000,age_us:160000,
    flags:5,expected_sequence:72,displayed_sequence:71});
  assert.equal(deliveryReport(safe.run).first,null);
  assert.match(deliveryJUnit(bug.run),/failures="1"/);
  assert.match(deliveryJUnit(bug.run),/Displayed 71, expected 72/);
  assert(!deliveryJUnit(safe.run).includes("<failure "));
  assert.equal(deliveryParams(bug.run).get("packet"),"3");
  assert.throws(()=>deliveryParams(bug.run,4));
});

test("the display is an observation, never an input to the reference",()=>{
  const input=trace("41,0,201,-\n41,202,203,41\n42,204,205,-\n43,206,207,43",true);
  const out=runDelivery(input,100,"display");
  assert.deepEqual(out.rows.map(r=>r.expected),[null,41,42,43]);
  assert.deepEqual(out.rejected,[0]);
  assert.deepEqual(out.failures,[2]);
  assert.equal(out.rows[2].flags,0);
  assert.deepEqual(runDelivery(input,100).failures,[0]);
  assert.equal(deliveryReport(runDelivery(trace("1,4,5"))).display_mismatches,null);
  assert.throws(()=>runDelivery(trace("1,4,5"),100,"display"),/displayed_sequence/);
});

test("uint32 wrap, duplicate, reversed sender clock and exactly half-range",()=>{
  const x=runDelivery(trace([
    "4294967295,0,12","0,1,13","0,1,14","1,0,15","2147483648,5,16","4294967295,6,17",
    "3,7,18","3,7,40","4,8,41","4,42,43"].join("\n")),20);
  assert.deepEqual(x.rows.map(r=>r.flags),[0,0,2,8,4,4,0,3,1,0]);
  assert.deepEqual(x.rows.map(r=>r.expected),[4294967295,0,0,0,0,0,3,3,3,4]);
  assert.equal(x.rejected.length,6);
  assert.deepEqual(x.counts,{late:2,duplicate:2,reordered:2,reversed:1});
  assert.equal(runDelivery(trace("2147483648,0,0\n0,0,1")).rows[1].flags,4);
});

test("compiled C agrees with the independent reference at boundaries and high timestamps",()=>{
  const call=guardEngine();assert.equal(typeof call,"function");
  for(const last of [null,0,2,42,2147483648,4294967295]){
    for(const seq of [0,1,2,41,42,43,2147483646,2147483648,2147483650,4294967295]){
      for(const age of [0,1,100000,100001,60000000,60000001,Number.MAX_SAFE_INTEGER]){
        const sent=Number.MAX_SAFE_INTEGER-age,received=Number.MAX_SAFE_INTEGER;
        const t=received-100000;
        const flags=call(+(last!==null),last??0,BigInt(t),seq,BigInt(sent),BigInt(received),100000n);
        assert.equal(flags,referenceFlags(last===null?null:{seq:last,sent:t},{seq,sent,received},100000));
      }
    }
  }
});

test("strict CSV bounds, inclusive limit and nearest-rank percentile",()=>{
  const ok=trace("0,1,2\r\n1,1,2\r\n2,9007199254740991,9007199254740991\r\n");
  assert.equal(runDelivery(ok,1).pass,true);
  assert.equal(budgetUS("0.001"),1);
  assert.equal(budgetUS("60000.000"),60000000);
  for(const s of ["1.0000","01.1","0","-1",".01","1e3","0x10","60000.001"," 10","10 "])
    assert.throws(()=>budgetUS(s));
  const big=trace(Array.from({length:20000},(_,i)=>i+",0,"+(i+1)).join("\n"));
  assert.equal(runDelivery(big).p95,19000);
  assert.throws(()=>parsePackets(packetCSV(big)+"20001,0,20001\n"));
  assert.throws(()=>parsePackets("a".repeat(maxFile+1)),/3 MiB/);
  for(const bad of ["","0,-1,1","01,0,1","1,0,1\n\n","1,1,0","1,0,0.5","1, 0,1",
    "0,0,0,42","1,0,1\n2,0,0","1,0,9007199254740992","4294967296,2,3","1,0,2\r","1,0,1\0",
    "0,12,+99","=1,3,4","3,3,4\u001a","1,2,3,\n","1,3,4\u00a0"])assert.throws(()=>trace(bad),bad);
  for(const bad of ["1,0,1,","1,1,1,-1","1,0,1,4294967296","1,0,1","1,0,1,000"])assert.throws(()=>trace(bad,true));
  for(const bad of ["\ufeff"+packetCSV(ok),packetCSV(ok).replace("sequence","id"),"sequence,time_ms\n0,1\n"])
    assert.throws(()=>parsePackets(bad));
});

test("native decision and summary tampering fail closed",()=>{
  const lines=bug.raw.trim().split("\n");
  const changes=[
    [0,"SYSTEM QNX 9.0.0 x86pc"],[1,"ELF 0"],[2,lines[2].replace("csv4","csv3")],
    [2,lines[2].replace(String(bug.info.monitor),String(bug.info.sender))],
    [3,lines[3].replace("70 0 70 ","70 0 72 ")],[5,lines[5].replace(" 5 72 "," 1 72 ")],
    [5,lines[5]+" "],[6,lines[6].slice(0,-1)+"x"],[7,"END 4 1 1 0"],[7,"END 4 0 0 0"]
  ];
  for(const [idx,line] of changes){
    const copy=lines.slice();assert.notEqual(line,copy[idx]);copy[idx]=line;
    assert.throws(()=>parseDeliveryLog(copy.join("\n")));
  }
  assert.throws(()=>parseDeliveryLog(lines.slice(0,-1).join("\n")));
  const host=["DELIVERY 1 HOST - - - - - 100000 display csv4",...lines.slice(3,-1).map(l=>l.replace(/\d+$/,"0")),lines.at(-1)].join("\n");
  assert.equal(parseDeliveryLog(host).info,null);
  assert.throws(()=>parseDeliveryLog(host.replace(" 0\nE 72"," 1\nE 72")));
});

test("pairing checks input identity, display, settings and the whole run",()=>{
  assert.equal(matchDeliveryLog(bug.run,bug),bug);
  assert.throws(()=>matchDeliveryLog(bug.run,safe),/line 4/);
  assert.throws(()=>matchDeliveryLog(runDelivery(bug.run),bug),/check/);
  assert.throws(()=>matchDeliveryLog(runDelivery(bug.run,9,"display"),bug),/limit/);
  assert.throws(()=>matchDeliveryLog({...bug.run,rows:bug.run.rows.slice(1)},bug),/different input/);
  const altered=runDelivery(trace("70,0,2000,70\n72,24000,39000,72\n71,12000,172000,71\n73,180000,185001,73",true),100000,"display");
  assert.throws(()=>matchDeliveryLog(altered,bug),/line 5/);
});

test("local reports pin one selected arrival and embed only inert bytes",async()=>{
  const page='<html data-offline-start=""><meta name="delivery-record" content="'+deliveryHash+
    '"><script id="delivery-import" type="application/octet-stream" data-digest=""></script></html>';
  const out=await pinDelivery(page,bug.run,bug.raw,digest);
  assert.match(decodeURIComponent(out),/panel=delivery&packet=3&limit=100000&gate=display/);
  assert(out.includes(digest(bug.raw)));
  assert.equal(atob(out.match(/data-digest="[^"]+">([^<]+)/)[1]),bug.raw);
  assert(!out.includes("SYSTEM QNX"));
  await assert.rejects(pinDelivery(out,bug.run,bug.raw,digest));
  await assert.rejects(embedDelivery(page+page,bug.raw,digest));
  await assert.rejects(embedDelivery(page.replace(deliveryHash,""),bug.raw,digest));
  await assert.rejects(embedDelivery(page,"ñ",digest));
  assert.deepEqual(deliveryKit(bug.run,source,bug),deliveryKit(bug.run,source,bug));
});

test("the standalone recorder is the live capture implementation and has no sensor data field",()=>{
  const rec=createPacketRecorder({capacity:2,display:true});
  assert.throws(()=>rec.csv());
  const stamp=rec.mark(99);assert.equal(stamp.seq,99);assert(stamp.sent<=rec.now());
  assert.throws(()=>rec.add(1,0,1));assert.throws(()=>rec.add(-1,0,1,null));
  rec.add(4294967295,1,2,null);rec.add(0,2,2,0);
  assert.equal(rec.size,2);assert.throws(()=>rec.add(1,3,4,1),/full/);
  const input=parsePackets(rec.csv());
  assert.deepEqual(rec.snapshot(),input.rows);
  const snap=rec.snapshot();snap[0].seq=4;assert.equal(rec.snapshot()[0].seq,4294967295);
  const three=createPacketRecorder();
  assert.throws(()=>three.add(0,0,1,null));assert.throws(()=>three.mark(1.2));
  three.add(1,0,10);assert.throws(()=>three.add(2,1,9));
  assert.equal(three.csv(),csvHeader+"\n1,0,10\n");
  const files=recorderFiles(source);
  assert(files["packet-recorder.mjs"].includes(createPacketRecorder.toString().replaceAll("\r\n","\n")));
  assert.equal(files["delivery.c"],source);
});

test("reduce a QNX run without including the other 18 original arrivals",()=>{
  const result=minimizeDelivery(bridge.run);
  assert.deepEqual(result.lines,[20,21]);
  assert.equal(result.originalCount,20);
  assert.deepEqual(result.run.rows.map(r=>r.seq),[20,16]);
  assert.equal(result.run.rows[1].expected,20);
  assert.equal(result.run.rows[1].flags,5);
  assert.equal(result.run.rows[1].age,281500);
  assert.equal(minimizeDelivery(safe.run),null);
  assert.throws(()=>reducedKit(safe.run,source),/passed/);
  assert.deepEqual(minimizeDelivery(bug.run).lines,[3,4]);
  assert.deepEqual(minimizeDelivery(demo.run).lines,[3,4]);
  const first=runDelivery(trace("2,0,5500,2\n3,5600,5700,3",true),500,"display");
  assert.deepEqual(minimizeDelivery(first).lines,[2]);
  const blank=runDelivery(trace("0,1,2,0\n2,2,3,-",true),500,"display");
  assert.deepEqual(minimizeDelivery(blank).lines,[3]);
  const gap=runDelivery(trace("1,0,1,1\n2,4,300,1\n3,8,305,3",true),100,"display");
  assert.deepEqual(minimizeDelivery(gap).lines,[2,4]);
});

test("all reduced streams preserve the first issue, even after skipped rows, wrap and multiple reasons",()=>{
  let seed=8243,one=0,two=0;
  const next=()=>seed=(Math.imul(seed,1103515245)+12345)>>>0;
  for(let i=0;i<900;i++){
    const n=3+next()%14,rows=[];
    for(let j=0;j<n;j++){
      const received=300+j*12;
      rows.push({seq:(j-5+(next()%7))>>>0,sent:received-(next()%121),received,shown:null});
    }
    const base=runDelivery({rows,observed:false},84);
    const k=next()%n;
    const observed=rows.map((r,j)=>({...r,shown:j===k?((base.rows[j].expected??0)+1)>>>0:base.rows[j].expected}));
    const display=runDelivery({rows:observed,observed:true},84,"display");
    for(const full of [base,display]){
      if(full.pass)continue;
      const {run,lines}=minimizeDelivery(full);
      const last=full.failures[0],target=full.rows[last];
      assert.equal(lines.at(-1),last+2);
      assert.equal(run.pass,false);
      assert.deepEqual(run.rows.at(-1),target);
      assert.equal(run.failures[0],run.rows.length-1);
      assert.deepEqual(minimizeDelivery(run).run,run);
      if(lines.length===2){
        two++;
        // With no predecessor, this exact decision cannot be reproduced.
        const solo=runDelivery({rows:[target],observed:full.observed},full.budget,full.gate);
        assert.notDeepEqual(solo.rows[0],target);
      }else{one++;assert.equal(lines.length,1);}
    }
  }
  assert(one>100&&two>100);
});

test("equal scores can hide a newly incorrect screen on another QNX arrival",()=>{
  const a=displayInput(bug.raw),b=displayInput(regressed.raw);
  assert.equal(packetCSV(b.input),read("examples/packet-timing/regressed.csv"));
  const pair=compareDisplays(a,b);
  const c=pair.report;
  assert.equal(c.before_mismatches,1);assert.equal(c.after_mismatches,1);
  assert.deepEqual(pair.groups,{new:[3],fixed:[2],remaining:[],changed:[2,3]});
  assert.deepEqual(c.first_new,{csv_line:5,sequence:73,before:73,after:72,expected:73,status:"new"});
  assert.deepEqual(c.first_fixed,{csv_line:4,sequence:71,before:71,after:72,expected:72,status:"fixed"});
  assert.equal(pair.selected,3);
  assert.equal(displayChanges(pair),"csv_line,sequence,before,after,expected,status\n4,71,71,72,72,fixed\n5,73,73,72,73,new\n");
  const corrected=compareDisplays(a,displayInput(safe.raw));
  assert.equal(corrected.candidate.pass,true);
  assert.equal(corrected.report.new_mismatches,0);
  assert.equal(corrected.report.fixed,1);
  assert.equal(corrected.report.first_new,null);
  assert.equal(corrected.candidate.rejected.length,1);
  const strict=compareDisplays(a,b,10000);
  assert.deepEqual(strict.groups,{new:[3],fixed:[],remaining:[1,2],changed:[1,2,3]});
  assert.equal(strict.selected,3);
  assert.equal(strict.report.first_remaining.csv_line,3);
  assert.deepEqual(savedDisplayPair(displayPairText(strict)).report,strict.report);
});

test("comparison requires the same arrivals, both observations, and the same time policy",()=>{
  const a=displayInput(bug.raw);
  const good=packetCSV(safe.run);
  assert.throws(()=>displayInput(packetCSV(bridge.run)),/displayed_sequence/);
  for(const [bad,why] of [[good.replace("72,24000","70,24000"),/line 3.*sequence/],
      [good.replace("24000","23999"),/line 3.*sent_us/],
      [good.replace("39000","39001"),/line 3.*received_us/],
      [good.slice(0,good.indexOf("73,180000")),/Different lengths/]]){
    assert.throws(()=>compareDisplays(a,displayInput(bad)),why);
  }
  assert.throws(()=>compareDisplays(a,a,0),/limit/);
  const pair=compareDisplays(a,displayInput(good));
  const raw=displayPairText(pair);
  assert.deepEqual(savedDisplayPair(raw).before.raw,a.raw);
  assert.equal(savedDisplayPair(good),null);
  for(const invalid of [raw.replace("100000 ","0 "),raw+"extra",raw.replace("100000 ","100000 0 "),
    raw.replace("CSV","bad").slice(0,-2),raw.replace("39000","39001"),"DISPLAY PAIR 1\n"])
    assert.throws(()=>savedDisplayPair(invalid));
});

test("blank displays, uint32 wrap and repeated arrivals retain their identities",()=>{
  const before=displayInput(observedHeader+"\n4294967295,0,172000,-\n4294967295,179000,180000,0\n0,183000,184000,0\n0,183000,184000,0\n");
  const after=displayInput(observedHeader+"\n4294967295,0,172000,0\n4294967295,179000,180000,4294967295\n0,183000,184000,0\n0,183000,184000,-\n");
  const pair=compareDisplays(before,after);
  assert.equal(pair.detail(0).before,null);
  assert.equal(pair.detail(0).after,0);
  assert.equal(pair.detail(0).expected,null);
  assert.equal(pair.detail(3).expected,0);
  assert.equal(pair.detail(3).after,null);
  assert.deepEqual(pair.groups.new,[0,3]);assert.deepEqual(pair.groups.fixed,[1]);
  assert.match(displayChanges(pair),/2,4294967295,-,0,-,new/);
  assert.match(displayChanges(pair),/5,0,0,-,0,new/);
});

test("a full 20,000-row comparison round-trips with only numbers, headers and newlines",()=>{
  const rows=Array.from({length:20000},(_,i)=>[i,Number.MAX_SAFE_INTEGER-1000000+i,
    Number.MAX_SAFE_INTEGER-999999+i,i].join(","));
  const a=displayInput(observedHeader+"\n"+rows.join("\n")+"\n");
  rows[19999]=rows[19999].replace(/,19999$/,",-");
  const b=displayInput(observedHeader+"\n"+rows.join("\n")+"\n");
  const pair=compareDisplays(a,b);
  const data=displayPairText(pair);
  assert(data.length<maxEmbedded);
  assert.equal(pair.report.first_new.csv_line,20001);
  assert.deepEqual(savedDisplayPair(data).report,pair.report);
});

test("the recorder fixture contains arrivals only and matches a separately checked QNX binary",async()=>{
  const proof=await deliveryProof(raw,digest);
  await verifyReceiverSource(proof,digest);
  assert.deepEqual(receiverFiles(bug.run),receiverFiles(regressed.run));
  assert.deepEqual(receiverFiles(bug.run),receiverFiles(safe.run));
  const sentinels=JSON.parse(JSON.stringify(bug.run));
  sentinels.rows[0].shown=1234567890;
  assert.deepEqual(receiverFiles(sentinels),receiverFiles(safe.run));
  sentinels.rows[0].seq="1); injected();";
  assert.throws(()=>receiverFiles(sentinels));
  const changed=structuredClone(proof);
  changed.receiver.files["replay.c"]="0".repeat(64);
  await assert.rejects(verifyReceiverSource(changed,digest),/Receiver source/);
  const sample=JSON.parse(raw);
  sample.receiver.runs.regressed=sample.receiver.runs.safe;
  const changedRaw=JSON.stringify(sample);
  await assert.rejects(deliveryProof(changedRaw,text=>text===changedRaw?deliveryHash:digest(text)),/receiver output/);
});

test("platform kit binds both checked source files and the exact recorded display outputs",async()=>{
  const proof=await deliveryProof(raw,digest);
  assert.equal(proof.platform.header,read("examples/packet-timing/stuck-on-target.h"));
  assert.equal(proof.platform.fault.host.pass,true);
  assert.equal(proof.platform.fault.qnx.pass,false);
  assert.equal(proof.platform.fixed.same_display,true);
  assert.equal(proof.platform.fixed.pass,true);
  assert.deepEqual(proof.platform.fault.first_difference,{csv_line:5,sequence:73,host:"73",qnx:"72"});
  const bytes=platformKit(proof),starter=receiverStarter(proof);
  assert(bytes.length>starter.length&&starter.length>source.length);
  const one=receiverKit(bug.run,100000,source);
  assert.deepEqual(one,receiverKit(safe.run,100000,source));
  assert.notDeepEqual(one,receiverKit(safe.run,100001,source));
  const forged=JSON.parse(raw);
  forged.platform.fault.qnx.csv_sha256=forged.platform.fault.host.csv_sha256;
  const bad=JSON.stringify(forged);
  await assert.rejects(deliveryProof(bad,s=>s===bad?deliveryHash:digest(s)),/platform results/);
  proof.platform.fixed.sources["test_receiver.c"]="0".repeat(64);
  await assert.rejects(verifyReceiverSource(proof,digest),/platform test/);
});

test("host and target parity is independent of correctness and survives offline export",()=>{
  const before=displayInput(packetCSV(bug.run));
  const same=compareDisplays(before,before);
  assert.deepEqual(platformDifferences(same),{count:0,first:null});
  assert.equal(same.report.remaining,1);
  const bothWrong=displayInput(before.raw.replace("172000,71","172000,-"));
  const different=compareDisplays(before,bothWrong);
  different.layout="platform";
  assert.deepEqual(platformDifferences(different),{count:1,first:2});
  assert.equal(different.report.remaining,1);
  assert.equal(displayChanges(different),"csv_line,sequence,host,qnx,expected,mismatch,same_display\n4,71,71,-,72,both,0\n");
  assert.match(displayChanges({...same,layout:"target"}),/both,1\n$/);
  const pair=compareDisplays(displayInput(packetCSV(safe.run)),displayInput(packetCSV(regressed.run)));
  for(const layout of ["platform","target","target-fixed"]){
    const encoded=displayPairText({...pair,layout});
    assert.equal(savedDisplayPair(encoded).layout,layout);
    assert.match(displayChanges(savedDisplayPair(encoded)),/5,73,73,72,73,qnx_only,0\n$/);
    assert.throws(()=>savedDisplayPair(encoded.replace(" "+layout+"\n"," filename\n")));
  }
  assert.throws(()=>displayPairText({...pair,layout:"external"}));
});
