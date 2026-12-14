// Integrate the display state between supervisor receipts. The result describes
// hypothetical zero-order-hold displays, independent of browser refresh rate.
import {frameAt} from "./continuity-data.js";
import {projectionSize as N,rejoined,windows,projectionHash} from "./projection.js";

const size=N*N;
const maxDuration=16000000000;
const validTime=ns=>Number.isSafeInteger(ns)&&ns>=0&&ns<=maxDuration;
const byte=x=>Number.isInteger(x)&&x>=0&&x<=255;
export function parseMilliseconds(text){
  if(typeof text!=="string"||!/^(?:0|[1-9]\d{0,4})(?:\.\d{1,6})?$/.test(text))return null;
  const [whole,fraction=""]=text.split(".");
  const ns=Number(whole)*1000000+Number(fraction.padEnd(6,"0"));
  return validTime(ns)?ns:null;
}
export function milliseconds(ns){
  if(!validTime(ns))throw Error("Invalid scan time.");
  const fraction=String(ns%1000000).padStart(6,"0").replace(/0+$/,"");
  return String(Math.floor(ns/1000000))+(fraction?"."+fraction:"");
}

// The shared primary appears in both histories. Deduplicate timestamps, not
// sequence numbers. Two different receipt times for the same frame matter.
export function displayIntervals(run){
  const {E,P}=run.workers;
  const begin=Math.max(E.frames[0].received,P.frames[0].received);
  const boundaries=new Set([begin,run.end]);
  for(const stream of [E,P])for(const f of stream.frames){
    if(f.received>begin&&f.received<run.end)boundaries.add(f.received);
  }
  const times=[...boundaries].sort((a,b)=>a-b);
  if(!validTime(begin)||!validTime(run.end)||begin>=run.end||times.length>841)
    throw Error("Expected a finite QNX recording.");
  return times.slice(0,-1).map((ns,i)=>({
    ns,until:times[i+1],a:frameAt(run,"E",ns),b:frameAt(run,"P",ns)
  }));
}

// One pass and bounded working storage. The peak at each pixel points to
// an actual interval so a user can reopen a pair without storing a movie.
export async function scanProjection(run,pixels,{limit=0,progress}={}){
  if(!byte(limit))throw Error("Expected an 8-bit brightness limit.");
  const intervals=displayIntervals(run),join=rejoined(run);
  const start=intervals[0].ns,end=run.end;
  // A recording may span more than 2^32 ns. Float64 represents every
  // nanosecond in the capture window exactly. Zero means no excursion.
  const time=new Float64Array(size),high=new Uint8Array(size),when=new Uint16Array(size);
  const rows=[];
  let total=0,after=0,affected=0,peak=0,first=-1,widest=-1,post=-1,longest=0,streak=0;
  if(progress)await progress(0,intervals.length);
  for(const {ns,until,a,b} of intervals){
    const dt=until-ns;
    const row={start_ns:ns,end_ns:until,pulse:a.seq,poll:b.seq,
      pulse_line:a.line,poll_line:b.line,over:0,peak:0,index:null};
    const n=rows.length;
    // The verifier pinned every value in both streams to the same source
    // table. At equal sequence numbers every display pixel must match.
    if(a.seq!==b.seq){
      const x=pixels(a),y=pixels(b);
      if(!(x instanceof Uint8Array)||!(y instanceof Uint8Array)||x.length!==size||y.length!==size)
        throw Error("Expected two 512 × 512 films.");
      for(let i=0;i<size;i++){
        const delta=Math.abs(x[i]-y[i]);
        if(delta>row.peak){row.peak=delta;row.index=i;}
        if(delta>high[i]){high[i]=delta;when[i]=n;}
        if(delta>limit){time[i]+=dt;row.over++;}
      }
      peak=Math.max(peak,row.peak);
    }
    if(row.over){
      if(first<0)first=n;
      if(widest<0||row.over>rows[widest].over)widest=n;
      total+=dt;
      affected++;
      streak+=dt;
      longest=Math.max(longest,streak);
      if(join&&until>join.ns){
        after+=until-Math.max(ns,join.ns);
        if(post<0||dt>rows[post].end_ns-rows[post].start_ns)post=n;
      }
    }else streak=0;
    rows.push(row);
    if(progress)await progress(rows.length,intervals.length);
  }
  let index=-1,touched=0;
  for(let i=0;i<size;i++){
    if(!time[i])continue;
    touched++;
    if(index<0||time[i]>time[index])index=i;
  }
  const summary={start_ns:start,end_ns:end,intervals:rows.length,over_intervals:affected,
    limit,over_ns:total,longest_ns:longest,first_match_ns:join?.ns??null,
    first_match_sequence:join?.seq??null,after_match_ns:join?after:null,peak_absolute:peak,
    touched_pixels:touched,max_pixel_ns:index<0?0:time[index],
    max_pixel_xy:index<0?null:[index%N,Math.floor(index/N)]};
  return {summary,rows,time,high,when,index,first,widest,post};
}

export function scanCSV(scan){
  const headings="start_ns,end_ns,duration_ns,pulse_sequence,poll_sequence,pulse_line,poll_line,limit_u8,over_pixels,peak_absolute,peak_x,peak_y";
  return [headings,...scan.rows.map(r=>[
    r.start_ns,r.end_ns,r.end_ns-r.start_ns,r.pulse,r.poll,r.pulse_line,r.poll_line,
    scan.summary.limit,r.over,r.peak,r.index===null?"":r.index%N,r.index===null?"":Math.floor(r.index/N)
  ].join(","))].join("\n")+"\n";
}

export function scanGate(scan,{recording,which,budget}){
  if(!["A","B","K","T","K2","T2","local"].includes(recording)||
     !["early","late"].includes(which)||budget!==null&&!validTime(budget))throw Error("Invalid scan settings.");
  const {limit,over_ns:time}=scan.summary;
  if(!byte(limit)||!validTime(time))throw Error("Invalid scan result.");
  const pass=budget===null?null:time<=budget;
  const outcome=pass===null?'<skipped message="Duration limit off"/>':pass?"":
    `<failure message="Displays exceeded the brightness limit for ${time} ns">Allowed ${budget} ns at |delta| &gt; ${limit}</failure>`;
  const xml=`<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="QNX display duration" tests="1" failures="${+(pass===false)}" skipped="${+(pass===null)}">
  <testcase classname="projection.${recording}.${which}" name="duration-above-${limit}">${outcome}</testcase>
</testsuite>
`;
  return {pass,xml};
}

export function scanReport(scan,{study,run,style,budget,planesHash}){
  if(!Object.hasOwn(windows,style.window)||typeof style.bones!=="boolean")throw Error("Unknown display settings.");
  const {pass,xml}=scanGate(scan,{recording:study.recording,which:run.name,budget});
  const record={schema:"ecg-projection-scan/v1",synthetic:true,recording:study.recording,case:run.name,
    recording_sha256:study.identity,projection_sha256:projectionHash,planes_sha256:planesHash,
    width:N,height:N,window:style.window,bones:style.bones,summary:scan.summary,
    allowed_ns:budget,pass,intervals:scan.rows};
  return {pass,xml,json:JSON.stringify(record,null,2)+"\n"};
}

// Linear scale for duration, with a cool-to-warm ramp above the dim
// anatomical reference. The colors represent time, not the sign of delta.
export function durationRGB(scan,base,out=new Uint8Array(size*4)){
  if(base.length!==size||out.length!==4*size)throw Error("Invalid duration map.");
  const max=scan.summary.max_pixel_ns;
  const stops=[[21,69,95],[27,147,169],[89,211,185],[251,202,100],[255,111,66]];
  for(let i=0,j=0;i<size;i++,j+=4){
    if(!scan.time[i]){
      out[j]=out[j+1]=out[j+2]=Math.round(base[i]*.33);
    }else{
      const t=4*scan.time[i]/max,k=Math.min(3,Math.floor(t)),f=t-k;
      for(let c=0;c<3;c++)out[j+c]=Math.round(stops[k][c]*(1-f)+stops[k+1][c]*f);
    }
    out[j+3]=255;
  }
  return out;
}
