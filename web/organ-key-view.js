import {channels,defaults,samples,selectRuns} from "./organ-data.js";
import {mountCollision} from "./organ-key-compare.js";
import {mountKeyTiming} from "./organ-key-timing.js";
import {element,button,pressed} from "./organ-panel.js";
import {keyFiles,fieldLabels,defaultKey,identityKey,parseFields,selectedFields,testKey,readKeyLab,
  compareRuns,examineKey,firstCollision,readCollision,keyJUnit,keyTestSource,keySweepSource,keyTrace} from "./organ-keylab.js";

const $=id=>document.getElementById("kl-"+id);
const put=(id,text)=>{$(id).textContent=text;};
const format=n=>n.toLocaleString("en-US");
const stamp=r=>(r.lane?"B":"A")+" · "+r.pid;
const widgetOf=r=>r.signal.split("/")[0];
const labels=mask=>fieldLabels.filter((_,i)=>mask & (1<<i)).join(" + ")||"None";
const caseNames={waveform:"Lungs · 1× to 4×",worker:"Brain · A to B",row:"Heart · Next sample",repeat:"Brain · Same sample"};
const suiteLabels={waveform:"Lungs",worker:"Brain",row:"Heart",repeat:"Control"};
const titles={waveform:"Wrong waveform",worker:"Wrong worker",row:"Stale row",repeat:"Exact repeat"};

function runFor(data,r){
  const [widget,setting]=r.signal.split("/");
  return selectRuns(data,{...defaults,...(widget==="lungs"?{preset:setting}:widget==="brain"?{arm:setting}:{})})[widget];
}

function draw(canvas,plots,point,side="right"){
  const width=canvas.clientWidth,height=canvas.clientHeight;
  if(!width||!height)return;
  const ctx=canvas.getContext("2d"),dpr=Math.min(3,devicePixelRatio);
  canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);
  ctx.scale(dpr,dpr);
  const [first,next]=plots.series,length=first.length;
  const end=length-1,step=plots.step,low=plots.low,range=plots.range;
  const x=i=>6+(width-12)*i/end,y=n=>8+(height-33)*(1-(n-low)/range);
  ctx.lineWidth=1;
  for(let i=0;i<=8;i++){
    ctx.strokeStyle=i%2?"#163341":"#23434e";
    ctx.beginPath();ctx.moveTo(x(i*end/8),3);ctx.lineTo(x(i*end/8),height-19);ctx.stroke();
  }
  for(let j=0;j<=3;j++){
    ctx.strokeStyle="#1b3947";ctx.beginPath();ctx.moveTo(5,y(low+j*range/3));ctx.lineTo(width-5,y(low+j*range/3));ctx.stroke();
  }
  const cursor=x(point[side].index);
  const line=values=>{
    ctx.beginPath();ctx.moveTo(x(0),y(values[0]));
    for(let i=1;i<length;i++)ctx.lineTo(x(i),y(values[i]));
  };
  const fade=ctx.createLinearGradient(0,0,0,height);
  fade.addColorStop(0,"#53dcb343");fade.addColorStop(1,"#63e4c100");
  line(next);ctx.lineTo(x(end),height-18);ctx.lineTo(x(0),height-18);ctx.closePath();
  ctx.fillStyle=fade;ctx.fill();
  line(next);ctx.lineWidth=2;ctx.strokeStyle="#71e9c6";ctx.stroke();
  line(first);ctx.setLineDash([4,4]);ctx.lineWidth=1.6;ctx.strokeStyle="#ffc18e";ctx.stroke();
  ctx.setLineDash([]);ctx.fillStyle="#c6e1ef88";ctx.fillRect(cursor-.5,2,1,height-19);
  for(const [v,i,c,s] of [[first,point.left.index,"#ffc18e",4.6],[next,point.right.index,"#7bffda",3.1]]){
    ctx.beginPath();ctx.arc(x(i),y(v[i]),s,0,2*Math.PI);
    ctx.fillStyle=c;ctx.fill();ctx.strokeStyle="#071a25";ctx.lineWidth=1.2;ctx.stroke();
  }
  ctx.font="11px Consolas,monospace";ctx.fillStyle="#a7c0d0";
  ctx.textAlign="left";ctx.fillText("0",3,height-3);
  ctx.textAlign="right";ctx.fillText(end*step+" ms",width-3,height-3);
}

export function mountKeyLab(data,panels,actions){
  const dialog=document.getElementById("keylab");
  let promise,runs,run,local,resume,request=0,mask,view,scope,caseId,row,study,result,trial,panel,plots;
  let inspected=null,pair=null,pairKey=null;
  const comparison=mountCollision(panels,{
    draw,sourceOf:r=>runFor(data,r),seriesFor,
    onSide(){say("");stampLocation();}
  });
  const timing=mountKeyTiming(id=>{inspected=id;say("");stampLocation();});
  let frame=0,playing=false,started=0,origin=0;
  const say=s=>{put("message",s);$("message").hidden=!s;$("address").hidden=true;};
  const release=()=>{panel?.preview(null);panel=null;};
  const current=()=>examineKey(study,mask,caseId,row);
  const save=(body,file,type)=>{
    actions.download(body,file,type);
    say("Saved "+file+".");
  };
  function params(){
    if(pair){
      const p=new URLSearchParams({test:"keylab",run:run+1,capture:study.hash.slice(0,16),pair:pair.token});
      if(pairKey!==null)p.set("fields",selectedFields(mask).join(",")||"none");
      if(comparison.selected()==="left")p.set("side","first");
      return p;
    }
    const p=new URLSearchParams({test:"keylab",fields:selectedFields(mask).join(",")||"none",case:caseId});
    if(row!==trial.right.index)p.set("sample",row);
    if(run)p.set("run",run+1);
    if(view==="timing" && inspected)p.set("call",inspected);
    if(view!=="replay")p.set("tab",view);
    if(scope==="recorded" && view==="matrix")p.set("scope",scope);
    return p;
  }
  function stampLocation(){
    if(!study || !dialog.open)return;
    actions.stamp(local?null:actions.locationFor(params()));
  }
  function seriesFor(point){
    const widget=widgetOf(point.right),spec=channels[widget];
    const metric=widget==="lungs"?"left_ml":spec.field;
    const signal=s=>samples(runFor(data,s)).map(x=>x[metric]);
    const series=[signal(point.left),signal(point.right)];
    const lo=Math.min(...series.flat()),hi=Math.max(...series.flat());
    return {series,step:spec.step,low:lo,range:hi-lo||1};
  }
  function chooseTrial(){
    trial=result.cases.find(t=>t.id===caseId);
    const widget=widgetOf(trial.right);
    plots=seriesFor(trial);
    $("time").min=caseId==="row"?1:0;
    $("time").max=plots.series[0].length-1;
    put("metric",widget==="lungs"?"Left volume · mL":"Pressure · mmHg");
    put("case",caseNames[caseId]);
  }

  function showPoint(){
    if(!study || view!=="replay")return;
    const point=current(),{left,right,bound,pass,reuse}=point;
    const widget=widgetOf(bound),spec=channels[widget],source=runFor(data,bound);
    if(panel && panel!==panels[widget])release();
    panel=panels[widget];
    panel.preview($("stage"),source,samples(source)[bound.index]);
    $("model").dataset.widget=widget;
    put("source","Returned · "+(bound.lane?"B":"A")+" · "+spec.metric);
    put("value",bound.text+" "+spec.units);
    put("clock",right.time_ms+" ms");
    put("result",pass?(reuse?"Exact repeat":"Correct sample"):titles[caseId]);
    $("result").dataset.pass=String(pass);
    put("badge",reuse?"Reuse":"Replace");
    let a,b,reason;
    if(caseId==="waveform"){
      const value=r=>samples(runFor(data,r))[r.index].left_ml.toFixed(1)+" mL";
      a=value(right);b=value(bound);
      const shared=left.text===right.text;
      reason=(shared?"Both signals show "+right.text+" mL on the right. ":"Worker A serves both signals. ")+
        (pass?"The key picked the requested left volume.":"The cache reused the old left volume.");
      put("source","Returned · A · Left volume");put("value",b);
    }else if(caseId==="worker"){
      a=stamp(right);b=stamp(bound);
      reason="A and B return the same waveform and row. "+(pass?"The PID distinguishes them.":"The key ignores the change of worker.");
    }else if(caseId==="row"){
      const value=r=>r.time_ms+" ms · #"+r.index;
      a=value(right);b=value(bound);
      reason=left.text===right.text?"The two samples both display "+right.text+" mmHg. Compare the row numbers.":"Two consecutive samples are "+spec.step+" ms apart.";
    }else{
      a=stamp(right);b=stamp(bound);
      reason="The identical request is evaluated twice. A hit preserves the correct worker, waveform and row.";
    }
    put("why",reason);put("target",a);put("bound",b);
    $("bound").dataset.pass=String(pass);
    $("time").value=row;
    $("time").setAttribute("aria-valuetext",right.time_ms+" milliseconds, "+(pass?"correct binding":"wrong binding"));
    $("back").disabled=row===trial.right.index&&!playing;
    $("reset").disabled=mask===defaultKey && caseId==="waveform" && $("back").disabled;
    put("back","Test at "+trial.right.time_ms+" ms");
    draw($("wave"),plots,point);
  }

  function stop(){
    if(pair){comparison.stop();stampLocation();}
    if(!playing)return;
    cancelAnimationFrame(frame);playing=false;
    $("play").querySelector("use").setAttribute("href","#play");
    $("play").querySelector("span").textContent="Play";
    pressed($("play"),false);
    showPoint();stampLocation();
  }
  function tick(time){
    if(!playing)return;
    const lo=Number($("time").min),hi=Number($("time").max);
    const n=hi-lo+1,period=Math.max(plots.step,12);
    const offset=Math.floor((time-started)/period);
    const next=lo+(origin-lo+Math.min(offset,n))%n;
    if(row!==next){row=next;showPoint();}
    if(offset>=n){stop();return;}
    frame=requestAnimationFrame(tick);
  }
  $("play").onclick=()=>{
    if(playing){stop();return;}
    say("");inspected=null;playing=true;origin=row;started=performance.now();
    $("play").querySelector("use").setAttribute("href","#pause");
    $("play").querySelector("span").textContent="Pause";
    pressed($("play"),true);
    showPoint();frame=requestAnimationFrame(tick);
  };
  function seek(i){
    stop();say("");inspected=null;row=i;showPoint();stampLocation();
  }
  $("time").onpointerdown=stop;
  $("time").oninput=e=>seek(Number(e.target.value));
  $("wave").onclick=e=>{
    const rect=$("wave").getBoundingClientRect(),max=Number($("time").max);
    seek(Math.max(Number($("time").min),Math.min(max,Math.round(max*(e.clientX-rect.x-6)/(rect.width-12)))));
  };
  $("back").onclick=()=>seek(trial.right.index);
  new ResizeObserver(()=>{if(study && view==="replay")draw($("wave"),plots,current());}).observe($("wave"));

  function showScore(){
    for(const b of $("fields").children)pressed(b,!!(mask&Number(b.dataset.bit)));
    for(const [id,n,all] of [["original",result.original,study.recorded.pairs],["expanded",result.missed,study.expanded.pairs]]){
      put(id,format(n)+" wrong");$(id).dataset.pass=String(!n);
      put(id+"-size","of "+format(all)+" pairs");
    }
    put("score",result.cases.filter(t=>t.pass).length+" / 4 pass");
    $("score").dataset.pass=String(result.passed);
    $("fix").disabled=mask===identityKey;
    $("reset").disabled=mask===defaultKey && caseId==="waveform" && row===trial.right.index && view==="replay";
    const origin=local?"Unpinned local capture":"QNX 8.0.0 · 2 runs verified";
    put("origin",origin);
    for(const [i,t] of result.cases.entries()){
      const b=$("tests").children[i];
      pressed(b,t.id===caseId);
      const verdict=b.lastElementChild;
      verdict.textContent=t.pass?"Pass":"Fail";
      verdict.dataset.pass=$("bar").children[i].dataset.pass=String(t.pass);
    }
    const failed=trial.pass?result.cases.find(t=>!t.pass):trial;
    if(failed){
      const [title,bit]={
        waveform:["A single worker can switch between waveforms.",8],
        worker:["Two workers can serve the same signal.",4],
        row:["Two sample rows can display the same value.",16]
      }[failed.id];
      put("hint",title);
      put("add","Add "+labels(bit));
      $("add").onclick=()=>changeKey(mask|bit,failed.id);
    }else{
      const lean=study.expanded.minimal.find(k=>(mask&k)===k);
      const minimal=mask===lean;
      put("hint",minimal?"This is one of the two smallest keys that pass these recordings.":
        "A smaller key also passes both recordings.");
      put("add",minimal?"Compare all 32 keys →":"Try "+labels(lean));
      $("add").onclick=()=>minimal?setView("matrix"):changeKey(lean);
    }
    put("context",local?"Local capture · Run node --test key.test.mjs":
      "4 tests · node --test key.test.mjs");
    $("copy").hidden=local;
    $("portable").hidden=local || !actions.template;
  }

  function showMatrix(){
    const report=study[scope];
    $("collision").disabled=!report.misses[mask];
    for(const b of $("scope").children)pressed(b,b.dataset.scope===scope);
    put("detail",report.passing.length+" of 32 keys pass all "+format(report.pairs)+
      " pairs. Choose a cell to try that combination.");
    for(const b of $("grid").querySelectorAll("button")){
      const key=Number(b.dataset.key),n=report.misses[key];
      pressed(b,key===mask);
      b.dataset.pass=String(!n);
      b.textContent=n?format(n):"Pass";
      b.dataset.narrow=n>=1000000?(n/1e6).toFixed(2)+"M":n>=10000?(n/1e3).toFixed(1)+"k":b.textContent;
      b.style.setProperty("--fraction",Math.log1p(n)/Math.log1p(report.pairs)*100+"%");
      b.title=labels(key)+" · "+format(n)+" wrong bindings";
      b.setAttribute("aria-label",b.title);
    }
    put("minimum",scope==="expanded"?"Smallest passing keys use PID and waveform with either row or time.":
      "Each recording has its own PID here. Replay also tests workers serving multiple signals.");
  }
  function recordingButtons(id){
    for(const b of $(id).children){
      pressed(b,Number(b.dataset.run)===run);
      b.hidden=local;
    }
    $(id).hidden=local;
  }
  function showProof(){
    const {left,right}=current();
    recordingButtons("runs");
    put("verification",(local?"Local capture checked against the bundled waveforms. ":
      "Both runs on one QNX VM agree on every key. ")+
      "Controller "+study.pid+" collected "+format(study.calls)+" replies. Each process served all five signals.");
    for(const [id,r,label] of [["first-worker",left,"First"],["next-worker",right,"Next"]]){
      const title=element("b",label+" · Worker "+stamp(r));
      const code=element("span","Reply #"+format(r.call)+" · Ch "+study.channels[r.lane]+" · "+format(r.ns)+" ns");
      const source=element("span",r.signal+" · Row "+r.index+" · "+r.time_ms+" ms");
      $(id).replaceChildren(title,code,source);
    }
    put("details","The controller checked 32 keys per pair in memory. Each R line gives the worker slot, input index, PID, waveform SHA-256, row, time (ms), value × 10⁸ and four timestamps (ns).");
    put("raw",[...new Set([left.raw,right.raw]),"ELF "+study.elf,"Output "+study.hash].join("\n"));
    const flags=local||run?" --receipt keylab.json":"";
    put("command","node tools/check_keylab.mjs"+flags+" --fields "+(result.fields.join(",")||"none")+
      " --test key.test.mjs --junit key.xml\nnode --test key.test.mjs");
  }

  function showPair(item,key=null,initial="right"){
    stop();release();timing.clear();
    pair=item;pairKey=key;view="pair";inspected=null;
    scope=item.mode==="original"?"recorded":"expanded";
    caseId={heart:"row",brain:"worker",lungs:"waveform"}[widgetOf(item.right)];
    row=null;
    render(initial);
    dialog.scrollTop=0;
  }
  function render(initial="right"){
    const comparing=!!pair;
    $("body").classList.toggle("kl-comparing",comparing);
    $("pair").hidden=$("exit-pair").hidden=!comparing;
    $("tabs").hidden=$("xml").hidden=$("save").hidden=comparing;
    result=testKey(study,mask);chooseTrial();
    if(!Number.isInteger(row)||row<Number($("time").min)||row>Number($("time").max))row=trial.right.index;
    for(const b of $("tabs").children){
      pressed(b,b.dataset.view===view);
      $(b.dataset.view).hidden=b.dataset.view!==view;
    }
    say("");showScore();
    if(comparing){
      comparison.show(pair,initial,pairKey);
      put("context",local?"Local samples":"Only recorded samples are displayed.");
    }else if(view==="replay")showPoint();
    else{
      release();
      if(view==="matrix")showMatrix();
      else if(view==="timing"){
        recordingButtons("captures");
        timing.show(study,current(),inspected);
      }else showProof();
    }
    stampLocation();
  }
  function changeKey(key,focus){
    stop();mask=key;
    if(focus){caseId=focus;row=inspected=null;}
    render();
  }
  function setView(next){
    stop();view=next;render();
    dialog.scrollTop=0;
  }
  for(const b of $("tabs").children)b.onclick=()=>setView(b.dataset.view);
  for(const b of $("fields").children)b.onclick=()=>changeKey(mask^Number(b.dataset.bit));
  for(const b of $("scope").children)b.onclick=()=>{scope=b.dataset.scope;render();};
  for(const id of ["runs","captures"]){
    for(const b of $(id).children)b.onclick=()=>{run=Number(b.dataset.run);study=runs[run];render();};
  }
  $("reset").onclick=()=>{view="replay";changeKey(defaultKey,"waveform");};
  $("fix").onclick=()=>changeKey(identityKey);
  $("collision").onclick=()=>{
    const hit=firstCollision(study,scope==="recorded"?"original":"replay",mask);
    if(hit)showPair(hit,labels(mask));
  };
  $("wrap").onclick=()=>showPair(readCollision(study,"replay.1.257"));
  $("exit-pair").onclick=()=>{
    comparison.clear();
    if(pairKey===null)mask=identityKey;
    pair=pairKey=null;setView("matrix");
    $("grid").querySelector('[aria-pressed="true"]').focus({preventScroll:true});
  };
  $("return").onclick=()=>setView("replay");
  $("save").onclick=()=>{
    save(keyTestSource(study,mask),"key.test.mjs","text/javascript");
    say("Saved four tests for "+labels(mask)+". Run node --test key.test.mjs with Node.js 22+.");
  };
  $("full").onclick=()=>{
    save(keySweepSource(study,mask),"key.all.test.mjs","text/javascript");
    say("Edit cacheKey in key.all.test.mjs, then run node --test key.all.test.mjs to check 2,373,045 ordered pairs.");
  };
  $("xml").onclick=()=>save(keyJUnit(study,mask),"key.xml","application/xml");
  $("receipt").onclick=()=>save(study.text,"keylab.json","application/json");
  $("export-timing").onclick=$("trace").onclick=()=>save(keyTrace(study),"keylab.trace.json","application/json");
  $("portable").onclick=async()=>{
    if(local||!actions.template)return;
    stop();
    const token=request,position=params().toString();
    $("portable").disabled=true;say("Verifying the offline lab…");
    try{
      const template=await actions.template();
      if(token!==request || !dialog.open)return;
      const file=template.replace('data-offline-start=""','data-offline-start="'+encodeURIComponent(position)+'"');
      actions.download(file,"ECG-Key-lab.html","text/html;charset=utf-8");
      say("Open ECG-Key-lab.html offline to return to the saved view.");
    }catch{
      if(token===request)say("Could not verify the offline lab. Reload this page and retry.");
    }finally{$("portable").disabled=false;}
  };
  $("copy").onclick=async()=>{
    stop();
    const url=actions.locationFor(params()).href,token=request;
    try{
      await navigator.clipboard.writeText(url);
      if(token===request)say(pair?"Copied both recorded samples as a link.":"Copied the current key, test and sample time.");
    }catch{
      if(token!==request)return;
      say("Copy this link to reopen the selected key.");
      const input=$("address");input.value=url;input.hidden=false;input.select();
    }
  };
  for(const [i,id] of ["waveform","worker","row","repeat"].entries()){
    const label=["New waveform","New worker","Next row","Exact repeat"][i];
    const b=button("",()=>changeKey(mask,id));
    b.dataset.case=id;
    b.append(element("span",suiteLabels[id]),element("strong",label),element("b",""));
    $("tests").append(b);
  }
  for(const bit of [0,1,2,3,16,17,18,19]){
    const r=element("tr",""),head=element("th",labels(bit));
    head.scope="row";r.append(head);
    for(const col of [0,4,8,12]){
      const key=bit|col,td=element("td","");
      const b=button("",()=>changeKey(key));
      b.dataset.key=key;td.append(b);r.append(td);
    }
    $("grid").tBodies[0].append(r);
  }

  function bundled(){
    if(!promise)promise=Promise.all(keyFiles.map(async ([name,hash])=>
      readKeyLab(data,await actions.read(name),hash))).then(all=>compareRuns(...all))
      .catch(e=>{promise=null;throw e;});
    return promise;
  }
  async function open(p=new URLSearchParams(),raw=null,back=null){
    const token=++request;
    stop();actions.pause();release();timing.clear();comparison.clear();pair=pairKey=null;study=runs=plots=null;
    resume=back;local=raw!==null;
    put("origin",local?"Local capture":"QNX 8.0.0");
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;$("body").hidden=true;$("tabs").hidden=true;
    $("status").hidden=false;put("status","Checking QNX samples and key counts…");
    try{
      const loaded=local?[await readKeyLab(data,raw)]:await bundled();
      if(token!==request)return;
      runs=loaded;run=p.get("run")==="2"&&!local?1:0;study=runs[run];
      mask=p.has("fields")?parseFields(p.get("fields")):defaultKey;
      caseId=Object.hasOwn(caseNames,p.get("case"))?p.get("case"):"waveform";
      row=p.has("sample") && /^(0|[1-9]\d{0,2})$/.test(p.get("sample"))?Number(p.get("sample")):null;
      scope=p.get("scope")==="recorded"?"recorded":"expanded";
      view=["timing","proof","matrix"].includes(p.get("tab"))?p.get("tab"):"replay";
      inspected=view==="timing" && /^[1-9]\d{0,3}$/.test(p.get("call")) && Number(p.get("call"))<=study.calls?
        Number(p.get("call")):null;
      $("body").hidden=false;$("tabs").hidden=false;$("status").hidden=true;
      if(p.has("pair")){
        if(p.get("capture")!==study.hash.slice(0,16) || p.get("run")!==String(run+1))throw Error("Wrong capture");
        const item=readCollision(study,p.get("pair"));
        if(p.has("fields") && (item.same&mask)!==mask)throw Error("The selected key does not collide.");
        showPair(item,p.has("fields")?labels(mask):null,p.get("side")==="first"?"left":"right");
      }else render();
    }catch(e){
      if(token!==request)return;
      release();comparison.clear();pair=pairKey=study=runs=null;$("body").hidden=true;$("tabs").hidden=true;$("status").hidden=false;
      put("status",local?"Could not verify the local QNX key recording. Check its samples, workers and clock order.":
        p.has("pair")?"Could not verify that pair. Check the run, capture and sample numbers.":
        "Could not open this test. Check the field names or reopen Key lab with the original recordings.");
    }
  }
  function design(key,widget,back){
    const fields={text:"text",time:"text,time_ms",identity:"pid,waveform,index"}[key]||"pid,time_ms";
    const id={heart:"row",lungs:"waveform",brain:"worker"}[widget]||"waveform";
    open(new URLSearchParams({fields,case:id}),null,back);
  }
  $("launch").disabled=false;
  $("launch").onclick=()=>open();
  $("close").onclick=()=>dialog.close();
  document.addEventListener("visibilitychange",()=>{if(document.hidden)stop();});
  dialog.addEventListener("close",()=>{
    ++request;stop();release();timing.clear();comparison.clear();pair=pairKey=null;runs=study=result=trial=plots=null;
    const back=resume;resume=null;
    if(back)back();else actions.stamp();
  });
  return {open,design};
}
