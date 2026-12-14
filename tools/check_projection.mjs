// A deterministic visual regression test for two QNX receiver histories.
// C has already integrated the rays. No display server, GPU, or npm packages.
import {readFile,mkdir} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import {join} from "node:path";
import {deflateSync} from "node:zlib";
import {argsOf,bounded,digest,saveNew} from "./watchdog_io.mjs";
import {pinReplay} from "../web/continuity-tools.js";
import {decodeRecordings} from "../web/organ-data.js";
import {recordings,verifyContinuity,maxCapture,frameAt,displayImpact} from "../web/continuity-data.js";
import {projectionFile,projectionSize as N,projectionHash,projectionEngine,projectionPhase,
  unpackProjection,windows,filmDifference,differenceRGB,filmProfile,rejoined,pixelGate} from "../web/projection.js";

import {refreshRates,refreshModel,sampleRefresh,refreshReport,refreshCSV,phaseCSV,refreshRGB} from "../web/projection-refresh.js";
import {scanProjection,parseMilliseconds,milliseconds,durationRGB,scanCSV,scanReport} from "../web/projection-scan.js";

const file=name=>fileURLToPath(new URL("../"+name,import.meta.url));
const usage=`Usage: node tools/check_projection.mjs [--recording A|B|K|T|K2|T2] [--case early|late]
  [--at peak|rejoin | --ns relative_nanoseconds | --scan [--max-duration-ms 0..16000]] [--window standard|lung|soft] [--no-bones]
  [--refresh-hz 30|50|59.94|60|75|90|120|144|240 [--refresh-scope after|run]
    [--max-refresh-hits 0..3840] [--offset-units N] [--tick N]]
  [--row 0..511] [--max-pixel-delta 0..255] [--out new-directory]
  [--html report.html [--template build/ECG-Organ-Replay.html]]

Compare two synthetic displays at one time or across a verified QNX recording.
Default: A, early exit, largest right lung volume gap, standard, bones on.
--at rejoin selects the first matching sequence after both backups deliver.
--scan analyzes the hold after every receipt, from the first sample to the recording end.
  Count an interval once when any absolute brightness difference exceeds --max-pixel-delta
  (default 0 in scan mode). --max-duration-ms sets the allowed total duration to 1 ns precision.
  Omitting the duration budget measures only. --row, --at and --ns require single-frame mode.
--refresh-hz with --scan tests every offset of an ideal shared refresh clock instead
  of the duration budget. The default scope starts at the first common backup frame.
  --max-refresh-hits gates the worst offset. --offset-units and --tick only pin the
  preview. One ns equals rate_numerator units. Tick zero starts at the offset from
  the QNX run epoch. The 59.94 setting uses 60000/1001 Hz.
--out writes JSON, JUnit and SHA256SUMS. Single-frame mode adds two grayscale PNGs,
  an overlay and a row CSV. Scan mode adds a duration map and an interval CSV.
  Refresh mode adds a threshold overlay for the selected tick, plus phase and tick CSVs.
--html pins the same test and settings into the offline lab. Build the template first.
Exit 0 if verified and in budget, 1 if over budget, 2 on input or output error.
Single-frame mode has no brightness budget by default. Output directories must not exist.`;

function uint(text,max){
  if(!/^(0|[1-9]\d{0,9})$/.test(text)||Number(text)>max)throw Error(usage);
  return Number(text);
}

// PNG chunks use big-endian length and CRC-32/ISO-HDLC (type + payload).
function bytes(n){
  const a=Buffer.alloc(4);a.writeUInt32BE(n);return a;
}
function chunk(name,body){
  const data=Buffer.concat([Buffer.from(name,"ascii"),body]);
  let crc=0xffffffff;
  for(const b of data){
    crc^=b;
    for(let k=0;k<8;k++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return Buffer.concat([bytes(body.length),data,bytes(~crc>>>0)]);
}
function png(pixels,rgba=false){
  const stride=N*(rgba?4:1);
  const header=Buffer.concat([bytes(N),bytes(N),Buffer.from([8,rgba?6:0,0,0,0])]);
  const credit=Buffer.from("Source\0Synthetic projection. Adapted from BodyParts3D (c) The Database Center for Life Science"+
    " and HuBMAP HRA lung by K. Browne and H. Schlehlein. CC BY 4.0 https://creativecommons.org/licenses/by/4.0/"+
    " https://github.com/jeerun/ECG-Replay-Lab/blob/main/docs/PROJECTION.md","ascii");
  const rows=Buffer.alloc((stride+1)*N);
  for(let y=0;y<N;y++)rows.set(pixels.subarray(y*stride,(y+1)*stride),1+y*(stride+1));
  return Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),chunk("IHDR",header),
    chunk("IDAT",deflateSync(rows)),chunk("tEXt",credit),chunk("IEND",Buffer.alloc(0))]);
}

async function writeResults(o,study,params,makeFiles){
  const outputs=[];
  if(o["--html"]){
    const base=await bounded(o["--template"]??file("build/ECG-Organ-Replay.html"),32*1024*1024);
    if(!base.includes('<meta name="projection-record" content="'+projectionHash+'">')||
       (o["--scan"]&&!base.includes('<meta name="projection-scan" content="1">'))||
       (o["--refresh-hz"]&&!base.includes('<meta name="projection-refresh" content="1">')))
      throw Error("Use an offline lab built with the same projections. Run python tools/build_organ_offline.py.");
    const query=new URLSearchParams({view:"continuity",recording:study.recording,case:o["--case"]??"early",
      ns:params.ns,compare:1,camera:"film",...params}).toString();
    outputs.push([o["--html"],pinReplay(base,{study,query})]);
  }
  if(o["--out"]){
    const files=makeFiles();
    files.push(["SHA256SUMS",files.map(([name,body])=>digest(body)+"  "+name+"\n").join("")]);
    await mkdir(o["--out"]);
    outputs.push(...files.map(([name,body])=>[join(o["--out"],name),body]));
  }
  await saveNew(outputs);
}

async function checkRefresh({o,scan,study,run,style,manifest,pixels,refresh}){
  const model=refreshModel(scan,refresh);
  const choice=sampleRefresh(scan,model,refresh),{allowed}=refresh;
  const {pass,json,xml}=refreshReport(scan,model,choice,{study,run,style,allowed,planesHash:manifest.planes_sha256});
  const sample=choice.samples.find(s=>s.tick===choice.selected_tick);
  const ns=sample?.ns??model.start_ns;
  const params={ns,test:"scan",bones:+style.bones,window:style.window,scan_limit:scan.summary.limit,
    refresh_hz:model.hz,scope:model.scope,max_hits:allowed??"off",offset:choice.offset};
  if(sample)params.tick=sample.tick;
  await writeResults(o,study,params,()=>{
    const files=[["phases.csv",phaseCSV(model)],["ticks.csv",refreshCSV(scan,choice)],["result.json",json],["result.junit.xml",xml]];
    if(sample){
      const at=k=>pixels(frameAt(run,k,ns));
      files.push(["sample.png",png(refreshRGB(at("E"),at("P"),scan.summary.limit),true)]);
    }
    return files;
  });
  const exposure=(100*model.exposed_units/model.period_units).toFixed(6);
  console.log(`QNX projection | ${study.recording} ${run.name} | ${model.scope} | ${model.hz} Hz host model | |delta| > ${scan.summary.limit}`);
  console.log(`${exposure}% of clock offsets expose a difference | ${choice.hits}/${choice.samples.length} ticks at offset ${choice.offset}`);
  if(sample){
    const row=scan.rows[sample.row];
    console.log(`Tick ${sample.tick} | ${sample.ns} + ${sample.remainder}/${model.rate_numerator} ns | pulse #${row.pulse} vs poll #${row.poll} | ${row.over} pixels over`);
  }
  console.log(`${pass===null?"MEASURED":pass?"PASS":"FAIL"} | worst ${model.max_hits} ${model.max_hits===1?"tick":"ticks"} | allowed ${allowed??"off"}`);
  return pass===false?1:0;
}

async function checkRun({o,study,run,data,style,render,manifest,budget,limit,refresh}){
  // Reuse the last few frames. A stalled poll can span many pulse samples.
  const cache=new Map();
  function pixels(f){
    const value=cache.get(f.seq)??render(projectionPhase(data,f),style);
    cache.delete(f.seq);cache.set(f.seq,value);
    if(cache.size>8)cache.delete(cache.keys().next().value);
    return value;
  }
  const scan=await scanProjection(run,pixels,{limit}),s=scan.summary;
  if(refresh)return checkRefresh({o,scan,study,run,style,manifest,pixels,refresh});
  const {pass,json,xml}=scanReport(scan,{study,run,style,budget,planesHash:manifest.planes_sha256});
  const ns=scan.rows[Math.max(0,scan.widest)].start_ns;
  const allowed=budget===null?"off":milliseconds(budget);
  await writeResults(o,study,{ns,test:"scan",bones:+style.bones,window:style.window,scan_limit:limit,
    duration_ms:allowed},()=>[
    ["duration.png",png(durationRGB(scan,pixels(frameAt(run,"P",ns))),true)],
    ["intervals.csv",scanCSV(scan)],["result.json",json],["result.junit.xml",xml]
  ]);
  const after=s.after_match_ns===null?"no shared backup sequence":milliseconds(s.after_match_ns)+" ms after first match";
  const result=pass===null?"MEASURED":pass?"PASS":"FAIL";
  console.log(`QNX projection | ${study.recording} ${run.name} | ${s.intervals} receipt intervals | ${s.touched_pixels} pixels over limit`);
  console.log(`|delta| > ${limit} in ${s.over_intervals} intervals | ${after}`);
  console.log(`${result} | total ${milliseconds(s.over_ns)} ms | longest continuous ${milliseconds(s.longest_ns)} ms | budget ${budget===null?"off":allowed+" ms"}`);
  return pass===false?1:0;
}

async function main(){
  const o=argsOf(process.argv.slice(2),["--recording","--case","--at","--ns","--window","--row",
    "--refresh-hz","--refresh-scope","--max-refresh-hits","--offset-units","--tick",
    "--max-pixel-delta","--max-duration-ms","--out","--html","--template"],["--help","--no-bones","--scan"]);
  if(o["--help"]){console.log(usage);return 0;}
  const profile=o["--recording"]??"A",which=o["--case"]??"early",at=o["--at"]??"peak";
  const style={window:o["--window"]??"standard",bones:!o["--no-bones"]};
  if(o["--template"]&&!o["--html"])throw Error(usage);
  if(!Object.hasOwn(recordings,profile)||!Object.hasOwn(windows,style.window)||
    !["early","late"].includes(which)||!["peak","rejoin"].includes(at)||o["--at"]&&o["--ns"])throw Error(usage);
  const max=o["--max-pixel-delta"]===undefined?null:uint(o["--max-pixel-delta"],255);
  const scan=Boolean(o["--scan"]);
  const requestedRow=o["--row"]===undefined?null:uint(o["--row"],511);
  const budget=o["--max-duration-ms"]===undefined?null:parseMilliseconds(o["--max-duration-ms"]);
  if((scan&&(o["--ns"]||o["--at"]||o["--row"]))||
    (o["--max-duration-ms"]!==undefined&&(!scan||budget===null)))throw Error(usage);
  const hz=o["--refresh-hz"],scope=o["--refresh-scope"]??"after";
  if(hz===undefined&&["--offset-units","--tick","--refresh-scope","--max-refresh-hits"].some(k=>o[k]!==undefined))
    throw Error(usage);
  let refresh;
  if(hz!==undefined){
    if(!scan||budget!==null||!refreshRates.includes(hz)||!["after","run"].includes(scope))throw Error(usage);
    const units=o["--offset-units"],arg=o["--max-refresh-hits"],t=o["--tick"];
    if(units!==undefined&&(!/^(0|[1-9]\d{0,12})$/.test(units)||+units>=(hz==="59.94"?1001:1)*1e9))throw Error(usage);
    refresh={hz,scope,allowed:arg===undefined?null:uint(arg,3840),
      offset:units===undefined?undefined:+units,tick:t===undefined?undefined:uint(t,3840)};
  }
  const data=await decodeRecordings(name=>bounded(file("evidence/"+name),8*1024*1024),digest);
  const raw=await bounded(file("evidence/"+recordings[profile][0]),maxCapture);
  const study=await verifyContinuity(raw,data,{profile,digest});
  const run=study.runs.find(r=>r.name===which);
  const ns=scan?null:o["--ns"]?uint(o["--ns"],run.end):
    (at==="peak"?displayImpact(run).peak[3]:rejoined(run))?.ns;
  if(!scan&&(!Number.isSafeInteger(ns)||ns<run.workers.M.frames[0].received))throw Error("No such display pair.");
  const {manifest,planes}=await unpackProjection(await bounded(file("evidence/"+projectionFile),8192),
    await readFile(file("web/projection.bin")));
  const src=(await bounded(file("native/projection.c"),32000)).replaceAll("\r\n","\n");
  if(digest(src)!==manifest.source_sha256)throw Error("Projection source differs from the QNX capture.");
  const render=projectionEngine(planes);
  if(scan)return checkRun({o,study,run,data,style,render,manifest,budget,limit:max??0,refresh});
  const e=frameAt(run,"E",ns),p=frameAt(run,"P",ns);
  const a=render(projectionPhase(data,e),style),b=render(projectionPhase(data,p),style);
  const {mean,peak,changed,index}=filmDifference(a,b);
  let probe=index;
  if(!changed){
    const gap=displayImpact(run).peak[3];
    const ref=gap&&filmDifference(render(projectionPhase(data,gap.a),style),render(projectionPhase(data,gap.b),style));
    probe=ref?.changed?ref.index:N*N/2+N/2;
  }
  const row=requestedRow??Math.floor(probe/N);
  const {pass,xml}=pixelGate({recording:profile,which,seqE:e.seq,seqP:p.seq,peak,changed,max});
  const frame=(f,pixels)=>({sequence:f.seq,pid:run.workers[f.id].pid,receipt_ns:f.received,
    stdout_line:f.line,lung_ml:f.samples.slice(2).map(n=>n/100),pixels_sha256:digest(pixels)});
  const report={schema:"ecg-projection-check/v1",synthetic:true,recording:profile,case:which,
    recording_sha256:recordings[profile][1],relative_ns:ns,projection_sha256:projectionHash,
    planes_sha256:manifest.planes_sha256,width:N,height:N,...style,
    pulse:frame(e,a),poll:frame(p,b),changed_pixels:changed,mean_absolute:mean,
    max_absolute:peak,peak_xy:changed?[index%N,Math.floor(index/N)]:null,profile_y:row,max_allowed:max,pass};
  await writeResults(o,study,{ns,subtract:1,bones:+style.bones,window:style.window,
    pixel:row*N+(probe%N),pixel_limit:max??"off",test:"projection"},()=>[
    ["pulse.png",png(a)],["poll.png",png(b)],
    ["pulse-minus-poll.png",png(differenceRGB(a,b,new Uint8Array(N*N*4)),true)],
    ["profile.csv",filmProfile(a,b,row,e.seq,p.seq)],["result.json",JSON.stringify(report,null,2)+"\n"],
    ["result.junit.xml",xml]
  ]);
  console.log("QNX projection | two runs + host | 70 planes | "+manifest.planes_sha256);
  console.log(`${profile} ${which} | ${ns} ns | pulse #${e.seq} vs poll #${p.seq} | ${changed}/${N*N} pixels differ`);
  const where=changed?` at ${index%N},${Math.floor(index/N)}`:"";
  console.log(`${pass?"PASS":"FAIL"} | mean absolute ${mean.toFixed(5)} | max ${peak}/255${where} | budget ${max??"off"}`);
  return pass?0:1;
}

try{process.exitCode=await main();}
catch(error){console.error("Projection check: "+error.message);process.exitCode=2;}
