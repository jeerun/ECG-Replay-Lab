// Align the sends for inspection only. All exports keep the original clocks.
import {budgetSweep} from "./organ-priority-sweep.js";
import {maxProbeBytes} from "./organ-guest.js";
import {verifyPriority,priorityFile,priorityRepeat,pairPriority,policies,validBudget,comparePriority,priorityAxis,priorityTrace,
  priorityCSV,priorityJUnit} from "./organ-priority-data.js";

const $=key=>document.getElementById("prio-"+key);
const text=(key,value)=>{$(key).textContent=value;};
const label=policy=>policy==="fixed"?"Fixed":"Inherit";
const duration=ns=>ns>=1e6?(ns/1e6).toFixed(3)+" ms":
  ns>=1000?(ns/1000).toFixed(2)+" µs":ns+" ns";
const budgetLabel=us=>us>=1000?us/1000+" ms":us+" µs";
const percent=ratio=>100*ratio+"%";

function plot(summary){
  const svg=$("pairs"),{count,fixed,inherit,limit}=summary;
  svg.replaceChildren();
  const height=Math.max(fixed.max,inherit.max);
  const y=value=>62-value/height*56;
  function line(x1,y1,x2,y2,stroke,width,dash="none"){
    const path=document.createElementNS("http://www.w3.org/2000/svg","line");
    for(const [k,v] of Object.entries({x1,y1,x2,y2,stroke,"stroke-width":width,"stroke-dasharray":dash})){
      path.setAttribute(k,v);
    }
    svg.append(path);
  }
  if(limit<=height)line(0,y(limit),600,y(limit),"#f6db92",1,"4 4");
  for(let j=0;j<count;j++){
    const x=(j+.5)*600/count;
    const a=y(fixed.calls[j].total),b=y(inherit.calls[j].total);
    // An x-offset keeps the marks distinct even when the two times coincide.
    line(x-1.4,a,x+1.4,b,"#416071",1.3);
    line(x-4.1,a,x+1.3,a,"#ff9980",4);
    line(x-1.3,b,x+4.1,b,"#77ecd2",4);
  }
  $("run").max=count;
  for(const key of policies){
    const row=$(key+"-row"),s=summary[key];
    row.cells[1].textContent=duration(s.median);
    row.cells[2].textContent=duration(s.p95);
    row.cells[3].textContent=s.misses+" / "+count;
    row.cells[3].className=s.misses?"late":"ok";
  }
}

function provenance(study,run,call,budget){
  const info=$("details");
  info.replaceChildren();
  const ns=value=>value+" ns";
  const rows=[
    ["ChannelCreate flags","_NTO_CHF_PRIVATE"+(call.policy==="fixed"?" | _NTO_CHF_FIXED_PRIORITY":"")],
    ["PID · thread IDs",run.pid+" · client "+call.caller+" / server "+call.server+
      (call.peer?" / background "+call.peer:"")],
    ["Server priority","SchedGet before receive "+call.before+" / after receive "+call.effective+
      " / sender "+call.sender],
    ["Send → receive",ns(call.wait)],
    ["Receive → reply call",ns(call.service)],
    ["Reply call → client return",ns(call.returned-call.replying)],
    ["Total / budget",ns(call.total)+" / "+ns(budget*1000)],
    ["Background thread CPU time",call.peer?ns(call.cost):"No background thread"],
    ["Background interval inside wait",ns(call.overlap)],
    ["Model value",call.pressure.toFixed(6)+" mmHg · beat 8 · 145% afterload"],
    ["Guest ELF SHA-256",study.elf],["Run stdout SHA-256",run.record.stdout_sha256]
  ];
  for(const [field,value] of rows){
    const dt=document.createElement("dt"),dd=document.createElement("dd");
    dt.textContent=field;dd.textContent=value;info.append(dt,dd);
  }
  text("raw",run.record.stdout.trimEnd());
  text("cli","node tools/check_priority.mjs"+(study.record==="repeat"?" --record repeat":study.bundled?"":" --verify "+priorityFile)+
    " --load "+call.load+" --policy "+call.policy+" --budget-us "+budget+
    " --run "+$("run").value+" --trace priority.trace.json --csv times.csv --junit result.xml");
}

function paintLanes(pair,limit,axis){
  const scale=$("scale"),unit=axis>=1e6?"ms":"µs";
  scale.replaceChildren();
  for(let i=0;i<=4;i++){
    const tick=document.createElement("span");
    tick.textContent=i?+(axis*i/4/(unit==="ms"?1e6:1000)).toFixed(2):"0";
    if(i===4)tick.textContent+=" "+unit;
    scale.append(tick);
  }
  $("grid").style.setProperty("--cut",percent(limit/axis));
  $("grid").classList.toggle("beyond",limit>axis);
  text("limit","Budget "+budgetLabel(limit/1000)+(limit>axis?" ›":""));
  $("cursor").max=axis;
  for(const key of policies){
    const c=pair[key],lane=$(key),late=c.total>limit;
    lane.querySelector(".prio-level").textContent=key==="fixed"?"P"+c.before:"P"+c.before+" → P"+c.effective;
    lane.querySelector("strong").textContent=duration(c.total);
    lane.querySelector("em").textContent=late?"Late":"In time";
    lane.classList.toggle("miss",late);
    lane.classList.toggle("beyond-send",c.total>axis);
    const [send,peer]=lane.querySelectorAll("i");
    send.style.width=percent(Math.min(1,c.total/axis));
    peer.hidden=!c.peer;
    if(c.peer){
      const begin=Math.max(0,Number(c.start-c.sent)),end=Math.max(0,Number(c.finish-c.sent));
      peer.hidden=end<=begin || begin>=axis;
      peer.style.left=percent(Math.min(1,begin/axis));
      peer.style.width=percent(Math.max(0,Math.min(1,end/axis)-begin/axis));
    }
  }
}

export function priorityTest({heart,panel,pause,read,download,locationFor,stamp,experimentReport}){
  const dialog=document.getElementById("priority"),buttons=$("load").querySelectorAll("button");
  let study,summary,number,policy,load,budget,at,axis,zoom,link,frame,feedback,version=0;
  let previous,resume;
  const selection=()=>({test:"priority",record:study.record,policy,load,run:number,budget,at,zoom});
  const sweep=budgetSweep({stamp,locationFor,download,experimentReport,
    inspect(pair,item,threshold){
      const {run,call:c,key}=item,selected=pair[key].study;
      resume={pair,view:sweep.selection()};
      launch(new URLSearchParams({record:selected.record,run,load:c.load,policy:c.policy,
        budget:threshold,at:threshold*1000}),null,selected,true);
    }
  });
  const pair=()=>study.runs[number-1].cases[load];
  function address(){
    clearTimeout(feedback);$("link").lastChild.nodeValue="Copy link";$("address").hidden=true;
    if(!study.bundled){stamp(null);return;}
    link=locationFor(new URLSearchParams(selection()));stamp(link);
  }
  experimentReport("prio",()=>{
    stop();address();return {study,view:selection()};
  });

  function progress(){
    const c=pair()[policy],{limit}=summary;
    const now=Math.min(at,axis),received=at>=c.total,late=c.total>limit;
    $("grid").style.setProperty("--pos",percent(now/axis));
    $("cursor").value=now;
    $("cursor").setAttribute("aria-valuetext",duration(at)+" after send");
    text("time",duration(at));
    for(const key of policies){
      const lane=$(key),call=pair()[key],phase=lane.querySelector(".prio-phase");
      const marker=at>=call.total?"Reply received":at>=call.wait+call.service?"Returning reply":
        at>=call.wait?"Preparing reply":"Waiting for server";
      if(phase.textContent!==marker)phase.textContent=marker;
      lane.classList.toggle("returned",at>=call.total);
    }
    const status=received?(late?"Late reply":"Reply in time"):at>=limit?"Deadline missed":"Awaiting reply";
    dialog.dataset.timing=received&&!late?"ok":at>=limit?"late":"wait";
    dialog.classList.toggle("pending",!received);
    if($("alert").textContent!==status){
      text("alert",status);text("value",received?c.pressure.toFixed(1):"—");
    }
  }
  function select(){
    const run=study.runs[number-1],c=pair()[policy];
    for(const key of policies)$(key).setAttribute("aria-pressed",key===policy);
    text("selected",label(policy)+" · P"+c.effective);
    $("slowest").title="Open the slowest "+label(policy).toLowerCase()+" call";
    const slack=summary.limit-c.total;
    const margin=slack===0?"Reply exactly on budget.":
      "The reply arrived "+duration(Math.abs(slack))+(slack>0?" early.":" late.");
    const note=!c.peer?"No P16 thread competed with the server.":
      c.overlap>0?"P16 work overlapped the wait for the server by "+duration(c.overlap)+".":
      c.start>=c.returned?"P16 work started after the client got its reply.":
      "The P16 interval did not overlap the wait for the server.";
    text("insight",note+" "+margin);
    provenance(study,run,c,budget);progress();
  }
  function show(update=true){
    const p=pair();
    axis=priorityAxis(p,summary.limit,zoom);
    if(zoom==="first" || at!==summary.limit)at=Math.min(at,axis);
    $("zoom").setAttribute("aria-pressed",zoom==="first");
    text("zoom",zoom==="first"?"Show full run":"Zoom to first reply");
    $("zoom").title=zoom==="first"?"Show both complete calls":"Magnify the first reply on both lanes";
    paintLanes(p,summary.limit,axis);
    $("prev").disabled=number===1;$("next").disabled=number===summary.count;
    $("run").value=number;
    const info="Run "+number+" / "+summary.count;
    text("number",info);
    $("run").setAttribute("aria-valuetext",info+", fixed "+duration(p.fixed.total)+", inherit "+duration(p.inherit.total));
    $("pairs").parentElement.style.setProperty("--run",percent((number-.5)/summary.count));
    select();
    if(update)address();
  }
  function compare(){
    summary=comparePriority(study,load,budget);
    for(const b of buttons)b.setAttribute("aria-pressed",b.dataset.load===load);
    $("peer").hidden=load==="idle";
    if(!Array.from($("budget").options).some(o=>Number(o.value)===budget)){
      $("budget").add(new Option(budgetLabel(budget),budget));
    }
    $("budget").value=budget;
    plot(summary);show();
  }
  function playback(active){
    $("play").querySelector("use").setAttribute("href",active?"#pause":"#play");
    $("play").querySelector("span").textContent=active?"Pause":"Play both";
  }
  function stop(){cancelAnimationFrame(frame);frame=null;playback(false);}
  function seek(when){
    stop();at=when;
    if(at>axis && zoom==="first"){zoom="pair";show();}
    else{progress();address();}
  }
  $("zoom").onclick=()=>{
    stop();zoom=zoom==="first"?"pair":"first";
    if(zoom==="first")at=Math.min(pair().fixed.total,pair().inherit.total);
    else at=summary.limit;
    show();
  };
  $("play").onclick=()=>{
    if(frame!=null){stop();address();return;}
    if(at>=axis || at===summary.limit || at===Math.min(pair().fixed.total,pair().inherit.total))at=0;
    const initial=at,begin=performance.now();
    function tick(now){
      if(!dialog.open){stop();return;}
      at=Math.min(axis,initial+Math.max(0,Math.round(axis*(now-begin)/4800)));
      progress();
      if(at>=axis){stop();address();}
      else frame=requestAnimationFrame(tick);
    }
    playback(true);frame=requestAnimationFrame(tick);
  };
  $("cut").onclick=()=>seek(summary.limit);
  $("reply").onclick=()=>seek(pair()[policy].total);
  $("cursor").oninput=()=>{stop();at=Number($("cursor").value);progress();};
  $("cursor").onchange=address;
  for(const key of policies)$(key).onclick=()=>{stop();policy=key;select();address();};
  for(const b of buttons)b.onclick=()=>{stop();load=b.dataset.load;zoom="pair";at=budget*1000;compare();};
  $("budget").onchange=()=>{stop();budget=Number($("budget").value);zoom="pair";at=budget*1000;compare();};
  $("run").oninput=()=>{stop();number=Number($("run").value);show(false);};
  $("run").onchange=address;
  $("prev").onclick=()=>{stop();number--;show();};
  $("next").onclick=()=>{stop();number++;show();};
  $("slowest").onclick=()=>{stop();number=summary[policy].worst;show();};
  $("json").onclick=()=>download(study.text,study.record==="repeat"?priorityRepeat:priorityFile,"application/json");
  $("trace").onclick=()=>download(priorityTrace(study,number,budget),(study.record==="repeat"?"priority-repeat-":"priority-")+number+".trace.json","application/json");
  $("csv").onclick=()=>download(priorityCSV(study,budget),study.record==="repeat"?"priority-repeat.csv":"priority.csv","text/csv");
  $("xml").onclick=()=>download(priorityJUnit(study,load,policy,budget).xml,policy+"-"+load+(study.record==="repeat"?"-repeat":"")+".xml","application/xml");
  $("link").onclick=async()=>{
    if(!study.bundled)return;
    stop();address();const current=link;
    try{
      await navigator.clipboard.writeText(current.href);
      if(link!==current || !dialog.open)return;
      $("link").lastChild.nodeValue="Copied";
      feedback=setTimeout(()=>{$("link").lastChild.nodeValue="Copy link";},1800);
    }catch{
      if(link!==current || !dialog.open)return;
      $("address").hidden=false;$("address").value=current.href;$("address").select();
    }
  };

  async function archived(record){
    const raw=await read(record==="repeat"?priorityRepeat:priorityFile);
    return verifyPriority(raw,heart,true,undefined,record);
  }
  async function archivedPair(){
    const [a,b]=await Promise.all([archived("original"),archived("repeat")]);
    return pairPriority(a,b);
  }
  $("alt").onclick=()=>{
    const record=study.record==="repeat"?"original":"repeat";
    launch(new URLSearchParams({...selection(),record,at:budget*1000,zoom:"pair"}));
  };
  $("sweep").onclick=async()=>{
    if(study.record==="pair"){
      const last=previous||{study:study.original.study,view:{}},value=sweep.selection().budget;
      const view={...last.view,budget:value,at:value*1000,zoom:"pair"};
      launch(new URLSearchParams(view),null,last.study);
      return;
    }
    stop();address();
    const id=version;
    $("sweep").disabled=true;
    try{
      const pair=resume?.pair||(study.bundled?await archivedPair():pairPriority(await archived("original"),study));
      if(id!==version || !dialog.open)return;
      const view=resume?.view?.budget===budget?resume.view:{record:"pair",budget};
      previous={study,view:selection()};
      launch(new URLSearchParams(view),null,pair,true);
    }catch{
      if(id!==version || !dialog.open)return;
      $("notice").hidden=false;
      text("notice",study.bundled?"Could not verify both recordings. Reopen the original lab.":
        "This comparison needs the same ELF, new process IDs and later clocks on the same guest boot. You can still inspect this file alone.");
      $("notice").scrollIntoView({block:"nearest"});
    }finally{$("sweep").disabled=false;}
  };
  async function launch(params=new URLSearchParams(),file=null,embedded=null,keep=false){
    pause();stop();const id=++version,local=Boolean(file || embedded && !embedded.bundled);
    if(!keep){previous=null;resume=null;}
    sweep.close();$("sweep").hidden=true;$("alt").hidden=true;
    text("title","Priority lab");text("sweep","Budget sweep");
    dialog.dataset.view="timing";
    if(!dialog.open)dialog.showModal();
    $("notice").hidden=true;$("content").hidden=true;$("proof").open=false;dialog.scrollTop=0;
    $("example").hidden=!local;stamp(null);link=null;
    text("origin",local?"Local file":"Recorded on QNX 8.0.0");
    text("status","Checking QNX guest clocks…");$("status").hidden=false;
    try{
      if(file && file.size>maxProbeBytes)throw Error("Too large");
      const record=params.get("record");
      const verified=embedded||(file?await verifyPriority(await file.text(),heart,false):
        record==="pair"?await archivedPair():await archived(record==="repeat"?"repeat":"original"));
      if(id!==version || !dialog.open)return;
      study=verified;
      budget=Number(params.get("budget"));
      if(!validBudget(budget))budget=4000;
      $("sweep").hidden=false;
      if(study.record==="pair"){
        dialog.dataset.view="pair";text("title","Budget sweep");
        text("origin",local?"Local repeat · Origin unverified":"QNX 8.0.0 · Two captures · "+study.items.length+" calls");
        text("sweep","Timing view");$("status").hidden=true;
        sweep.open(study,params,budget);
        return;
      }
      $("alt").hidden=local;
      const repeat=study.record==="repeat";
      text("alt",repeat?"View original":"View repeat");
      text("origin",local?"Local capture · Origin unverified":
        "QNX 8.0.0 · CPU 0 · "+study.runs.length+" paired runs · "+(repeat?"Repeat":"Original"));
      $("link").hidden=local;
      number=Number(params.get("run"));
      if(!Number.isInteger(number)||number<1||number>study.runs.length)number=1;
      load=params.get("load")==="idle"?"idle":"busy";
      policy=params.get("policy")==="inherit"?"inherit":"fixed";
      zoom=params.get("zoom")==="first"?"first":"pair";
      at=params.has("at")?Number(params.get("at")):budget*1000;
      if(!Number.isSafeInteger(at)||at<0||at>6000000000)at=budget*1000;
      $("content").hidden=false;$("status").hidden=true;
      panel.preview($("heart"),heart,heart.beats[7].samples[101]);
      compare();
    }catch{
      if(id!==version)return;
      sweep.close();$("sweep").hidden=true;$("alt").hidden=true;
      $("content").hidden=true;$("example").hidden=false;$("status").hidden=false;
      text("status",file?"Could not verify this file. Choose a priority capture up to 256 KiB.":
        "Could not verify QNX priority data. Reopen the original lab or choose another capture.");
    }
  }
  $("example").onclick=()=>launch();
  $("open").onclick=()=>{stop();if(study && !$("content").hidden)address();$("file").click();};
  $("file").onchange=e=>{
    const file=e.target.files[0];e.target.value="";
    if(file)launch(undefined,file);
  };
  $("close").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{
    if(dialog.open)return;
    ++version;stop();clearTimeout(feedback);sweep.close();previous=null;resume=null;
    panel.preview(null);stamp(undefined);
  });
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden && frame!=null && dialog.open){stop();address();}
  });
  return launch;
}
