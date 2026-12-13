import {samples} from "./organ-data.js";
import {matchesValue} from "./native-pair.js";
import {element,pressed} from "./organ-panel.js";
import {explainRow,keys,observedXML} from "./organ-trace.js";
import {failureGroups,reduceFailure,describePair,keyNames,signals,writeSequence,replaySequence} from "./organ-reducer-data.js";
import {recordings,readCacheGuest,matchingBatch,cacheTrace,cacheEntry,entryReport} from "./organ-cache-guest.js";

const $=id=>document.getElementById("rd-"+id);
const put=(id,text)=>{$(id).textContent=text;};
const format=n=>Number(n).toLocaleString("en-US");
const rows={heart:9,lungs:22,brain:43,stress:9999};
const us=ns=>(Number(ns)/1000).toFixed(3)+" µs";
const elapsed=c=>c.returned-c.sent;
const sourceName=(info,row)=>{
  const signal=info.key==="heart"?"heart":info.key==="lungs"?"lungs/"+info.source.preset:row.signal;
  return signals[signal];
};

const neighborhood=21;
const parts=c=>[c.received-c.sent,c.reply-c.received,c.returned-c.reply];
function intervals(box,call){
  const ns=parts(call);
  for(const [i,part] of ["Delivery","Service","Return"].entries())
    box.children[i].textContent=part+" "+format(ns[i])+" ns";
}

// The overview uses a logarithmic peak per column. Zoom always shows one
// IPC per column. Scale the total once, then divide that column into
// proportional phases. Applying the logarithm per phase distorts the split.
function detail(ctx,records,start,cursor,point,width,height){
  const subset=records.slice(start,start+neighborhood);
  const max=Math.max(...subset.map(r=>Number(elapsed(r))));
  const log=$("log").getAttribute("aria-pressed")==="true";
  const step=width/subset.length;
  const scaled=ns=>(height-11)*(log?Math.log1p(ns)/Math.log1p(max):ns/max);
  const slot=point===null?null:Math.max(0,Math.min(subset.length-1,Math.floor(point/step)));
  for(const y of [.25,.5,.75]){
    ctx.fillStyle="#29434f";ctx.fillRect(0,Math.round((height-11)*y)+5,width,1);
  }
  for(const [i,r] of subset.entries()){
    const x=i*step,gap=Math.max(1,step*.1),bar=step-2*gap;
    const focus=r.index===cursor;
    if(focus || i===slot){
      ctx.fillStyle=focus?"#34413c":"#193748";ctx.fillRect(x,0,step,height);
    }
    const duration=Number(elapsed(r)),scale=scaled(duration)/duration;
    let y=height-6;
    for(const [k,len] of parts(r).entries()){
      const h=Number(len)*scale;
      ctx.fillStyle=["#79c7ed","#ffd785","#78d7bd"][k];
      ctx.fillRect(x+gap,y-h,bar,h);y-=h;
    }
    if(!r.passed){
      ctx.fillStyle="#ff966e";ctx.fillRect(x+gap,height-4,bar,4);
    }
    if(focus){
      ctx.strokeStyle="#fff1b0";ctx.lineWidth=1.6;
      ctx.strokeRect(x+1,1,step-2,height-2);
    }
  }
  const range="#"+format(start+1)+" – #"+format(start+subset.length);
  const r=slot===null?null:subset[slot];
  put("axis","Original QNX run · "+range);
  put("scale",r?"#"+format(r.index+1)+" · "+us(elapsed(r))+(r.passed?" · Pass":" · Fail"):
    "Peak "+us(max));
  $("log").textContent=log?"Log":"Linear";
  $("log").title=(log?"Log(1 + total ns). Switch to linear time.":"Linear time. Switch to log(1 + total ns).")+
    " Colors show the relative share of each phase.";
  $("plot").setAttribute("aria-label","QNX calls "+range+". "+(log?"Logarithmic":"Linear")+
    " duration. Colors show delivery, service and return shares. Orange marks mismatches. Selected request "+
    format(cursor+1)+".");
  return r?.index;
}

// Each column selects the slowest actual call in its bucket. Keep the
// start and end of the reproducing sequence visible even at phone widths.
function overview(records,writer,index,point,cursor,start){
  const canvas=$("plot"),width=canvas.clientWidth,height=canvas.clientHeight;
  if(!width || !height)return;
  const dpr=Math.min(3,devicePixelRatio),ctx=canvas.getContext("2d");
  canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
  ctx.scale(dpr,dpr);
  if(start!==null)return detail(ctx,records,start,cursor,point,width,height);
  const n=records.length,cols=Math.min(n,Math.floor(width/4)||1),step=width/cols;
  const bucket=i=>Math.floor(i*cols/n);
  const peaks=[];
  for(const r of records){
    const b=bucket(r.index);
    if(!peaks[b] || elapsed(r)>elapsed(peaks[b]))peaks[b]=r;
  }
  const selected=point===null?null:Math.max(0,Math.min(cols-1,Math.floor(point/step)));
  const max=Math.max(...peaks.map(r=>Number(elapsed(r))));
  const scale=ns=>(height-10)*Math.log1p(Number(ns)/1000)/Math.log1p(max/1000);
  for(const y of [.25,.5,.75]){
    ctx.fillStyle="#1a3441";ctx.fillRect(0,Math.round(height*y),width,1);
  }
  peaks.forEach((r,i)=>{
    const h=scale(elapsed(r));
    ctx.fillStyle=i===selected?"#e2f5ff":i>=bucket(writer)&&i<=bucket(index)?"#448ca2":"#305567";
    ctx.fillRect(i*step+1,height-h,Math.max(1,step-1.45),h);
  });
  const a=bucket(writer),b=bucket(index);
  for(const [i,color] of [[a,"#8ad5ff"],[b,records[index].passed?"#76ecd3":"#ffb08a"]]){
    ctx.fillStyle=color;
    ctx.fillRect((i+.5)*step-1.75,4,3.5,height-4);
  }
  ctx.strokeStyle="#b3dae9";ctx.lineWidth=1.3;
  ctx.beginPath();ctx.moveTo((a+.5)*step,6);ctx.lineTo((b+.5)*step,6);ctx.stroke();
  for(const i of [a,b]){
    ctx.beginPath();ctx.arc(Math.min(width-4,Math.max(4,(i+.5)*step)),6,3.25,0,Math.PI*2);
    ctx.fillStyle="#e9faff";ctx.fill();
  }
  const label="Peak "+us(max)+" · log scale";
  if(cursor!==null){
    const x=(bucket(cursor)+.5)*step;
    ctx.fillStyle="#fff1b0";ctx.fillRect(x-1,1,2,height-1);
  }
  const r=selected===null?null:peaks[selected];
  put("scale",r?"#"+format(r.index+1)+" · "+us(elapsed(r)):label);
  canvas.setAttribute("aria-label","QNX round trips for "+format(n)+" requests. Maximum per column. "+label+
    ". Selected requests "+(writer+1)+" and "+(index+1)+".");
  return r?.index;
}

function counts(guest,mode,choose){
  const box=$("counts");
  box.hidden=!guest;
  if(!guest)return;
  // Keep the selected button in the tab order across replays and key changes.
  if(!box.children.length){
    box.append(element("span",""));
    for(const key of keys){
      const label=element("button",keyNames[key]);
      label.onclick=()=>choose(key,2);
      label.append(element("b",""));box.append(label);
    }
  }
  const n=guest.results.text[0].records.length;
  box.firstElementChild.textContent="Mismatches in "+format(n)+" requests";
  for(const [i,key] of keys.entries()){
    const count=guest.results[key][0].report.failures.length;
    const label=box.children[i+1],b=label.lastElementChild;
    b.textContent=format(count);b.dataset.ok=!count;pressed(label,key===mode);
    label.setAttribute("aria-label",keyNames[key]+", "+format(count)+(count===1?" mismatch":" mismatches"));
  }
}

function fields(data,two,step){
  const body=$("table").tBodies[0],item=two.results[step],{expected,shown}=item;
  body.replaceChildren();
  const reply=explainRow(data,item);
  const returned=reply.key==="brain" && reply.source!==reply.run?
    signals[reply.source===data.pulse.high?"brain/high":"brain/low"]:sourceName(reply,item);
  const lines=[["Target",signals[item.signal],expected],["Reply",returned,shown]];
  if(step)lines.unshift(["First",signals[two.results[0].signal],two.results[0].expected]);
  for(const [label,signal,r] of lines){
    const tr=document.createElement("tr"),th=element("th",label);
    th.scope="row";tr.append(th);
    for(const [key,value,name] of [["signal",signal,"Signal"],["time_ms",r.time_ms+" ms","Time"],
      ["index",r.index,"Row"],["pid",r.pid,"PID"],["waveform",r.waveform.slice(0,9),"SHA-256"]]){
      const cell=element("td",value);
      cell.dataset.label=name;
      if(key==="waveform")cell.title=r.waveform;
      if(label==="Reply" && (key==="signal"?signal!==signals[item.signal]:r[key]!==expected[key]))
        cell.className="rd-wrong";
      tr.append(cell);
    }
    body.append(tr);
  }
  return reply;
}

function ipc(call,first){
  $("ipc").hidden=!call;$("host").hidden=!!call;
  if(!call){
    put("host","Host replay only. No recorded IPC interval matches this test.");
    return;
  }
  const total=elapsed(call);
  put("clock","QNX · "+(first?"single request":"pair, step "+(call.index+1))+" · MsgSend");
  put("total",us(total));
  const bar=$("ipc").querySelector(".rd-track");
  intervals($("parts"),call);
  for(const [i,len] of parts(call).entries())
    bar.children[i].style.width=(Number(len)*100/Number(total))+"%";
}

export function cacheReducer(data,panels,actions){
  const dialog=document.getElementById("reduce"),loaded={};
  let request=0,shown,session,mode,trial=2,preview,resume,local,playing=false,timer,cursor=null,zoom=null;
  const clear=()=>{
    clearTimeout(timer);playing=false;
    $("message").hidden=true;
  };
  function release(){
    preview?.preview(null);preview=null;
  }
  function guest(name){
    if(!loaded[name]){
      loaded[name]=actions.read(recordings[name][0]).then(raw=>readCacheGuest(data,raw,name))
        .catch(error=>{delete loaded[name];throw error;});
    }
    return loaded[name];
  }
  function draw(point=null){
    if(!shown || !session || $("chart").hidden || !dialog.open)return;
    return overview(session.full.results[mode][0].records,shown.writer,shown.index,point,cursor,zoom);
  }
  new ResizeObserver(()=>draw()).observe($("plot"));
  $("plot").onpointermove=e=>draw(e.clientX-$("plot").getBoundingClientRect().left);
  $("plot").onpointerleave=()=>draw();
  const current=()=>session.full.results[mode][0];
  function follow(i){
    const {calls,wrong}=cacheEntry(current(),i);
    const active=calls.indexOf(current().records[i]),n=calls.length-1;
    const writer=calls[0].index,last=calls.at(-1).index;
    put("writer","Writer #"+format(writer+1));
    put("last","Last read #"+format(last+1));
    $("writer").disabled=i===writer;
    $("last").hidden=!n;
    $("last").disabled=i===last;
    $("path").dataset.single=String(!n);
    put("place",active?"Read "+format(active)+" / "+format(n):"Write");
    if(n){
      const bad=element("strong",format(wrong.length)+" wrong");
      bad.dataset.ok=String(!wrong.length);
      $("reads").replaceChildren(format(n-wrong.length)+" correct · ",bad);
    }else put("reads","No reads");
    $("before").disabled=!active;
    $("after").disabled=active===n;
    $("writer").onclick=()=>inspect(writer);
    $("last").onclick=()=>inspect(last);
    $("before").onclick=()=>inspect(calls[active-1].index);
    $("after").onclick=()=>inspect(calls[active+1].index);
  }
  $("entry").onclick=()=>{
    const writer=current().records[cursor].writer;
    const entry=entryReport(session.full,mode,1,cursor+1);
    actions.download(JSON.stringify(entry,null,2)+"\n","entry-"+mode+"-"+(writer+1)+".json","application/json");
    note("Saved the cache entry written by #"+format(writer+1)+" and all reads in this run.");
  };
  function inspect(i){
    cursor=i;
    const expanded=i!==null;
    if(!expanded)zoom=null;
    const close=zoom!==null;
    $("chart").dataset.zoom=String(close);
    $("split").hidden=$("log").hidden=!close;
    pressed($("zoom"),close);
    put("zoom",close?"Zoom out":"Zoom in");
    if(!close)put("axis","Original QNX run · MsgSend");
    $("plot").title=close?"One call per bar. Orange marks a mismatch. Select a bar to inspect its three phases.":
      "Peak round trip per column on a logarithmic scale. Select a bar to inspect the slowest call in that column.";
    $("lens").hidden=!expanded;
    $("explore").setAttribute("aria-expanded",String(expanded));
    put("explore",expanded?"Close calls":"Inspect calls");
    if(expanded){
      const {records,report}=current(),r=records[i],item=report.results[i];
      if(close){
        if(zoom<0 || zoom+neighborhood>records.length || i<zoom || i>=zoom+neighborhood)
          zoom=Math.max(0,Math.min(records.length-neighborhood,i-Math.floor(neighborhood/2)));
        intervals($("split"),r);
      }
      $("seek").max=records.length;
      $("seek").value=i+1;
      follow(i);
      const label="Call #"+format(i+1)+" · "+signals[item.signal]+" · "+item.expected.time_ms+" ms · "+us(elapsed(r));
      put("selected",label);
      const detail=(r.passed?"Pass":"Fail")+" · "+(r.writer===i?"Wrote cache":"Reused #"+format(r.writer+1))+
        " · PID "+item.shown.pid+" · row "+r.row;
      put("binding",detail);
      $("binding").dataset.ok=r.passed;
      $("seek").setAttribute("aria-valuetext",label+". "+detail);
      $("shrink").disabled=r.passed;
      $("next").disabled=!report.failures.length || (report.failures.length===1 && !r.passed);
    }
    draw();stamp();
  }
  $("plot").onclick=e=>{
    const i=draw(e.clientX-$("plot").getBoundingClientRect().left);
    if(i!==undefined)inspect(i);
  };
  $("explore").onclick=()=>inspect(cursor===null?shown.index:null);
  $("seek").oninput=e=>inspect(Number(e.target.value)-1);
  $("log").onclick=()=>{
    pressed($("log"),$("log").getAttribute("aria-pressed")!=="true");
    draw();stamp();
  };
  $("zoom").onclick=()=>{zoom=zoom===null?-1:null;inspect(cursor);};
  $("slowest").onclick=()=>inspect(current().records.reduce((a,b)=>elapsed(a)>=elapsed(b)?a:b).index);
  $("next").onclick=()=>{
    const f=current().report.failures;
    if(f.length)inspect(f.find(i=>i>cursor)??f[0]);
  };
  $("shrink").onclick=()=>shrink(cursor);
  function shrink(at){
    if(at===null || current().records[at].passed)return;
    const next=reduceFailure(data,current().report,at,mode);
    if(next.kind!=="retained")return;
    clear();shown=next;trial=2;
    if(cursor!==null)cursor=at;
    session.pair=pickPair(session.full,session.baseline,shown);
    summary();render();
    note("Reduced the selected failure. Save the two requests to replay from an empty cache.");
  };
  function grouped(){
    const box=$("groups"),group=$("pairs");
    if(!session.full || mode!=="text" || current().report.failures.length<2){
      box.hidden=true;return;
    }
    const list=session.groups??=failureGroups(data,current().report,mode);
    const count=current().report.failures.length;
    put("clusters",format(count)+" mismatches · "+format(list.length)+" distinct pairs");
    box.hidden=false;
    if(!group.children.length){
      for(const g of list.slice(0,4)){
        const {signal}=g.input.requests[1];
        const label=element("button",signals[signal].split(" · ")[0]+" × "+format(g.count));
        label.title="Reduce #"+format(g.writer+1)+" and #"+format(g.index+1);
        label.onclick=()=>shrink(g.index);
        group.append(label);
      }
      if(list.length>4)group.append(element("span","Top 4 · export all via CLI"));
    }
    list.slice(0,4).forEach((g,i)=>pressed(group.children[i],matchesValue(shown.input,g.input)));
  }
  function pickPair(full,baseline,result){
    return full && matchingBatch(full,result.input)!==-1?full:
      matchingBatch(baseline,result.input)!==-1?baseline:null;
  }

  function evidence(report,active,entry){
    const {kind,checked}=shown;
    const choice=keyNames[mode];
    const unit=active?.records?.[0];
    const lines=[];
    if(session.full && kind==="retained"){
      const call=session.full.results[shown.mode][0].records[shown.index];
      lines.push("Full capture · "+keyNames[shown.mode]+" · writer #"+format(call.writer+1)+"\n"+call.raw);
    }
    if(unit){
      lines.push("Replay · "+choice+"\n"+active.records.map(c=>c.raw).join("\n"));
    }
    put("lines",lines.join("\n\n"));
    $("lines").hidden=!lines.length;
    const source=entry?"Replay PID "+entry.process+" · client thread "+entry.caller+" → server thread "+entry.server+
      " · channel "+entry.channel+". The widget PID identifies the archived signal source.":"No matching guest batch.";
    put("method",source+" "+(lines.length?"Each line gives key, request, writer, source PID, row and four guest times in ns. Indices start at zero.":""));
    const scope=kind==="generated"?"The first action was generated from the displayed source. Its presence in the original history is unproven.":
      kind==="retained"?"The original "+keyNames[shown.mode]+" replay matched all "+format(checked)+" requests for this widget up to the failure.":
      "This input contains actions only.";
    put("foot",scope+" The model has one entry per widget. A different host may retain different state. "+
      "Save requests.json to rerun both steps. The paired test with "+choice+" exits "+(report.passed?"0.":"1."));
    const commands=session.full?"node tools/replay_cache.mjs --verify qnx-cache-run.json --key "+mode+" --readouts full.json\n"+
      (current().report.passed?"":"node tools/replay_cache.mjs --suite full.json --key "+mode+" --out cases\n"):"";
    put("command",commands+"node tools/replay_cache.mjs --replay requests.json --key "+mode+" --junit result.xml\n"+
      "python tools/host_cache_example.py --requests requests.json --key "+mode+" --out observed.json\n"+
      "node tools/check_organ_replay.mjs --observed observed.json");
  }
  function render(){
    const tests=shown.tests[mode],report=tests[trial],pair=tests[2];
    const step=trial===2 && !playing?1:0;
    const item=report.results[step];
    const {key,spec,source,run}=fields(data,report,step);
    if(preview && preview!==panels[key])release();
    preview=panels[key];
    preview.preview($("stage"),source,samples(source)[item.shown.index]);
    dialog.dataset.channel=key;
    put("organ",spec.name+" · "+(trial===2?(playing?"First":"Second"):"Single request"));
    put("metric",spec.metric);
    put("value",item.text+" "+spec.units);
    for(const button of $("keys").children)pressed(button,button.dataset.key===mode);
    for(const [i,button] of Array.from($("tests").children).entries()){
      pressed(button,i===trial);
      const b=button.querySelector("b");b.dataset.ok=tests[i].passed;
      b.textContent=tests[i].passed?"Pass":"Fail";
    }
    counts(session.full,mode,select);
    grouped();
    const heading=$("finding");
    heading.dataset.ok=item.passed;
    const hit=step && report.writers[step]===0;
    heading.textContent=playing?"1 / 2 · Store the first row":trial!==2?"Pass · The cache starts empty":
      item.passed?(hit?"Pass · Same sample reused":"Pass · Correct sample returned"):
      (item.expected.pid!==item.shown.pid?"Fail · Wrong worker":"Fail · Wrong sample row");
    const caption=()=>{
      if(playing)return "The first request filled the "+keyNames[mode].toLowerCase()+" cache entry.";
      if(trial!==2)return "Without the other request the widget loads a fresh binding.";
      if(hit && !item.passed){
        if(key==="lungs" && source!==run){
          const value=(r,i)=>samples(r)[i].left_ml.toFixed(1);
          return "The right volume matches. Left volume is "+value(source,item.shown.index)+
            " mL instead of "+value(run,item.expected.index)+" mL.";
        }
        return "Both labels read "+item.text+" "+spec.units+". The second request reused the first binding.";
      }
      if(hit)return "The second request used the same recorded row as the first.";
      return mode==="identity"?"The worker, waveform and row identify the requested sample.":
        "The second key changed, so the cache loaded the requested sample.";
    };
    put("reason",caption());
    const entry=session.pair;
    const group=entry?matchingBatch(entry,trial===2?shown.input:
      {schema:shown.input.schema,requests:[shown.input.requests[trial]]}):-1;
    const active=group===-1?null:entry.results[mode][group];
    ipc(active?.records[step],trial!==2);
    evidence(pair,active,entry);
    $("run").disabled=playing;
    $("fix").hidden=shown.candidates.length===0;
    put("fix",mode==="identity"?"Restore failing key":"Try sample identity →");
    const pinned=shown.kind==="retained" && session.full;
    const bounds=pinned?["#"+format(shown.writer+1),"#"+format(shown.index+1)]:[];
    const replay=pinned?(trial===2?bounds.join(" → "):bounds[trial]):"";
    put("replay-label","Cold replay"+(replay?" · "+replay:""));
    const scope=["first request only","second request only","both requests"][trial];
    $("xml").title="JUnit for "+scope+" using "+keyNames[mode];
    $("xml").setAttribute("aria-label",$("xml").title);
    $("save").querySelector("span").textContent="Save "+writeSequence(shown.input).length+" bytes";
    inspect(cursor);
  }
  function stamp(){
    if(!resume && session){
      const params={test:"reduce",case:session.name,key:mode};
      if(cursor!==null)params.inspect=String(cursor+1);
      if(zoom!==null){
        params.zoom=String(zoom+1);
        if($("log").getAttribute("aria-pressed")==="false")params.scale="linear";
      }
      if(trial!==2)params.trial=String(trial+1);
      if(session.name!=="local" && (shown.index!==rows[session.name] || shown.mode!==session.initialKey)){
        params.row=String(shown.index+1);params.original=shown.mode;
      }
      actions.stamp(session.name==="local"?null:actions.locationFor(new URLSearchParams(params)));
    }
  }

  function summary(){
    const {kind,size,writer,index}=shown;
    const {full,name,pair}=session;
    const article=kind==="retained";
    const [first,last]=shown.input.requests;
    $("map").hidden=!!resume || first.signal.split("/")[0]!==last.signal.split("/")[0];
    const chart=article && !!full;
    $("chart").hidden=!chart;
    const n=format(size);
    put("heading",article?n+" → 2 requests":kind==="generated"?"Generated two-step test":"Two-request replay");
    const a=article?"#"+format(writer+1):"",b="#"+format(index+1);
    put("note",article?"Original failure · "+b+" reused "+a+" with "+keyNames[shown.mode]+". Each passes alone.":
      kind==="generated"?"A possible setup. This capture does not establish a cache cause.":
      shown.candidates.length?"Each request passes alone. Play both to test the cache.":"Both requests match with every cache key.");
    if(chart){
      put("from",a+" · First");put("to",b+" · Second");
      put("removed",format(size-2)+" removed");
    }
    put("origin",full?"QNX 8.0.0 · "+format(full.calls.length)+" calls verified":
      name==="local" && pair?"Local input · recorded pair":"Host replay");
    const recorded=full||pair;
    for(const id of ["trace","receipt"])$(id).hidden=!recorded;
    $("trace").title=recorded?"Export "+format(recorded.calls.length)+" measured IPC calls":"";
    $("receipt").title=recorded?"Original capture · "+format(recorded.calls.length)+" calls":"";
  }

  async function open(name,source=null,choice={},callback=null){
    const token=++request;
    clear();release();shown=session=null;cursor=zoom=null;
    actions.pause();
    if(!dialog.open){
      resume=callback;local=source;
      dialog.showModal();
    }
    $("cases").querySelector('[data-case="local"]').hidden=!local;
    for(const button of $("cases").children)pressed(button,button.dataset.case===name);
    $("pairs").replaceChildren();
    pressed($("log"),choice.scale!=="linear");
    $("details").open=false;dialog.scrollTop=0;
    $("body").hidden=true;
    put("origin","QNX 8.0.0");
    $("status").hidden=false;
    put("status",name==="stress"?"Checking 30,000 QNX replies…":"Checking the original bindings…");
    try{
      let full=null,result,initialKey;
      const baseline=await guest("short");
      if(token!==request)return;
      if(name==="local"){
        source=local;
        if(source.raw){
          full=await readCacheGuest(data,source.raw);
          if(full.groups[0].requests.length===2)result=describePair(data,full.groups[0]);
          else{
            const key=full.results.time[0].report.passed?"text":"time";
            const run=full.results[key][0].report;
            result=reduceFailure(data,run,run.failures[0]??0,key);
          }
        }else if(source.input){
          if(source.input.requests?.length===2)result=describePair(data,source.input);
          else{
            const run=replaySequence(data,source.input,"text");
            result=reduceFailure(data,run,run.failures[0]??0,"text");
          }
        }else{
          result=reduceFailure(data,source.report,source.index,source.mode??undefined);
          if(result.kind==="retained" && matchesValue(source.report.trace,baseline.results[result.mode][0].report.trace))full=baseline;
        }
      }else{
        full=name==="stress"?await guest("stress"):baseline;
        initialKey=name==="stress" || name==="lungs"?"time":"text";
        const k=choice.original,at=choice.row;
        const focus=(k==="time"||k==="text") && full.results[k][0].report.failures.includes(at);
        const key=focus?k:initialKey;
        result=reduceFailure(data,full.results[key][0].report,focus?at:rows[name],key);
      }
      if(token!==request)return;
      if(result.kind==="unavailable"){
        put("status",result.reason+" Choose an example above to try a reproducible pair.");
        return;
      }
      let pair=pickPair(full,baseline,result);
      if(!pair && result.input.requests.every(r=>r.signal.startsWith("brain/"))){
        const brain=await guest("brain");
        if(token!==request)return;
        if(matchingBatch(brain,result.input)!==-1)pair=brain;
      }
      session={name,full,pair,baseline,initialKey};shown=result;
      if(full && result.kind==="retained" && Number.isInteger(choice.cursor) && choice.cursor>=0 && choice.cursor<result.size)cursor=choice.cursor;
      if(cursor!==null && Number.isSafeInteger(choice.zoom) && choice.zoom>=0)zoom=choice.zoom;
      mode=keys.includes(choice.key)?choice.key:name==="local" && keys.includes(source.mode)?source.mode:result.mode;
      trial=[0,1,2].includes(choice.trial)?choice.trial:2;
      $("status").hidden=true;$("body").hidden=false;
      summary();render();
    }catch(e){
      if(token!==request)return;
      shown=session=null;release();$("body").hidden=true;$("status").hidden=false;
      put("status",e.message?.startsWith("Invalid cache request ")?e.message:
        "Could not verify this cache replay. Use the original inputs and QNX recordings.");
    }
  }
  function select(key,index){
    if(!shown)return;
    clear();mode=key;trial=index;render();
  }
  for(const b of $("cases").children)b.onclick=()=>open(b.dataset.case);
  for(const b of $("keys").children)b.onclick=()=>select(b.dataset.key,2);
  for(const b of $("tests").children)b.onclick=()=>select(mode,Number(b.dataset.trial));
  $("fix").onclick=()=>select(mode==="identity"?shown.mode:"identity",2);
  $("run").onclick=()=>{
    clear();trial=2;playing=true;render();
    timer=setTimeout(()=>{playing=false;render();},1050);
  };
  const note=text=>{put("message",text);$("message").hidden=false;};
  $("save").onclick=()=>{
    const file=writeSequence(shown.input);
    actions.download(file,"requests.json","application/json");
    note("Saved requests.json · "+file.length+" bytes. Contains only the two signals and their requested times.");
  };
  $("xml").onclick=()=>{
    const suffix=["-first","-second",""][trial];
    actions.download(observedXML(shown.tests[mode][trial]),"cache-"+mode+suffix+".xml","application/xml");
    note("Saved "+$("xml").title+".");
  };
  $("trace").onclick=()=>{
    const g=session.full||session.pair;
    actions.download(cacheTrace(g),"cache.trace.json","application/json");
    note("Saved "+format(g.calls.length)+" recorded calls across all three cache keys for Perfetto.");
  };
  $("receipt").onclick=()=>{
    const g=session.full||session.pair;
    actions.download(g.text,"qnx-cache-run.json","application/json");
    note("Saved the original QNX run. Check it with python tools/capture_qnx_cache.py --verify qnx-cache-run.json");
  };
  $("design").onclick=()=>{
    clear();release();
    actions.design(mode,shown.input.requests[1].signal.split("/")[0],()=>{
      if(dialog.open){render();$("design").focus({preventScroll:true});}
    });
  };
  $("map").onclick=()=>{
    const input=shown.input,key=mode;
    dialog.addEventListener("close",()=>actions.explore(input,key),{once:true});
    dialog.close();
  };
  $("close").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{
    ++request;clear();release();
    session=shown=local=null;
    const back=resume;resume=null;
    if(back)back();else actions.stamp();
  });
  $("launch").onclick=()=>open("stress");
  return {
    local:(source,back)=>open("local",source,{},back),
    start:params=>{
      const id=params.get("case"),key=params.get("key");
      return open(Object.hasOwn(rows,id)?id:"stress",null,{key,trial:Number(params.get("trial"))-1,
        row:Number(params.get("row"))-1,original:params.get("original"),cursor:Number(params.get("inspect"))-1,
        zoom:Number(params.get("zoom"))-1,scale:params.get("scale")});
    }
  };
}
