// An offline handoff from the selected native run and its archived reference.
const columns=["time_ms","lv_ml","lv_mmhg","la_mmhg","ao_mmhg","mitral_ml_s","aortic_ml_s","mitral_open","aortic_open"];
const fieldNames=[
  ["End-diastolic volume","edv_ml","mL",1],["End-systolic volume","esv_ml","mL",1],
  ["Stroke volume","stroke_ml","mL",1],["Cardiac output","cardiac_output_l_min","L/min",2],
  ["Aortic systolic pressure","ao_sys_mmhg","mmHg",1],["Aortic diastolic pressure","ao_dia_mmhg","mmHg",1]
];
const events={mitral_close:"Mitral closes",aortic_open:"Aortic opens",aortic_close:"Aortic closes",mitral_open:"Mitral opens"};
const measured=n=>Number(n).toFixed(3);
function element(tag,value){
  const e=document.createElement(tag);if(value!==undefined)e.textContent=value;return e;
}
function table(head,rows){
  const t=element("table");const thead=t.createTHead().insertRow();
  for(const label of head){const th=element("th",label);th.scope="col";thead.append(th);}
  const body=t.createTBody();
  for(const row of rows){const tr=body.insertRow();for(const text of row)tr.insertCell().textContent=text;}
  return t;
}
// External work on the circulating volume, -∮ P dV, in joules per beat.
export function strokeWorkJoules(samples){
  let work=0;
  for(let i=0;i<samples.length;i++){
    const a=samples[i],b=samples[(i+1)%samples.length];
    work+=(a.lv_mmhg+b.lv_mmhg)*0.5*(a.lv_ml-b.lv_ml);
  }
  return work*0.000133322387415;
}
export function integratedVolume(samples){
  let filling=0,ejection=0,worst=0;
  for(let i=1;i<samples.length;i++){
    const a=samples[i-1],b=samples[i],half=(b.time_ms-a.time_ms)/2000;
    filling+=half*(a.mitral_ml_s+b.mitral_ml_s);ejection+=half*(a.aortic_ml_s+b.aortic_ml_s);
    worst=Math.max(worst,Math.abs(b.lv_ml-(samples[0].lv_ml+filling-ejection)));
  }
  return {filling,ejection,worst};
}
function csv(runs){
  const rows=[["series","resistance_pct","source","waveform_sha256",...columns].join(",")];
  for(const [name,run] of runs)for(const s of run.samples){
    rows.push([name,run.resistance_pct,run.mode,run.receipt.waveform_sha256,...columns.map(k=>typeof s[k]==="boolean"?Number(s[k]):s[k])].join(","));
  }
  return rows.join("\r\n")+"\r\n";
}
function plot(base,run,cursor,loop){
  const canvas=element("canvas"),W=760,H=350;canvas.width=W*2;canvas.height=H*2;
  const ctx=canvas.getContext("2d");ctx.scale(2,2);ctx.fillStyle="#f7faf8";ctx.fillRect(0,0,W,H);
  const left=58,top=39,right=W-18,bottom=H-46;
  const all=[...base.samples,...run.samples];
  const ymin=0,ymax=Math.ceil(Math.max(...all.map(s=>Math.max(s.lv_mmhg,s.ao_mmhg,s.la_mmhg)))/20)*20;
  const xmin=loop?Math.floor(Math.min(...all.map(s=>s.lv_ml))/10)*10:0;
  const xmax=loop?Math.ceil(Math.max(...all.map(s=>s.lv_ml))/10)*10:run.period_ms;
  const x=v=>left+(v-xmin)*(right-left)/(xmax-xmin),y=v=>bottom-(v-ymin)*(bottom-top)/(ymax-ymin);
  ctx.font="14px Arial";ctx.fillStyle="#34555b";ctx.fillText("Pressure (mmHg)",7,19);
  for(let val=0;val<=ymax;val+=20){
    ctx.strokeStyle="#d0ded8";ctx.beginPath();ctx.moveTo(left,y(val));ctx.lineTo(right,y(val));ctx.stroke();
    ctx.textAlign="right";ctx.fillText(String(val),left-6,y(val)+4);
  }
  for(let i=0;i<=4;i++){
    const v=xmin+(xmax-xmin)*i/4;
    ctx.textAlign="center";ctx.fillText(Number.isInteger(v)?v.toString():v.toFixed(1),x(v),bottom+17);
  }
  ctx.fillText(loop?"LV volume (mL)":"Beat time (ms)",(left+right)/2,H-5);
  const draw=(rows,key,color,dash)=>{
    ctx.strokeStyle=color;ctx.lineWidth=2.5;ctx.setLineDash(dash);ctx.beginPath();
    rows.forEach((r,i)=>{const px=x(loop?r.lv_ml:r.time_ms),py=y(r[key]);if(i)ctx.lineTo(px,py);else ctx.moveTo(px,py);});
    ctx.stroke();ctx.setLineDash([]);
  };
  if(loop){
    draw(base.samples,"lv_mmhg","#717578",[6,4]);
    draw(run.samples,"lv_mmhg","#107669",[]);
  }else{
    draw(run.samples,"ao_mmhg","#a85238",[]);draw(run.samples,"lv_mmhg","#107669",[]);draw(run.samples,"la_mmhg","#525999",[4,3]);
    ctx.setLineDash([3,3]);ctx.beginPath();ctx.strokeStyle="#3a4548";ctx.lineWidth=1;
    ctx.moveTo(x(cursor.time_ms),top);ctx.lineTo(x(cursor.time_ms),bottom);ctx.stroke();ctx.setLineDash([]);
  }
  ctx.beginPath();ctx.fillStyle="#153f43";ctx.arc(x(loop?cursor.lv_ml:cursor.time_ms),y(cursor.lv_mmhg),4.5,0,2*Math.PI);ctx.fill();
  return canvas.toDataURL("image/png");
}
function downloadStudy({case:run,baseline,cursor:snap,referenceCursor,eventKind}){
  if(!run?.samples?.length||!baseline?.samples?.length)return;
  if(!snap || !Number.isFinite(snap.time_ms))return;
  const doc=document.implementation.createHTMLDocument("Left-heart load study");
  doc.documentElement.lang="en";const meta=element("meta");meta.setAttribute("charset","UTF-8");doc.head.prepend(meta);
  doc.head.append(element("style",`*{box-sizing:border-box}body{max-width:960px;margin:0 auto;padding:30px 4%;font:15px/1.45 system-ui,sans-serif;color:#21393c;background:#fff}h1{font:40px/1.1 Georgia,serif;margin:12px 0 4px}h2{font-size:18px;margin:16px 0 5px}p{margin:5px 0}.eyebrow,th,small{color:#466463}header{border-bottom:3px solid #378978;padding-bottom:12px}.plot-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}.plot-grid figure{margin:10px 0 0}.plot-grid img{width:100%;display:block}.plot-grid figcaption{font-size:12px;color:#435d5d}table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}td,th{padding:4px 8px;border-bottom:1px solid #cbdbd4;text-align:right}td:first-child,th:first-child{text-align:left;padding-left:0}.digest{font-size:11px;overflow-wrap:anywhere}.csv{color:#196455;display:inline-block;margin-top:8px}footer{border-top:1px solid #b6c9c2;margin-top:12px;padding-top:7px;font-size:12px}@media(max-width:650px){.plot-grid{grid-template-columns:1fr}body{font-size:14px}}@media print{@page{size:A4;margin:12mm}body{padding:0;font-size:10pt;line-height:1.28;max-width:none}h1{font-size:23pt;margin:5px 0}h2{font-size:12pt;margin:7px 0 3px}th,td{padding:2px 6px}header{padding-bottom:6px}p{margin:3px 0}.plot-grid figure{margin-top:4px}footer{margin-top:7px}table,figure{break-inside:avoid}.plot-grid{grid-template-columns:1fr 1fr}.csv{display:none}}`));
  const header=element("header");
  header.append(element("small","ECG REPLAY LAB  /  HEMODYNAMICS"),element("h1","Left-heart load study"),
    element("p",run.resistance_pct+"% systemic resistance vs 100% reference · "+run.period_ms+" ms modeled beat"),
    element("small",(run.mode==="live"?"Freshly executed on QNX":"Recorded QNX run")+" · Cursor "+Number(snap.time_ms.toFixed(2))+" ms"));
  if(eventKind && referenceCursor){
    const change=snap.time_ms-referenceCursor.time_ms;
    header.append(element("p",events[eventKind]+" · baseline "+referenceCursor.time_ms+" ms → applied "+snap.time_ms+" ms ("+(change>0?"+":"")+change+" ms)."));
  }
  doc.body.append(header);
  const figures=element("div");figures.className="plot-grid";
  for(const [title,loop,caption] of [["Pressure waveforms",false,"LV in green, aorta in rust, left atrium dashed in violet."],
                                      ["Pressure–volume loop",true,"Applied load in green, baseline dashed in gray. Dot marks the cursor."]]){
    const fig=element("figure"),img=element("img");img.alt=title;img.src=plot(baseline,run,snap,loop);
    fig.append(element("h2",title),img,element("figcaption",caption));figures.append(fig);
  } doc.body.append(figures);
  const comparison=fieldNames.map(([label,key,unit,d])=>{
      const a=baseline.summary[key],b=run.summary[key],delta=b-a;
      return [label+" ("+unit+")",a.toFixed(d),b.toFixed(d),(delta>0?"+":"")+delta.toFixed(d)];
    });
  const workA=strokeWorkJoules(baseline.samples),workB=strokeWorkJoules(run.samples);
  comparison.push(["LV stroke work (J/beat)",workA.toFixed(3),workB.toFixed(3),((workB>workA)?"+":"")+(workB-workA).toFixed(3)]);
  doc.body.append(element("h2","Beat comparison"),table(["Measurement","Baseline","Applied load","Change"],comparison));
  const balance=integratedVolume(run.samples);
  doc.body.append(element("h2","Valve timing"),table(["Native event","Baseline (ms)","Applied load (ms)"],
    run.events.map(e=>[events[e.kind]||e.kind,baseline.events.find(b=>b.kind===e.kind)?.time_ms??"—",e.time_ms])),
    element("h2","Flow balance"),element("p","Integrating the exported flow samples gives "+balance.filling.toFixed(2)+" mL entering and "+balance.ejection.toFixed(2)+" mL leaving the ventricle. Largest difference from the exported LV volume trace: "+balance.worst.toFixed(3)+" mL."));
  const receipt=run.receipt;
  doc.body.append(element("h2","QNX execution"),element("p","Caller "+receipt.caller_pid+" → worker "+receipt.worker_pid+" · worker compute "+measured(Number(receipt.compute_ns)/1e6)+" ms · send to reply "+measured(Number(receipt.roundtrip_ns)/1e6)+" ms."));
  const dig=element("p","Applied waveform SHA-256 "+receipt.waveform_sha256+" · Baseline "+baseline.receipt.waveform_sha256+" · Native executable "+receipt.guest_elf_sha256);dig.className="digest";doc.body.append(dig);
  const link=element("a","Download both sampled beats as CSV");link.className="csv";link.href="data:text/csv;charset=utf-8,"+encodeURIComponent(csv([["baseline",baseline],["applied",run]]));link.download="pump-waveforms-"+run.resistance_pct+"pct.csv";doc.body.append(link);
  doc.body.append(element("footer","Engineering and physiology teaching model. The QNX worker calculates pressure, volume, flow and valve events. The workstation draws the returned samples. Time in transport to the workstation is outside the guest IPC timing."));
  const url=URL.createObjectURL(new Blob(["<!doctype html>\n"+doc.documentElement.outerHTML],{type:"text/html;charset=utf-8"}));
  const a=element("a");a.download="pump-study-"+run.resistance_pct+"pct.html";a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
if(typeof document!=="undefined")document.addEventListener("pump:report",e=>downloadStudy(e.detail));
