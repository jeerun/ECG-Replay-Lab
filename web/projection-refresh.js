// Replay ideal synchronized refreshes against a verified scan. A timestamp
// t in ns maps to t * numerator clock units, with one refresh every
// 1e9 * denominator units. All event boundaries are exact safe integers.
// "59.94" is the display label for 60000/1001 Hz.
import {projectionHash,projectionSize as N,windows} from "./projection.js";

export const refreshRates=Object.freeze(["30","50","59.94","60","75","90","120","144","240"]);
const valid=(v,max)=>Number.isSafeInteger(v)&&v>=0&&v<=max;
const billion=1_000_000_000;

export function refreshModel(scan,{hz="60",scope="after"}={}){
  const {summary:s,rows}=scan;
  const start=scope==="after"?s.first_match_ns:s.start_ns,end=s.end_ns;
  if(!refreshRates.includes(hz)||!["after","run"].includes(scope)||!valid(start,end-1)||
     !valid(end,16*billion)||start<s.start_ns||!rows.length||rows.length>840)
    throw Error("Expected a supported refresh rate and a non-empty scan window.");
  const num=hz==="59.94"?60000:Number(hz),den=hz==="59.94"?1001:1;
  const period=billion*den;
  // Each interval [a,b) contributes floor((b-a)/period) ticks for every
  // offset. Its remainder adds exactly one tick on a half-open arc. Fold
  // wrapping arcs over zero and sweep the signed endpoints once.
  const changes=new Map([[0,0],[period,0]]);
  const mark=(at,by)=>changes.set(at,(changes.get(at)??0)+by);
  let base=0,excess=0,anchor=null,best=0;
  for(const row of rows){
    const left=Math.max(start,row.start_ns),right=Math.min(end,row.end_ns);
    if(!row.over||left>=right)continue;
    const size=(right-left)*num,a=(left*num)%period,b=(right*num)%period;
    if(anchor===null||(scope==="after"&&size>best)){anchor=left;best=size;}
    excess+=size;
    base+=Math.floor(size/period);
    if(a===b)continue;
    if(a>b)base++;
    mark(a,1);mark(b,-1);
  }
  const cuts=Array.from(changes.keys()).sort((a,b)=>a-b);
  const segments=[];
  let exposed=0,integral=0,min=Infinity,max=0;
  for(let i=0;i+1<cuts.length;i++){
    const first=cuts[i],until=cuts[i+1],width=until-first;
    base+=changes.get(first);
    const last=segments.at(-1);
    if(last?.hits===base)last.end=until;
    else segments.push({start:first,end:until,hits:base});
    if(base>0)exposed+=width;
    min=Math.min(min,base);max=Math.max(max,base);
    integral+=base*width;
  }
  // The phase integral must equal all time above the limit in the window.
  const expected=scope==="after"?s.after_match_ns:s.over_ns;
  if(min<0||integral!==excess||integral!==expected*num)throw Error("Refresh integral disagrees with receipt times.");
  return {hz,scope,rate_numerator:num,rate_denominator:den,period_units:period,
    start_ns:start,end_ns:end,anchor_ns:anchor,exposed_units:exposed,min_hits:min,max_hits:max,segments};
}

export function refreshOffset(model,ns){
  if(!valid(ns,model.end_ns))throw Error("Invalid clock reference.");
  return ns*model.rate_numerator%model.period_units;
}

export function refreshExample(model,which){
  if(which!=="min"&&which!=="max")throw Error("Expected min or max.");
  // Pick the center of the widest non-wrapping witness for this count.
  const n=which==="max"?model.max_hits:model.min_hits;
  const s=model.segments.filter(r=>r.hits===n).reduce((a,b)=>a.end-a.start>=b.end-b.start?a:b);
  return Math.floor((s.start+s.end)/2);
}

export function sampleRefresh(scan,model,{offset,tick}={}){
  const {period_units:period,rate_numerator:num,start_ns:start,end_ns:end,anchor_ns:anchor}=model;
  if(offset===undefined)offset=refreshOffset(model,anchor??start);
  if(!valid(offset,period-1))throw Error("Clock offset must be in [0, period_units).");
  const first=Math.ceil((start*num-offset)/period);
  const until=Math.ceil((end*num-offset)/period);
  if(tick!==undefined&&(!valid(tick,until-1)||tick<first))throw Error("Tick is outside the selected window.");
  const samples=[];
  let i=0,hits=0,firstHit,selected;
  for(let k=first;k<until;k++){
    const units=k*period+offset,ns=Math.floor(units/num);
    while(i<scan.rows.length&&ns>=scan.rows[i].end_ns)i++;
    const row=scan.rows[i];
    if(!row||ns<row.start_ns)throw Error("No QNX receipt for this refresh.");
    if(row.over){hits++;firstHit??=k;}
    if(anchor!==null&&ns===anchor)selected=k;
    samples.push({tick:k,ns,remainder:units%num,row:i});
  }
  if(hits!==model.segments.find(s=>offset>=s.start&&offset<s.end)?.hits)
    throw Error("Refresh replay disagrees with the phase sweep.");
  return {offset,hits,selected_tick:tick??selected??firstHit??(samples.length?first:null),samples};
}

export function refreshCSV(scan,choice){
  return ["tick,whole_ns,remainder_units,receipt_row,pulse_sequence,poll_sequence,pulse_line,poll_line,over_pixels,peak_absolute",
    ...choice.samples.map(({tick,ns,remainder,row})=>{
      const r=scan.rows[row];
      return [tick,ns,remainder,row,r.pulse,r.poll,r.pulse_line,r.poll_line,r.over,r.peak].join(",");
    })].join("\n")+"\n";
}
export function phaseCSV(model){
  return ["start_units,end_units,ticks_over_limit",...model.segments.map(s=>[s.start,s.end,s.hits].join(","))].join("\n")+"\n";
}
export function refreshReport(scan,model,choice,{study,run,style,allowed,planesHash}){
  const {recording}=study,which=run.name,limit=scan.summary.limit;
  if(!["A","B","K","T","K2","T2","local"].includes(recording)||!["early","late"].includes(which)||
     !valid(limit,255)||!Object.hasOwn(windows,style.window)||typeof style.bones!=="boolean"||
     allowed!==null&&!valid(allowed,3840))throw Error("Invalid refresh check.");
  const pass=allowed===null?null:model.max_hits<=allowed;
  const detail=pass===null?'<skipped message="Refresh limit off"/>':pass?"":
    `<failure message="Over-limit refresh count at worst offset is ${model.max_hits}">Allowed ${allowed} at |delta| &gt; ${limit}</failure>`;
  const xml=`<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="QNX display refresh" tests="1" failures="${+(pass===false)}" skipped="${+(pass===null)}">
  <testcase classname="projection.${recording}.${which}" name="${model.scope}-${model.hz}Hz-above-${limit}">${detail}</testcase>
</testsuite>
`;
  const result={schema:"ecg-projection-refresh/v1",synthetic:true,clock:"ideal-shared",recording,case:which,
    recording_sha256:study.identity,projection_sha256:projectionHash,planes_sha256:planesHash,
    width:N,height:N,window:style.window,bones:style.bones,limit,allowed_max_hits:allowed,pass,
    model,choice,intervals:scan.rows};
  return {pass,json:JSON.stringify(result,null,2)+"\n",xml};
}

// Orange and blue mark every pixel beyond the threshold, even if a
// small brightness change would be difficult to see in the grayscale film.
export function refreshRGB(a,b,limit,out=new Uint8Array(N*N*4)){
  if(a.length!==N*N||b.length!==N*N||out.length!==N*N*4||!valid(limit,255))throw Error("Expected two films.");
  for(let i=0,j=0;i<a.length;i++,j+=4){
    const d=a[i]-b[i],gray=Math.round((a[i]+b[i])*.4);
    if(Math.abs(d)>limit){
      out[j]=d>0?255:68;out[j+1]=d>0?172:207;out[j+2]=d>0?71:255;
    }else out[j]=out[j+1]=out[j+2]=gray;
    out[j+3]=255;
  }
  return out;
}
