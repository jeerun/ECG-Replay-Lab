import {elapsed,hostRows,scenarios,verifyRecovery,recoveryFile,maxRecoveryBytes,
  recoverySummary,recoveryTrace,recoveryJUnit} from "./organ-recovery-data.js";

const $=id=>document.getElementById("ipc-"+id);
const text=(id,value)=>{$(id).textContent=value;};
const ms=value=>value<1?(value*1000).toFixed(2)+" µs":value.toFixed(2)+" ms";
const pressed=(buttons,key,value)=>{
  for(const el of buttons)el.setAttribute("aria-pressed",el.dataset[key]===String(value));
};

function timeline(c){
  const lost=c.reply==="EXIT",late=c.reply==="LATE_ESRCH";
  const total=ms(elapsed(c.returned,c.sent));
  text("caller",c.caller);text("worker",c.worker);
  text("call-time","Send to return · "+total);
  text("result",lost?"Worker exited before reply":late?"Caller timed out":"Sample delivered");
  text("action",lost?"Exit 42":late?"Late reply":"MsgReply");
  text("arrive",c.result==="OK"?"Received":c.result);
  // Ordered events on two process lanes. Equal spacing avoids hiding short calls.
  $("flow").dataset.kind=lost?"exit":late?"timeout":"ok";
  $("out").setAttribute("d",late?"M45 0L157 110H298":"M45 0L157 110H343");
  $("return").setAttribute("d",late?"M298 0V110H459":"M343 110L455 0");
  const dot=$("dot");
  dot.getAnimations().forEach(a=>a.cancel());
  if(!matchMedia("(prefers-reduced-motion: reduce)").matches){
    const top="var(--pad)",bottom="calc(100% - var(--pad))";
    dot.animate([
      {top,left:"9%",opacity:0,offset:0},{top,left:"9%",opacity:1,offset:.08},
      {top:bottom,left:"31.4%",opacity:1,offset:.34},
      {top:bottom,left:late?"59.6%":"68.6%",opacity:1,offset:.59},
      ...(late?[{top:bottom,left:"59.6%",opacity:0,offset:.63},{top,left:"59.6%",opacity:0,offset:.64}]:[]),
      {top,left:late?"59.6%":"91%",opacity:1,offset:.84},
      {top,left:late?"59.6%":"91%",opacity:0}
    ],{duration:1100,easing:"ease-in-out"});
  }
  $("flow").setAttribute("aria-label",`Caller ${c.caller} sent ${c.time} milliseconds to worker ${c.worker}. ${$("result").textContent}. ${c.result} after ${total}.`);
}

function clocks(study,run,c){
  text("raw",c.line);
  text("identity","Beat 8 at 145% afterload. The model runs at 4 ms intervals. Its sample times are independent of these guest clocks.");
  const dl=$("clock");dl.replaceChildren();
  const row=(key,val)=>{
    const dt=document.createElement("dt"),dd=document.createElement("dd");
    dt.textContent=key;dd.textContent=val;dl.append(dt,dd);
  };
  row("Model time",c.time+" ms");
  row("Reference pressure",c.expected.toFixed(6)+" mmHg");
  row("Reply pressure",c.value===null?"No reply":c.value.toFixed(6)+" mmHg");
  row("Before TimerTimeout + MsgSend",c.sent+" ns");
  row("After MsgReceive",c.received+" ns");
  const action=c.reply==="EXIT"?"Worker exit marker":c.reply==="LATE_ESRCH"?"Late MsgReply attempt":"Before MsgReply";
  if(c.reply==="LATE_ESRCH")row("MsgSend returned",c.returned+" ns · "+c.result);
  row(action,c.action+" ns");
  if(c.reply!=="LATE_ESRCH")row("MsgSend returned",c.returned+" ns · "+c.result);
  row("Cross-build and guest ELF SHA-256",study.elf);
  row("Run stdout SHA-256",run.record.stdout_sha256);
  text("receipt",study.bundled?"The complete archive matches the release fingerprint. Selected guest output below.":
    "Local capture. The program and transcript hashes are internally consistent. The origin is unverified.");
}

function plot(stats,scenario,number){
  const {times,median,p95,max}=stats.timings[scenario],bars=$("bars");
  const stride=800/times.length;
  const y=value=>55-51*value/max;
  bars.replaceChildren();
  const shape=(tag,attrs)=>{
    const el=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [key,v] of Object.entries(attrs))el.setAttribute(key,v);
    bars.append(el);
  };
  times.forEach((value,i)=>{
    const active=i===number-1,top=y(value);
    const w=Math.min(25,stride*.8);
    shape("rect",{x:stride*(i+.5)-w/2,y:top,width:w,height:55-top,rx:1.2,
      fill:active?"#ffbe81":"#47a5ac",opacity:active?1:.8});
    if(active)shape("path",{d:"M"+stride*(i+.5)+" 1V56",stroke:"#ffcd95","stroke-width":1.2});
  });
  shape("path",{d:"M0 "+y(median)+"H800",stroke:"#b1e0e5","stroke-dasharray":"3 4",opacity:.65});
  text("run-label","Run "+number+" / "+times.length+" · "+ms(times[number-1]));
  text("stat","Median "+ms(median)+"  ·  P95 "+ms(p95));
  text("scale","0 – "+ms(max));
  $("run").value=number;$("run").setAttribute("aria-valuetext","Run "+number+", "+ms(times[number-1]));
  $("prev").disabled=number===1;$("forward").disabled=number===times.length;
  $("run").disabled=times.length===1;
  $("run").style.width=100*(1-1/times.length)+"%";
  $("run").style.left=50/times.length+"%";
}

export function recoveryTest({heart,panel,pause,read,download,locationFor,stamp,experimentReport}){
  const dialog=document.getElementById("ipc");
  const scenariosUI=$("cases").querySelectorAll("button");
  const policies=$("policies").querySelectorAll("button");
  const events=dialog.querySelectorAll("[data-stage]");
  let study,stats,scenario,stage,policy,number,link,feedback,timer,version=0;
  const selection=()=>({test:"recovery",scenario,stage:stage+1,policy,run:number});
  experimentReport("ipc",()=>{
    stop();address();return {study,view:selection()};
  });
  function address(){
    clearTimeout(feedback);text("link","Copy link");$("address").hidden=true;
    if(!study.bundled){stamp(null);return;}
    link=locationFor(new URLSearchParams(selection()));
    stamp(link);
  }
  function show(updateLink=true){
    const run=study.runs[number-1],calls=run.cases[scenario],rows=hostRows(calls,policy);
    const {call:c,shown,stale}=rows[stage],last=stage===calls.length-1;
    const sample=shown||calls[0];
    panel.preview($("heart"),heart,heart.beats[7].samples[sample.time/4]);
    dialog.dataset.state=stale?"stale":!shown?"missing":"ok";
    dialog.dataset.scenario=scenario;
    text("sample",shown?"Model "+shown.time+" ms":"Last shape · "+sample.time+" ms");
    text("value",shown?shown.value.toFixed(1):"—");
    text("alert",stale?"4 ms stale · "+c.result:!shown?"No sample · "+c.result:stage===2?"Recovered · Fresh sample":"Fresh sample");
    text("step-time",stage===2?"Recovery "+ms(elapsed(c.returned,calls[1].returned)):"");
    text("next",last?"Start over":stage===0?"Request 404 ms":"Retry request");
    const explain=stage===0?"The first reply supplies "+c.value.toFixed(6)+" mmHg. Both policies display 130.5.":
      stage===2?(scenario==="exit"?"A new process answers the retry.":"The same process answers the retry.")+" The 404 ms sample reads "+c.value.toFixed(6)+" mmHg.":
      scenario==="exit"?"The worker received the request and exited with code 42. MsgSend returned ESRCH. No value arrived.":
      scenario==="timeout"?"A 40 ms timeout released the caller. The worker then tried MsgReply on the expired request and received ESRCH.":
      "The worker returned "+c.value.toFixed(6)+" mmHg. The rounded value still looks like the previous sample.";
    text("explain",explain);
    const n=stats.requests;
    text("held",stats.held+" stale / "+n);
    text("guarded",(stats.errors-stats.unavailable)+" stale / "+n);
    text("outcome",policy==="hold"?"All "+stats.held+" missing replies look valid at one decimal when the host reuses the last reading.":
      "The host marks "+stats.unavailable+" replies missing. All "+stats.retries+" retries return the requested sample.");
    pressed(scenariosUI,"case",scenario);pressed(policies,"policy",policy);pressed(events,"stage",stage);
    events[2].disabled=calls.length===2;
    timeline(c);plot(stats,scenario,number);clocks(study,run,c);
    text("command",`node tools/check_recovery.mjs --verify ${recoveryFile} --policy ${policy} --junit ${policy}.xml --trace run-${number}.trace.json --run ${number}`);
    if(updateLink && !timer)address();
  }
  function playback(active){
    $("play").querySelector("span").textContent=active?"Pause":"Play sequence";
    $("play").querySelector("use").setAttribute("href",active?"#pause":"#play");
  }
  function stop(){clearTimeout(timer);timer=null;playback(false);}
  function seek(i){stop();stage=i;show();}
  function advance(){
    if(!dialog.open){stop();return;}
    const end=study.runs[number-1].cases[scenario].length-1;
    if(stage===end-1){seek(end);return;}
    stage++;
    timer=setTimeout(advance,3400);show();
  }
  $("play").onclick=()=>{
    if(timer){stop();address();return;}
    stage=0;playback(true);timer=setTimeout(advance,1800);show();
  };
  $("next").onclick=()=>seek((stage+1)%study.runs[number-1].cases[scenario].length);
  for(const button of events)button.onclick=()=>seek(Number(button.dataset.stage));
  for(const button of policies)button.onclick=()=>{policy=button.dataset.policy;seek(stage);};
  for(const button of scenariosUI)button.onclick=()=>{scenario=button.dataset.case;seek(1);};
  $("slowest").onclick=()=>{
    const {times,max}=stats.timings[scenario];
    number=times.indexOf(max)+1;seek(1);
  };
  $("prev").onclick=()=>{number--;seek(stage);};
  $("forward").onclick=()=>{number++;seek(stage);};
  $("run").oninput=()=>{stop();number=Number($("run").value);show(false);};
  $("run").onchange=address;
  $("json").onclick=()=>download(study.text,recoveryFile,"application/json");
  $("trace").onclick=()=>download(recoveryTrace(study,number),"run-"+number+".trace.json","application/json");
  $("xml").onclick=()=>download(recoveryJUnit(study,policy).xml,policy+".xml","application/xml");
  $("link").onclick=async()=>{
    if(!study.bundled)return;
    stop();address();const current=link;
    try{
      await navigator.clipboard.writeText(current.href);
      if(link!==current || !dialog.open)return;
      text("link","Copied");feedback=setTimeout(()=>text("link","Copy link"),1800);
    }catch{
      if(link!==current || !dialog.open)return;
      $("address").hidden=false;$("address").value=current.href;$("address").select();
    }
  };
  async function launch(params=new URLSearchParams(),file=null,embedded=null){
    $("notice").hidden=true;
    const local=Boolean(file || embedded && !embedded.bundled);
    pause();stop();const id=++version;
    if(!dialog.open)dialog.showModal();
    $("content").hidden=true;$("proof").open=false;dialog.scrollTop=0;
    $("example").hidden=!local;stamp(null);link=null;
    text("origin",local?"Local file":"Recorded on QNX 8.0.0");
    text("status","Checking guest traces…");$("status").hidden=false;
    try{
      if(file && file.size>maxRecoveryBytes)throw Error("Too large");
      const verified=embedded||await verifyRecovery(file?await file.text():await read(recoveryFile),heart,!file);
      if(id!==version || !dialog.open)return;
      study=verified;stats=recoverySummary(study);
      text("origin",local?"Local capture · Origin unverified":"QNX 8.0.0 · "+study.runs.length+" recorded runs");
      $("link").hidden=local;
      number=Number(params.get("run"));
      if(!Number.isInteger(number)||number<1||number>study.runs.length)number=1;
      $("run").max=study.runs.length;
      scenario=scenarios.includes(params.get("scenario"))?params.get("scenario"):"exit";
      stage=Number(params.get("stage"))-1;
      if(!Number.isInteger(stage)||stage<0||stage>=study.runs[0].cases[scenario].length)stage=1;
      policy=params.get("policy")==="guard"?"guard":"hold";
      $("content").hidden=false;$("status").hidden=true;
      show();
    }catch{
      if(id!==version)return;
      $("content").hidden=true;$("example").hidden=false;$("status").hidden=false;
      text("status",file?"Could not verify this capture. Choose an original recovery JSON up to 256 KiB.":
        "Could not verify QNX recovery. Reload the original lab or open a verified capture.");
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
    ++version;stop();clearTimeout(feedback);
    panel.preview(null);stamp(undefined);
  });
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden && timer && dialog.open){stop();address();}
  });
  return launch;
}
