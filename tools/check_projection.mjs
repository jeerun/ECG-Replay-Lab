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

const file=name=>fileURLToPath(new URL("../"+name,import.meta.url));
const usage=`Usage: node tools/check_projection.mjs [--recording A|B|K|T|K2|T2] [--case early|late]
  [--at peak|rejoin | --ns relative_nanoseconds] [--window standard|lung|soft] [--no-bones]
  [--row 0..511] [--max-pixel-delta 0..255] [--out new-directory]
  [--html report.html [--template build/ECG-Organ-Replay.html]]

Compare two synthetic displays at one time in a verified QNX recording.
Default: A, early exit, largest right lung volume gap, standard, bones on.
--at rejoin selects the first matching sequence after both backups deliver.
--out writes two grayscale PNGs, a signed overlay, a row CSV, JSON, JUnit and SHA256SUMS.
--html pins the same frame and threshold into the offline lab. Build the template first.
Exit 0 if verified and in budget, 1 if over budget, 2 on input or output error.
The default has no brightness budget. Output directories must not exist.`;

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

async function main(){
  const o=argsOf(process.argv.slice(2),["--recording","--case","--at","--ns","--window","--row",
    "--max-pixel-delta","--out","--html","--template"],["--help","--no-bones"]);
  if(o["--help"]){console.log(usage);return 0;}
  const profile=o["--recording"]??"A",which=o["--case"]??"early",at=o["--at"]??"peak";
  const style={window:o["--window"]??"standard",bones:!o["--no-bones"]};
  if(o["--template"]&&!o["--html"])throw Error(usage);
  if(!Object.hasOwn(recordings,profile)||!Object.hasOwn(windows,style.window)||
    !["early","late"].includes(which)||!["peak","rejoin"].includes(at)||o["--at"]&&o["--ns"])throw Error(usage);
  const max=o["--max-pixel-delta"]===undefined?null:uint(o["--max-pixel-delta"],255);
  const data=await decodeRecordings(name=>bounded(file("evidence/"+name),8*1024*1024),digest);
  const raw=await bounded(file("evidence/"+recordings[profile][0]),maxCapture);
  const study=await verifyContinuity(raw,data,{profile,digest});
  const run=study.runs.find(r=>r.name===which);
  const ns=o["--ns"]?uint(o["--ns"],run.end):
    (at==="peak"?displayImpact(run).peak[3]:rejoined(run))?.ns;
  if(!Number.isSafeInteger(ns)||ns<run.workers.M.frames[0].received)throw Error("No such display pair.");
  const e=frameAt(run,"E",ns),p=frameAt(run,"P",ns);
  const {manifest,planes}=await unpackProjection(await bounded(file("evidence/"+projectionFile),8192),
    await readFile(file("web/projection.bin")));
  const src=(await bounded(file("native/projection.c"),32000)).replaceAll("\r\n","\n");
  if(digest(src)!==manifest.source_sha256)throw Error("Projection source differs from the QNX capture.");
  const render=projectionEngine(planes);
  const a=render(projectionPhase(data,e),style),b=render(projectionPhase(data,p),style);
  const {mean,peak,changed,index}=filmDifference(a,b);
  let probe=index;
  if(!changed){
    const gap=displayImpact(run).peak[3];
    const ref=gap&&filmDifference(render(projectionPhase(data,gap.a),style),render(projectionPhase(data,gap.b),style));
    probe=ref?.changed?ref.index:N*N/2+N/2;
  }
  const row=o["--row"]!==undefined?uint(o["--row"],511):Math.floor(probe/N);
  const {pass,xml}=pixelGate({recording:profile,which,seqE:e.seq,seqP:p.seq,peak,changed,max});
  const frame=(f,pixels)=>({sequence:f.seq,pid:run.workers[f.id].pid,receipt_ns:f.received,
    stdout_line:f.line,lung_ml:f.samples.slice(2).map(n=>n/100),pixels_sha256:digest(pixels)});
  const report={schema:"ecg-projection-check/v1",synthetic:true,recording:profile,case:which,
    recording_sha256:recordings[profile][1],relative_ns:ns,projection_sha256:projectionHash,
    planes_sha256:manifest.planes_sha256,width:N,height:N,...style,
    pulse:frame(e,a),poll:frame(p,b),changed_pixels:changed,mean_absolute:mean,
    max_absolute:peak,peak_xy:changed?[index%N,Math.floor(index/N)]:null,profile_y:row,max_allowed:max,pass};
  const outputs=[];
  if(o["--html"]){
    const base=await bounded(o["--template"]??file("build/ECG-Organ-Replay.html"),32*1024*1024);
    if(!base.includes('<meta name="projection-record" content="'+projectionHash+'">'))
      throw Error("Use an offline lab built with the same projections. Run python tools/build_organ_offline.py.");
    const query=new URLSearchParams({view:"continuity",recording:profile,case:which,ns,compare:1,
      camera:"film",subtract:1,bones:+style.bones,window:style.window,pixel:row*N+(probe%N),
      pixel_limit:max??"off",test:"projection"}).toString();
    outputs.push([o["--html"],pinReplay(base,{study,query})]);
  }
  if(o["--out"]){
    const overlay=differenceRGB(a,b,new Uint8Array(N*N*4));
    const files=[["pulse.png",png(a)],["poll.png",png(b)],["pulse-minus-poll.png",png(overlay,true)],
      ["profile.csv",filmProfile(a,b,row,e.seq,p.seq)],["result.json",JSON.stringify(report,null,2)+"\n"],
      ["result.junit.xml",xml]];
    files.push(["SHA256SUMS",files.map(([name,body])=>digest(body)+"  "+name+"\n").join("")]);
    await mkdir(o["--out"]);
    outputs.push(...files.map(([name,body])=>[join(o["--out"],name),body]));
  }
  await saveNew(outputs);
  console.log("QNX projection | two runs + host | 70 planes | "+manifest.planes_sha256);
  console.log(`${profile} ${which} | ${ns} ns | pulse #${e.seq} vs poll #${p.seq} | ${changed}/${N*N} pixels differ`);
  const where=changed?` at ${index%N},${Math.floor(index/N)}`:"";
  console.log(`${pass?"PASS":"FAIL"} | mean absolute ${mean.toFixed(5)} | max ${peak}/255${where} | budget ${max??"off"}`);
  return pass?0:1;
}

try{process.exitCode=await main();}
catch(error){console.error("Projection check: "+error.message);process.exitCode=2;}
