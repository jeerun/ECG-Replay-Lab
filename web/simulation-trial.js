// The timeline shows one optical publication and seven wrist positions.
// C and JavaScript use different implementations for the source lookup.
import {trialFile,verifyTrial,rules,trialModes,verdictAt,period,trialReport,trialJUnit,trialLink,
  patchFile,verifyPatch,beforeGuard,afterGuard,checkCandidate,maxCandidateBytes,embedCandidate} from "./wrist-trial.js";
import {opticalAt,opticalStep,step,sourceMs,channels,MATCH,UPSTREAM,PREROLL} from "./signal-link-data.js";
import {icon} from "./simulation-ui.js";

const wristPeriod=channels[4].step/step;
const time=ms=>(ms/1000).toFixed(3)+" s";
const count=n=>n.toLocaleString("en-US");
const id=n=>n==null?"—":"#"+n;
const profile=m=>m==="clean"?"Clean":"Fault";
const examples=[
  {text:"Stale ID",ms:6720,mode:"faults"},
  {text:"Clean sample",ms:6732,mode:"clean"},
  {text:"Stale source",ms:1344,mode:"faults"},
  {text:"Next good sample",ms:6804,mode:"faults"},
  {text:"Lost contact",ms:7560,mode:"faults"},
  {text:"Contact restored",ms:7812,mode:"faults"}
];
const variants=[
  {name:"Packet only",example:0,next:"Try latest ID",description:"Use the oxygen packet’s own checks. Ignore its wrist ID."},
  {name:"Latest ID",example:1,next:"Use ID at capture",description:"Compare against the current validated wrist ID on every redraw."},
  {name:"ID at capture",example:2,next:"Check the source",description:"Remember the original wrist ID. Trust it without checking its source."},
  {name:"Verified source",example:2,next:"Back to replay",description:"Require a matching ID and a validated wrist source at capture. Keep that decision until the next sample."}
];
const candidateIndex=variants.length;
const localRule={name:"My build",example:0,next:"Compare fix",description:"Your LINKED result compared with the QNX recording at every display tick."};
export function trialPosition(query,hasCandidate=false){
  let choice=rules.indexOf(query?.get("rule"));
  if(hasCandidate&&query?.get("rule")==="candidate")choice=candidateIndex;
  if(choice<0)choice=0;
  const preset=examples[(variants[choice]||localRule).example];
  const mode=query?.get("mode"),raw=query?.get("ms");
  const custom=trialModes.includes(mode)&&/^(0|[1-9]\d{0,3})$/.test(raw??"")&&+raw%step===0&&+raw<8400;
  return {choice,mode:custom?mode:preset.mode,ms:custom?Number(raw):preset.ms};
}
export function trialParams({choice,mode,ms},compare=false){
  const link=trialLink(choice===candidateIndex?"candidate":rules[choice],mode,ms);
  if(compare)link.set("compare","code");
  return link;
}

function dom(){
  return `<div class="wt-top">
    <div><span id="wt-kicker">QNX 8.0 · Display regression</span><h2 id="wt-title">Test a wrist fix</h2></div>
    <button id="wt-share" class="sm-icon" title="Copy this test link" aria-label="Copy this test link">${icon("link")}</button>
    <button id="wt-close" class="sm-icon" title="Close wrist test" aria-label="Close wrist test">${icon("close")}</button>
  </div>
  <div class="wt-main" id="wt-main">
    <div class="wt-left">
      <div class="wt-heading"><b>Display rule</b><span>Both runs</span></div>
      <div id="wt-rules" role="group" aria-label="Wrist display rule">
        ${variants.map((opt,i)=>`<button id="wt-${rules[i]}" data-choice="${i}"><span>${i+1}</span>
          <div><b>${opt.name}</b><small></small></div></button>`).join("")}
        <button id="wt-my" hidden><span>C</span><div><b>My build</b><small></small></div></button>
      </div>
      <div class="wt-info"><b id="wt-scored"></b><span id="wt-skip"></span></div>
      <details id="wt-map">
        <summary>Browse 200 samples</summary>
        ${trialModes.map(m=>`<label class="wt-lane" id="wt-map-${m}">
          <span>${profile(m)}</span><span></span>
          <div><i></i><input type="range" min="0" max="99" step="1" aria-label="${profile(m)} run optical sample"></div>
        </label>`).join("")}
        <div class="wt-key"><span>Match</span><span>Mismatch</span></div>
      </details>
    </div>
    <section class="wt-detail" aria-label="Display rule result">
      <div class="wt-verdict" aria-live="polite"><b id="wt-state"></b><strong id="wt-total"></strong></div>
      <p id="wt-description"></p>
      <div class="wt-casebar">
        <select id="wt-case" aria-label="Example window">
          ${examples.map((x,i)=>`<option value="${i}">${x.text} · ${time(opticalAt(x.ms))}</option>`).join("")}
          <option value="extra" hidden>Selected window</option>
        </select>
        <button id="wt-first">First mismatch</button>
        <button id="wt-see" hidden>See C change ${icon("arrow")}</button>
      </div>
      <div class="wt-plot" aria-label="Wrist samples during one oxygen reading">
        <div class="wt-label"><b>Wrist ID</b><span>Every 12 ms</span></div>
        <div class="wt-track">
          <div id="wt-ids" role="group" aria-label="Wrist samples"></div>
          <div id="wt-tag"></div>
          <div id="wt-ticks" aria-hidden="true"></div>
          <div id="wt-cursor"></div>
          <input type="range" id="wt-seek" min="0" max="20" step="1" aria-label="Display tick in this 84 millisecond window">
        </div>
        <div class="wt-label"><span id="wt-result-key"></span><span>21 ticks · 4 ms each</span></div>
      </div>
      <div class="wt-controls">
        <button id="wt-prev" class="sm-icon" aria-label="Back 4 milliseconds" title="Back 4 milliseconds">${icon("back")}</button>
        <button id="wt-play"></button>
        <button id="wt-next" class="sm-icon" aria-label="Forward 4 milliseconds" title="Forward 4 milliseconds">${icon("next")}</button>
        <button id="wt-view" title="Inspect this tick in the 3D replay">Open trace ${icon("arrow")}</button>
      </div>
      <div class="wt-tick">
        <div class="wt-pair">
          <b id="wt-time"></b>
          <span>Rule <strong id="wt-actual"></strong></span>
          <span>QNX <strong id="wt-expected"></strong></span>
        </div>
        <p id="wt-why"></p>
      </div>
    </section>
  </div>
  <div id="wt-files" hidden>
    <div class="wt-patch">
      <div class="wt-binary"><b>Source check removed</b><span id="wt-bad"></span></div>
      <code id="wt-before"></code>
      <div class="wt-binary"><b>Source check restored</b><span id="wt-good"></span></div>
      <code id="wt-after"></code>
    </div>
    <p class="wt-meaning">The first build checks the wrist ID alone. The second also requires a valid source at capture. Both binaries ran with the <code>linked</code> argument on QNX 8.0.</p>
    <div class="wt-buttons">
      <button id="wt-control">before.c</button>
      <button id="wt-c">wrist.c</button>
      <button id="wt-patch">QNX build logs</button>
    </div>
    <div class="wt-import">
      <div><b>Test your own C build</b><button id="wt-open">Open run.txt</button></div>
      <input type="file" id="wt-file" accept=".txt,.log,text/plain" hidden>
      <p>Change the LINKED check in wrist.c and run without arguments. Your text file stays on this device.</p>
      <div class="wt-code"><code id="wt-build">cc -std=c11 wrist.c -o wrist &amp;&amp; ./wrist &gt; run.txt</code><button id="wt-build-copy">Copy</button></div>
      <div id="wt-source" hidden><small></small><button id="wt-remove">Remove result</button></div>
      <p id="wt-error" role="alert" hidden></p>
    </div>
    <div class="wt-command-title"><b id="wt-rule-title"></b><span id="wt-rule-result"></span></div>
    <div class="wt-code"><code id="wt-command"></code><button type="button" id="wt-copy">Copy</button></div>
    <div class="wt-table" role="table" aria-label="Display checks on both runs">
      <div role="row"><b role="columnheader">Profile</b><b role="columnheader">Invalid shown</b><b role="columnheader">Valid hidden</b></div>
      ${trialModes.map(m=>`<div role="row" id="wt-run-${m}"><span role="cell">${profile(m)}</span><b role="cell"></b><b role="cell"></b></div>`).join("")}
    </div>
    <p id="wt-native"></p>
    <div class="wt-buttons">
      <button id="wt-xml">JUnit XML</button>
      <button id="wt-json">QNX trial log</button>
      <button id="wt-save-run" hidden>My run.txt</button>
    </div>
    <p id="wt-check"></p>
    <span id="wt-digest"></span>
  </div>
  <div class="wt-bottom">
    <button id="wt-evidence" aria-expanded="false" aria-controls="wt-files">${icon("chip")} Reproduce</button>
    <span id="wt-engine"></span>
    <button class="sm-primary" id="wt-advance"></button>
    <button class="sm-primary" id="wt-html" hidden>Save offline test</button>
  </div>
  <span id="wt-notice" role="status"></span>`;
}

function insight(opt,v){
  const {current:r,sample:s,waiting,actual,expected}=v;
  const tag=id(r.o.wristId),received=id(s.seen[4]?.seq),now=id(r.seen[4]?.seq);
  if(waiting)return "The source history is still filling. This tick does not count towards the result.";
  if(s.masks[6])return "The optical quality flag failed. The display must wait for a valid packet.";
  if(s.results[1]!==MATCH){
    if(s.results[1]===UPSTREAM){
      const t=time(sourceMs(s.ms,4));
      return "Both IDs match "+tag+", but the aorta sample at "+t+" failed validation. "+
        (actual?"An ID check alone lets it through.":"The monitor holds this reading for the whole window.");
    }
    return "The wrist packet failed validation at capture. Its oxygen reading must stay hidden.";
  }
  if(tag!==received)return "The oxygen packet says "+tag+". At capture the wrist was already "+received+
    ". "+(actual?"The packet check misses a one-beat delay.":"The mismatch blocks the stale reading.");
  if(now!==tag&&expected)return "The wrist moved to "+now+". The oxygen reading still belongs to "+tag+
    ". "+(actual?"The original match is still valid.":"Checking the latest ID hides a valid reading.");
  if(opt===1&&actual)return "The IDs match now. Move ahead 12 ms to see what happens when the wrist updates.";
  return "The tag matches "+received+" at capture and its source passed. This reading can stay visible until the next optical packet.";
}

export async function prepareTrial(read,proof){
  const [raw,comparison]=await Promise.all([read(trialFile),read(patchFile)]);
  const result=await verifyTrial(raw,proof);
  const patch=await verifyPatch(comparison,result);
  const input=document.getElementById("wrist-import");
  let included=null;
  if(input?.textContent){
    if(input.textContent.length>4*Math.ceil(maxCandidateBytes/3))throw Error("Invalid local result.");
    included=await checkCandidate(atob(input.textContent),result,proof);
    if(included.hash!==input.dataset.digest)throw Error("Local result digest mismatch.");
  }
  return (dialog,options)=>mount(dialog,options,result,proof,patch,included);
}

function mount(dialog,{home,offline,external,reduced,view,template},trial,proof,patch,candidate){
  dialog.innerHTML=dom();
  const $=n=>dialog.querySelector("#wt-"+n);
  const text=(n,s)=>{$(n).textContent=s;};
  const buttons=[...$("rules").children];
  const isLocal=()=>state?.choice===candidateIndex;
  const run=()=>isLocal()?candidate:trial;
  const index=()=>isLocal()?rules.indexOf("linked"):state.choice;
  const labels=Array.from({length:period/wristPeriod},(_,i)=>{
    const b=document.createElement("button");
    b.onclick=()=>pick(i*wristPeriod);
    $("ids").append(b);return b;
  });
  const bars=Array.from({length:period},()=>{
    const b=document.createElement("i");$("ticks").append(b);return b;
  });
  let state,report,base,timer,noticeTimer,returnFocus,manual=false;
  const maps=new Map();
  const tick=i=>verdictAt(proof,run(),state.mode,base+i*step,rules[index()]);
  const engineName=trial.engine==="wasm"?"C in WebAssembly":"JavaScript fallback";
  const tickIndex=()=>(state.ms-base)/step;
  const number=(i)=>time(base+i*step);
  const describe=r=>r.shown&&r.hidden?count(r.shown+r.hidden)+" mismatches":r.shown?count(r.shown)+" invalid shown":r.hidden?count(r.hidden)+" valid hidden":"No mismatches";
  const decision=(v,act)=>v.waiting?"Waiting":act?"Show "+v.current.o.pct+"%":"Hold";
  text("scored",count(trial.scored)+" ticks per rule");
  text("skip",count(trial.waiting)+" warm-up ticks excluded");
  text("engine",engineName);
  text("check",(trial.engine==="wasm"?"The browser ran the C display rules.":"WebAssembly unavailable. The browser checked the rules in JavaScript.")+
    " All 4,200 ticks match the separate QNX 8.0 trial. Each publisher sent synthetic data to the C monitor."+
    (external?" The imported input matches the bundled test cases. This trial was recorded separately.":""));
  text("digest","wrist.c SHA-256  "+trial.program);
  text("bad",trial.summaries[2].shown+" invalid ticks shown · Exit "+patch.before.exit);
  text("good",trial.summaries[3].shown+" invalid ticks shown · Exit "+patch.after.exit);
  text("before","− "+beforeGuard);text("after","+ "+afterGuard);
  $("control").onclick=()=>save("before.c",patch.baseline,"text/plain");
  $("patch").onclick=()=>save(patchFile,patch.text,"application/json");
  $("see").onclick=()=>evidence(true,$("see"));
  for(const mode of trialModes){
    const lane=$("map-"+mode),bar=lane.querySelector("div"),input=lane.querySelector("input");
    const cells=Array.from({length:trial.runs[mode].votes.length/period},()=>{
      const cell=document.createElement("span");bar.append(cell);return cell;
    });
    maps.set(mode,{input,cells,lane});
    const move=()=>{
      manual=true;
      const ms=Number(input.value)*opticalStep;
      if(state.mode!==mode||base!==ms)drawWindow({ms,mode},true);
    };
    input.oninput=move;
    input.onclick=move;
  }
  function paintMaps(){
    for(const [mode,{cells}] of maps){
      const {votes}=run().runs[mode],rows=proof.runs[mode].rows;
      for(const [i,cell] of cells.entries()){
        let misses=0;
        for(let n=i*period;n<(i+1)*period;n++){
          if(Boolean(votes[n]&(1<<index()))!==(rows[n].results[4]===MATCH))misses++;
        }
        cell.dataset.level=rows[i*period].results[4]===PREROLL?"idle":misses?"error":"match";
      }
    }
  }
  function moveMaps(){
    for(const [mode,{input,lane,cells}] of maps){
      const selected=state.mode===mode,n=base/opticalStep;
      input.value=n;
      lane.dataset.active=String(selected);
      lane.style.setProperty("--capture",(n+.5)+"%");
      lane.children[1].textContent=time(base);
      input.setAttribute("aria-valuetext",profile(mode)+" sample "+(n+1)+" of "+cells.length+
        ", "+time(base)+", "+({match:"all agree",idle:"warming up",error:"mismatch"})[cells[n].dataset.level]);
    }
  }
  for(const [i,b] of buttons.slice(0,candidateIndex).entries()){
    b.querySelector("small").textContent=describe(trial.summaries[i]);
    b.dataset.pass=String(!trial.summaries[i].first);
    b.onclick=()=>select(i,manual?state:null);
  }

  function reviewFile(){
    $("my").hidden=!candidate;$("source").hidden=!candidate;
    if(!candidate)return;
    $("my").querySelector("small").textContent=describe(candidate.report);
    $("my").dataset.pass=String(candidate.report.pass);
    $("source").firstElementChild.textContent="Local file · "+candidate.report.format.toUpperCase()+" format · "+candidate.hash.slice(0,12);
  }
  reviewFile();
  $("my").onclick=()=>select(candidateIndex,manual?state:candidate.report.first);
  $("open").onclick=()=>{$("file").value="";$("file").click();};
  let request=0;
  $("file").onchange=async()=>{
    const f=$("file").files?.[0];if(!f)return;
    const token=++request;
    $("error").hidden=true;$("open").disabled=true;
    try{
      if(f.size>maxCandidateBytes)throw Error();
      const parsed=await checkCandidate(await f.text(),trial,proof);
      if(token!==request||!dialog.open)return;
      candidate=parsed;reviewFile();
      select(candidateIndex,candidate.report.first||examples[0]);
      evidence(false);dialog.scrollTop=0;
    }catch{
      if(token!==request)return;
      text("error","Use the full text output of ./wrist with no arguments. Keep the three control rules unchanged.");
      $("error").hidden=false;
    }finally{
      $("file").value="";$("open").disabled=false;
    }
  };
  $("remove").onclick=()=>{
    ++request;candidate=null;reviewFile();$("error").hidden=true;
    if(isLocal())select(3,state);
    $("open").focus({preventScroll:true});
  };
  $("build-copy").onclick=()=>copy($("build").textContent);
  $("save-run").onclick=()=>save("run.txt",candidate.raw,"text/plain");

  let canResume=false;
  function play(on,resume=false){
    clearInterval(timer);timer=null;
    if(on){
      if(!canResume||tickIndex()===period-1)show(0);
      timer=setInterval(()=>{
        show(tickIndex()+1);
        if(tickIndex()>=period-1)play(false);
      },250);
    }
    canResume=!on&&resume;
    $("play").innerHTML=icon(on?"pause":"play")+(on?"Pause":canResume?"Resume":"Play 84 ms");
    $("play").title=on?"Pause the window":"Play one display tick every quarter second";
  }
  function show(index){
    const v=tick(index),r=v.current;
    state.ms=r.ms;
    const column=Math.floor(index/wristPeriod);
    for(const [i,b] of labels.entries())b.setAttribute("aria-pressed",String(i===column));
    $("prev").disabled=index===0;$("next").disabled=index===period-1;
    $("seek").value=String(index);
    $("seek").setAttribute("aria-valuetext",number(index)+", wrist "+id(r.seen[4]?.seq)+", rule "+decision(v,v.actual)+", QNX "+decision(v,v.expected));
    $("cursor").style.left=((index+.5)/period*100)+"%";
    text("time",profile(state.mode)+" · "+number(index));
    text("actual",decision(v,v.actual));text("expected",decision(v,v.expected));
    text("why",insight(state.choice,v));
    dialog.dataset.mismatch=String(v.mismatch);
    dialog.dataset.ms=state.ms;dialog.dataset.mode=state.mode;
  }
  function pick(i){
    play(false);
    show(Math.min(period-1,Math.max(0,i)));
  }

  function drawWindow({mode,ms},pinned=false){
    manual=pinned;
    base=opticalAt(ms);
    state.mode=mode;state.ms=ms;
    moveMaps();
    const example=examples.findIndex(x=>x.mode===mode&&opticalAt(x.ms)===base);
    const other=$("case").querySelector('[value="extra"]');
    other.hidden=example!==-1;
    other.textContent=profile(mode)+" run · "+time(base);
    $("case").value=example===-1?"extra":String(example);
    for(const [i,b] of labels.entries()){
      const row=tick(i*wristPeriod).current;
      b.textContent=id(row.seen[4]?.seq);
      b.title="Wrist "+b.textContent+" at "+time(row.ms);
      b.setAttribute("aria-label",b.title);
    }
    const s=tick(0).sample;
    text("tag","SpO₂ "+s.o.pct+"%  ·  tagged "+id(s.o.wristId)+"  ·  84 ms");
    let disagreements=0;
    for(const [i,b] of bars.entries()){
      const v=tick(i);
      b.dataset.level=v.waiting?"idle":v.mismatch?"error":"match";
      if(v.mismatch)disagreements++;
    }
    text("result-key",s.results[4]===PREROLL?"Warm-up":disagreements?disagreements+" of 21 differ":"All 21 match");
    $("result-key").dataset.error=String(disagreements>0);
    pick(tickIndex());
  }

  function select(choice,position){
    const local=choice===candidateIndex;
    const option=local?localRule:variants[choice],rule=local?"candidate":rules[choice];
    report=local?candidate.report:trialReport(trial,rule);
    $("share").hidden=external||local;$("save-run").hidden=!local;
    text("engine",local?"Local text · "+candidate.hash.slice(0,10):engineName);
    text("kicker",local?"My build · QNX reference":"QNX 8.0 · Display regression");
    dialog.dataset.rule=rule;dialog.dataset.pass=String(report.pass);
    state={choice};
    for(const [i,b] of buttons.entries())b.setAttribute("aria-pressed",String(i===choice));
    text("state",report.pass?"PASS":"FAIL");
    text("total",report.pass?"All "+count(trial.scored)+" checks pass":report.shown&&report.hidden?
      count(report.shown+report.hidden)+" mismatched ticks":report.shown?
      count(report.shown)+" invalid ticks shown":count(report.hidden)+" valid ticks hidden");
    text("description",local?count(report.shown)+" invalid shown · "+count(report.hidden)+
      " valid hidden. Checking your LINKED result against the recorded monitor.":option.description);
    text("command","node tools/check_wrist_trial.mjs "+(local?"--candidate run.txt":"--rule "+rule)+" --junit "+rule+".xml");
    text("native",local?"This report compares decisions in your local file with the reference. It cannot verify the machine or code that produced them.":
      "Compile with cc -std=c11 wrist.c -o wrist and run ./wrist "+rule+
      ". The native test "+(report.pass?"exits 0 on agreement.":"reproduces this mismatch with exit 1."));
    for(const t of report.tests){
      const cells=$("run-"+t.mode).children;
      cells[1].textContent=count(t.shown);cells[2].textContent=count(t.hidden);
    }
    text("rule-title",local?"My build · local output":"Selected rule · "+option.name);
    text("rule-result",report.pass?"PASS":"FAIL");
    $("first").hidden=report.pass;$("see").hidden=!report.pass||local;
    $("advance").innerHTML=option.next+icon("arrow");
    paintMaps();
    drawWindow(position||examples[option.example],Boolean(position));
  }

  function jump(){
    play(false);dialog.close();view({...state,link:trialParams(state)});
  }
  function message(s){
    clearTimeout(noticeTimer);text("notice",s);
    noticeTimer=setTimeout(()=>text("notice",""),2200);
  }
  async function copy(s){
    try{await navigator.clipboard.writeText(s);message("Copied");}
    catch{window.prompt("Copy this text",s);}
  }
  function save(name,data,type){
    const a=document.createElement("a");
    const url=URL.createObjectURL(new Blob([data],{type}));
    a.href=url;a.download=name;dialog.append(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function evidence(open,from=$("evidence")){
    if(open)returnFocus=from;
    $("evidence").setAttribute("aria-expanded",String(open));
    $("files").hidden=!open;
    $("main").hidden=open;$("advance").hidden=open;
    $("html").hidden=!open||!template||external;
    $("evidence").innerHTML=open?"← Back to test":icon("chip")+" Reproduce";
    text("title",open?"One change, two QNX builds":"Test a wrist fix");
    play(false);
    if(dialog.open){
      const target=open?$("evidence"):returnFocus||$("advance");
      target.focus({preventScroll:true});
      dialog.scrollTop=0;
    }
  }
  $("close").onclick=()=>dialog.close();
  $("advance").onclick=()=>{
    if(state.choice===variants.length-1){jump();return;}
    if(isLocal())select(3,state);else select(state.choice+1);
    dialog.scrollTop=0;
  };
  $("view").onclick=jump;
  $("prev").onclick=()=>pick(tickIndex()-1);
  $("next").onclick=()=>pick(tickIndex()+1);
  $("play").onclick=()=>play(!timer,Boolean(timer));
  $("seek").oninput=e=>pick(Number(e.target.value));
  $("case").onchange=e=>{
    const preset=examples[Number(e.target.value)];
    if(preset)drawWindow(preset,true);
  };
  $("first").onclick=()=>{if(report.first)drawWindow(report.first,true);};
  $("evidence").onclick=()=>evidence($("files").hidden);
  $("c").onclick=()=>save("wrist.c",trial.code,"text/plain");
  $("xml").onclick=()=>save("wrist-"+report.rule+".xml",trialJUnit(report),"application/xml");
  $("json").onclick=()=>save(trialFile,trial.raw,"application/json");
  $("copy").onclick=()=>copy($("command").textContent);
  $("html").onclick=async()=>{
    const link=trialParams(state),file=isLocal()?candidate:null;
    play(false);$("html").disabled=true;text("html","Verifying…");
    try{
      const viewer=await template(link),html=file?embedCandidate(viewer,file):viewer;
      save("wrist-"+link.get("rule")+"-"+link.get("ms")+"ms.html",html,"text/html;charset=utf-8");
      message("Offline test verified");
    }catch{message("Reload to check the offline test.");}
    finally{$("html").disabled=false;text("html","Save offline test");}
  };
  $("share").onclick=()=>{
    play(false);
    const u=offline?new URL("https://ecg-replay-lab.pages.dev/"):new URL(home,location.origin);
    u.search=trialParams(state,!$("files").hidden);copy(u.href);
  };
  $("share").hidden=external;
  dialog.onclose=()=>{++request;play(false);clearTimeout(noticeTimer);text("notice","");};
  dialog.onkeydown=e=>{
    if(!$("files").hidden||e.target.closest("input,select")||e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.key==="ArrowLeft"||e.key==="ArrowRight"){
      e.preventDefault();pick(tickIndex()+(e.key==="ArrowLeft"?-1:1));
    }
  };
  document.addEventListener("visibilitychange",()=>{if(document.hidden&&dialog.open)play(false);});
  reduced.addEventListener("change",()=>{if(reduced.matches&&dialog.open)play(false);});
  return query=>{
    const position=trialPosition(query,Boolean(candidate));
    $("error").hidden=true;
    $("map").open=matchMedia("(min-width:741px)").matches;
    returnFocus=null;
    select(position.choice,query?.has("ms")?position:null);
    if(!dialog.open)dialog.showModal();
    evidence(query?.get("compare")==="code");
    dialog.scrollTop=0;
  };
}
