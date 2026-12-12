import {captureName,verifyBitCapture,compareBitRuns,bitJUnit,maxCaptureBytes,signals,variants} from "./organ-bit-data.js";
import {sha256} from "./organ-data.js";

const $=id=>document.getElementById("bit-"+id);
const text=(id,value)=>{$(id).textContent=value;};
const label={changed:"Constant",comment:"Comment",restored:"Restored"};
const signalOrder=["left_ml","right_ml","left_ml_s","right_ml_s","airway_cmh2o"];
const step=20;

function mark(node,value,start,on){
  node.replaceChildren();
  if(!on){node.textContent=value;return;}
  const highlight=document.createElement("mark");
  highlight.textContent=value[start];
  node.append(value.slice(0,start),highlight,value.slice(start+1));
}

function showEdit({last}){
  const {line,column,before,after,mask,offset}=last.edit;
  text("fileline","ventilation.awk · L"+line);
  text("impact",mask?"1 bit changed":"Source identical");
  $("bytes").title="Zero-based byte "+offset+" · XOR 0x"+mask.toString(16).padStart(2,"0");
  for(const [id,code] of [["old",before],["new",after]]){
    const el=$("source-"+id);
    const start=code.line.length-code.line.trimStart().length;
    const fragment=code.line.slice(start, start+57);
    mark(el,fragment+(fragment.length+start<code.line.length?"…":""),column-start,mask);
    el.title=code.line;
    const binary=$("binary-"+id);
    binary.dataset.byte=code.char;
    mark(binary,code.binary,mask?7-Math.log2(mask):0,mask);
  }
}

function chart({first,last,checks},field){
  const svg=$("svg");
  svg.replaceChildren();
  svg.setAttribute("aria-label",signals[field].join(" in ")+". "+checks[field].changed+" samples differ.");
  function add(tag,props){
    const el=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [key,value] of Object.entries(props))el.setAttribute(key,value);
    svg.append(el);return el;
  }
  const runs=[first,last];
  const values=runs.flatMap(r=>r.samples.map(row=>row[field]));
  const unit=field==="airway_cmh2o"?5:field.endsWith("_s")?100:50;
  const hi=Math.ceil(Math.max(...values)/unit)*unit,lo=Math.floor(Math.min(0,...values)/unit)*unit;
  const y=v=>134-128*(v-lo)/(hi-lo),x=i=>i*500/(first.samples.length-1);
  text("hi",hi);text("lo",lo);
  for(let i=0;i<=10;i++)add("path",{d:"M"+50*i+" 0V140",class:"mesh"});
  for(let i=0;i<=4;i++)add("path",{d:"M0 "+(6+32*i)+"H500",class:"mesh"});
  if(lo<0)add("path",{d:"M0 "+y(0)+"H500",stroke:"#58717c"});
  const points=runs.map(run=>run.samples.map((row,i)=>x(i)+","+y(row[field]).toFixed(3)));
  if(checks[field].changed){
    add("polygon",{points:[...points[0],...points[1].slice().reverse()].join(" "),fill:"#ffb276",opacity:.13});
  }
  const cursor=add("path",{stroke:"#c8e6ea","stroke-dasharray":"3 3"});
  const markers=points.map((line,i)=>{
    const color=i?"#ffb67e":"#73d8f6";
    const trace=add("polyline",{points:line.join(" "),stroke:color,"stroke-width":2,fill:"none","vector-effect":"non-scaling-stroke"});
    if(i && !checks[field].changed)trace.setAttribute("stroke-dasharray","5 6");
    return add("circle",{r:i?4:5.5,fill:color,stroke:"#071620","stroke-width":1.5});
  });
  return i=>{
    cursor.setAttribute("d","M"+x(i)+" 0V140");
    markers.forEach((dot,n)=>{
      dot.setAttribute("cx",x(i));dot.setAttribute("cy",y(runs[n].samples[i][field]));
    });
  };
}

function receipts(study,{first,last,name}){
  const {edit}=last;
  const list=$("hashes");list.replaceChildren();
  const entry=(key,value)=>{
    const dt=document.createElement("dt"),dd=document.createElement("dd");
    dt.textContent=key;dd.textContent=value;list.append(dt,dd);
  };
  const test="python tools/check_qnx_bit.py --verify "+captureName;
  text("command",test+" --case "+name+" --junit "+name+".xml\n"+test);
  const origin=study.bundled?"Bundled recording verified.":"Local recording. The file cannot prove where it was captured.";
  text("method",origin+" The baseline and comparison use the same pressure and the same awk binary. "+
    "The waveform hash covers all 251 rows without process headers. The Python verifier also checks every field against the analytical model.");
  entry("Guest",study.system);
  entry("Source edit",edit.mask?"Byte "+edit.offset+" (zero-based) · XOR 0x"+edit.mask.toString(16).padStart(2,"0"):"Unchanged");
  entry("Interpreter SHA-256",study.interpreter);
  for(const [key,run] of [["Baseline",first],[label[name],last]]){
    entry(key+" source SHA-256",run.sourceHash);
    entry(key+" waveform SHA-256",run.waveform);
    entry(key+" stdout SHA-256",run.stdoutHash);
  }
}

export function oneBitTest({reference,download,read,locationFor,pause,stamp,experimentReport}){
  const dialog=document.getElementById("bit"),play=$("play"),slider=$("scrub");
  let study,report,field,index,cursor,link,animation=0,anchor,baseline,candidate,views;
  let revision=0,feedback,sourceRevision=0;
  const selectors=new Map();
  const selection=()=>({test:"bit",edit:report.name,signal:field,at:index*step});
  experimentReport("bit",()=>{
    stop();address();return {study,view:selection()};
  });
  function address(){
    clearTimeout(feedback);
    text("link","Copy link");$("address").hidden=true;
    if(!study.bundled){stamp(null);return;}
    link=locationFor(new URLSearchParams(selection()));
    stamp(link);
  }
  function drawModels(){
    if(!baseline || !report)return;
    const {first,last,checks}=report;
    const {gaps,peak}=checks.left_ml;
    const tint=gaps[peak]?Math.abs(gaps[index]/gaps[peak]):0;
    baseline.seek(first.samples[index],"obstructed");
    candidate.seek(last.samples[index],"obstructed",tint);
    const flat=$("first").dataset.renderer==="projection" || $("last").dataset.renderer==="projection";
    $("reset").hidden=flat;
    const note=flat?"Atlas projection":report.failed?"Amber tracks the left volume gap · Drag to rotate":"Drag to rotate both views";
    if($("anatomy-note").textContent!==note)text("anatomy-note",note);
  }
  function draw(){
    const {first,last,checks}=report,ms=index*step;
    const value=run=>run.samples[index][field],gap=checks[field].gaps[index];
    const unit=" "+signals[field][1];
    const precise=g=>g.toFixed(6)+unit;
    for(const [id,run] of [["a",first],["b",last]]){
      text(id,value(run).toFixed(2)+unit);
      $(id).title=precise(value(run));
    }
    text("time",ms+" ms");
    const places=gap!==0 && Math.abs(gap)<.005?6:2;
    text("gap","Δ "+(gap>0?"+":"")+gap.toFixed(places)+unit);
    $("gap").title=precise(gap);
    slider.value=index;slider.setAttribute("aria-valuetext",ms+" milliseconds");
    cursor(index);drawModels();
    if($("proof").open)drawRows();
  }
  function drawRows(){
    const {first,last}=report;
    text("rows","ms  pressure  left_mL  right_mL  left_mL/s  right_mL/s\n"+
      "Baseline · PID "+first.pid+"\n"+first.rows[index]+"\n"+
      label[report.name]+" · PID "+last.pid+"\n"+last.rows[index]);
  }
  function choose(key){
    stop();field=key;
    for(const [f,button] of selectors)button.setAttribute("aria-pressed",field===f);
    const [title,unit]=signals[field];
    text("signal",title+" · "+unit);
    $("peak").disabled=!report.checks[field].changed;
    cursor=chart(report,field);
    draw();address();
  }
  function compare(name){
    report=compareBitRuns(study,name);
    ++sourceRevision;text("match","");
    const {first,last,failed,checks,count}=report;
    dialog.dataset.result=failed?"fail":"pass";
    for(const button of $("variants").children)button.setAttribute("aria-pressed",button.dataset.edit===name);
    text("first-pid","PID "+first.pid);text("last-pid","PID "+last.pid);
    text("kind",label[name]);showEdit(report);
    text("verdict",failed?"FAIL · "+failed+" of 5 signals changed":"PASS · All 5 signals match");
    text("why",failed?"A right-only test misses the change in left volume and flow.":
      last.edit.mask?"The source hash changed. All 1,255 output values still match.":"A new process reproduced all 1,255 original output values.");
    for(const [key,button] of selectors){
      const {changed}=checks[key];
      button.classList.toggle("different",changed>0);
      button.lastChild.textContent=changed?changed+"/"+count+" differ":count+"/"+count+" match";
    }
    receipts(study,report);choose(field);
  }
  function setPlaying(on){
    play.querySelector("span").textContent=on?"Pause":"Play breath";
    play.querySelector("use").setAttribute("href",on?"#pause":"#play");
  }
  function stop(){cancelAnimationFrame(animation);animation=0;setPlaying(false);}
  function tick(now){
    if(!dialog.open){stop();return;}
    const next=Math.min(report.count-1,Math.floor(Math.max(0,now-anchor)/step));
    if(next!==index){index=next;draw();}
    if(index===report.count-1){stop();address();return;}
    animation=requestAnimationFrame(tick);
  }
  function message(value,error=false){
    text("message",value);$("message").hidden=!value;
    $("message").classList.toggle("bad",error);
  }
  async function mountViews(){
    try{
      const {mountLungs}=await import("./organ-lungs.js");
      [baseline,candidate]=await Promise.all([
        mountLungs($("first"),(position,zoom)=>candidate?.setView(position,zoom)),
        mountLungs($("last"),(position,zoom)=>baseline?.setView(position,zoom))
      ]);
      drawModels();
    }catch{ text("anatomy-note","3D preview unavailable. The recordings are still accessible.");$("reset").hidden=true; }
  }
  async function launch(params=new URLSearchParams(),file=null,embedded=null){
    $("notice").hidden=true;
    const local=Boolean(file || embedded && !embedded.bundled);
    pause();stop();++sourceRevision;
    const id=++revision;
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;
    $("proof").open=false;
    $("content").hidden=true;
    $("example").hidden=!local;
    stamp(null);
    text("origin",local?"Local file":"QNX 8.0.0 · Recorded");
    message("Verifying four QNX worker transcripts…");
    try{
      if(file && file.size>maxCaptureBytes)throw Error("Choose a capture up to 128 KiB.");
      const verified=embedded||await verifyBitCapture(file?await file.text():await read(captureName),reference,!file);
      if(id!==revision || !dialog.open)return;
      study=verified;
      text("origin",local?"Local capture · Origin unverified":"QNX 8.0.0 · Recorded");
      $("link").hidden=local;
      const name=variants.includes(params.get("edit"))?params.get("edit"):"changed";
      field=Object.hasOwn(signals,params.get("signal"))?params.get("signal"):"left_ml";
      const at=params.get("at"),row=Number(at)/step;
      const checks=compareBitRuns(study,"changed").checks;
      index=/^\d{1,4}$/.test(at) && Number.isInteger(row) && row<=250?row:
        checks[field].changed?checks[field].peak:checks.left_ml.peak;
      $("content").hidden=false;
      message("");compare(name);
      views??=mountViews();baseline?.reset();candidate?.reset();
    }catch{
      if(id!==revision)return;
      $("content").hidden=true;$("example").hidden=false;
      message(file?"Could not verify this capture. Use an unmodified four-run JSON export up to 128 KiB.":
        "Could not verify the one-bit recording. Retry with the original lab or open a verified capture.",true);
    }
  }
  for(const key of signalOrder){
    const b=document.createElement("button"),name=document.createElement("span"),stat=document.createElement("b");
    b.dataset.signal=key;name.textContent=signals[key][0];b.append(name,stat);
    b.onclick=()=>choose(key);selectors.set(key,b);$("fields").append(b);
  }
  for(const button of $("variants").children)button.onclick=()=>compare(button.dataset.edit);
  slider.oninput=()=>{stop();index=Number(slider.value);draw();};
  slider.onchange=address;
  $("peak").onclick=()=>{stop();index=report.checks[field].peak;draw();address();};
  play.onclick=()=>{
    if(animation){stop();address();return;}
    if(index===report.count-1)index=0;
    draw();anchor=performance.now()-index*step;setPlaying(true);
    animation=requestAnimationFrame(tick);
  };
  $("proof").ontoggle=()=>{if(report && $("proof").open)drawRows();};
  $("reset").onclick=()=>{baseline?.reset();candidate?.reset();};
  $("json").onclick=()=>download(study.text,captureName,"application/json");
  $("xml").onclick=()=>download(bitJUnit(report),report.name+".xml","application/xml");
  $("source-save").onclick=()=>download(report.last.source,"ventilation-"+report.name+".awk","text/plain");
  $("source-open").onclick=()=>$("awk").click();
  $("awk").onchange=async e=>{
    const file=e.target.files[0];e.target.value="";
    if(!file)return;
    const id=++sourceRevision;
    try{
      if(file.size>65536)throw Error();
      // Decode as ASCII without silently stripping a BOM or substituting invalid bytes.
      const bytes=new Uint8Array(await file.arrayBuffer());
      if(bytes.some(x=>x>127))throw Error();
      const hash=await sha256(new TextDecoder().decode(bytes).replace(/\r\n/g,"\n"));
      if(id!==sourceRevision)return;
      const name=Object.keys(study.runs).find(k=>study.runs[k].sourceHash===hash);
      text("match",name?"Matches "+({baseline:"baseline and restored",comment:"the comment edit",changed:"the constant edit"})[name]+".":
        "Unknown source. No recorded result for this program.");
    }catch{if(id===sourceRevision)text("match","Choose an ASCII program up to 64 KiB.");}
  };
  $("link").onclick=async()=>{
    if(!study.bundled)return;
    stop();address();
    const current=link;
    try{
      await navigator.clipboard.writeText(current.href);
      if(link!==current || !dialog.open)return;
      text("link","Copied");
      feedback=setTimeout(()=>text("link","Copy link"),1800);
    }catch{
      if(link!==current || !dialog.open)return;
      $("address").hidden=false;$("address").value=current.href;$("address").select();
    }
  };
  $("example").onclick=()=>launch();
  $("open").onclick=()=>{stop();if(report && !$("content").hidden)address();$("file").click();};
  $("file").onchange=e=>{
    const file=e.target.files[0];e.target.value="";
    if(file)launch(undefined,file);
  };
  $("close").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{
    if(dialog.open)return;
    stop();++revision;++sourceRevision;clearTimeout(feedback);
    stamp(undefined);
  });
  document.addEventListener("visibilitychange",()=>{
    if(document.hidden && animation && dialog.open){stop();address();}
  });
  return launch;
}
