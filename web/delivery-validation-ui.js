import {messagePane,mountMessages} from "./delivery-ipc-ui.js";
import {icon} from "./simulation-ui.js";
import {archive} from "./organ-order-kit.js";
import {fixReport,fixChanges,fixMarkdown,fixHTML,fixJUnit,fixMarks,verdictText,maxHeaderBytes,checkFixHeader} from "./delivery-validation.js";
import {checkReviewInput} from "./delivery-review.js";
import {maxFile} from "./delivery-data.js";
import {prefixFiles} from "./delivery-validation-example.js";

// Use the same capture check as the CLI, including the original presence
// or absence of a displayed-sequence column. Never retain the File object.
export async function checkCaptureFile(result,file){
  if(!file.size||file.size>maxFile)throw Error("Choose an input CSV from 1 byte to 3 MiB.");
  try{
    const raw=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
    await checkReviewInput(result.full.before,raw);
  }catch{
    throw Error("The CSV does not match the full test. Choose the original packet capture.");
  }
}

const qty=n=>n.toLocaleString("en-US");
const label=n=>n===null?"Blank":"#"+n;
const mark=(n,noun)=>qty(n)+" "+noun+(n===1?"":"s");
export const validationPane=`
<section id="dv-bk-validation" aria-label="Test a fix" hidden>
  <div class="bk-intro">
    <div><div class="dv-source" id="dv-bk-fx-source"></div>
      <h3 role="status" id="dv-bk-fx-title"></h3></div>
    <div class="bk-buttons">
      <button id="dv-bk-fx-switch" class="sm-primary"></button>
      <button id="dv-bk-fx-ask" aria-haspopup="dialog" class="sm-primary" hidden>Ask about this</button>
      <button id="dv-bk-fx-check" aria-controls="dv-bk-fx-headers" aria-expanded="false">Check files</button>
      <button id="dv-bk-fx-clear">Clear files</button>
    </div>
  </div>
  <p id="dv-bk-fx-intro"></p>
  <section id="dv-bk-fx-headers" aria-label="Verify test inputs" hidden>
    <b>Do these results match your files?</b>
    <p>Check the full packet CSV (up to 3 MiB) or either C header (up to 1 MiB). Files stay here. The browser checks the data and SHA-256 without running your code.</p>
    ${["capture","candidate","original"].map(role=>`<div class="bk-buttons">
      <button id="dv-bk-fx-pick-${role}">Choose ${role==="capture"?"input CSV":role+" .h"}</button>
      <input id="dv-bk-fx-input-${role}" type="file" accept="${role==="capture"?".csv,text/csv":".h,.hpp,.inc"}" hidden>
      <span id="dv-bk-fx-state-${role}" role="status"></span>
      <button id="dv-bk-fx-remove-${role}" hidden>Remove check</button>
    </div>`).join("")}
    <p id="dv-bk-fx-hold" role="alert" hidden>Reports paused. Match the file or remove its check to review the logs alone.</p>
  </section>
  ${messagePane}
  <div id="dv-bk-fx-work">
  <div class="fx-board">
    <div class="fx-tests" id="dv-bk-fx-tests" role="group" aria-label="Select test and platform"></div>
    <div id="dv-bk-fx-map">
      <div class="fx-line"><b id="dv-bk-fx-count"></b>
        <span id="dv-bk-fx-changes"></span></div>
      <div class="fx-stripe">
        <svg id="dv-bk-fx-strip" aria-hidden="true" viewBox="0 0 1000 20" preserveAspectRatio="none"></svg>
        <i id="dv-bk-fx-cursor"></i>
        <input type="range" id="dv-bk-fx-range" min="1" step="1" aria-label="Choose an arrival">
      </div>
    </div>
    <div class="fx-grid" id="dv-bk-fx-grid">
      <div class="fx-legend" aria-hidden="true">
        <span>Packet</span><span class="fx-key"><i></i>Expected<i></i>Display</span>
        <span>Expected</span><span>Original</span><b id="dv-bk-fx-build"></b>
      </div>
      <div class="fx-detail">
        <svg id="dv-bk-fx-graph" preserveAspectRatio="none" viewBox="0 0 700 72" aria-hidden="true"></svg>
        <div id="dv-bk-fx-cells" role="group" aria-label="Display values for nearby arrivals"></div>
      </div>
    </div>
    <div class="bk-controls fx-controls">
      <div>
        <button id="dv-bk-fx-prev" aria-label="Previous packet">${icon("back")}</button>
        <button id="dv-bk-fx-replay"></button>
        <button id="dv-bk-fx-next" aria-label="Next packet">${icon("next")}</button>
      </div>
      <button id="dv-bk-fx-origin">Original failure</button>
      <button id="dv-bk-fx-jump"></button>
    </div>
  </div>
  <div class="fx-result" id="dv-bk-fx-read" role="status" aria-atomic="true">
    <b id="dv-bk-fx-status"></b><span id="dv-bk-fx-note"></span>
  </div>
  <div class="bk-buttons fx-actions">
    <button id="dv-bk-fx-trace" aria-controls="dv-bk-ip">Trace QNX</button>
    <button id="dv-bk-fx-limit" aria-controls="dv-bk-rp" hidden>Reply limit</button>
    <button id="dv-bk-fx-unlink" hidden>Remove logs</button>
    <input type="file" id="dv-bk-fx-attach" hidden multiple accept=".json,application/json">
    <button id="dv-bk-fx-report">Save report <small>HTML ↓</small></button>
    <button id="dv-bk-fx-kit">Get C test <small>ZIP ↓</small></button>
    <button id="dv-bk-fx-bundle">CI results <small>ZIP ↓</small></button>
    <button id="dv-bk-fx-open">Open validation.json</button>
    <input type="file" id="dv-bk-fx-file" hidden multiple accept=".json,application/json">
  </div>
  <details class="fx-more" id="dv-bk-fx-more">
    <summary id="dv-bk-fx-more-title"></summary>
    <div id="dv-bk-fx-boundary">
      <h4>Where does the new error start?</h4>
      <p>Three independent C tests stop just before, at and after the first wrap. Select a run to inspect its last packet and download that test.</p>
      <div id="dv-bk-fx-prefixes" class="bk-buttons"></div>
      <div class="bk-buttons"><span id="dv-bk-fx-prefix-result"></span>
        <button id="dv-bk-fx-prefix-save">Save selected C test <small>ZIP ↓</small></button></div>
      <div class="fx-code"><div><b>Trial fix · QNX branch</b><pre id="dv-bk-fx-bad"></pre></div>
        <div><b>Corrected receiver</b><pre id="dv-bk-fx-good"></pre></div></div>
      <p>The deliberate error is in the application. An unsigned 8-bit counter returns to zero after 255. The trial skips a valid update at zero. The corrected receiver publishes the last accepted sequence directly.</p>
      <div class="bk-buttons">
        <button id="dv-bk-fx-save">Example validation.json ↓</button>
        <button id="dv-bk-fx-iso">Isolate the original failure ${icon("arrow")}</button>
      </div>
    </div>
    <h4>Check a replacement locally</h4>
    <p>From the developer tools folder, run both tests with a C11 compiler, Python 3.11+ and Node.js 22.12+. Add <code>--qnx-ssh lab</code> for a configured QNX 8 guest. Choose a new folder per run. Only compile trusted code.</p>
    <pre tabindex="0">python tools/isolate_receiver.py --example --trial-fix --out trial
python tools/isolate_receiver.py --input packets.csv --receiver old.h --corrected new.h --out check</pre>
    <div class="bk-buttons"><button id="dv-bk-fx-tools">Developer tools <small>ZIP ↓</small></button>
      <span>Open <code>check/validation.json</code> here. Keep the full capture private.</span></div>
    <h4>What was checked</h4>
    <p>Each run starts empty. Every candidate display must match the guard on both tests. The browser checks the original lines, input, C test, CSVs and verdicts. Program hashes and system names come from the receipts. No code from your files runs in the browser.</p>
    <pre id="dv-bk-fx-sha" tabindex="0"></pre>
  </details>
  </div>
</section>`;

// One ordinate per distinct displayed value. Signed modular differences keep
// 32-bit wrap adjacent. A blank output has its own lane below the values.
function plot(rows){
  const values=rows.flatMap(r=>[r.expected,r.shown]).filter(x=>x!==null);
  const base=values[0]??0;
  const levels=[...new Set(values)].sort((a,b)=>((a-base)|0)-((b-base)|0));
  const y=v=>v===null?68:levels.length<=1?32:56-48*levels.indexOf(v)/(levels.length-1);
  const dx=700/rows.length;
  const steps=key=>rows.map((r,i)=>"M"+(dx*i)+" "+y(rows[Math.max(0,i-1)][key])+
    "V"+y(r[key])+"H"+(dx*(i+1))).join("");
  const changes=rows.map((r,i)=>r.wrong?
    `<path class="fx-wrong" d="M${dx*i} ${y(r.shown)}h${dx}"/>`:"").join("");
  return `<path class="fx-shown" d="${steps("shown")}"/>${changes}<path class="fx-expected" d="${steps("expected")}"/>`;
}

export function mountValidation({$,set,show,download,switchBuild,loadFile,clear,openIsolation,proof,library,error,otherRuns}){
  const el=k=>$("fx-"+k),write=(k,v)=>set("fx-"+k,v),visible=(k,v)=>show("fx-"+k,v);
  let result,scope,side,index=0,start=0,width=7,clock=0,prefix=256;
  const active=()=>result[scope].sides[side];
  const isTrial=()=>result.example?.variant==="trial";
  const system=s=>result.example&&s.system==="Host"?"Windows":s.system;
  const currentName=()=>isTrial()?"Trial fix":result.example?"Corrected":"Candidate";
  const selected=()=>result[scope];
  const clamp=n=>Math.max(0,Math.min(selected().packets-1,n));
  const replayLabel=()=>{
    el("replay").innerHTML=clock?icon("pause")+"Pause":icon("play")+"Replay";
  };
  function pause(){clearTimeout(clock);clock=0;replayLabel();}
  let attachment=null,attempt=1;
  function attach(bundle){
    attachment=bundle;
    delete result.ipc;
    const ev=bundle?.evidence;
    visible("unlink",!!ev);
    visible("limit",!!ev?.complete&&ev.logs.length===2);
    if(!ev){
      attempt=1;
      write("trace","Attach QNX trace");
      write("intro",result.platform?
        "Attach one or two QNX traces to compare their replies with the full test. Files stay in this browser.":
        "Both inputs were checked locally. Select a test to compare the two receivers.");
      return;
    }
    const count=ev.logs.length;
    if(ev.complete)result.ipc=ev;
    write("trace",count===2?"View QNX traces":"View QNX trace");
    const misses=result.full.sides[1].candidate.mismatches.length;
    const note=misses?"reproduced "+mark(misses,"display error"):"matched every expected display";
    write("intro",ev.complete?
      (count===2?"Both QNX runs ":"The QNX run ")+note+" across "+qty(ev.packets)+" replies.":
      "Prefix only · "+qty(ev.packets)+" of "+qty(result.full.packets)+" replies checked. These logs are excluded from the build report.");
  }
  const messages=mountMessages({$,set,show,download,proof,library,error,otherRuns,attach,back:(i,which)=>{
    attempt=which;
    choose("full",1,i);
    el("trace").focus({preventScroll:true});
  }});
  const roles=["capture","candidate","original"];
  const checks=new Map();
  function lockExports(){
    const blocked=roles.some(k=>checks.has(k)&&!(k==="capture"?result?.captureMatched:result?.matched?.[k]));
    write("check",result?.captureMatched?"Check files · CSV matched":"Check files");
    for(const k of ["report","bundle"])el(k).disabled=blocked;
    messages.lock(blocked);
    visible("hold",blocked);
    el("check").disabled=blocked;
  }
  function headers(on){
    visible("headers",on);
    el("check").setAttribute("aria-expanded",String(on));
  }
  el("check").onclick=()=>{pause();headers(el("headers").hidden);};
  function resetCheck(role){
    checks.delete(role);
    if(role==="capture"&&result)delete result.captureMatched;
    else if(result?.matched)delete result.matched[role];
    write("state-"+role,"No file selected");
    el("state-"+role).classList.remove("bk-bad","fx-matched");
    el("input-"+role).value="";
    visible("remove-"+role,false);
    lockExports();
  }
  function captureMatched(){
    result.captureMatched=true;
    el("state-capture").classList.add("fx-matched");
    write("state-capture","Matched all "+qty(result.full.packets)+" arrivals · "+result.full.before.inputHash.slice(0,12)+"…");
    visible("remove-capture",true);
    lockExports();
  }
  for(const role of roles){
    const input=el("input-"+role);
    el("pick-"+role).onclick=()=>{pause();input.click();};
    el("remove-"+role).onclick=()=>{resetCheck(role);el("pick-"+role).focus();};
    input.onchange=async()=>{
      const [file]=input.files;input.value="";
      if(!result||!file||result.example)return;
      resetCheck(role);
      const ticket={};
      checks.set(role,ticket);
      lockExports();
      visible("remove-"+role,true);
      write("state-"+role,"Checking…");
      try{
        if(role==="capture"){
          await checkCaptureFile(result,file);
          if(checks.get(role)===ticket)captureMatched();
          return;
        }
        if(!file.size||file.size>maxHeaderBytes)throw Error("Choose a C header from 1 byte to 1 MiB.");
        const data=new Uint8Array(await file.arrayBuffer());
        if(checks.get(role)!==ticket)return;
        const digest=await checkFixHeader(result,role,data);
        if(checks.get(role)!==ticket)return;
        (result.matched??={})[role]=digest;
        el("state-"+role).classList.add("fx-matched");
        write("state-"+role,"Matched both tests · "+digest.slice(0,12)+"…");
      }catch(err){
        if(checks.get(role)!==ticket)return;
        el("state-"+role).classList.add("bk-bad");
        write("state-"+role,err.name==="Error"?err.message:"Could not read the header.");
      }
      lockExports();
    };
  }
  function leave(){
    pause();
    messages.reset();
    attachment=null;attempt=1;
    visible("unlink",false);
    el("attach").value="";
    for(const role of roles)resetCheck(role);
    headers(false);
    if(result&&!result.example){
      for(const key of ["tests","cells","graph","strip","sha","status","note","count","changes","title","intro"]){
        el(key).replaceChildren();
      }
      el("range").removeAttribute("aria-valuetext");
      el("range").value=el("range").max="1";
    }
    result=null;
    show("validation",false);
  }
  function choose(test,platform,pos){
    pause();
    scope=test;side=platform;
    const s=active(),n=selected().packets;
    for(const b of el("tests").children){
      b.setAttribute("aria-pressed",String(b.dataset.key===test+platform));
    }
    const misses=s.candidate.mismatches;
    write("count",system(s)+" · "+mark(n,"arrival"));
    write("changes",qty(s.fixed.length)+" fixed  ·  "+qty(s.added.length)+" new  ·  "+qty(s.remaining.length)+" remaining");
    el("range").max=String(n);el("range").disabled=n===1;
    el("strip").innerHTML=`<path d="M0 10h1000" class="fx-base"/>
      <path d="${fixMarks(s.fixed,n)}" class="fx-fixed"/><path d="${fixMarks(misses,n)}" class="fx-missed"/>`;
    visible("jump",!!misses.length||!!result.example&&test==="full");
    visible("origin",test==="full");
    write("build",currentName());
    focus(pos??misses[0]??s.original.mismatches[0]??0,true);
  }

  function windowSize(){
    const room=el("cells").clientWidth,largest=active().maxLength;
    const capacity=Math.floor(room/(largest*8+15));
    return Math.min(selected().packets,capacity>=7?7:capacity>=5?5:capacity>=3?3:1);
  }
  function focus(pos,center=false){
    const s=active(),rows=s.candidate.rows,n=rows.length,misses=s.candidate.mismatches;
    index=clamp(pos);
    const packet=rows[index],old=s.original.rows[index],size=windowSize();
    if(center||size!==width||index<start||index>=start+width){
      width=size;
      start=Math.max(0,Math.min(n-width,index-Math.floor(width/2)));
    }
    const slice=rows.slice(start,start+width);
    const cells=el("cells"),last=document.activeElement,restore=cells.contains(last);
    cells.replaceChildren(...slice.map((r,i)=>{
      const j=start+i,prior=s.original.rows[j];
      const b=document.createElement("button");
      b.type="button";
      b.setAttribute("aria-pressed",String(index===j));
      b.setAttribute("aria-label","Packet "+r.seq+", expected "+label(r.expected)+", original "+label(prior.shown)+
        ", "+currentName()+" "+label(r.shown)+(r.wrong?", mismatch":", correct"));
      b.innerHTML=`<span>${label(r.seq)}</span><span></span><span>${label(r.expected)}</span>
        <span class="${prior.wrong?"fx-issue":""}">${label(prior.shown)}</span>
        <b class="${r.wrong?"fx-issue":""}">${label(r.shown)}</b>`;
      b.classList.toggle("fx-off",r.wrong);
      b.onclick=()=>{pause();focus(j);};
      return b;
    }));
    if(restore)cells.children[index-start].focus({preventScroll:true});
    el("graph").innerHTML=plot(slice);
    el("range").value=String(index+1);
    el("range").setAttribute("aria-valuetext","Arrival "+(index+1)+", packet "+packet.seq);
    el("cursor").style.left=(n===1?50:index*100/(n-1))+"%";
    el("prev").disabled=!index;el("next").disabled=index===n-1;
    el("replay").disabled=n===1;
    const order=misses.indexOf(index);
    const line=scope==="full"?index+2:result.lines[index];
    const which=order>=0?"Error "+qty(order+1)+" of "+qty(misses.length):old.wrong?"Fixed":"Match";
    write("status",which+" · "+system(s)+" shows "+label(packet.shown));
    el("read").classList.toggle("fx-off",packet.wrong);
    const detail=(packet.wrong?"Expected "+label(packet.expected)+". ":old.wrong?"Originally "+label(old.shown)+". ":"")+
      (result.example&&scope==="full"&&side===1&&index<19997&&(index+1)%256===0?
        (isTrial()?"Slot 0 skipped. ":"Published directly. "):"")+
      "Source line "+line+" · "+qty(packet.age)+" µs";
    write("note",detail);
    write("jump",misses.length?misses.length===1?"Go to error":"Next error":"Check #256");
    el("jump").disabled=misses.length===1&&order===0||!misses.length&&index===255;
    el("origin").disabled=index===result.first;
  }
  const resize=new ResizeObserver(()=>{
    if(result&&el("grid").clientWidth&&windowSize()!==width)focus(index,true);
  });
  resize.observe(el("grid"));
  el("prev").onclick=()=>{pause();focus(index-1);};
  el("next").onclick=()=>{pause();focus(index+1);};
  el("origin").onclick=()=>{pause();focus(result.first,true);};
  el("jump").onclick=()=>{
    pause();
    const errors=active().candidate.mismatches;
    focus(errors.find(i=>i>index)??errors[0]??255,true);
  };
  el("range").oninput=()=>{pause();focus(Number(el("range").value)-1,true);};
  el("replay").onclick=()=>{
    if(clock){pause();return;}
    const center=index,n=selected().packets,len=Math.min(7,n);
    const from=Math.max(0,Math.min(n-len,center-Math.floor(len/2)));
    let at=from;
    function step(){
      if(at>=from+len){pause();focus(center,true);return;}
      focus(at,at===from&&width<len);
      const delay=active().candidate.rows[at++].wrong?1280:530;
      clock=setTimeout(step,delay);
      replayLabel();
    }
    step();
  };
  function boundary(size,locate){
    prefix=size;
    const p=result.example.boundary.find(p=>p.n===size);
    for(const b of el("prefixes").children)b.setAttribute("aria-pressed",String(+b.dataset.n===size));
    const row=result.full.sides[1].candidate.rows[size-1];
    write("prefix-result",mark(size,"packet")+" · Last display "+label(row.shown)+" · "+
      mark(p.receipt.qnx.display_mismatches,"error")+" in this run");
    if(locate)choose("full",1,size-1);
  }
  function open(verified,options={}){
    result=verified;
    const {example:e,platform,reduced,full}=result;
    const trial=isTrial();
    const platformName=e?"Windows and QNX 8.0":platform?"Host and QNX 8.0":"Host only";
    write("source",(e?"Recorded · "+currentName():"Local · Private")+" · "+platformName);
    write("title",e?trial?"3 packets passed. 78 errors in the full run.":"All 20,000 displays match on both builds.":verdictText(result));
    write("intro",e?trial?"The trial fix resumes at #20000, but the QNX app misses every 256th update.":
      "The corrected receiver publishes each accepted update. Compare the same packet with the trial fix.":
      "Both inputs were checked locally. Select a test to compare the two receivers.");
    write("switch",trial?"Show corrected build":"Show trial fix");
    visible("switch",!!e);visible("clear",!e);visible("kit",!!e);visible("check",!e);
    visible("boundary",!!e);
    visible("trace",platform);
    if(result.captureMatched)captureMatched();
    if(e){write("trace","Trace QNX");visible("limit",true);}
    else attach(null);
    el("more").open=false;
    write("more-title",e?"See the C change, verify the boundary or run locally":"Run locally and verify the evidence");
    el("tests").replaceChildren();
    for(const key of ["reduced","full"]){
      result[key].sides.forEach((s,i)=>{
        const button=document.createElement("button"),total=result[key].packets;
        const failures=s.candidate.mismatches.length;
        s.maxLength=s.candidate.rows.reduce((max,r,j)=>Math.max(max,label(r.seq).length,
          label(r.shown).length,label(r.expected).length,label(s.original.rows[j].shown).length),5);
        button.type="button";
        button.dataset.key=key+i;
        button.classList.toggle("fx-off",!!failures);
        const test=key==="full"?"Full":"Reduced";
        const name=system(s);
        button.setAttribute("aria-label",test+" test, "+name+", "+mark(total,"packet")+", "+mark(failures,"error"));
        button.innerHTML=`<span>${test} · ${name}</span><b>${failures?"× "+mark(failures,"error"):"✓ "+qty(total)+" / "+qty(total)}</b>`;
        button.onclick=()=>choose(key,i);
        el("tests").append(button);
      });
    }
    if(e){
      el("prefixes").replaceChildren(...e.boundary.map(p=>{
        const b=document.createElement("button");
        b.type="button";b.dataset.n=p.n;
        b.textContent=p.n+" · "+(p.pass?"Pass":"Fail");
        b.classList.toggle("fx-off",!p.pass);
        b.onclick=()=>boundary(p.n,true);
        return b;
      }));
      boundary(256,false);
      write("bad",e.trial.match(/\+\+slot;[\s\S]*?\n        }/)[0].replaceAll("\n        ","\n"));
      write("good",e.corrected.slice(e.corrected.indexOf("delivery_step("),e.corrected.indexOf("return screen.valid;")+20)
        .trim().replaceAll("\n    ","\n"));
    }
    const report=fixReport(result);
    write("sha",["SHA-256","Original header   "+report.original_header_sha256,
      "Candidate header  "+report.candidate_header_sha256,"Reduced input     "+reduced.before.inputHash,
      "Full input        "+full.before.inputHash,"Reduced C test    "+reduced.before.fixture,
      "Full C test       "+full.before.fixture].join("\n"));
    show("validation",true);
    const test=options.scope??(reduced.pass?"full":"reduced");
    const failed=result[test].sides.findLastIndex(s=>!s.candidate.pass);
    const which=options.side??(failed<0?result[test].sides.length-1:failed);
    choose(test,which,options.position??(e?255:undefined));
    if(e&&(options.trace||options.timing||options.deadline))
      messages.open(result,index,options.trace||1,null,[],options.timing,options.deadline);
    if(options.attachment)messages.open(result,index,1,options.attachment);
  }
  el("switch").onclick=()=>switchBuild({variant:isTrial()?"guard":"trial",position:index,scope,side,...messages.selection()});
  const sourceIndex=()=>scope==="full"?index:result.lines[index]-2;
  el("limit").onclick=()=>{
    pause();
    if(result.example||attachment)messages.open(result,sourceIndex(),attempt,attachment,[],false,{});
  };
  el("trace").onclick=()=>{
    pause();
    if(result.example||attachment)messages.open(result,sourceIndex(),attempt,attachment);
    else el("attach").click();
  };
  el("attach").onchange=()=>{
    const files=[...el("attach").files];el("attach").value="";
    if(files.length&&result?.platform&&!result.example)messages.open(result,sourceIndex(),1,null,files);
  };
  el("unlink").onclick=()=>{
    pause();attach(null);error();el("trace").focus({preventScroll:true});
  };
  el("clear").onclick=clear;
  el("open").onclick=()=>{pause();el("file").click();};
  el("file").onchange=()=>{
    const files=[...el("file").files];
    el("file").value="";
    if(result&&files.length)loadFile(files);
  };
  el("iso").onclick=openIsolation;
  function savePrefix(n){
    pause();
    download("receiver-"+n+"-"+result.example.variant+".zip",archive(prefixFiles(result,n)),"application/zip");
  }
  el("kit").onclick=()=>savePrefix(256);
  el("prefix-save").onclick=()=>savePrefix(prefix);
  el("save").onclick=()=>download("validation.json",JSON.stringify(result.example.data)+"\n","application/json");
  el("report").onclick=()=>download("validation.html",fixHTML(result),"text/html;charset=utf-8");
  el("bundle").onclick=()=>download("validation-results.zip",archive({
    "validation-summary.json":JSON.stringify(fixReport(result),null,2)+"\n",
    "validation.xml":fixJUnit(result),"validation.csv":fixChanges(result),
    "validation.md":fixMarkdown(result),"validation.html":fixHTML(result)}),"application/zip");
  return {open,leave,pause};
}
