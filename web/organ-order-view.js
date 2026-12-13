import {button,element,pressed} from "./organ-panel.js";
import {orderFiles,policies,policyNames,rules,defaultTrial,reportFor,readOrder,readObservations,
  orderSchema,screenSchema,observations,confirmOrders,closestChange,swap} from "./organ-order.js";
import {orderTabs,packageOrder,unpackOrder} from "./organ-order-report.js";
import {orderCSV,orderJUnit,orderTest,orderTrace} from "./organ-order-tools.js";
import {orderMap,screenPlots,timingPlot,label} from "./organ-order-plots.js";

const $=id=>document.getElementById("or-"+id);
const put=(key,text)=>{$(key).textContent=text;};
const names={...policyNames,observed:"Your renderer"};
const titles={any:"Any failure",...rules};
const guidance={
  arrival:"Update one panel whenever its reply arrives.",
  panel:"Ignore older replies for each panel separately.",
  batch:"Publish every complete frame, even if an older one finishes last.",
  versioned:"Publish a complete frame only if it is newer than the last one.",
  observed:"These revisions came from your local file. Select a built-in policy to compare."
};
function parameters(p){
  const integer=(k,lo,hi,d)=>{
    if(!p.has(k))return d;
    const value=Number(p.get(k));
    if(String(value)!==p.get(k)||!Number.isInteger(value)||value<lo||value>hi)throw Error("Invalid order selection.");
    return value;
  };
  const policy=p.get("policy")??"arrival",trial=integer("trial",1,720,defaultTrial);
  const step=integer("step",0,6,6),tab=p.get("tab")??"replay",filter=p.get("filter")??"stale";
  if(!policies.includes(policy)||!orderTabs.includes(tab)||!Object.hasOwn(titles,filter))
    throw Error("Invalid order options.");
  return {policy,trial,step,tab,filter};
}

function verdict(record,step){
  if(!step)return ["Frame A is on screen","Six requests are waiting. Step through the replies to see what gets displayed.",true];
  const word=record.frames[step-1],old=word==="AAA",mixed=!old&&word!=="BBB";
  const before=step===1?"AAA":record.frames[step-2],violations=record.steps[step-1];
  const lung=before[1]==="B"&&word[1]==="A";
  if(violations.includes("early"))
    return ["Displayed before delivery","At least one panel shows B before its reply reached the client.",false];
  if(lung&&mixed)
    return ["The lungs went backwards","Left volume reverted from 143.9 to 299.1 mL. All three main readouts still match.",false];
  if(violations.includes("backward")&&old)
    return ["The whole screen went backwards","Frame A finished after B. Both frames have identical rounded readouts.",false];
  if(mixed)return ["Two frames on one screen","The three labels still agree. Some panels show A while others have moved to B.",false];
  if(old&&step<6)return ["Frame A is still visible","The screen is coherent. The three B replies may arrive in any order.",true];
  if(old)return ["The screen ended on A","All six replies arrived, but the latest frame is missing.",false];
  if(!record.pass&&record.first<=step)return ["Frame B is visible now","An earlier step already broke the contract. Inspect step "+record.first+".",false];
  if(step<6)return ["Frame B is visible","All panels show the newer revision. There are still pending replies.",true];
  return ["One complete frame","All three panels show B. No mixed, reversed or premature update occurred in this order.",true];
}

export function mountOrder(data,panels,actions){
  const dialog=document.getElementById("reply-order");
  let pending,serial=0,study,custom,reports,local,state,timer,contrast,loading,fromReport;
  const plots=screenPlots(data,panels);
  const chart=orderMap(trial=>change({trial}));
  const message=text=>put("message",text);
  const trial=()=>study.trials[state.trial-1];
  const result=()=>reports[state.policy].results[state.trial-1];
  const link=()=>actions.locationFor(new URLSearchParams({test:"order",run:study.capture+1,...state}));
  const canShare=()=>!local&&!custom;
  function stamp(){
    if(!study||!dialog.open)return;
    if(fromReport&&!canShare())actions.stamp(actions.locationFor(new URLSearchParams("local")));
    else actions.stamp(canShare()?link():null);
  }

  function trialSummary(){
    const t=trial(),r=result(),step=state.step;
    const word=step?r.frames[step-1]:"AAA";
    plots.show(study,word);
    const [heading,why,ok]=verdict(r,step);
    $("outcome").dataset.ok=String(ok);
    put("state",heading);put("why",why);
    put("fix",state.policy==="versioned"?"Compare each reply":"Try frame + revision");
    put("progress",step+" / 6");
    $("seek").value=step;
    $("seek").setAttribute("aria-valuetext",step?"Reply "+step+" of 6, "+label(t.order[step-1]):"Starting frame A");
    $("back").disabled=step===0;$("forward").disabled=step===6;
    for(const [i,b] of [...$("events").children].entries()){
      const id=t.order[i],issues=r.steps[i];
      const frame=r.frames[i];
      b.dataset.bad=String(issues.length>0);
      b.dataset.reached=String(i<step);
      b.title=label(id)+" → "+frame+(issues.length?" · "+issues.map(k=>rules[k]).join(", "):"");
      b.setAttribute("aria-label","Reply "+(i+1)+", "+b.title);
      b.firstChild.textContent=label(id);
      b.lastChild.textContent=frame;
      pressed(b,i===step-1);
    }
    put("after","Visible revisions · Heart / Lungs / Brain");
  }

  function map(){
    const report=reports[state.policy],r=result(),filter=state.filter;
    const failed=report.results.map(item=>filter==="any"?!item.pass:Boolean(item.flags[filter]));
    const total=failed.filter(Boolean).length,active=failed[state.trial-1];
    for(const el of $("rules").children){
      const key=el.dataset.rule;
      const count=key==="any"?720-report.passed:report.counts[key];
      el.lastChild.textContent=count+" / 720";
      el.dataset.pass=String(!count);
      pressed(el,key===filter);
    }
    contrast=closestChange(study,report,state.trial,filter);
    chart(state.trial,failed,contrast?.n);
    put("range",contrast?"Dot = nearest opposite result":total+" failed");
    const numbers=contrast?[state.trial,contrast.n]:[state.trial];
    const failure=item=>filter==="any"?item.first:item.flags[filter];
    const step=failure(r);
    const pair=$("sequence");
    pair.replaceChildren();$("other").hidden=!contrast;
    for(const [side,n] of numbers.entries()){
      const key=side?"other":"summary",bad=failed[n-1];
      put(key,"#"+n+" · "+(bad?"Fail":"Pass"));
      $(key).dataset.ok=String(!bad);
      const item=report.results[n-1],card=element("div","");
      item.frames.forEach((frame,i)=>{
        const id=study.trials[n-1].order[i],action=label(id);
        const row=button("",()=>change({tab:"replay",trial:n,step:i+1}));
        row.append(element("span",action),element("b",frame));
        row.title="Order "+n+" · Step "+(i+1)+" · "+action+" → "+frame;
        row.setAttribute("aria-label",row.title);
        row.dataset.bad=String(i+1===failure(item));
        row.dataset.moved=String(Boolean(contrast)&&id!==study.trials[numbers[1-side]-1].order[i]);
        card.append(row);
      });
      pair.append(card);
    }
    put("command","node renderer.test.mjs --focus "+filter+" "+numbers.join(" "));
    const detail=contrast?"The closest change takes "+contrast.swaps+" adjacent swap"+(contrast.swaps===1?"":"s")+".":
      "Every order "+(active?"fails":"passes")+" this check.";
    put("reason",detail);
    $("contrast").disabled=!contrast;
    $("witness").disabled=!total || (total===1&&active);
    $("witness").onclick=()=>{
      const index=failed.findIndex((f,i)=>i>=state.trial&&f);
      change({trial:(index===-1?failed.indexOf(true):index)+1});
    };
    $("see").onclick=()=>change({tab:"replay",step:step||6});
  }

  function host(){
    const report=reports[state.policy];
    put("grade",report.passed+" / 720 orders pass");
    $("grade").dataset.ok=String(report.passed===720);
    $("checks").replaceChildren(...Object.entries(rules).map(([key,text])=>{
      const value=report.counts[key],line=button("",()=>change({tab:"map",filter:key}));
      line.append(element("span",text),element("b",String(value)));line.dataset.ok=String(!value);
      return line;
    }));
    put("notes","Each count is the number of orders that broke a rule. One order can break several.");
    put("export-info",state.policy==="observed"?
      "Your file contains observations only. Choose a built-in policy above to save an editable starting point.":
      "Save renderer.test.mjs below. It starts with the "+names[state.policy]+" policy and all 720 recorded orders.");
    $("first").disabled=report.passed===720;
  }

  function draw(){
    const {tab,policy,step}=state;
    const tabButtons=[...$("tabs").children];
    $("origin").textContent=local?"Local QNX capture":custom?"Local frames · Run "+(study.capture+1):"QNX 8.0 · Run "+(study.capture+1)+" · Synthetic";
    for(const el of tabButtons){
      const active=tab===el.dataset.tab;pressed(el,active);
      $(el.dataset.tab).hidden=!active;
    }
    if(tab!=="replay")plots.clear();
    for(const el of $("policies").children){
      const key=el.dataset.policy;
      el.hidden=!reports[key];
      if(el.hidden)continue;
      const passed=reports[key].passed;
      el.lastChild.textContent=passed+" / 720 pass";
      el.dataset.pass=String(passed===720);pressed(el,key===policy);
    }
    $("number").value=state.trial;
    $("prev").disabled=state.trial===1;$("next").disabled=state.trial===720;
    put("description",guidance[policy]);
    $("copy").hidden=!canShare();
    $("test").disabled=policy==="observed";
    $("test").title=policy==="observed"?"Choose a built-in policy first.":"Save an editable Node.js renderer test";
    $("offline").hidden=!actions.template;
    if(tab==="replay")trialSummary();
    if(tab==="map")map();
    if(tab==="timing"){
      $("runs").hidden=local||!!custom;
      [...$("runs").children].forEach((e,i)=>pressed(e,study.capture===i));
      timingPlot(study,trial(),step,k=>change({step:k}));
    }
    if(tab==="host")host();
    if(!timer)stamp();
  }
  function stop(){
    if(timer){clearInterval(timer);timer=null;}
    $("play").lastElementChild.textContent="Play";
    $("play").querySelector("use").setAttribute("href","#play");
  }
  function change(patch){
    if(!study)return;
    stop();message("");
    const before=state.tab;
    Object.assign(state,patch);
    if(state.tab==="timing"&&!state.step)state.step=1;
    draw();
    if(before!==state.tab)dialog.scrollTop=0;
  }
  function play(){
    if(timer){stop();stamp();return;}
    message("");state.step=0;
    $("play").lastElementChild.textContent="Pause";
    $("play").querySelector("use").setAttribute("href","#pause");
    timer=setInterval(()=>{
      state.step++;
      if(state.step>=6)stop();
      trialSummary();if(!timer)stamp();
    },950);
    trialSummary();
  }

  function bundled(){
    pending??=Promise.all(orderFiles.map(async ([file,hash])=>readOrder(data,await actions.read(file),hash)))
      .then(a=>confirmOrders(...a)).catch(error=>{pending=null;throw error;});
    return pending;
  }
  function configure(next,selection,recording=null){
    study=next;custom=recording;state=selection;local=study.capture<0;
    reports=Object.fromEntries(policies.map(p=>[p,reportFor(study,p)]));
    if(custom)reports.observed=custom;
    if(state.tab==="timing"&&state.step===0)state.step=1;
    $("status").hidden=true;$("tabs").hidden=false;$("body").hidden=false;dialog.scrollTop=0;
    draw();
  }
  async function open(params=new URLSearchParams(),raw=null,embedded=null){
    const id=++serial;
    stop();actions.pause();plots.clear();message("");
    const current=study,previous=state,recording=custom;
    study=state=reports=custom=null;
    $("tabs").hidden=true;$("body").hidden=true;$("status").hidden=false;
    put("origin","QNX 8.0");put("status","Verifying 720 reply orders…");
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;
    try{
      let selected,observed=null,view=parameters(params);
      const doc=raw===null?null:JSON.parse(raw);
      if(embedded){
        const restored=await unpackOrder(data,embedded.textContent,embedded.dataset.digest,await bundled());
        selected=restored.study;observed=restored.custom;view=restored.view;
      }else if(doc?.schema===orderSchema){
        selected=await readOrder(data,raw);
        if(selected.capture>=0)selected=(await bundled())[selected.capture];
      }else if(doc?.schema===screenSchema){
        selected=current?.hash===doc.capture_sha256?current:(await bundled()).find(r=>r.hash===doc.capture_sha256);
        if(!selected)throw Error("Unknown capture.");
        observed=readObservations(selected,doc);
        const first=observed.results.findIndex(r=>!r.pass);
        view.policy="observed";view.filter="any";
        if(first!==-1){view.trial=first+1;view.step=observed.results[first].first;}
      }else{
        if(raw!==null || params.has("run")&&!["1","2"].includes(params.get("run")))throw Error("Unknown order recording.");
        selected=(await bundled())[params.get("run")==="2"?1:0];
      }
      if(serial!==id)return;
      fromReport=Boolean(embedded);
      configure(selected,view,observed);
      if(embedded)document.title="Reply order report · ECG Replay Lab";
    }catch{
      if(serial!==id)return;
      if(current&&raw!==null){
        configure(current,previous,recording);
        message("Could not verify the selected file. The previous result is still open.");
        return;
      }
      plots.clear();study=null;$("tabs").hidden=true;$("body").hidden=true;$("status").hidden=false;
      put("status",embedded?"Could not verify this report. Rebuild it from the original files.":
        raw===null?"Could not verify the order or recording. Check the selected run and reply.":
        "Could not verify the file. Open a complete QNX order capture or a matching frames.json.");
    }
  }

  for(const el of $("tabs").children)el.onclick=()=>change({tab:el.dataset.tab});
  for(const [key,name] of Object.entries(names)){
    const b=button("",()=>change({policy:key}));
    b.dataset.policy=key;b.append(element("span",name),element("strong",""));$("policies").append(b);
  }
  for(const [key,name] of Object.entries(titles)){
    const b=button("",()=>change({filter:key}));
    b.dataset.rule=key;b.append(element("span",name),element("strong",""));$("rules").append(b);
  }
  for(let i=0;i<6;i++){
    const b=button("",()=>change({step:i+1}));
    b.append(element("span",""),element("b",""));$("events").append(b);
  }
  $("prev").onclick=()=>change({trial:Math.max(1,state.trial-1)});
  $("next").onclick=()=>change({trial:Math.min(720,state.trial+1)});
  $("number").onchange=()=>{
    const n=$("number").valueAsNumber;
    if(!Number.isInteger(n)||n<1||n>720){$("number").value=state.trial;message("Choose order 1 to 720.");return;}
    change({trial:n});
  };
  $("number").onkeydown=e=>{if(e.key==="Enter")e.target.blur();};
  $("example").onclick=()=>change({trial:defaultTrial,step:6,tab:"replay"});
  $("play").onclick=play;
  $("back").onclick=()=>change({step:Math.max(0,state.step-1)});
  $("forward").onclick=()=>change({step:Math.min(6,state.step+1)});
  $("seek").onpointerdown=stop;
  $("seek").oninput=e=>change({step:Number(e.target.value)});
  $("swap").onclick=()=>change({trial:swap(trial().order,4),step:6});
  $("fix").onclick=()=>change({policy:state.policy==="versioned"?"arrival":"versioned"});
  $("command-copy").onclick=async()=>{
    const text=$("command").textContent,id=serial;
    try{await navigator.clipboard.writeText(text);if(id===serial)message("Copied. Run it beside renderer.test.mjs.");}
    catch{if(id===serial)message(text);}
  };
  $("contrast").onclick=()=>{if(contrast)change({trial:contrast.n});};
  $("show").onclick=()=>change({tab:"replay"});
  $("first").onclick=()=>{
    const r=reports[state.policy].results,i=r.findIndex(item=>!item.pass);
    if(i>=0)change({trial:i+1,step:r[i].first,tab:"replay"});
  };
  [...$("runs").children].forEach((b,i)=>b.onclick=()=>open(new URLSearchParams({...state,run:i+1})));
  $("copy").onclick=async()=>{
    if(!canShare())return;
    stop();stamp();const id=serial,url=String(link());
    try{await navigator.clipboard.writeText(url);if(id===serial)message("Copied the selected order, policy and step.");}
    catch{if(id===serial)message(url);}
  };
  $("open").onclick=()=>{stop();stamp();$("file").click();};
  $("file").onchange=async e=>{
    const file=e.target.files[0],id=serial;
    e.target.value="";
    if(!file)return;
    try{
      if(file.size>1048576)throw Error("File too large.");
      const raw=(await file.text()).replace(/^\uFEFF/,"");
      if(id!==serial)return;
      const doc=JSON.parse(raw);
      if(![orderSchema,screenSchema].includes(doc?.schema))throw Error("Unknown file.");
      await open(new URLSearchParams(),raw);
    }catch{if(id===serial)message("Choose a QNX order capture or frames.json up to 1 MiB.");}
  };
  $("offline").onclick=async()=>{
    if(!actions.template||loading)return;
    stop();stamp();
    const id=serial,capture=study,obs=custom,view={...state};
    loading=true;$("offline").disabled=true;message("Preparing your offline report…");
    try{
      const file=await packageOrder(await actions.template(),capture,view,obs);
      if(id!==serial)return;
      actions.download(file,"Reply-order.html","text/html;charset=utf-8");
      message("Reopen Reply-order.html offline to verify this experiment.");
    }catch{if(id===serial)message("Could not prepare the report. Reload the lab and try again.");}
    finally{loading=false;$("offline").disabled=false;}
  };
  function save(id,file,type,build){
    $(id).onclick=()=>{stop();stamp();actions.download(build(study,reports[state.policy]),file,type);};
  }
  save("receipt","qnx-order.json","application/json",s=>s.text);
  save("trace","order.trace.json","application/json",orderTrace);
  save("frames","frames.json","application/json",observations);
  save("junit","reply-order.xml","application/xml",orderJUnit);
  save("csv","reply-order.csv","text/csv;charset=utf-8",orderCSV);
  save("test","renderer.test.mjs","text/javascript;charset=utf-8",(s,r)=>orderTest(s,r.policy));
  $("launch").disabled=false;$("launch").onclick=()=>open();
  $("close").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{
    ++serial;stop();plots.clear();study=state=reports=custom=null;actions.stamp();
  });
  document.addEventListener("visibilitychange",()=>{if(document.hidden&&timer){stop();stamp();}});
  return {open};
}
