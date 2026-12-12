import {samples,sources} from "./organ-data.js";
import {element,pressed} from "./organ-panel.js";
import {attachTrace,explainRow,hostCache,inspectTrace,keys,observedXML,readTrace} from "./organ-trace.js";

const $=id=>document.getElementById("trace-"+id);
const set=(id,text)=>{$(id).textContent=text;};
const mint="#77e2c9",red="#ff9b7f";
const number=n=>n.toLocaleString("en-US");

// Keep the visual order of the file. A sequence of host requests is not a
// common model clock. Rasterize errors last so one failed row survives zoom-out.
function strip(report,index){
  const canvas=$("strip"),w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w || !h)return;
  const ratio=Math.min(3,devicePixelRatio);
  canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
  const ctx=canvas.getContext("2d");
  ctx.scale(ratio,ratio);
  const n=report.results.length,pitch=w/n;
  const bar=(i,fail)=>{
    const gap=pitch>7?1:0;
    ctx.fillStyle=fail?red:"#31786f";
    const x=i*pitch;
    ctx.fillRect(x+gap,fail?5:10,Math.max(fail?2:1,pitch-2*gap),h-(fail?10:20));
  };
  if(pitch<1){ctx.fillStyle="#31786f";ctx.fillRect(0,10,w,h-20);}
  else report.results.forEach((_,i)=>bar(i,false));
  for(const i of report.failures)bar(i,true);
  const x=(index+.5)*pitch,width=Math.min(w-2,Math.max(5,pitch));
  ctx.strokeStyle="#ffffff";ctx.lineWidth=1.6;
  ctx.strokeRect(Math.min(w-width-1,Math.max(1,x-width/2)),1,width,h-2);
}

// Magnify real neighboring rows around the requested sample. For the known
// lung swap, the *left* curves separate while the *right* readout is identical.
function lens(item,detail){
  const {expected,shown}=item,{run,source,spec,key}=detail;
  const routing=key==="lungs" && source && source!==run;
  const field=routing?"left_ml":spec.field;
  const rows=samples(run);
  const pad=routing?26:6,start=Math.max(0,expected.index-pad),end=Math.min(rows.length-1,expected.index+pad);
  const svg=$("curve");
  svg.replaceChildren();
  function shape(tag,attributes){
    const el=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [name,value] of Object.entries(attributes))el.setAttribute(name,value);
    svg.append(el);
  }
  const series=[run];
  if(source && source!==run)series.push(source);
  const values=series.flatMap(r=>samples(r).slice(start,end+1).map(row=>row[field]));
  const lo=Math.min(...values),hi=Math.max(...values);
  const x=i=>8+284*(i-start)/(end-start);
  const y=v=>hi===lo?53:94-81*(v-lo)/(hi-lo);
  for(let i=0;i<=8;i++)shape("path",{d:"M"+i*37.5+" 0v106",stroke:"#1a3742"});
  for(let i=1;i<5;i++)shape("path",{d:"M0 "+i*21+"h300",stroke:"#21404c"});
  for(const r of series){
    const path=samples(r).slice(start,end+1).map((row,i)=>x(i+start).toFixed(2)+" "+y(row[field]).toFixed(3)).join("L");
    const color=r===run?mint:red;
    shape("path",{d:"M"+path+"V106H8Z",fill:color,opacity:.055});
    shape("path",{d:"M"+path,fill:"none",stroke:color,"stroke-width":2,"vector-effect":"non-scaling-stroke"});
  }
  const pin=(r,i,color)=>{
    if(i<start || i>end)return;
    const pos=y(samples(r)[i][field]);
    shape("path",{d:"M"+x(i)+" 0v106",stroke:color,"stroke-dasharray":"3 3"});
    shape("circle",{cx:x(i),cy:pos,r:4.6,fill:color,stroke:"#04111a","stroke-width":1.6});
  };
  pin(run,expected.index,mint);
  if(source && (source!==run || shown.index!==expected.index))pin(source,shown.index,red);
  const label=(routing?"Left volume":spec.metric)+" · "+spec.units;
  set("measure",label);
  let precision=routing?1:hi-lo<1?3:1;
  if(source){
    const a=rows[expected.index][field],b=samples(source)[shown.index][field];
    while(precision<6 && a!==b && a.toFixed(precision)===b.toFixed(precision))precision++;
  }
  const val=r=>r[field].toFixed(precision);
  const expectedLabel=val(rows[expected.index]);
  const shownLabel=source && shown.index>=start && shown.index<=end?val(samples(source)[shown.index]):null;
  set("start",rows[start].time_ms+" ms");set("end",rows[end].time_ms+" ms");
  set("legend-required",expectedLabel);
  $("legend-bound").hidden=shownLabel===null || (source===run && shown.index===expected.index);
  set("legend-bound",shownLabel);
  svg.setAttribute("aria-label",label+" from "+rows[start].time_ms+" to "+rows[end].time_ms+
    " ms. Requested "+expectedLabel+($("legend-bound").hidden?"":", displayed source "+shownLabel)+".");
}

// Keep guest IPC intervals separate from the model's sample clock. For the
// ventilation pair use the exact lines whose hashes decodeRecordings checked.
function receipts(data,item,detail,index){
  const {key,run,source,spec}=detail;
  const lung=key==="lungs";
  set("recording",sources[lung?"breath":"pulse"].file);
  const raw=(r,i)=>{
    if(!r)return "No matching row in these recordings.";
    const worker="PID "+r.receipt.worker_pid;
    if(lung)return worker+" · "+r.preset+" · stdout line "+(i+5)+"\n"+r.stdout.split("\n")[i+4];
    const name=r===data.pulse.heart?"heart":r===data.pulse.low?"low":"high";
    return worker+" · "+name+".beats[7].samples["+i+"]\n"+JSON.stringify(samples(r)[i]);
  };
  const receipt=run.receipt;
  set("proof-note",lung?"QNX AWK output in sample time, airway pressure, left and right volume, then left and right flow.":
    "QNX MsgSend → MsgReceive → MsgReply · caller "+receipt.caller_pid+" → worker "+receipt.worker_pid+
    ". Whole run on the guest clock · "+(receipt.compute_ns/1e6).toFixed(6)+" ms compute, "+
    (receipt.roundtrip_ns/1e6).toFixed(6)+" ms round trip.");
  set("rows","Requested · "+raw(run,item.expected.index)+
    (run===source && item.expected.index===item.shown.index?"\n\nDisplayed source · same row":
    "\n\nDisplayed source · "+raw(source,item.shown.index)));
  const name="request-"+(index+1)+".json";
  set("command","node tools/check_organ_replay.mjs --observed "+name+" --junit result.xml");
  set("signal",item.signal+" · "+spec.metric+" · "+spec.units);
  set("request-hash",item.expected.waveform);set("display-hash",item.shown.waveform);
}
function fields({expected,shown,text,mismatches}){
  const body=$("table").tBodies[0];
  body.replaceChildren();
  for(const [key,label] of [["text","Text"],["time_ms","Time (ms)"],["index","Row"],["value","Value"],["pid","PID"],["waveform","SHA-256"]]){
    const tr=document.createElement("tr"),th=element("th",label);
    th.scope="row";tr.append(th);
    if(mismatches.includes(key)){
      tr.className="different";th.setAttribute("aria-label",label+" differs");
    }
    const values=key==="text"?[expected.value.toFixed(1),text]:[expected[key],shown[key]];
    for(const v of values){
      let short=v;
      if(key==="waveform"){
        const diff=Array.from(expected.waveform).findIndex((c,i)=>c!==shown.waveform[i]);
        const start=diff<8?0:Math.min(56,diff-3);
        short=(start?"…":"")+v.slice(start,start+8)+(start===56?"":"…");
      }
      const td=element("td",short);
      if(key==="waveform")td.title=v;
      tr.append(td);
    }
    body.append(tr);
  }
}

export function traceInspector(data,panels,actions){
  const dialog=document.getElementById("trace"),seek=$("seek");
  let report,mode,index=0,preview,go,serial=0,origin,local;
  const active=()=>dialog.open;
  const note=(message,bad=false)=>{
    $("message").hidden=!message;
    $("message").classList.toggle("alert",bad);
    set("message",message);
  };
  const change=()=>{
    ++serial;go=null;note("");
  };
  function location(){
    if(!active())return;
    const params=mode?{test:"trace",key:mode,row:index+1}:null;
    actions.stamp(params);
  }
  function display(){
    const item=report.results[index],detail=explainRow(data,item);
    const {spec,key,source,action}=detail;
    if(!mode)local={report,index,origin};
    dialog.dataset.channel=key;
    $("detail").classList.toggle("bad",!item.passed);
    const count=report.results.length;
    const label=spec.name+" · "+item.expected.time_ms+" ms";
    set("index",number(index+1)+" / "+number(count));
    seek.value=index+1;
    seek.setAttribute("aria-valuetext","Request "+(index+1)+" of "+count+", "+label+(item.passed?", match":", mismatch"));
    strip(report,index);
    set("widget",label);
    set("value",item.text+" "+spec.units);
    set("reason",detail.title);set("note",detail.note);
    lens(item,detail);fields(item);
    receipts(data,item,detail,index);
    $("reduce").hidden=item.passed;
    $("reduce").onclick=()=>actions.reduce({report,index,mode},display);
    $("replay").hidden=!action;$("no-replay").hidden=!!action;
    $("replay").onclick=()=>{
      if(!action)return;
      go=()=>actions.replay(action,key);dialog.close();
    };
    const next=source?panels[key]:null;
    if(preview && preview!==next)preview.preview(null);
    $("na").hidden=!!next;
    if(next)next.preview($("stage"),source,samples(source)[item.shown.index]);
    preview=next;
    const more=report.failures.length>1 || (item.passed && report.failures.length>0);
    for(const id of ["previous","next"])$(id).disabled=!more;
    location();
  }
  function show(run,at,policy,label){
    change();actions.pause();
    mode=policy;origin=label;report=run;
    const {results,failures,passed,hidden}=report,n=results.length,f=failures.length;
    index=Number.isInteger(at) && at>=0 && at<n?at:failures[0]??0;
    $("switch").hidden=!mode;$("example").hidden=!!mode && !local;
    set("example",mode?"Back to file":"Try cache example");
    for(const el of $("keys").children)pressed(el,el.dataset.key===mode);
    set("kind",origin);
    dialog.classList.toggle("failed",!passed);
    set("result",passed?(n===1?"Readout matches":"All "+number(n)+" match"):number(f)+(f===1?" mismatch":" mismatches"));
    set("count",number(n-f)+" / "+number(n)+" readouts verified");
    const invisible=hidden===f?"All displayed numbers look correct.":hidden?number(hidden)+" hidden by the displayed text.":"The displayed text differs.";
    set("cause",mode==="text"?"All 48 labels look right. The cache reused two old rows and one wrong worker.":
      mode==="time"?"Both old rows now refresh. The lung worker changed at the same timestamp.":
      mode==="identity"?"Worker, waveform and row identify every sample, even when its value stays the same.":
      passed?"Each sample matches its recorded QNX source and display text.":invisible+" Select a request to inspect its source.");
    set("method",mode?"This host simulation caches one binding per widget. The keys are the displayed text, text plus sample time, or PID plus waveform SHA-256 and row. The inputs are recorded QNX samples.":"Only the requested signal, time, bound sample and text come from the capture. The verifier reconstructs the expected rows.");
    $("receipts").open=false;
    seek.max=n;seek.disabled=n===1;
    if(!active()){
      dialog.showModal();dialog.scrollTop=0;
    }
    display();
  }
  function example(mode="text",at){
    if(!keys.includes(mode))mode="text";
    const run=inspectTrace(data,hostCache(data,mode));
    show(run,at,mode,"Cache example");
  }
  function move(next){
    change();index=next;display();
  }
  function mismatch(forward){
    const f=report.failures;
    if(!f.length)return;
    const next=forward?f.find(i=>i>index)??f[0]:f.findLast(i=>i<index)??f.at(-1);
    move(next);
  }
  const launch=()=>report?show(report,index,mode,origin):example();
  for(const button of $("keys").children){
    button.onclick=()=>{
      const key=button.dataset.key;
      if(key!==mode)example(key,key==="identity"?index:undefined);
    };
  }
  $("launch").onclick=launch;
  $("example").onclick=()=>mode && local?show(local.report,local.index,null,local.origin):example();
  $("previous").onclick=()=>mismatch(false);
  $("next").onclick=()=>mismatch(true);
  $("close").onclick=()=>dialog.close();
  $("open").onclick=actions.open;
  seek.oninput=()=>move(Number(seek.value)-1);
  dialog.addEventListener("close",()=>{
    ++serial;
    preview?.preview(null);preview=null;
    actions.finish();
    const resume=go;go=null;
    if(resume)resume();
  });
  new ResizeObserver(()=>{if(active() && report)strip(report,index);}).observe($("strip"));
  $("one").onclick=()=>{
    const one={schema:report.trace.schema,observations:[report.trace.observations[index]]};
    actions.download(JSON.stringify(one,null,2)+"\n","request-"+(index+1)+".json","application/json");
  };
  $("json").onclick=()=>actions.download(JSON.stringify(report.trace,null,2)+"\n","readouts.json","application/json");
  $("xml").onclick=()=>actions.download(observedXML(report),"host-readouts.xml","application/xml");
  $("html").hidden=!actions.template;
  $("html").onclick=async()=>{
    const seq=++serial,run=report,at=index;
    $("html").disabled=true;
    note("Checking the offline lab…");
    try{
      const file=await attachTrace(await actions.template(),run,at);
      if(seq!==serial)return;
      actions.download(file,"ECG-Trace-Report.html","text/html;charset=utf-8");
      note("The offline report includes these readouts and the 3D lab. Open it locally to recheck the capture.");
    }catch{
      if(seq===serial)note("The offline report could not be verified. Reload the original lab and retry.",true);
    }finally{$("html").disabled=false;}
  };
  return {
    active,launch,
    error:message=>note(message,true),
    load:(trace,label="Local file")=>show(inspectTrace(data,trace),undefined,null,label),
    start:params=>example(params.get("key"),Number(params.get("row"))-1),
    async restore(node,open){
      const {report:run,index:at}=await readTrace(data,node.textContent,node.dataset.digest);
      if(open)show(run,at,null,"Offline report");
      else {report=run;index=at;origin="Offline report";local={report,index,origin};}
    }
  };
}
