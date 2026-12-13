// The QNX controller enumerated all pairs in C. The host recomputes the
// table from equality patterns instead of running one loop for each key.
import {requireEvidence as check,matchesValue,sameKeys} from "./native-pair.js";
import {sha256} from "./organ-data.js";
import {clockOK,pidOK} from "./organ-guest.js";
import {cacheRow} from "./organ-cache-guest.js";
import {gridReadings,widgets} from "./organ-cache-map.js";

export const keyFiles=[
  ["qnx-keylab.json","23cd128756efa0de262e4d9873cb57a20b4a2c6f992a298be638f3c1a8fe0a6e"],
  ["qnx-keylab-repeat.json","49919846db65f51985d57489595494892fd7f1be17999fcf5140896943ae52d3"]
];
export const keySchema="ecg-qnx-keylab/v1";
export const keyFields=["text","time_ms","pid","waveform","index"];
export const fieldLabels=["Display","Time","Worker PID","Waveform","Row"];
export const defaultKey=6,identityKey=28;
const source={"keylab_target.c":"8dcede367392089cfcbf85f783d372d4c560e7e0b21fab6e21d4c7735f93815e"};
const masks=Array.from({length:32},(_,i)=>i);
const validMask=k=>Number.isInteger(k) && k>=0 && k<32;
const contains=(set,part)=>(set&part)===part;

export function selectedFields(mask){
  check(validMask(mask),"Choose one of the 32 key combinations.");
  return keyFields.filter((_,i)=>mask & (1<<i));
}
export function parseFields(s){
  if(s==="none")return 0;
  const list=typeof s==="string"?s.split(","):[];
  check(list.length>0 && new Set(list).size===list.length && list.every(f=>keyFields.includes(f)),
    "Choose unique fields from "+keyFields.join(", ")+" or use none.");
  return list.reduce((m,f)=>m | (1<<keyFields.indexOf(f)),0);
}

function agreement(a,b){
  return (a.text===b.text?1:0) | (a.time_ms===b.time_ms?2:0) | (a.pid===b.pid?4:0) |
    (a.waveform===b.waveform?8:0) | (a.index===b.index?16:0);
}

function analyze(rows){
  const counts=new Uint32Array(32);
  // The diagonal always matches. Count both directions of each distinct pair.
  for(let i=0;i<rows.length;i++){
    for(let j=0;j<i;j++)counts[agreement(rows[i],rows[j])]+=2;
  }
  check(counts[31]===0,"The capture repeats a complete identity.");
  const misses=masks.map(key=>masks.reduce((n,agree)=>n+(contains(agree,key)?counts[agree]:0),0));
  return {pairs:rows.length**2,repeats:rows.length,counts,misses};
}

function score(tables){
  const pairs=tables.reduce((n,t)=>n+t.pairs,0);
  const misses=masks.map(k=>tables.reduce((n,t)=>n+t.misses[k],0));
  const passing=masks.filter(k=>!misses[k]);
  const minimal=passing.filter(k=>!passing.some(v=>v!==k && contains(k,v)));
  // A maximal agreement mask of two distinct rows is itself a failing key.
  // It can only be rejected by a pair with exactly that agreement mask.
  const patterns=masks.filter(k=>tables.some(t=>t.counts[k]));
  const required=patterns.filter(k=>!patterns.some(v=>v!==k && contains(v,k)));
  return {pairs,misses,passing,minimal,required,tables};
}

function trials(planes,report){
  const pick=(widget,signal,ms,lane=0)=>{
    const found=planes[widget].find(v=>v.signal===signal && v.time_ms===ms && v.lane===lane);
    check(found,"Missing sample in Key lab.");
    return found;
  };
  const item=(id,label,left,right,hit=false)=>({id,label,left,right,hit,mask:agreement(left,right)});
  const same=pick("brain","brain/high",344);
  const cases=[
    item("waveform","New waveform",pick("lungs","lungs/symmetric",540),pick("lungs","lungs/obstructed",540)),
    item("worker","New worker",same,pick("brain","brain/high",344,1)),
    item("row","Next row",pick("heart","heart",400),pick("heart","heart",404)),
    item("repeat","Exact repeat",same,same,true)
  ];
  const need=cases.filter(t=>!t.hit).map(t=>t.mask);
  check(need.length===report.required.length && report.required.every(k=>need.includes(k)),
    "The short tests do not cover every maximal collision.");
  for(const k of masks){
    const accepted=cases.every(t=>contains(t.mask,k)===t.hit);
    check(accepted===!report.misses[k],"The short tests disagree with the full sweep.");
  }
  return cases;
}

export async function readKeyLab(data,raw,reference=null,digest=sha256){
  const error="Could not verify the QNX key experiment.";
  check(typeof raw==="string" && raw.length<1024*1024,error);
  const text=raw.replace(/\r\n/g,"\n");
  const fingerprint=await digest(text);
  if(reference!==null)check(fingerprint===reference,"The bundled key experiment changed.");
  const capture=keyFiles.findIndex(([,value])=>value===fingerprint);
  const study=JSON.parse(text);
  check(sameKeys(study,{schema:0,source_sha256:0,cross_built_elf_sha256:0,guest_elf_sha256:0,stdout:0,stdout_sha256:0}) &&
    study.schema===keySchema && matchesValue(study.source_sha256,source),error);
  const {guest_elf_sha256:elf,stdout,stdout_sha256:hash}=study;
  check(typeof elf==="string" && /^[a-f0-9]{64}$/.test(elf) && study.cross_built_elf_sha256===elf &&
    typeof stdout==="string" && stdout.endsWith("\n") && await digest(stdout)===hash,error);
  const rows=widgets.map(w=>gridReadings(data,w)),inputs=rows.flat(),n=inputs.length;
  const wire=[n,...inputs.map((r,i)=>cacheRow(r,i===0))].join("\n")+"\n";
  const lines=stdout.slice(0,-1).split("\n");
  check(lines.length===4+2*n+6 && lines[0]==="SYSTEM QNX 8.0.0 x86pc" && lines[1]==="ELF "+elf &&
    lines[2]==="ROWS "+await digest(wire),error);
  const [name,pid,p0,c0,p1,c1,len,...rest]=lines[3].split(" ");
  check(name==="KEYLAB1" && [pid,p0,p1].every(pidOK) && new Set([pid,p0,p1]).size===3 &&
    [c0,c1].every(v=>v==="0" || pidOK(v)) && len===String(n) && !rest.length,error);
  const lanes=[p0,p1].map(Number),channels=[c0,c1].map(Number);
  let last=0n,offset=0;
  const original=[],replay=[],planes={},values=[];
  for(const [w,widget] of widgets.entries()){
    const baseline=rows[w].map(r=>({...r.shown,text:r.text,signal:r.signal}));
    const both=planes[widget]=[];
    for(const r of baseline){
      for(const [lane,worker] of lanes.entries()){
        const pos=2*offset+lane,line=lines[4+pos],fields=line.split(" ");
        const prefix=["R",lane,offset,worker,r.waveform,r.index,r.time_ms,Math.round(1e8*r.value)].join(" ");
        check(fields.length===12 && fields.slice(0,8).join(" ")===prefix && fields.slice(8).every(clockOK),
          "Wrong producer or sample at QNX reply "+(pos+1)+".");
        const [sent,received,reply,returned]=fields.slice(8).map(BigInt);
        check(last<=sent && sent<=received && received<=reply && reply<=returned &&
          returned>sent && returned-sent<2n**53n,"Invalid QNX reply timing.");
        last=returned;
        both.push({...r,pid:worker,sourcePid:r.pid,lane,call:pos+1,raw:line,ns:Number(returned-sent),
          sent,received,reply,returned});
      }
      offset++;
    }
    for(const [i,table] of [baseline,both].entries()){
      const result=analyze(table);
      const expected=["K",i,w,result.pairs,result.repeats,...result.misses].join(" ");
      check(lines[4+2*n+3*i+w]===expected,"Different QNX totals for "+widget+".");
      (i?replay:original).push(result);
      values.push(expected);
    }
  }
  const recorded=score(original),expanded=score(replay);
  return {text,elf,hash,capture,pid:Number(pid),lanes,channels,recorded,expanded,values,planes,
    calls:2*n,cases:trials(planes,expanded)};
}

export function compareRuns(first,second){
  check(first.elf===second.elf && first.hash!==second.hash &&
    first.lanes.every(pid=>!second.lanes.includes(pid)) &&
    first.values.every((s,i)=>s===second.values[i]),"Expected a separate capture with matching QNX results.");
  return [first,second];
}

export function testKey(study,mask){
  const fields=selectedFields(mask);
  const cases=study.cases.map(t=>{
    const reuse=contains(t.mask,mask);
    return {...t,reuse,pass:reuse===t.hit,bound:reuse?t.left:t.right};
  });
  const missed=study.expanded.misses[mask],original=study.recorded.misses[mask];
  return {mask,fields,cases,missed,original,passed:!missed&&!original};
}

// Scrubbing keeps the case's producer assignment and signal choices. Tests
// always use the original four points, even when the UI explores a neighbor.
export function examineKey(study,mask,id,row){
  check(validMask(mask),"Invalid key.");
  const sample=study.cases.find(t=>t.id===id);
  check(sample && Number.isInteger(row),"Invalid test point.");
  const lookup=(r,i)=>{
    const plane=study.planes[r.signal.split("/")[0]];
    const found=plane.find(v=>v.index===i && v.lane===r.lane && v.signal===r.signal);
    check(found,"Choose a sample on this waveform.");
    return found;
  };
  const left=lookup(sample.left,id==="row"?row-1:row),right=lookup(sample.right,row);
  const agree=agreement(left,right),reuse=contains(agree,mask);
  return {left,right,reuse,pass:reuse===sample.hit,bound:reuse?left:right};
}

function allCalls(study){
  return widgets.flatMap(w=>study.planes[w]);
}

// A replay ordinal is a synchronous call number. An original ordinal counts
// the same ordered input once, without duplicating it for the two workers.
function planeFor(study,mode){
  check(mode==="original"||mode==="replay","Unknown worker scenario.");
  const calls=allCalls(study);
  return mode==="replay"?calls:calls.filter(r=>!r.lane).map(r=>({...r,pid:r.sourcePid}));
}

export function readCollision(study,token){
  const m=/^(original|replay)\.([1-9]\d{0,3})\.([1-9]\d{0,3})$/.exec(token);
  check(m,"Invalid sample comparison.");
  const mode=m[1],plane=planeFor(study,mode);
  const left=plane[Number(m[2])-1],right=plane[Number(m[3])-1];
  check(left && right && left!==right && left.signal.split("/")[0]===right.signal.split("/")[0],
    "Choose two distinct rows within one widget.");
  return {mode,token,left,right,same:agreement(left,right)};
}

export function firstCollision(study,mode,mask){
  const rows=planeFor(study,mode),fields=selectedFields(mask),seen=new Map();
  let pair=null;
  // Walk backwards so the last update is the first i,j in the full suite.
  for(let i=rows.length-1;i>=0;i--){
    const a=rows[i];
    const key=JSON.stringify([a.signal.split("/")[0],...fields.map(f=>a[f])]);
    if(seen.has(key))pair=mode+"."+(i+1)+"."+seen.get(key);
    seen.set(key,i+1);
  }
  return pair===null?null:readCollision(study,pair);
}

// Nearest-rank percentiles across this capture only. Subtract as integers
// before converting the verified durations to ordinary JavaScript numbers.
export function ipcOverview(study){
  const calls=allCalls(study);
  const sorted=calls.slice().sort((a,b)=>a.ns-b.ns);
  const percentile=p=>sorted[Math.ceil(sorted.length*p)-1].ns;
  const groups=[];
  for(const r of calls){
    if(!groups.length || groups.at(-1).signal!==r.signal)groups.push({signal:r.signal,start:r.call-1});
    groups.at(-1).end=r.call;
  }
  const max=sorted.at(-1).ns;
  return {calls,groups,min:sorted[0].ns,p50:percentile(.5),p99:percentile(.99),
    max,slowest:calls.find(r=>r.ns===max)};
}

export function ipcPhases(r){
  return [Number(r.received-r.sent),Number(r.reply-r.received),Number(r.returned-r.reply)];
}

export function keyTrace(study){
  const calls=allCalls(study);
  const zero=calls[0].sent,events=[];
  const track=(pid,name)=>events.push({ph:"M",name:"process_name",pid,tid:0,args:{name}});
  track(study.pid,"Key lab controller");
  for(const [i,pid] of study.lanes.entries())track(pid,"Replay worker "+(i?"B":"A"));
  for(const c of calls){
    const args={call:c.call,signal:c.signal,row:c.index,producer:c.pid,source_pid:c.sourcePid,
      channel:study.channels[c.lane],round_trip_ns:c.ns,service_ns:Number(c.reply-c.received)};
    const span=(pid,name,a,b)=>events.push({ph:"X",cat:"qnx.keylab",pid,tid:0,name,
      ts:Number(a-zero)/1000,dur:Number(b-a)/1000,args});
    span(study.pid,"MsgSend",c.sent,c.returned);
    span(c.pid,"Replay",c.received,c.reply);
  }
  return JSON.stringify({traceEvents:events})+"\n";
}

export function keyJUnit(study,mask){
  const result=testKey(study,mask),failed=result.cases.filter(t=>!t.pass).length;
  const names=result.fields.join(",")||"none";
  const rows=result.cases.map(t=>{
    const status=t.pass?"":'<failure type="collision" message="The key reused a different sample"/>';
    const call=t.left.call+" and "+t.right.call;
    return '  <testcase classname="qnx.keylab" name="'+t.id+'">'+status+
      '<system-out>QNX replies '+call+' · '+names+' · '+(t.reuse?"reuse":"replace")+'</system-out></testcase>';
  });
  return ['<?xml version="1.0" encoding="UTF-8"?>',
    '<testsuite name="QNX cache key" tests="4" failures="'+failed+'" errors="0">',
    '  <properties><property name="guest_stdout_sha256" value="'+study.hash+'"/>'+
    '<property name="wrong_pairs" value="'+result.missed+'"/></properties>',
    ...rows,"</testsuite>",""].join("\n");
}

function fixture(r){
  const {text,time_ms,pid,waveform,index}=r;
  return JSON.stringify({text,time_ms,pid,waveform,index});
}

function sourceHeader(study,fields,scope){
  return `// ECG Replay Lab · synthetic data for host software tests
// Run with Node.js 22 or later using node --test <filename>.
// Replace cacheKey with your own deterministic function returning a string.
// All pairs in a test target one widget. Scope your cache by widget.
// QNX output SHA-256: ${study.hash}
// ${scope}
import test from "node:test";
import assert from "node:assert/strict";

export function cacheKey(sample) {
  return JSON.stringify([${fields.map(s=>"sample."+s).join(", ")}]);
}

`;
}

// Only trusted field identifiers and strictly verified scalar data become
// source text. The app never evaluates any downloaded or supplied code.
export function keyTestSource(study,mask){
  const result=testKey(study,mask);
  const body=result.cases.map(t=>`test("${t.label} · ${t.hit?"reuse":"replace"}", () => {
  // QNX replies ${t.left.call} and ${t.right.call}
  const first = ${fixture(t.left)};
  const next = ${fixture(t.right)};
  assert.${t.hit?"equal":"notEqual"}(cacheKey(first), cacheKey(next), "${t.hit?"An identical sample should reuse its entry.":"Different samples need distinct keys."}");
});`);
  return sourceHeader(study,result.fields,
    "Four cases cover the 32 field subsets in this dataset. Use the full suite for custom functions.")+
    body.join("\n\n")+"\n";
}

// Group the verified rows by waveform for a compact standalone fixture.
// Preserve the actual time and display at every row, including duplicate labels.
export function keySweepSource(study,mask){
  const groups=[];
  for(const widget of widgets){
    for(const r of study.planes[widget]){
      if(r.lane)continue;
      if(!r.index)groups.push({widget,pid:r.sourcePid,waveform:r.waveform,rows:[]});
      groups.at(-1).rows.push([r.time_ms,r.text]);
    }
  }
  // Never serialize any user-defined key, path or other local input into a URL.
  const url=study.capture<0?"":"https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=keylab"+
    "&run="+(study.capture+1)+"&capture="+study.hash.slice(0,16)+"&pair=";
  return sourceHeader(study,selectedFields(mask),
    "Each test checks every ordered pair for one widget. Failures show the first collision.")+
    `const replayURL = ${JSON.stringify(url)};
const workers = ${JSON.stringify(study.lanes)};
const signals = [
  ${groups.map(g=>JSON.stringify(g)).join(",\n  ")}
];

for (const mode of ["original", "replay"]) {
  let offset = 0;
  for (const widget of ["heart", "lungs", "brain"]) {
    const samples = [];
    for (const signal of signals.filter(s => s.widget === widget)) {
      const producers = mode === "original" ? [signal.pid] : workers;
      for (const [index, [time_ms, text]] of signal.rows.entries()) {
        for (const pid of producers) {
          samples.push(Object.freeze({ text, time_ms, pid, waveform: signal.waveform, index }));
        }
      }
    }
    const start = offset + 1;
    offset += samples.length;
    test(mode + " / " + widget + " / " + samples.length ** 2 + " ordered pairs", () => {
      // Identity is unique within each plane. Only the diagonal should hit.
      assert.equal(new Set(samples.map(s => JSON.stringify([s.pid, s.waveform, s.index]))).size, samples.length);
      const keys = samples.map(s => {
        const key = cacheKey(s);
        assert.equal(typeof key, "string", "cacheKey must return a string");
        assert.equal(cacheKey(Object.freeze({ ...s })), key, "An exact repeat must keep its key");
        return key;
      });
      let wrong = 0, first, pair;
      for (let i = 0; i < samples.length; i++) {
        for (let j = 0; j < samples.length; j++) {
          if (i !== j && keys[i] === keys[j]) {
            wrong++;
            first ??= { first: samples[i], next: samples[j] };
            pair ??= mode + "." + (start + i) + "." + (start + j);
          }
        }
      }
      if (wrong) {
        const link = replayURL ? "\\nCompare these samples\\n" + replayURL + pair + "\\n" : "";
        assert.fail(wrong + " wrong pairs. First collision " + JSON.stringify(first) + link);
      }
    });
  }
}
`;
}
