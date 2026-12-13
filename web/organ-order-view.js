import {button,element,pressed} from "./organ-panel.js";
import {mountFrameDiff} from "./organ-order-diff.js";
import {mountPatch} from "./organ-order-patch-view.js";
import {mountRollover} from "./organ-order-wrap-view.js";
import {readRolloverProof,rolloverFile} from "./organ-order-wrap-proof.js";
import {defaultProbes} from "./organ-order-wrap-tools.js";
import {compareBuilds,patchFile,readPatchProof,shiftedPaint,shiftedTrial} from "./organ-order-patch.js";
import {readFrameProof,frameDiffFile} from "./organ-order-case.js";
import {orderFiles,panelNames,policies,policyNames,rules,defaultTrial,reportFor,readOrder,readObservations,
  orderSchema,screenSchema,holdOnePaint,observations,confirmOrders,closestChange,swap} from "./organ-order.js";
import {orderTabs,packageOrder,unpackOrder} from "./organ-order-report.js";
import {orderCSV,orderJUnit,orderTest,orderTrace} from "./organ-order-tools.js";
import {readReferences,referenceFile,compareScreens} from "./organ-order-reference.js";
import {orderCTest} from "./organ-order-c.js";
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
  const hold=p.get("scenario")==="hold";
  const shifted=p.get("scenario")==="shift";
  if(p.has("scenario")&&!hold&&!shifted||p.has("build")&&(!shifted||!["before","after"].includes(p.get("build"))))
    throw Error("Unknown host scenario.");
  const tab=p.get("tab")??(shifted?"patch":hold?"host":"replay"),patch=tab==="patch";
  const wrap=tab==="wrap";
  const policy=p.get("policy")??(shifted||hold?"observed":patch?"batch":wrap?"versioned":"arrival");
  const trial=integer("trial",1,720,shifted&&p.get("build")!=="before"?shiftedTrial:defaultTrial);
  const step=integer("step",0,6,hold||shifted?5:6),filter=p.get("filter")??(shifted?"any":"stale");
  if(!(policies.includes(policy)||(hold||shifted)&&policy==="observed")||!orderTabs.includes(tab)||!Object.hasOwn(titles,filter))
    throw Error("Invalid order options.");
  const driver=p.get("driver")??(patch||wrap?"c":"node");
  if(!["node","c"].includes(driver))throw Error("Invalid test language.");
  const against=p.get("against")??"versioned";
  if(!policies.includes(against))throw Error("Invalid reference.");
  if(patch&&(hold||step===0||against!=="versioned"||(shifted?policy!=="observed":!["batch","versioned"].includes(policy))))
    throw Error("Choose either version of the QNX patch.");
  const organ=p.get("organ");
  if(p.has("organ")&&!panelNames.includes(organ))throw Error("Unknown organ.");
  if(wrap){
    const guard=p.get("guard")??"plain";
    if(!Object.hasOwn(defaultProbes,guard)||policy!=="versioned"||driver!=="c"||against!=="versioned"||
      !step||filter!=="stale"||hold||shifted||p.has("candidate")||p.has("from")!==p.has("to"))
      throw Error("Choose a recorded counter test.");
    const [a,b]=defaultProbes[guard];
    return {tab,trial,step,policy,filter,driver,against,guard,start:integer("start",0,255,255),
      from:integer("from",0,255,a),to:integer("to",0,255,b)};
  }
  const settings={};
  for(const [key,lo,hi] of [["layer",0,1],["tint",0,1],["zoom",0,1],["depth",-45,50]]){
    if(p.has(key))settings[key]=integer(key,lo,hi);
  }
  return {policy,trial,step,tab,filter,...settings,...(organ?{organ}:{}),...(hold||shifted?{scenario:p.get("scenario")}:{}),...(driver==="c"?{driver}:{}),...(patch||p.has("against")?{against}:{})};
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
  let referenceText,references,frameText,frameProof,pending,serial=0,study,custom,reports,local,state,timer,contrast,loading,fromReport;
  let library,patchText,patchProof,pair,wrapProof,wrapPending,wrapSaved;
  const plots=screenPlots(data,panels);
  const chart=orderMap(trial=>change({trial}));
  const message=text=>put("message",text);
  const diff=mountFrameDiff(data,{change,message,settings(patch){
    Object.assign(state,patch);if(!timer)stamp();
  },download:actions.download,stop(){stop();stamp();}});
  function selectBuild(side){
    if(pair){
      pair={...pair,side};
      reports.observed=custom=pair[side];state.policy="observed";
    }else state.policy=side==="before"?"batch":"versioned";
  }
  const patchLab=mountPatch({data,change,message,download:actions.download,playBoth,
    pause(){stop();stamp();},
    choose(side,focus={}){selectBuild(side);change(focus);},
    run(i){
      if(i===study.capture)return;
      if(state.scenario==="shift"){
        const next=shiftedPaint(library[i],pair.side);
        configure(library[i],{...state},next[next.side],next);
      }else if(!pair)configure(library[i],{...state});
    },
    example(){
      const next=shiftedPaint(study);
      configure(study,parameters(new URLSearchParams("scenario=shift")),next.after,next);
    },
    reset(){startPatch(true);},
    compare(docs){
      const target=library.find(r=>docs.every(doc=>doc?.capture_sha256===r.hash));
      if(!target)throw Error("No matching capture.");
      const [before,after]=docs.map(d=>readObservations(target,d));
      const {summary,example}=compareBuilds(target,before,after,references[target.capture].versioned);
      const side=summary.after.screens?"after":"before",loaded={before,after,side};
      configure(target,{tab:"patch",policy:"observed",driver:"c",filter:"any",against:"versioned",
        trial:example?.trial??defaultTrial,step:example?.step??6},loaded[side],loaded);
    }
  });
  function verifyWrap(){
    wrapPending??=actions.read(rolloverFile).then(raw=>readRolloverProof(library,raw))
      .then(verified=>{wrapProof=verified;}).catch(e=>{wrapPending=null;throw e;});
    return wrapPending;
  }
  function playWrap(){
    if(timer){stop();stamp();return;}
    message("");
    let index=0;
    const tick=()=>{
      const old=state.start;
      state.start=index<6?254:255;
      if(state.from===old&&state.to===(old+1)%256){
        state.from=state.start;state.to=(state.start+1)%256;
      }
      state.step=index%6+1;
      if(++index===12)stop();
      draw();
    };
    timer=setInterval(tick,700);
    tick();
  }
  const wrapLab=mountRollover({data,change,message,download:actions.download,play:playWrap,
    pause(){stop();stamp();},
    run(i){
      if(i!==study.capture&&state.guard!=="imported")configure(library[i],{...state});
    },
    choose(target,patch){
      const next={...state,...patch};
      if(!Object.hasOwn(patch,"candidate"))delete next.candidate;
      if(target!==study)configure(target,next);
      else {state=next;change({});}
    }
  });
  async function startWrap(){
    if(!study||local||custom||state.tab==="wrap")return;
    const id=serial,previous=state.tab;
    stop();
    try{
      if(!wrapProof)await verifyWrap();
      if(id!==serial||!study||state.tab!==previous)return;
      const selection=wrapSaved?.study===study?wrapSaved.view:parameters(new URLSearchParams("tab=wrap"));
      configure(study,{...selection,trial:state.trial,step:state.step||6});
    }catch{if(id===serial)message("Could not verify the QNX counter results. Reload to retry.");}
  }
  function startPatch(reset=false){
    if(!study||local)return;
    if(!reset&&pair){
      change({tab:"patch",against:"versioned",policy:"observed",step:state.step||6});return;
    }
    if(custom&&!reset&&state.scenario!=="hold")return;
    const example=reset||state.scenario==="hold"||state.tab==="wrap";
    const step=!example&&["batch","versioned"].includes(state.policy)?state.step||6:6;
    configure(study,{tab:"patch",trial:example?defaultTrial:state.trial,step,filter:"stale",
      policy:!example&&state.policy==="versioned"?"versioned":"batch",driver:"c",against:"versioned"});
  }
  const trial=()=>study.trials[state.trial-1];
  const result=()=>reports[state.policy].results[state.trial-1];
  const link=()=>actions.locationFor(new URLSearchParams({test:"order",run:study.capture+1,...state,
    ...(state.scenario==="shift"?{build:pair.side}:{})}));
  const canShare=()=>!local&&!state.candidate&&(!custom||state.scenario==="hold"||state.scenario==="shift");
  function stamp(){
    if(!study||!dialog.open)return;
    if(fromReport&&!canShare())actions.stamp(actions.locationFor(new URLSearchParams("local")));
    else actions.stamp(canShare()?link():null);
  }

  function trialSummary(){
    const t=trial(),r=result(),step=state.step;
    const word=step?r.frames[step-1]:"AAA";
    plots.show(study,word);
    const delayed=state.scenario==="hold"&&state.policy==="observed";
    const late=(delayed||state.scenario==="shift"&&state.policy==="observed")&&
      r.frames[4]!==t.screens.versioned[4];
    const [heading,why,ok]=late&&step===5?
      ["One update behind","All three B replies arrived. The host still shows A. QNX Frame + revision shows B.",false]:
      late&&step===6?
      ["Back in sync","Both now show B. A final screen check alone would miss the delayed update.",true]:verdict(r,step);
    $("outcome").dataset.ok=String(ok);
    put("state",heading);put("why",why);
    put("fix",pair&&state.policy==="observed"?"Show QNX frame":pair&&state.policy==="versioned"?"Show build":
      delayed?"Show QNX frame":state.policy==="versioned"?
      (state.scenario==="hold"?"Show delay":"Compare each reply"):"Try frame + revision");
    put("progress",step+" / 6");
    $("seek").value=step;
    $("seek").setAttribute("aria-valuetext",step?"Reply "+step+" of 6, "+label(t.order[step-1]):"Starting frame A");
    $("back").disabled=step===0;$("forward").disabled=step===6;
    for(const [i,b] of [...$("events").children].entries()){
      const id=t.order[i],issues=r.steps[i];
      const frame=r.frames[i];
      b.dataset.bad=String(issues.length>0 || late&&i===4);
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
    put("command",(state.driver==="c"?"./renderer":"node renderer.test.mjs")+" --focus "+filter+" "+numbers.join(" "));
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

  function compareNative(current){
    $("reference").hidden=local;
    if(local)return;
    const key=state.against??"versioned";
    const {report,row}=references[study.capture][key];
    const {first,changed,orders}=compareScreens(current,report);
    $("baseline").value=key;
    const delta=changed===1?"1 of 4,320 screens differs":changed.toLocaleString("en-US")+
      " of 4,320 screens differ in "+orders+(orders===1?" order":" orders");
    put("distance",first?delta:"All 4,320 screens match this reference.");
    $("distance").dataset.same=String(!first);
    $("diverge").hidden=!first;
    $("side").onclick=()=>{
      const i=panelNames.indexOf(state.organ??"lungs");
      const focus=first&&first.visible[i]===first.reference[i]?
        panelNames.find((_,j)=>first.visible[j]!==first.reference[j]):null;
      change({tab:"diff",...(first?{trial:first.trial,step:first.step}:{}),...(focus?{organ:focus}:{})});
    };
    if(first){
      put("diverge","Replay #"+first.trial+" · "+first.step+"/6   "+first.visible+" vs "+first.reference);
      $("diverge").title="Replay the first difference. The current renderer is on the left, the QNX C reference on the right.";
      $("diverge").onclick=()=>change({trial:first.trial,step:first.step,tab:"replay"});
    }
    put("proof-info","QNX 8.0.0 · x86_64 · Run "+(study.capture+1)+" · "+names[key]+
      ". The source and all 4,320 screens match the recording. Comparison JUnit checks both the four rules and the selected reference.");
    put("stdout","$ ./renderer --save frames.json\n"+row.stdout+"Exit "+row.exit+" · ELF SHA-256\n"+row.guest_elf_sha256);
    $("ref-code").onclick=()=>actions.download(orderCTest(study,key),"reference.c","text/plain;charset=utf-8");
    $("ref-frames").onclick=()=>actions.download(observations(study,report),"reference-frames.json","application/json");
    $("ref-junit").onclick=()=>actions.download(orderJUnit(study,current,{report,row}),"comparison.xml","application/xml");
    $("ref-proof").onclick=()=>actions.download(referenceText,referenceFile,"application/json");
  }

  function host(){
    const report=reports[state.policy];
    compareNative(report);
    put("grade",report.passed+" / 720 orders pass");
    $("grade").dataset.ok=String(report.passed===720);
    $("checks").replaceChildren(...Object.entries(rules).map(([key,text])=>{
      const value=report.counts[key],line=button("",()=>change({tab:"map",filter:key}));
      line.append(element("span",text),element("b",String(value)));line.dataset.ok=String(!value);
      return line;
    }));
    const hold=state.scenario==="hold";
    const demo=hold&&state.policy==="observed";
    $("hold").hidden=local||!!custom&&!hold;
    put("hold",hold?"End example":"Delay one update");
    $("normal-hint").hidden=demo;$("demo-hint").hidden=!demo;
    $("driver").hidden=demo;$("test").hidden=demo;
    $("first").hidden=demo;
    put("notes",demo?"The last screen is correct in all 720 orders. Order 36 misses the fifth update.":
      "Each count is the number of orders that broke a rule. One order can break several.");
    const native=state.driver==="c";
    for(const b of $("driver").children)pressed(b,b.dataset.driver===(state.driver??"node"));
    put("adapter",native?"create_renderer() and deliver()":"createRenderer()");
    put("instructions",native?"cc -std=c11 renderer.c -o renderer\n./renderer --save frames.json":
      "node renderer.test.mjs --save frames.json");
    put("export-info",state.policy==="observed"?
      "Your file contains observations only. Choose a built-in policy above to save an editable starting point.":
      "Save "+(native?"renderer.c (C11 or C++17)":"renderer.test.mjs")+" below. The file includes the "+
        names[state.policy]+" policy and all 720 recorded orders.");
    $("first").disabled=report.passed===720;
  }

  function draw(){
    const {tab,policy,step}=state;
    const tabButtons=[...$("tabs").children];
    const hold=state.scenario==="hold";
    dialog.dataset.tab=tab;
    const patch=tab==="patch",wrap=tab==="wrap",paired=tab==="diff"||patch||wrap;
    for(const id of ["ow-runs","ow-load","ow-kit"])document.getElementById(id).hidden=!wrap;
    const available=!local&&(!custom||hold||!!pair);
    $("test").hidden=paired||hold&&policy==="observed";
    for(const id of ["op-files","op-kit"])document.getElementById(id).hidden=!patch;
    document.getElementById("op-reset").hidden=true;
    document.getElementById("op-equal").hidden=!patch||!!pair;
    document.getElementById("od-patch").hidden=tab!=="diff"||!available;
    document.getElementById("od-patch").textContent=pair?"Compare builds":"Test a fix";
    $("open").hidden=patch||wrap;
    $("compare").hidden=local;
    $("policies").hidden=paired;
    $("example").hidden=paired;
    document.getElementById("od-delay").hidden=tab!=="diff"||!!custom||hold;
    document.getElementById("od-grade").hidden=tab!=="diff";
    $("junit").textContent=wrap?"Counter JUnit":patch?(pair?.side==="after"||policy==="versioned"?"After JUnit":"Before JUnit"):
      tab==="diff"?"Comparison JUnit":"JUnit";
    $("origin").textContent=state.scenario==="shift"?"Simulated builds · Run "+(study.capture+1):pair?"Local builds · Run "+(study.capture+1):hold?"Simulated delay · Run "+(study.capture+1):local?"Local QNX capture":custom?"Local frames · Run "+(study.capture+1):"QNX 8.0 · Run "+(study.capture+1)+" · Synthetic";
    for(const el of tabButtons){
      el.hidden=local&&el.dataset.tab==="diff"||el.dataset.tab==="patch"&&!available||
        el.dataset.tab==="wrap"&&(local||!!custom);
      const active=tab===el.dataset.tab;pressed(el,active);
      $(el.dataset.tab).hidden=!active;
    }
    if(tab!=="replay"&&!patch&&!wrap)plots.clear();
    if(!wrap)wrapLab.clear();
    if(tab!=="diff")diff.clear();
    if(!patch)patchLab.clear();
    const holder=wrap?document.getElementById("ow-preview"):patch?document.getElementById("op-preview"):$("replay");
    if($("models").parentNode!==holder)holder.prepend($("models"));
    for(const el of $("policies").children){
      const key=el.dataset.policy;
      el.hidden=!reports[key];
      if(el.hidden)continue;
      if(key==="observed")el.firstChild.textContent=pair?(pair.side==="before"?"Before":"After"):hold?"Delayed paint":names[key];
      const passed=reports[key].passed;
      el.lastChild.textContent=passed+" / 720 pass";
      el.dataset.pass=String(passed===720);pressed(el,key===policy);
    }
    $("number").value=state.trial;
    $("prev").disabled=state.trial===1;$("next").disabled=state.trial===720;
    put("description",pair&&policy==="observed"?
      (state.scenario==="shift"?"Simulated late paint · ":"Local frames · ")+(pair.side==="before"?"Before":"After"):
      hold&&policy==="observed"?
      "The host waits one extra reply before painting B in order 36.":guidance[policy]);
    $("copy").hidden=!canShare();
    $("test").disabled=policy==="observed";
    put("download-name",state.driver==="c"?"Save C test":"Save Node test");
    $("test").title=policy==="observed"?"Choose a built-in policy first.":
      state.driver==="c"?"Save one editable C11 / C++17 source file":"Save an editable Node.js renderer test";
    $("offline").hidden=!actions.template;
    if(tab==="replay")trialSummary();
    if(wrap){
      put("description","B follows A. Can an 8-bit guard handle 255 → 0?");
      const visible=wrapLab.show({study,state,proof:wrapProof,studies:library,playing:!!timer});
      plots.show(study,visible);
    }
    if(patch){
      const visible=patchLab.show({study,state,references,proof:patchProof,proofText:patchText,pair,playing:!!timer});
      plots.show(study,visible);
    }
    if(tab==="diff"){
      const report=reports[state.policy],reference=references[study.capture][state.against??"versioned"];
      const {changed,orders}=compareScreens(report,reference.report);
      const grade=document.getElementById("od-grade");
      grade.textContent=report.passed+" / 720 pass the four rules";
      grade.dataset.ok=String(report.passed===720);
      put("description",changed===0?"All 4,320 screens match QNX C":
        changed===1?"1 mismatch in 4,320 screens":changed.toLocaleString("en-US")+" mismatches in "+orders+(orders===1?" order":" orders"));
      diff.show({study,state,report,reference,custom,side:pair?.side,proof:frameProof[study.capture],proofText:frameText});
    }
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
    if(timer){clearInterval(timer);timer=null;patchLab.pause();wrapLab.stop();}
    $("play").lastElementChild.textContent="Play";
    $("play").querySelector("use").setAttribute("href","#play");
    const b=document.getElementById("od-play");
    b.querySelector("use").setAttribute("href","#play");b.lastElementChild.textContent="Replay";
  }
  function change(patch){
    if(!study)return;
    stop();message("");
    const before=state.tab;
    if(before==="wrap"&&patch.tab&&patch.tab!==before){
      wrapSaved={study,view:{...state}};
      for(const k of ["candidate","guard","start","from","to"])delete state[k];
    }
    Object.assign(state,patch);
    if(state.tab==="timing"&&!state.step)state.step=1;
    draw();
    if(before!==state.tab)dialog.scrollTop=0;
  }
  // Both builds get the same six inputs at the same demonstration pace.
  // Captured nanosecond clocks remain available from the MsgSend control.
  function playBoth(){
    if(timer){stop();stamp();return;}
    message("");
    let index=0;
    const tick=()=>{
      selectBuild(index<6?"before":"after");
      state.step=index%6+1;
      if(++index===12)stop();
      draw();
    };
    timer=setInterval(tick,1000);
    tick();
  }
  function play(){
    if(timer){stop();stamp();return;}
    message("");state.step=0;
    const paired=state.tab==="diff";
    const btn=paired?document.getElementById("od-play"):$("play");
    btn.lastElementChild.textContent="Pause";
    btn.querySelector("use").setAttribute("href","#pause");
    timer=setInterval(()=>{
      state.step++;
      if(state.step>=6||paired&&state.step===diff.first())stop();
      if(paired)draw();
      else{trialSummary();if(!timer)stamp();}
    },950);
    if(paired)draw();else trialSummary();
  }

  function bundled(){
    pending??=Promise.all(orderFiles.map(async ([file,hash])=>readOrder(data,await actions.read(file),hash)))
      .then(async a=>{
        const pair=confirmOrders(...a);
        referenceText=await actions.read(referenceFile);
        references=await readReferences(pair,referenceText);
        frameText=await actions.read(frameDiffFile);
        frameProof=await readFrameProof(pair,references,frameText);
        patchText=await actions.read(patchFile);
        patchProof=await readPatchProof(pair,references,patchText);
        library=pair;
        return pair;
      }).catch(error=>{pending=null;throw error;});
    return pending;
  }
  function configure(next,selection,recording=null,comparison=null){
    stop();message("");pair=comparison;
    if(state?.tab==="wrap"&&selection.tab!=="wrap")wrapSaved={study,view:{...state}};
    $("evidence").hidden=true;$("details").setAttribute("aria-expanded","false");
    put("details","Inspect run");
    study=next;custom=recording;state=selection;local=study.capture<0;
    if((state.tab==="diff"||state.tab==="patch")&&local)state.tab="host";
    reports=Object.fromEntries(policies.map(p=>[p,reportFor(study,p)]));
    if(custom)reports.observed=custom;
    if(state.tab==="timing"&&state.step===0)state.step=1;
    $("status").hidden=true;$("tabs").hidden=false;$("body").hidden=false;dialog.scrollTop=0;
    draw();
  }
  async function open(params=new URLSearchParams(),raw=null,embedded=null){
    const id=++serial;
    stop();actions.pause();plots.clear();diff.clear();message("");
    const current=study,previous=state,recording=custom,priorPair=pair;
    wrapLab.clear();wrapSaved=null;
    study=state=reports=custom=null;
    $("tabs").hidden=true;$("body").hidden=true;$("status").hidden=false;
    put("origin","QNX 8.0");put("status","Verifying 720 reply orders…");
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;
    try{
      let selected,observed=null,comparison=null,view=parameters(params);
      const doc=raw===null?null:JSON.parse(raw);
      if(embedded){
        const restored=await unpackOrder(data,embedded.textContent,embedded.dataset.digest,await bundled(),undefined,references);
        selected=restored.study;observed=restored.custom;view=restored.view;comparison=restored.pair;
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
        if(view.scenario==="hold")observed=holdOnePaint(selected);
        if(view.scenario==="shift"){
          comparison=shiftedPaint(selected,params.get("build")??"after");observed=comparison[comparison.side];
        }
      }
      if(serial!==id)return;
      if(view.tab==="wrap")await verifyWrap();
      if(serial!==id)return;
      fromReport=Boolean(embedded);
      configure(selected,view,observed,comparison);
      if(embedded)document.title="Reply order report · ECG Replay Lab";
    }catch{
      if(serial!==id)return;
      if(current&&raw!==null){
        configure(current,previous,recording,priorPair);
        message("Could not verify the selected file. The previous result is still open.");
        return;
      }
      plots.clear();study=null;$("tabs").hidden=true;$("body").hidden=true;$("status").hidden=false;
      put("status",embedded?"Could not verify this report. Rebuild it from the original files.":
        raw===null?"Could not verify the order or recording. Check the selected run and reply.":
        "Could not verify the file. Open a complete QNX order capture or a matching frames.json.");
    }
  }

  for(const key of policies){
    const opt=element("option",names[key]);opt.value=key;$("baseline").append(opt);
  }
  $("baseline").onchange=()=>change({against:$("baseline").value});
  $("details").onclick=()=>{
    const open=$("evidence").hidden;
    $("evidence").hidden=!open;$("details").setAttribute("aria-expanded",String(open));
    put("details",open?"Hide run":"Inspect run");
  };
  for(const el of $("driver").children)el.onclick=()=>change({driver:el.dataset.driver});
  for(const el of $("tabs").children)el.onclick=()=>{
    if(el.dataset.tab==="patch"){if(state.tab!=="patch")startPatch();return;}
    if(el.dataset.tab==="wrap"){startWrap();return;}
    change({tab:el.dataset.tab});
  };
  document.getElementById("od-patch").onclick=()=>startPatch();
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
  document.getElementById("od-play").onclick=play;
  document.getElementById("od-delay").onclick=()=>open(new URLSearchParams({tab:"diff",scenario:"hold",run:study.capture+1}));
  $("compare").onclick=()=>change({tab:"diff"});
  $("back").onclick=()=>change({step:Math.max(0,state.step-1)});
  $("forward").onclick=()=>change({step:Math.min(6,state.step+1)});
  $("seek").onpointerdown=stop;
  $("seek").oninput=e=>change({step:Number(e.target.value)});
  $("swap").onclick=()=>change({trial:swap(trial().order,4),step:6});
  $("fix").onclick=()=>change({policy:state.policy==="versioned"?
    (state.scenario==="hold"||pair?"observed":"arrival"):"versioned"});
  $("hold").onclick=()=>{
    if(local||custom&&state.scenario!=="hold")return;
    const next={tab:"host",run:study.capture+1,driver:state.driver??"node"};
    if(state.scenario==="hold")next.policy="versioned";
    else next.scenario="hold";
    open(new URLSearchParams(next));
  };
  $("command-copy").onclick=async()=>{
    const text=$("command").textContent,id=serial;
    try{await navigator.clipboard.writeText(text);if(id===serial)message(state.driver==="c"?"Copied. Run it after compiling renderer.c.":"Copied. Run it beside renderer.test.mjs.");}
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
    stop();if(state.tab==="diff")diff.resetSample();stamp();const id=serial,url=String(link());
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
      await open(new URLSearchParams({driver:state.driver??"node",against:state.against??"versioned"}),raw);
    }catch{if(id===serial)message("Choose a QNX order capture or frames.json up to 1 MiB.");}
  };
  $("offline").onclick=async()=>{
    if(!actions.template||loading)return;
    stop();if(state.tab==="diff")diff.resetSample();stamp();
    const id=serial,capture=study,obs=custom,view={...state},comparison=pair;
    loading=true;$("offline").disabled=true;message("Preparing your offline report…");
    try{
      const file=await packageOrder(await actions.template(),capture,view,obs,undefined,references,comparison);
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
  $("junit").onclick=()=>{
    stop();stamp();
    if(state.tab==="wrap"){actions.download(wrapLab.junit(),"counter.xml","application/xml");return;}
    const reference=["diff","patch"].includes(state.tab)?references[study.capture][state.against??"versioned"]:null;
    actions.download(orderJUnit(study,reports[state.policy],reference),reference?"comparison.xml":"reply-order.xml","application/xml");
  };
  save("csv","reply-order.csv","text/csv;charset=utf-8",orderCSV);
  $("test").onclick=()=>{
    stop();stamp();
    if(state.driver==="c")actions.download(orderCTest(study,state.policy),"renderer.c","text/plain;charset=utf-8");
    else actions.download(orderTest(study,state.policy),"renderer.test.mjs","text/javascript;charset=utf-8");
  };
  $("launch").disabled=false;$("launch").onclick=()=>open();
  const launchPatch=document.getElementById("op-launch");
  launchPatch.disabled=false;
  launchPatch.onclick=()=>open(new URLSearchParams("tab=patch"));
  $("close").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{
    ++serial;stop();plots.clear();diff.clear(true);patchLab.clear();wrapLab.clear();wrapSaved=null;
    study=state=reports=custom=pair=null;actions.stamp();
  });
  document.addEventListener("visibilitychange",()=>{if(document.hidden&&timer){stop();stamp();}});
  return {open};
}
