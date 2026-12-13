// The reference is a recorded QNX C screen history. Both anatomical views
// and the optional waveform exploration are reconstructed on this host.
import {channels,samples} from "./organ-data.js";
import {element,button,pressed} from "./organ-panel.js";
import {panelNames,policies,policyNames,defaultTrial} from "./organ-order.js";
import {caseSource,frameCase,frameDiffFile} from "./organ-order-case.js";
import {label} from "./organ-order-plots.js";

const $=key=>document.getElementById("od-"+key);
const put=(key,text)=>{$(key).textContent=text;};
const tones=["#ffb47e","#7dedd0"];
const config={
  lungs:{modes:["Airways","Surface"],metric:"Left volume",field:"left_ml",digits:1},
  heart:{modes:["Cutaway","Surface"],metric:"Aortic pressure",field:"ao_mmhg",digits:4},
  brain:{modes:["Section","Vessels"],metric:"Cerebral pressure",field:"bed_mmhg",digits:5}
};

async function scenePair(key,hosts,data,probe){
  if(key==="brain"){
    const {mountTheatreBrains}=await import("./replay-theatre-brain.js");
    const scene=await mountTheatreBrains({previous:hosts[0],next:hosts[1],onProbe:probe});
    return {render(){},layer:side=>scene.setView(side?"vessels":"section"),
      plane:scene.setPlane,reset:scene.reset,dispose:scene.dispose};
  }
  const scenes=[];
  const sync=i=>(pos,zoom)=>scenes[1-i]?.setView(pos,zoom);
  if(key==="heart"){
    const {createPumpHeart}=await import("./pump-heart.js");
    for(const [i,host] of hosts.entries()){
      const scene=createPumpHeart(host,null,{zoom:1,aorticOnly:true,tissueTexture:true,onView:sync(i)});
      scene.setCase(data.pulse.heart.beats[7]);
      scenes.push(scene);
    }
  }else{
    const {mountLungs}=await import("./organ-lungs.js");
    const pair=await Promise.allSettled(hosts.map((host,i)=>mountLungs(host,sync(i))));
    for(const result of pair)if(result.status==="fulfilled")scenes.push(result.value);
    if(scenes.length!==2){
      scenes.forEach(scene=>scene.dispose());
      throw Error("Could not load both lung models.");
    }
  }
  return {
    render(i,row,run,tint){
      if(key==="heart")scenes[i].seek(row.time_ms);
      else scenes[i].seek(row,run.preset,tint);
    },
    layer(side){
      for(const scene of scenes){
        if(key==="heart")scene.setMode(side?"surface":"section");
        else scene.showAirways(!side);
      }
    },
    reset(){scenes.forEach(scene=>scene.reset());},
    dispose(){scenes.forEach(scene=>scene.dispose());}
  };
}

// Draw the full two recorded signals. A and B can have distinct timestamps
// on the very same curve. Only a deliberate preview aligns their cursors.
function wave(canvas,series,at,start,end){
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)return;
  const scale=Math.min(devicePixelRatio,2.5);
  if(canvas.width!==Math.round(w*scale)||canvas.height!==Math.round(h*scale)){
    canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
  }
  const ctx=canvas.getContext("2d");
  ctx.setTransform(scale,0,0,scale,0,0);ctx.clearRect(0,0,w,h);
  const all=series.flatMap(rows=>rows.slice(start,end+1)),a=Math.min(...all),b=Math.max(...all);
  const digits=b-a<.005?5:b-a<.5?3:b-a<6?2:0;
  const unit=10**digits,lo=Math.floor(a*unit)/unit,hi=Math.ceil(b*unit)/unit;
  const step=Number(canvas.dataset.ms),left=digits?60:38;
  canvas.dataset.left=String(left);
  const x=i=>left+(w-10-left)*(i-start)/(end-start),y=v=>9+(h-31)*(hi-v)/(hi-lo||1);
  ctx.font="11px Consolas,monospace";ctx.textBaseline="middle";ctx.textAlign="right";
  for(const v of [lo,(lo+hi)/2,hi]){
    ctx.fillStyle="#27414e";ctx.fillRect(x(start),y(v),x(end)-x(start),.7);
    ctx.fillStyle="#a1b9c5";ctx.fillText(v.toFixed(digits||Number(!Number.isInteger(v))),x(start)-6,y(v));
  }
  const ticks=w<480?2:5;
  for(let i=0;i<=ticks;i++){
    const k=start+Math.round((end-start)*i/ticks);
    ctx.fillStyle="#253e4d";ctx.fillRect(x(k),y(hi),.7,y(lo)-y(hi));
    ctx.fillStyle="#a1b9c5";ctx.textAlign=i===0?"left":i===ticks?"right":"center";
    ctx.fillText(k*step+(i===ticks?" ms":""),x(k),h-7);
  }
  for(const i of [1,0]){
    ctx.strokeStyle=tones[i];ctx.lineWidth=i?2.2:1.8;
    ctx.setLineDash(i?[]:[6,4]);ctx.beginPath();
    ctx.moveTo(x(start),y(series[i][start]));
    for(let k=start+1;k<=end;k++)ctx.lineTo(x(k),y(series[i][k]));
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for(const [i,k] of at.entries()){
    const px=x(k),py=y(series[i][k]);
    ctx.fillStyle=tones[i];ctx.globalAlpha=.65;
    ctx.fillRect(px-.55,1,1.1,y(lo)+3);ctx.globalAlpha=1;
    ctx.beginPath();ctx.arc(px,py,i?3.5:5.8,0,Math.PI*2);
    ctx.strokeStyle=i?"#0a222e":"#091822";ctx.lineWidth=1.4;ctx.fill();ctx.stroke();
  }
}

function card(i,change){
  const box=element("div",""),head=element("div",""),flag=element("b",""),tab=element("span",i?"QNX C":"Host");
  const select=element("select",""),stage=element("div",""),values=element("div","");
  const mark=element("strong",""),info=element("span",""),digits=element("span",""),unit=element("small","");
  const frame=element("b",""),metric=element("small","");
  box.className="od-card";head.className="od-side";stage.className="stage";values.className="od-value";
  select.id=i?"od-reference":"od-current";select.setAttribute("aria-label",i?"QNX C reference policy":"Host renderer");
  for(const key of i?policies:[...policies,"observed"]){
    const option=element("option",policyNames[key]??"Your renderer");option.value=key;select.append(option);
  }
  select.onchange=()=>change({[i?"against":"policy"]:select.value});
  flag.className="od-word";frame.className="od-frame";
  head.append(tab,select,flag);mark.append(metric,digits,unit);values.append(mark,info);
  stage.append(frame);box.append(head,stage,values);$("pair").append(box);
  return {box,select,stage,flag,frame,info,digits,unit,metric};
}

export function mountFrameDiff(data,actions){
  const {change,stop,message,download}=actions;
  const sides=[card(0,change),card(1,change)];
  const graph=$("chart"),lab=document.getElementById("or-diff");
  const records={lungs:[data.ventilation.symmetric,data.ventilation.obstructed],
    heart:[data.pulse.heart,data.pulse.heart],brain:[data.pulse.high,data.pulse.low]};
  const views=new Map();
  let active,key,context,signals,selection,mode=0,preview=null,animation=0,drag=null;
  const current=()=>views.get(key);
  const plane=$("plane").querySelector("input");
  let tint=true,zoom=false,start=0,end=0;
  const reply=()=>context.state.step;
  const stateAt=(values,j)=>j?values[j-1]:"AAA";
  function probe(hit){
    if(key!=="brain"||!active)return;
    put("scene",hit?hit.label+" · "+hit.coordinates.map(n=>n.toFixed(1)).join(" / ")+" mm":
      "Shared atlas · Click tissue to identify it · Synthetic pressure");
  }
  function attach(){
    if(views.has(key))return views.get(key);
    const name=key,hosts=sides.map(({stage})=>{
      const host=element("div","");host.className="organ";host.hidden=true;stage.append(host);return host;
    });
    const view={hosts};views.set(name,view);
    scenePair(name,hosts,data,probe).then(scene=>{
      if(views.get(name)!==view){scene.dispose();return;}
      view.scene=scene;
      if(active&&key===name){scene.layer(mode);scene.plane?.(Number(plane.value));render();}
    }).catch(()=>{
      if(views.get(name)!==view)return;
      view.failed=true;
      if(active&&key===name)put("scene","Anatomy unavailable. Recorded values and tests are still available.");
    });
    return view;
  }
  function chooseLayer(i){
    mode=i;
    [...$("layers").children].forEach((el,j)=>pressed(el,i===j));
    $("plane").hidden=key!=="brain"||i!==0;
    $("tint").hidden=key!=="lungs";
    current()?.scene?.layer(i);
  }
  function bounds(){
    const pos=selection.map(s=>s.record.shown.index),radius=key==="lungs"?6:3;
    start=zoom?Math.max(0,Math.min(...pos)-radius):0;
    end=zoom?Math.min(signals[0].length-1,Math.max(...pos)+radius):signals[0].length-1;
    const step=channels[key].step;
    graph.setAttribute("aria-valuemin",String(start*step));
    graph.setAttribute("aria-valuemax",String(end*step));
    pressed($("zoom"),zoom);put("zoom",zoom?"Full cycle":"Zoom in");
  }
  function render(){
    if(!active)return;
    const {field,digits}=config[key],{step,units}=channels[key];
    const at=selection.map(({record})=>preview??record.shown.index);
    const gap=signals[0][at[0]]-signals[1][at[1]];
    const projection=key==="lungs"&&current().hosts.some(host=>host.dataset.renderer==="projection");
    $("tint").disabled=projection;
    const highlight=key==="lungs"&&tint&&!projection?Math.min(.94,Math.abs(gap)/155):0;
    if(key==="lungs"&&!current().failed)put("scene",projection?"2D projection · Synthetic signals":highlight>.002?
      "Amber marks the left volume difference · Illustrative anatomy":"Illustrative anatomy · Synthetic signals");
    const values=selection.map(({record,run},i)=>{
      const row=samples(run)[at[i]],v=row[field],side=sides[i];
      const host=current().hosts[i];
      host.dataset.timeMs=String(row.time_ms);
      host.dataset.signal=record.signal;
      host.dataset.sample=String(at[i]);
      host.dataset.value=String(v);
      current().scene?.render(i,row,run,i?0:highlight);
      side.metric.textContent=key==="lungs"?"Left":"";
      side.digits.textContent=v.toFixed(digits);
      side.unit.textContent=units;
      const second=key==="lungs"?"Right "+row.right_ml.toFixed(1)+" mL":
        key==="heart"?"Ventricle "+row.lv_mmhg.toFixed(1)+" mmHg":(run.compliance_milli===80?"Low":"High")+" compliance";
      side.info.textContent=second+" · "+row.time_ms+" ms";
      return v;
    });
    const delta=values[0]-values[1],dt=(at[0]-at[1])*step;
    const displayed=Number(delta.toFixed(digits));
    put("gap","Δ "+(displayed>0?"+":"")+displayed.toFixed(digits)+" "+units+(dt?" · "+(dt>0?"+":"")+dt+" ms":""));
    $("gap").title="Host minus QNX C";
    put("cursor",preview===null?(reply()?"Reply "+reply():"Start"):"Preview · "+preview*step+" ms");
    $("return").hidden=preview===null;
    $("hint").hidden=preview!==null;
    $("identity").hidden=preview!==null||$("inspect").getAttribute("aria-expanded")!=="true";
    lab.dataset.preview=String(preview!==null);
    graph.setAttribute("aria-valuenow",String(at[0]*step));
    graph.setAttribute("aria-valuetext",sides.map((s,i)=>(i?"QNX C ":"Host ")+s.digits.textContent+
      " "+units+" at "+at[i]*step+" ms").join(", "));
    wave(graph,signals,at,start,end);
  }
  function halt(){
    if(animation)cancelAnimationFrame(animation);animation=0;
    $("sweep").querySelector("use").setAttribute("href","#play");
    $("sweep").lastElementChild.textContent=key==="lungs"?"Play breath":"Play beat";
  }
  function resetSample(){
    halt();preview=null;
    if(active)render();
  }
  function previewAt(n){
    preview=Math.min(Math.max(Math.round(n),start),end);render();
  }
  $("zoom").onclick=()=>{
    stop();zoom=!zoom;actions.settings({zoom:Number(zoom)});bounds();resetSample();
  };
  $("sweep").onclick=()=>{
    if(animation){halt();return;}
    stop();
    if(zoom){zoom=false;bounds();actions.settings({zoom:0});}
    const last=signals[0].length-1,origin=preview===null||preview===last?0:preview;
    const start=performance.now(),duration=key==="lungs"?5000:2520;
    $("sweep").querySelector("use").setAttribute("href","#pause");
    $("sweep").lastElementChild.textContent="Pause";
    function tick(now){
      if(!active)return;
      const n=Math.round(origin+Math.max(0,now-start)*last/duration);
      if(n!==preview)previewAt(n);
      if(n>=last){halt();return;}
      animation=requestAnimationFrame(tick);
    }
    tick(start);
  };
  $("return").onclick=resetSample;
  function setPlane(){
    $("plane").querySelector("span").textContent=plane.value+" mm";
    current()?.scene?.plane?.(Number(plane.value));
  }
  plane.oninput=setPlane;
  plane.onchange=()=>actions.settings({depth:Number(plane.value)});
  $("tint").onclick=()=>{tint=!tint;pressed($("tint"),tint);actions.settings({tint:Number(tint)});render();};
  $("reset").onclick=()=>{if(key==="brain"){plane.value=15;setPlane();plane.onchange();}current()?.scene?.reset();};
  const point=e=>{
    const left=Number(graph.dataset.left);
    previewAt(start+(e.clientX-graph.getBoundingClientRect().left-left)/(graph.clientWidth-left-10)*(end-start));
  };
  graph.onpointerdown=e=>{
    if(!active||e.button!==0||drag!==null)return;
    stop();halt();drag=e.pointerId;graph.setPointerCapture(drag);point(e);
  };
  graph.onpointermove=e=>{if(drag===e.pointerId&&active)point(e);};
  graph.onlostpointercapture=()=>{drag=null;};
  graph.onkeydown=e=>{
    const pos=preview??selection[0].record.shown.index;
    if(e.key==="Escape"&&preview!==null){e.preventDefault();resetSample();return;}
    const index={ArrowLeft:pos-1,ArrowRight:pos+1,ArrowUp:pos+1,ArrowDown:pos-1,Home:0,End:signals[0].length-1}[e.key];
    if(!Number.isInteger(index))return;
    e.preventDefault();stop();halt();previewAt(index);
  };
  new ResizeObserver(()=>{if(active)render();}).observe(graph);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)halt();});

  for(const organ of panelNames){
    const b=button(channels[organ].name,()=>change({organ}));
    b.dataset.organ=organ;$("panels").append(b);
  }
  for(let i=0;i<2;i++)$("layers").append(button("",()=>{chooseLayer(i);actions.settings({layer:i});}));
  const buttons=Array.from({length:6},(_,i)=>{
    const b=button("",()=>change({step:i+1}));
    b.className="od-line";
    b.append(element("span",String(i+1)),element("span",""),element("b",""),element("b",""));
    $("rows").append(b);return b;
  });
  function selectStep(trial,step){
    const {report,reference}=context;
    const host=report.results[trial-1].frames[step-1],ref=reference.report.results[trial-1].frames[step-1];
    // Follow a changed organ on explicit jumps. Never move the camera's focus
    // just because a user stepped forward to look for recovery.
    const organ=host[panelNames.indexOf(key)]!==ref[panelNames.indexOf(key)]?key:
      panelNames.find((_,i)=>host[i]!==ref[i])??key;
    change({trial,step,organ});
  }
  function refreshSteps(){
    const {test,report,reference,state}=context;
    const {first,actual,expected,trial}=test,step=reply();
    const a=stateAt(actual,step),b=stateAt(expected,step);
    const changed=report.results.flatMap((r,i)=>{
      const j=r.frames.findIndex((s,k)=>s!==reference.report.results[i].frames[k]);
      return j<0?[]:[{n:i+1,step:j+1}];
    });
    const next=changed.find(r=>r.n>state.trial)??changed[0];
    const target=first?{n:state.trial,step:first}:changed[0];
    $("first").disabled=!target||target.n===state.trial&&target.step===step;
    put("first",first?"Go to diff":"First diff");
    $("first").onclick=()=>{if(target)selectStep(target.n,target.step);};
    $("next").disabled=!next||next.n===state.trial;
    $("next").onclick=()=>{if(next)selectStep(next.n,next.step);};
    $("next").title=next?"Jump to the next order with a difference":"No differences";
    put("next","Next diff");
    $("first").title=target?"First difference in order "+target.n:"";
    if(!next||changed.length===1&&next.n===state.trial){
      const back=first&&step>first?first:step-1,forward=first&&step<first?first:step+1;
      $("first").title="Go back in this order";
      put("first",first&&back===first?"Go to diff":"Previous");
      put("next",first&&forward===first?"Go to diff":"Next reply");
      $("first").disabled=back<0;$("next").disabled=forward>6;
      $("first").onclick=()=>change({step:back});$("next").onclick=()=>change({step:forward});
      $("next").title="Advance the screen comparison";
    }
    $("timing").disabled=!step;
    const call=trial.calls[step-1];
    $("timing").title=call?"Receive ID "+call.rcvid+" · Client "+call.client+" · "+
      (Number(call.returned-call.release)/1000).toFixed(3)+" µs from release to return":"Select a reply";
    put("state",!step?"Starting frame":a!==b?"Reply "+step+" differs":first&&step>first?"Back in sync":"Reply "+step+" matches");
    $("state").dataset.ok=String(a===b);
    for(const [i,el] of buttons.entries()){
      const name=label(trial.order[i]);
      el.children[1].textContent=name;
      el.children[2].textContent=actual[i];el.children[3].textContent=expected[i];
      el.dataset.bad=String(actual[i]!==expected[i]);
      el.dataset.future=String(i>=step);
      el.setAttribute("aria-label","Reply "+(i+1)+", "+name+", host "+actual[i]+", QNX C "+expected[i]);
      pressed(el,i+1===step);
    }
  }

  function sampleDetails(){
    const {test:{trial},study}=context;
    put("which","Order "+trial.n+" · "+(reply()?"After reply "+reply():"Starting frame"));
    const cards=selection.map(({record},i)=>{
      const slot=study.rows.indexOf(record),step=trial.order.indexOf(String(slot))+1;
      const c=trial.calls[step-1],s=record.shown;
      const box=element("div",""),list=element("dl","");
      const arrived=step<=reply();
      const timing=button("Reply "+step+" · Inspect IPC",()=>change({tab:"timing",step}));
      const status=arrived?"Received":slot<3?"Initial A · pending":"Before delivery";
      const sample=channels[key].metric+" "+record.text+" "+channels[key].units;
      const fields=[["Input",label(slot)+" · "+record.signal],["Displayed",sample],
        ["Row index",s.index+" · "+s.time_ms+" ms"],["Source PID",s.pid],["Client PID",c.client],
        ["Receive ID",c.rcvid],["Delivery",status],["Waveform SHA-256",s.waveform]];
      for(const [k,v] of fields)list.append(element("dt",k),element("dd",String(v)));
      box.append(element("h3",i?"QNX C reference":"Host renderer"),list,timing);
      return box;
    });
    $("binding").replaceChildren(...cards);
  }
  $("inspect").onclick=()=>{
    stop();resetSample();
    const open=$("identity").hidden;
    $("identity").hidden=!open;
    $("inspect").setAttribute("aria-expanded",String(open));
    if(open){
      sampleDetails();
      $("identity").scrollIntoView({block:"nearest"});
    }
  };
  function details(open){
    $("run").hidden=!open;$("show").setAttribute("aria-expanded",String(open));
    put("show",open?"Hide commands":context?.guest?"QNX run & commands":"Run instructions");
  }
  function selectCheck(i){
    const row=context.guest.checks[i];
    put("output","$ ./replay"+(row.args?" "+row.args:"")+"\n"+row.stdout+"Exit "+row.exit);
    [...$("checks").children].forEach((b,j)=>pressed(b,i===j));
  }
  for(const [i,text] of ["4 replies · 0","5 replies · 1","Control · 0"].entries()){
    const el=button(text,()=>selectCheck(i));el.dataset.ok=String(i!==1);$("checks").append(el);
  }
  $("show").onclick=()=>{
    const open=$("run").hidden;details(open);
    if(open)$("run").scrollIntoView({block:"nearest"});
  };
  $("record").onclick=()=>download(context.proofText,frameDiffFile,"application/json");
  $("copy").onclick=async()=>{
    const text=$("cmd").textContent;
    try{await navigator.clipboard.writeText(text);message("Copied. Run beside frame-repro.c.");}
    catch{message(text);}
  };
  $("timing").onclick=()=>change({tab:"timing"});
  $("save").onclick=()=>{
    stop();resetSample();
    const {study,report,reference,state}=context;
    const source=caseSource(study,report,reference,state.trial,state.scenario);
    download(source,"frame-repro.c","text/plain;charset=utf-8");
    message("Saved frame-repro.c. Open the commands to compile it as C11 or C++17.");
  };
  function inspector(){
    const {test,guest,report,state}=context;
    const {length,first,consistent,shared}=test;
    const fixture=report.policy==="observed"&&state.scenario!=="hold";
    const count=length+" "+(length===1?"reply":"replies");
    put("stop",first?"First difference at reply "+length:"Six matching replies");
    const note=guest?"Verified on QNX 8.0. Four replies agree. The delayed paint fails on the fifth.":fixture?"Recorded screens only. Edit the stub to test your code.":
      shared>1?consistent+" of "+shared+" orders with this start show the same host history.":
      first?"Replay "+count+" from the start. Stop on the first change.":"Replay all six callbacks as a matching control.";
    put("scope",note);
    $("save").lastElementChild.textContent="Save C replay · "+count;
    $("proof").hidden=!guest;
    $("run").dataset.verified=String(!!guest);
    put("explain",(fixture?"Imported frames are snapshots. Replace deliver() to exercise a renderer. ":
      "Edit deliver() to test your fix. ")+
      "Exit 1 marks a difference, 0 a match. The reference uses the same inputs. This checks only the selected prefix.");
    const commands=["cc -std=c11 frame-repro.c -o replay"];
    if(first>1)commands.push("./replay --until "+(first-1));
    commands.push("./replay","./replay --reference");
    put("cmd",commands.join("\n"));
    details(!$("run").hidden);
    if(guest){
      put("hashes","Source\n"+guest.source_sha256+"\nQNX ELF\n"+guest.guest_elf_sha256);
      selectCheck(1);
    }
  }
  function show(options){
    const {study,report,reference,state,proof}=options;
    const test=frameCase(study,report,reference,state.trial);
    const guest=state.scenario==="hold"&&state.policy==="observed"&&state.trial===defaultTrial&&
      reference.row.policy==="versioned"?proof:null;
    context={...options,test,guest};active=true;
    key=state.organ??"lungs";
    const i=panelNames.indexOf(key),configHere=config[key];
    const words=[test.actual,test.expected].map(history=>stateAt(history,reply()));
    const view=attach();
    lab.dataset.organ=key;
    for(const [k,v] of views)for(const host of v.hosts)host.hidden=k!==key;
    for(const [j,el] of [...$("panels").children].entries()){
      pressed(el,j===i);
      el.dataset.bad=String(words[0][j]!==words[1][j]);
      el.title=channels[panelNames[j]].name+" · Host "+words[0][j]+" · QNX C "+words[1][j];
    }
    [...$("layers").children].forEach((b,k)=>{b.textContent=configHere.modes[k];});
    chooseLayer(state.layer??0);
    tint=state.tint!==0;pressed($("tint"),tint);
    zoom=state.zoom===1;
    plane.value=String(state.depth??15);
    if(key==="brain")setPlane();
    const custom=sides[0].select.querySelector('[value="observed"]');
    custom.hidden=custom.disabled=!options.custom;
    custom.textContent=options.side?(options.side==="before"?"Before":"After"):
      state.scenario==="hold"?"Delayed paint":"Your renderer";
    selection=words.map((word,j)=>{
      const revision=word[i],n=Number(revision==="B"),side=sides[j];
      side.select.value=j?reference.row.policy:state.policy;
      side.flag.textContent=word;
      side.flag.setAttribute("aria-label",word.split("").join(" "));
      side.frame.textContent="Frame "+revision;
      side.box.dataset.revision=revision;
      side.box.dataset.diff=String(words[0][i]!==words[1][i]);
      return {record:study.rows[i+n*3],run:records[key][n]};
    });
    signals=selection.map(({run})=>samples(run).map(r=>r[configHere.field]));
    graph.dataset.ms=String(channels[key].step);
    graph.setAttribute("aria-label","Explore "+configHere.metric.toLowerCase()+" in milliseconds");
    bounds();
    put("metric",configHere.metric);
    if(key==="brain")probe(null);
    else put("scene","Illustrative anatomy · Synthetic signals");
    if(view.failed)put("scene","Anatomy unavailable. Recorded values and tests are still available.");
    refreshSteps();inspector();resetSample();
    if(!$("identity").hidden)sampleDetails();
  }
  function clear(dispose=false){
    if(!active&&!dispose)return;
    active=false;halt();drag=null;preview=null;context=null;details(false);
    $("identity").hidden=true;$("inspect").setAttribute("aria-expanded","false");
    if(dispose){
      for(const v of views.values()){v.scene?.dispose();v.hosts.forEach(el=>el.remove());}
      views.clear();mode=0;plane.value=15;$("plane").querySelector("span").textContent="15 mm";tint=true;pressed($("tint"),true);
    }
  }
  return {show,clear,resetSample,first:()=>context?.test.first};
}
