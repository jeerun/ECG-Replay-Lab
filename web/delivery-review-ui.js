import {icon} from "./simulation-ui.js";
import {isolationPane,mountIsolation} from "./delivery-isolation-ui.js";
import {readIPCFiles,saveReplayFiles} from "./delivery-ipc-ui.js";
import {ipcFile,readExampleIPC,exampleTraces} from "./delivery-ipc.js";
import {validationPane,mountValidation,checkCaptureFile} from "./delivery-validation-ui.js";
import {fixFile,readFixExamples,fixExample} from "./delivery-validation-example.js";
import {maxValidationBytes,readValidation} from "./delivery-validation.js";
import {isolationFile,readIsolation} from "./delivery-isolation.js";
import {guardEngine,maxFile,csvHeader,reasons,displayChanges,deliveryJUnit} from "./delivery-data.js";
import {archive} from "./organ-order-kit.js";
import {downloadCTest,downloadRollover} from "./delivery-compare.js";
import {reviewFile,readReviewExamples,reviewExample,reviewResults,checkReviewInput,checkProgram,programMatches,maxProgram,reviewMarkdown,reviewHTML,reviewReport,limitFiles} from "./delivery-review.js";

const tabs={limit:"20K packets",validate:"Test a fix",counter:"Counter wrap",results:"My results"};
const packets=n=>n.toLocaleString("en-US");
const sampleHint="Unzip a sample, then select the files from one test together.";
const number=n=>n===null?"Blank":"#"+n;
const plural=(n,name)=>packets(n)+" "+name+(n===1?"":"s");
const arrows=(id,dir,label)=>`<button id="dv-bk-${id}" aria-label="${label}" title="${label}">${icon(dir)}</button>`;
const kit=(id,title)=>`<button id="dv-bk-${id}">${title} <small>ZIP ↓</small></button>`;
export const reviewTabs=`
  <div class="dv-tabs" id="dv-review-tabs" role="group" aria-label="Build check" hidden>
    ${Object.entries(tabs).map(([id,title])=>`<button id="dv-bk-${id}" aria-pressed="false">${title}</button>`).join("")}
  </div>`;

export const reviewPane=`
  <section id="dv-review" class="dv-pane" aria-label="Build results" hidden>
    <div id="dv-bk-busy" role="status" hidden>Checking CSV files and rebuilding the C test…</div>
    <div id="dv-bk-import" hidden>
      <div class="dv-source">Private · Checked in this browser</div>
      <h3>Check your test results</h3>
      <p>Choose the output from a test run. We’ll match the files by checksum and replay every arrival.</p>
      <button id="dv-bk-drop">${icon("build")}<b>Choose files or drop them here</b><span>JSON results or JSON + CSV · Up to 20,000 packets</span></button>
      <input id="dv-bk-files" type="file" accept=".csv,.json,text/csv,application/json" multiple hidden>
      <div class="fx-import">
        <div><b>Test a fix</b>
          <p>Select <code>validation.json</code>. You can add the original packet CSV and up to two full QNX logs.</p>
          <p id="dv-bk-sample-note" role="status">${sampleHint}</p>
        </div>
        <div class="fx-samples">
          <button id="dv-bk-sample" title="20,000 arrivals · two QNX runs">Get sample files <small>ZIP ↓</small></button>
          <button id="dv-bk-zero" title="513 arrivals · compare missing and valid zero values">Rollover files <small>ZIP ↓</small></button>
        </div>
      </div>
      <div class="bk-formats">
        <div><b>CTest</b><p>Select <code>qnx.json</code> and <code>qnx.csv</code>, or the two <code>host</code> files. Add another build to compare.</p></div>
        <div><b>Python receiver test</b><p>Select <code>receiver.json</code> and <code>host.csv</code>. Include <code>qnx.csv</code> if you used a guest.</p></div>
      </div>
      <div class="bk-buttons">${kit("get","Get CMake example")}<button id="dv-bk-one">Open one CSV</button><button id="dv-bk-plain">Compare CSVs</button></div>
      <details id="dv-bk-steps">
        <summary>How to create your first test files</summary>
        <p>Extract the CMake example. From that folder, use a C11 compiler, CMake 3.20+, Node.js 22.12+ and Python 3.11+.</p>
        <pre id="dv-bk-commands" tabindex="0">cmake -S examples/packet-timing/cmake -B build/screen -DCMAKE_BUILD_TYPE=Release
cmake --build build/screen --config Release
ctest --test-dir build/screen -C Release -L ecg-replay --no-tests=error --output-on-failure</pre>
        <button id="dv-bk-copy">Copy commands</button>
        <p>After two tests pass, select <code>host.json</code> and <code>host.csv</code> from <code>build/screen/ecg-replay/screen/rollover/results/Release/</code>. If a build stops early, the previous files may still be there.</p>
        <p>To check the executable too, select <b>Check program</b> after opening the results. Choose the <code>ecg_screen_rollover</code> test program from this build.</p>
        <p>For the saved QNX run, select <code>rollover-bug.json</code> and <code>rollover-bug.csv</code> from <code>evidence/qnx-ctest/</code>. Choose <b>Add second build</b> and select the two <code>rollover-fixed</code> files.</p>
      </details>
      <p class="bk-muted">Use packet numbers and timestamps only. Nothing is uploaded. <span id="dv-bk-return-note"></span></p>
      <button id="dv-bk-return" hidden>Back to my results</button>
    </div>
    ${isolationPane}
    ${validationPane}
    <div id="dv-bk-result" hidden>
      <div class="bk-intro">
        <div><div class="dv-source" id="dv-bk-source"></div><h3 id="dv-bk-headline"></h3></div>
        <div class="bk-buttons">
          <button id="dv-bk-toggle" class="sm-primary">Show corrected build</button>
          <button id="dv-bk-isolate" aria-controls="dv-bk-isolation">Isolate failure</button>
          <button id="dv-bk-load">New files</button><button id="dv-bk-add">Add second build</button>
          <button id="dv-bk-flip">Swap builds</button>
          <button id="dv-bk-code-toggle" aria-controls="dv-bk-code" aria-expanded="false">Show C change</button>
        </div>
      </div>
      <p id="dv-bk-context"></p>
      <section id="dv-bk-code" aria-label="Change in the example application" hidden>
        <div><strong id="dv-bk-old-title"></strong><pre id="dv-bk-old"></pre></div>
        <div><strong id="dv-bk-new-title"></strong><pre id="dv-bk-new"></pre></div>
        <p id="dv-bk-cause"></p>
      </section>
      <div class="bk-instrument">
        <div class="bk-read">
          <div><b id="dv-bk-packet"></b><span id="dv-bk-age"></span></div>
          <span>Expected <b id="dv-bk-expected"></b></span>
        </div>
        <div class="bk-plot">
          <div class="bk-info">
            <span id="dv-bk-order">Arrival</span>
            ${[0,1].map(i=>`<div id="dv-bk-info-${i}"><span id="dv-bk-name-${i}"></span><strong id="dv-bk-value-${i}"></strong>
              <span id="dv-bk-grade-${i}"></span></div>`).join("")}
          </div>
          <div id="dv-bk-scope">
            <div id="dv-bk-cells" role="group" aria-label="Choose an arrival"></div>
            <canvas id="dv-bk-traces" aria-hidden="true"></canvas>
          </div>
        </div>
        <div class="bk-wide" id="dv-bk-wide" hidden>
          <span>1</span>
          <div><canvas id="dv-bk-map" aria-hidden="true"></canvas><input id="dv-bk-range" type="range" aria-label="Select arrival across the full test" min="1" step="1"></div>
          <span id="dv-bk-total"></span>
        </div>
        <div class="bk-legend"><span><i></i>Expected</span><span><i></i>Displayed</span><span>× Mismatch</span><span id="dv-bk-line"></span></div>
        <div class="bk-controls">
          <div>
            ${arrows("prev","back","Previous arrival")}
            <button id="dv-bk-play"></button>
            ${arrows("next","next","Next arrival")}
          </div>
          <button id="dv-bk-error"></button>
        </div>
      </div>
      <p id="dv-bk-why"></p>
      <div class="bk-buttons bk-actions">
        <button id="dv-bk-inspect">Inspect rows</button>
        ${kit("kit","Get CMake example")}${kit("limit-kit","Get C test")}
        <button id="dv-bk-program" aria-expanded="false" aria-controls="dv-bk-programs">Check program</button>
        <button id="dv-bk-report">Save report <small>HTML ↓</small></button>
        ${kit("bundle","Test results")}
        <button id="dv-bk-own">Check my files ${icon("arrow")}</button>
        <button id="dv-bk-clear">Clear files</button>
      </div>
      <section id="dv-bk-programs" aria-label="Match test programs" hidden>
        <b>Does this result belong to your build?</b>
        <p>Select the exact test executable, such as <code>ecg_screen_rollover</code>. This browser checks SHA-256 locally. It never runs, uploads or exports the program. Up to 128 MiB.</p>
        ${[0,1].map(i=>`<div id="dv-bk-program-row-${i}" class="bk-buttons">
          <button id="dv-bk-pick-${i}"></button><input type="file" id="dv-bk-exe-${i}" hidden>
          <span id="dv-bk-match-${i}"></span>
          <button id="dv-bk-reset-${i}" hidden>Remove check</button>
        </div>`).join("")}
        <p id="dv-bk-hold" role="alert" hidden>Reports paused. Select a matching program or remove the check to review the logs alone.</p>
      </section>
      <details id="dv-bk-proof">
        <summary><b id="dv-bk-check"></b><span>Verification details</span></summary>
        <p id="dv-bk-role"></p><p id="dv-bk-verify"></p>
        <p id="dv-bk-original"></p>
        <button id="dv-bk-capture">Check original CSV</button>
        <input type="file" id="dv-bk-input" accept=".csv,text/csv" hidden>
        <pre id="dv-bk-hashes"></pre>
      </details>
    </div>
  </section>`;

// One ordinal scale across both tracks. Map packet IDs to signed offsets from
// the first visible expected value so UINT32_MAX → 0 is a one-step increment.
// Blank displays get their own dashed baseline. Only visible rows are painted.
function canvasContext(canvas){
  const w=canvas.clientWidth,h=canvas.clientHeight,scale=Math.min(3,window.devicePixelRatio||1);
  if(!w||!h)return null;
  canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
  const ctx=canvas.getContext("2d");
  ctx.scale(scale,scale);
  return {ctx,w,h};
}
function drawTracks(canvas,tracks,start,end,focus){
  const out=canvasContext(canvas);if(!out)return;
  const {ctx,w,h}=out,slot=w/(end-start),lane=h/2;
  const points=tracks.flatMap(t=>t.slice(start,end).flatMap(r=>[r.expected,r.shown])).filter(n=>n!==null);
  const base=points[0]??0,offset=n=>(n-base)|0;
  const levels=Array.from(new Set(points.map(offset))).sort((a,b)=>a-b);
  const y=n=>n===null?lane-10:!levels.length||levels.length===1?lane/2:
    12+(lane-36)*(1-levels.indexOf(offset(n))/(levels.length-1));
  const x=i=>(i-start+.5)*slot;
  ctx.fillStyle="#65e4cd12";ctx.fillRect(x(focus)-slot/2,0,slot,h);
  ctx.strokeStyle="#25414e";ctx.lineWidth=1;
  ctx.beginPath();
  for(let i=0;i<end-start;i++){
    ctx.moveTo(i*slot,0);ctx.lineTo(i*slot,h);
  }
  ctx.moveTo(0,lane);ctx.lineTo(w,lane);ctx.stroke();
  const good="#6ee1c8",bad="#ffae70";
  for(const rows of tracks){
    ctx.save();
    for(const key of ["expected","shown"]){
      const expected=key==="expected";
      ctx.lineWidth=expected?1.8:2.4;
      ctx.setLineDash(expected?[5,4]:[]);
      ctx.lineJoin="round";
      for(let i=start;i<end;i++){
        const row=rows[i],value=row[key],left=x(i)-slot*.5;
        ctx.strokeStyle=expected?"#a6c7ed":row.wrong?bad:good;
        const height=y(value);
        if(value===null){
          ctx.save();ctx.setLineDash([2,4]);ctx.globalAlpha=.65;
          ctx.beginPath();ctx.moveTo(left+3,height);ctx.lineTo(left+slot-3,height);ctx.stroke();ctx.restore();continue;
        }
        ctx.beginPath();
        if(i>start&&rows[i-1][key]!==null)ctx.moveTo(left,y(rows[i-1][key]));
        else ctx.moveTo(left,height);
        ctx.lineTo(left,height);ctx.lineTo(left+slot,height);ctx.stroke();
      }
    }
    for(let i=start;i<end;i++){
      const r=rows[i],cy=y(r.shown),cx=x(i);
      ctx.strokeStyle=r.wrong?bad:good;
      ctx.fillStyle="#0b1b25";ctx.lineWidth=i===focus?2.6:2;
      ctx.beginPath();ctx.arc(cx,cy,i===focus?6:4,0,2*Math.PI);ctx.fill();
      if(r.wrong){
        const d=i===focus?5:4;
        ctx.beginPath();
        ctx.moveTo(cx-d,cy-d);ctx.lineTo(cx+d,cy+d);ctx.moveTo(cx+d,cy-d);ctx.lineTo(cx-d,cy+d);
      }else if(r.shown===null)continue;
      ctx.stroke();
    }
    ctx.restore();ctx.translate(0,lane);
  }
}

const textsFor=result=>[...result.records.map(r=>JSON.stringify(r)),...result.sides.map(s=>s.data.raw)];
function evidenceZip(result){
  const files={"review.md":reviewMarkdown(result),"review.html":reviewHTML(result),
    "review.json":JSON.stringify(reviewReport(result),null,2)+"\n"};
  if(!result.isCTest)files["receiver.json"]=JSON.stringify(result.records[0],null,2)+"\n";
  for(const [i,s] of result.sides.entries()){
    const k=s.name.toLowerCase();
    files[k+".csv"]=s.data.raw;
    files[k+".xml"]=deliveryJUnit(s.run);
    if(result.isCTest)files[k+".json"]=JSON.stringify(result.records[i],null,2)+"\n";
  }
  if(result.pair)files["changes.csv"]=displayChanges(result.pair);
  return archive(files);
}
function summary(review){
  const {kind,pair,platform,parity,mismatch,packets:n}=review;
  if(kind==="counter")return ["The screen froze at counter wrap",
    "QNX ran two C builds. The first rejected #0 after #4294967295. The fix cleared all four display errors."];
  if(kind==="limit")return ["One missed update in 20,000 packets",
    "Windows passed. On QNX, a deliberate bug in the C app froze the display at #19999."];
  if(kind==="fixed")return ["Both builds displayed #20000",
    "The fix skips the out-of-order #19998, then accepts #20000. Both platforms match on every arrival."];
  const shared=packets(n)+" arrivals · "+review.budget/1000+" ms limit. ";
  if(platform)return [!mismatch.length?"Host and QNX both passed":!parity.count?"The outputs agree but both fail":"Host and QNX differ on "+plural(parity.count,"arrival"),
    shared+(parity.count?"First difference at CSV line "+(parity.first+2)+".":"The two builds showed the same values.")];
  if(pair){
    const r=pair.report;
    return [!r.after_mismatches?(r.fixed?"All display errors fixed":"Both builds passed"):
      r.new_mismatches?"The new build introduced "+plural(r.new_mismatches,"error"):plural(r.remaining,"error")+" left",
      shared+packets(r.fixed)+" fixed · "+packets(r.new_mismatches)+" new · "+packets(r.remaining)+" still wrong."];
  }
  return [mismatch.length?plural(mismatch.length,"display error"):"All display decisions passed",
    shared+"The bottom track shows what the guard expected."];
}
function detail(review,index){
  const r=review.sides[0].run.rows[index];
  if(review.kind==="counter"){
    return ["The first packet is 1 µs over the 100 ms limit. Both screens stay blank.",
      "The first in-time packet puts #4294967294 on both screens.",
      "Both receivers reach the largest value of a 32-bit counter.",
      "The original display stayed at #4294967295. The corrected receiver moved forward one step to #0.",
      "An older packet arrived again. The corrected receiver keeps #0 on screen.",
      "The guard ignores the duplicate #0. Only the corrected screen still shows #0.",
      "The final packet meets the 100 ms limit exactly. The original screen is still frozen."][index];
  }
  if((review.kind==="limit"||review.kind==="fixed")&&index===19998)
    return review.kind==="limit"?"Packet #19998 arrived out of order. Both builds held it, but the QNX branch of the app stayed paused.":
      "Packet #19998 arrived out of order. Both receivers hold #19999 and stay ready for the next update.";
  const guard=r.flags?reasons(r.flags).join(" and ")+". "+(r.expected===null?"Keep the screen blank.":"Keep "+number(r.expected)+" on screen."):
    "Accepted. The screen should update to "+number(r.expected)+".";
  const wrong=review.sides.filter(s=>s.run.rows[index].wrong);
  return guard+" "+(wrong.length?wrong.map(s=>s.name+" showed "+number(s.run.rows[index].shown)).join(" · ")+".":review.pair?"Both displays match.":"The display matches.");
}

export function mountReview({$:find,set:write,show:toggle,read,error,proof,visible,download,inspect,plain,clear}){
  const $=k=>find("bk-"+k),set=(k,s)=>write("bk-"+k,s),show=(k,v)=>toggle("bk-"+k,v);
  const activeTab=()=>view==="fixed"||view==="isolate"?"limit":view;
  let verified=null,fixRecords=null,ipcRecords=null;
  const library=async()=>ipcRecords??(ipcRecords=await readExampleIPC(await read(ipcFile),fixRecords,proof));
  const validation=mountValidation({$,set,show,download,proof,error,library,
    otherRuns:async variant=>{
      const opposite=await fixExample(fixRecords,variant==="trial"?"guard":"trial",examples,proof);
      return exampleTraces(await library(),opposite,proof);
    },
    switchBuild:options=>open("validate",false,options),
    loadFile:files=>load(files),clear:()=>$("clear").click(),
    openIsolation:()=>open("isolate",false)});
  const isolation=mountIsolation({$,set,show,download,own:()=>open("results"),
    back:fixed=>open(fixed?"fixed":"limit",false,{returning:true})});
  let review=null,mine=null,view="counter",epoch=0,focus=0,timer=0,examples=null,tracks=[],adding=false;
  const current=id=>visible()&&epoch===id;
  const stepText=n=>review.packets>n?(review.kind?"Replay last "+n:"Replay window"):"Replay "+plural(n,"packet");
  const replayLength=()=>Math.min(7,review.packets);
  const playLabel=()=>{
    if(!review)return;
    $("play").innerHTML=timer?icon("pause")+"Pause":icon("play")+stepText(replayLength());
  };
  function pause(){clearTimeout(timer);timer=0;playLabel();isolation.pause();validation.pause();}
  let checking=null;
  function leave(){
    if(checking)checking.programIssue="Check interrupted. Choose this program again.";
    checking=null;epoch++;pause();validation.leave();adding=false;
  }
  function map(){
    const out=canvasContext($("map"));if(!out)return;
    const {ctx,w,h}=out,scale=w/review.packets;
    ctx.fillStyle="#31525f";ctx.fillRect(0,0,w,h);
    ctx.fillStyle="#ffad72";
    for(const i of review.mismatch)ctx.fillRect(Math.min(w-2,i*scale),0,Math.max(2,scale),h);
  }
  let windowKey="";
  function draw(){
    if(!visible()||!review||$("result").hidden)return;
    const n=review.packets,cells=$("cells"),width=cells.clientWidth;
    if(!width)return;
    const digits=String(n).length,span=Math.min(n,7,Math.max(1,Math.floor(width/(digits>=4?54:digits===1?24:34))));
    const start=Math.max(0,Math.min(n-span,focus-Math.floor(span/2)));
    const key=start+"/"+span;
    if(key!==windowKey){
      cells.replaceChildren();windowKey=key;
      for(let i=start;i<start+span;i++){
        const button=document.createElement("button"),r=review.sides[0].run.rows[i];
        button.textContent=String(i+1);
        button.setAttribute("aria-label","Arrival "+(i+1)+", packet "+r.seq+". Expected "+number(r.expected)+". "+
          review.sides.map(s=>s.name+" "+number(s.run.rows[i].shown)+(s.run.rows[i].wrong?", mismatch.":", correct.")).join(" "));
        button.onclick=()=>select(i);
        cells.append(button);
      }
    }
    for(const [i,button] of [...cells.children].entries()){
      const chosen=start+i===focus;
      button.setAttribute("aria-pressed",String(chosen));button.tabIndex=chosen?0:-1;
    }
    show("wide",span<n);
    if(span<n){
      $("range").max=String(n);$("range").value=String(focus+1);
      $("range").setAttribute("aria-valuetext","Arrival "+(focus+1)+" of "+n);
      if($("map").clientWidth!==Number($("map").dataset.size)){
        map();$("map").dataset.size=String($("map").clientWidth);
      }
    }
    drawTracks($("traces"),tracks,start,start+span,focus);
  }
  const observer=new ResizeObserver(()=>draw());
  observer.observe($("scope"));
  function select(i,automatic=false){
    if(!automatic)pause();
    const key=$("cells").contains(document.activeElement);
    focus=Math.max(0,Math.min(review.packets-1,i));
    const a=review.sides[0].run.rows[focus];
    set("packet","Packet "+number(a.seq));set("age",a.age/1000+" ms old");
    set("expected",number(a.expected));set("line","CSV line "+(focus+2));
    set("why",detail(review,focus));
    for(let i=0;i<2;i++){
      const r=tracks[i][focus];
      set("value-"+i,number(r.shown));$("value-"+i).classList.toggle("bk-bad",r.wrong);
    }
    $("prev").disabled=focus===0;$("next").disabled=focus===review.packets-1;
    const err=review.mismatch;
    show("error",err.length>0);
    const pos=err.indexOf(focus);
    const explain=review.kind==="limit"&&pos===0;
    set("error",explain?"See trigger":pos<0?"Jump to error":err.length>1?"Next error · "+(pos+1)+" / "+err.length:"Only error");
    $("error").disabled=!explain&&pos>=0&&err.length===1;
    draw();
    if(key)$("cells").querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});
    if(!automatic)write("announce",$("packet").textContent+". "+$("why").textContent);
  }
  $("cells").onkeydown=e=>{
    const delta={ArrowRight:1,ArrowLeft:-1,Home:-focus,End:review.packets-1-focus}[e.key];
    if(Number.isInteger(delta)){e.preventDefault();select(focus+delta);}
  };
  $("prev").onclick=()=>select(focus-1);
  $("next").onclick=()=>select(focus+1);
  $("range").oninput=()=>select(Number($("range").value)-1);
  $("error").onclick=()=>select(review.kind==="limit"&&focus===review.selected?focus-1:
    review.mismatch.find(i=>i>focus)??review.mismatch[0]);
  $("play").onclick=()=>{
    if(timer){pause();return;}
    const end=review.kind?review.packets-1:Math.min(review.packets-1,Math.max(replayLength()-1,focus+3));
    function next(i){
      select(i,true);
      if(i===end){pause();write("announce",$("why").textContent);return;}
      timer=setTimeout(()=>next(i+1),850);
    }
    next(end+1-replayLength());playLabel();
  };

  function code(open){
    show("code",open);$("code-toggle").setAttribute("aria-expanded",String(open));
    set("code-toggle",open?"Hide C change":"Show C change");
    if(!open)return;
    const wrap=review.kind==="counter";
    set("old-title",wrap?"Original · screen.c":"Original · QNX application branch");
    set("new-title",wrap?"Corrected · screen.c":"Corrected · receiver.h");
    set("old",review.oldCode);set("new",review.newCode);
    set("cause",wrap?"A plain comparison treats 0 as older. Unsigned subtraction counts the step from 4294967295 to 0 as 1.":
      "The QNX branch never clears paused after holding a packet. The fix calls the guard on every arrival.");
  }
  function programs(open){
    const {sides,kind}=review;
    const blocked=sides.some(s=>s.programIssue),busy=!!checking;
    const matched=sides.filter(programMatches).length;
    show("program",!kind);
    show("programs",!kind&&(open||blocked||busy));
    $("program").setAttribute("aria-expanded",String(!$("programs").hidden));
    set("program",blocked?"Check failed":busy?"Checking…":matched===sides.length?
      (matched===1?"Program matched":"Both programs matched"):matched?"1 of 2 matched":"Check program");
    $("program").classList.toggle("bk-bad",blocked);
    $("program").disabled=busy;
    $("program").setAttribute("aria-label",blocked?"Review the failed program check":$("program").textContent);
    for(const k of ["report","bundle","flip","add"])$(k).disabled=busy||blocked;
    show("hold",blocked);
    for(const i of [0,1]){
      const s=sides[i];
      show("program-row-"+i,!!s);
      if(!s)continue;
      const ok=programMatches(s);
      set("pick-"+i,"Select "+s.name+" program");
      $("pick-"+i).disabled=busy;
      $("reset-"+i).disabled=busy;
      $("reset-"+i).setAttribute("aria-label","Remove "+s.name+" program check");
      show("reset-"+i,!!s.programIssue||ok);
      set("match-"+i,s===checking?"Checking SHA-256…":s.programIssue||(ok?"Matched · "+s.programDigest.slice(0,12)+"…":"Unchecked"));
      $("match-"+i).className=s.programIssue?"bk-bad":ok?"bk-matched":"";
    }
  }
  $("program").onclick=()=>{
    pause();programs($("programs").hidden);
    if(!$("programs").hidden)$("programs").scrollIntoView({block:"nearest"});
  };
  for(const i of [0,1]){
    $("pick-"+i).onclick=()=>$("exe-"+i).click();
    $("reset-"+i).onclick=()=>{
      const s=review.sides[i];delete s.programDigest;delete s.programIssue;
      programs(true);$("pick-"+i).focus();write("announce",s.name+" program check removed.");
    };
    $("exe-"+i).onchange=async()=>{
      const input=$("exe-"+i),file=input.files[0],id=epoch,r=review,s=r?.sides[i];
      input.value="";
      if(!file||!current(id)||!s||r.kind||checking)return;
      checking=s;delete s.programIssue;delete s.programDigest;programs(true);
      let digest,issue;
      try{
        if(!file.size||file.size>maxProgram)throw Error("Choose a test executable up to 128 MiB.");
        digest=await checkProgram(r,i,new Uint8Array(await file.arrayBuffer()));
      }catch(e){issue=e.name==="Error"?e.message:"Cannot read the program. Choose a local file.";}
      if(!current(id)||r!==review)return;
      checking=null;
      if(issue)s.programIssue=issue;
      else s.programDigest=digest;
      programs(true);
      $("programs").scrollIntoView({block:"nearest"});
      write("announce",issue||s.name+" program matches the digest in the receipt.");
    };
  }
  function verification(){
    const {inputMatched,sides,fixture,inputHash}=review;
    set("check","CSV and C test match · SHA-256");
    set("role",review.kind==="counter"?"QNX 8.0 ran both builds of the example screen library. CTest saved one observation per arrival. The original build contains a deliberate comparison bug.":
      review.kind?"Windows and QNX 8.0 ran the same generated C test. This viewer reconstructs the 20,000 rows and checks the exact output hashes recorded for each build.":
      "These results come from your files. The viewer runs no executable from a receipt.");
    set("verify","Replayed "+plural(review.packets,"arrival")+" with the "+(guardEngine()?"C guard (WebAssembly) and JavaScript reference":"JavaScript reference")+
      ". The CSV digests, generated C test and verdicts match. The receipts supply the platform and program hashes. This check cannot authenticate the binaries or the machine.");
    set("original",inputMatched?"Input capture matches the receipt.":"The original input hash is unconfirmed. Check the capture if it included earlier display values.");
    show("capture",!inputMatched);
    set("hashes",["Input     "+inputHash,"C test    "+fixture,...sides.flatMap(s=>[
      "",s.name+" · "+(s.target?"QNX 8.0.0 x86pc":"Host"),"Output    "+s.result.csv_sha256,"Program   "+s.result.program_sha256
    ])].join("\n"));
  }
  function render(prefer){
    show("busy",false);show("result",true);show("import",false);
    const {kind,pair,platform,sides,packets:n}=review;
    const wrap=kind==="counter",own=!kind;
    code(false);$("proof").open=false;windowKey="";delete $("map").dataset.size;
    show("code-toggle",!own);show("toggle",!wrap&&!own);show("isolate",!wrap&&!own);
    set("toggle",kind==="fixed"?"Show original build":"Show corrected build");
    show("add",own&&review.isCTest&&!pair);show("flip",own&&pair&&!platform);
    show("clear",own);show("load",own);show("own",!own);show("kit",wrap);show("limit-kit",!own&&!wrap);
    set("inspect",pair?"Inspect rows":"Inspect packets");
    const source=own?(review.isCTest?"Local CTest":"Local receiver test")+" · "+(platform?"Host and QNX":sides[0].system+" receipt"):
      wrap?"Recorded on QNX 8.0 · CTest":"Windows vs QNX 8.0 · Recorded C test";
    const [headline,description]=summary(review);
    set("source",source);set("headline",headline);set("context",description);
    const second=pair?sides[1].run.rows:sides[0].run.rows.map(r=>({...r,shown:r.expected,wrong:false}));
    tracks=[sides[0].run.rows,second];
    for(let i=0;i<2;i++){
      const s=sides[i],issues=s?.run.mismatches.length??0;
      set("name-"+i,wrap?(i?"Corrected":"Original"):s?.name??"Reference");
      $("info-"+i).title=s?s.system+" · Program SHA-256 "+s.result.program_sha256:"Guard computed from the arrivals.";
      set("grade-"+i,!s?"Guard":issues?plural(issues,"error"):"Pass · "+packets(n)+"/"+packets(n));
      $("grade-"+i).classList.toggle("bk-bad",issues>0);
    }
    set("total",packets(n));$("play").disabled=n<2;
    programs(false);verification();select(prefer??review.selected);
    write("announce",headline+". "+$("why").textContent);
  }
  function form(){
    set("sample-note",sampleHint);
    show("result",false);show("busy",false);show("import",true);
    show("return",!!mine);set("copy","Copy commands");
    set("return-note",mine?"Your previous results are still available.":"");
  }
  function begin(which){
    leave();view=which;error();
    for(const k of Object.keys(tabs))$(k).setAttribute("aria-pressed",String(activeTab()===k));
    show("import",false);show("result",false);show("isolation",false);show("busy",true);
    find("review").parentElement.scrollTop=0;
    return epoch;
  }
  async function open(which,focusTab=true,options={}){
    const resume=!which,prior=review,previous=focus;
    const id=begin(which==="check"?"counter":which??view);
    if(focusTab)$(activeTab()).focus({preventScroll:true});
    if(view==="results"){
      review=mine;
      if(mine)render(resume&&mine===prior?previous:undefined);
      else form();
      return;
    }
    if((resume||options.returning)&&prior?.kind===view){
      render(previous);
      if(options.returning)$("isolate").focus({preventScroll:true});
      return;
    }
    try{
      if(!examples)examples=await readReviewExamples(await read(reviewFile));
      if(!current(id))return;
      if(view==="validate"){
        if(!fixRecords)fixRecords=await readFixExamples(await read(fixFile));
        if(!current(id))return;
        const data=await fixExample(fixRecords,options.variant??"trial",examples,proof);
        if(!current(id))return;
        show("busy",false);
        validation.open(data,options);
        if(!focusTab)$("fx-switch").focus({preventScroll:true});
        return;
      }
      if(view==="isolate"){
        if(!verified)verified=await readIsolation(await read(isolationFile),examples,proof);
        if(!current(id))return;
        show("busy",false);
        isolation.open(verified,options.mask??7,!!options.fixed);
        if(!focusTab)$("iso-keep-1").focus({preventScroll:true});
        return;
      }
      const result=await reviewExample(examples,view,proof);
      if(!current(id))return;
      review=result;
      render();
      if(!focusTab)$(options.returning?"isolate":"toggle").focus({preventScroll:true});
    }catch{
      if(!current(id))return;
      review=null;show("busy",false);
      error("Could not verify the recorded build. Reload the viewer or check your own results.");
    }
  }
  for(const k of Object.keys(tabs))$(k).onclick=()=>open(k);
  $("iso-validate").onclick=()=>open("validate",false);
  $("fx-tools").onclick=()=>{
    const id=epoch;
    downloadCTest($("fx-tools"),()=>current(id),download,error);
  };
  $("iso-download").onclick=()=>{
    const id=epoch;
    downloadCTest($("iso-download"),()=>current(id)&&view==="isolate",download,error);
  };
  $("isolate").onclick=()=>open("isolate",false,{fixed:view==="fixed"});
  $("toggle").onclick=()=>open(view==="fixed"?"limit":"fixed",false);
  $("code-toggle").onclick=()=>{pause();code($("code").hidden);};
  $("inspect").onclick=()=>inspect(review,focus);
  $("own").onclick=()=>open("results");
  $("plain").onclick=plain;
  $("one").onclick=()=>find("open").click();
  $("copy").onclick=async()=>{
    const block=$("commands"),id=epoch;
    try{
      await navigator.clipboard.writeText(block.textContent);
      if(current(id))set("copy","Commands copied");
    }catch{
      if(!current(id))return;
      block.focus();
      const range=document.createRange();range.selectNodeContents(block);
      const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
      set("copy","Copy the selected commands");
    }
  };
  $("report").onclick=()=>download("build-review.html",reviewHTML(review),"text/html;charset=utf-8");
  $("bundle").onclick=()=>download("build-results.zip",evidenceZip(review),"application/zip");
  $("limit-kit").onclick=async()=>{
    const id=epoch,button=$("limit-kit");
    button.disabled=true;error();
    try{
      const files=await limitFiles(examples,proof);
      if(current(id))download("receiver-20000.zip",archive(files),"application/zip");
    }catch{if(current(id))error("The C source did not match the two recorded builds. Reload the viewer.");}
    finally{button.disabled=false;}
  };
  for(const k of ["kit","get"])$(k).onclick=()=>{
    const id=epoch;
    downloadCTest($(k),()=>current(id),download,error);
  };
  const readText=async file=>{
    if(file.size>maxFile)throw Error("Use files up to 3 MiB each.");
    return new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
  };
  async function load(files,append=false,flip=false){
    if(!visible()||!files.length&&!flip)return;
    const id=begin("results");
    try{
      // Route by the validation schema, including when the user renamed
      // files or selected the logs first. Read only a small prefix here.
      const inputs=[...files];
      let validationIndex=-1,capture;
      if(!flip&&!append&&inputs.length<=4){
        const starts=await Promise.all(inputs.map(f=>f.slice(0,80).text()));
        if(!current(id))return;
        validationIndex=starts.findIndex(h=>h.startsWith('{"schema":"ecg-fix-validation/v1"'));
        if(inputs.length===1&&/^validation( \(\d+\))?\.json$/i.test(inputs[0].name))validationIndex=0;
        if(inputs.length===1&&validationIndex<0)
          throw Error("Choose a receipt with its CSV files, or open validation.json by itself.");
        if(validationIndex>=0){
          const csvs=inputs.filter((f,i)=>i!==validationIndex&&starts[i].startsWith(csvHeader));
          if(csvs.length>1)throw Error("Choose one original packet CSV for this validation.");
          capture=csvs[0];
        }
      }
      if(validationIndex>=0){
        const [file]=inputs.splice(validationIndex,1);
        if(file.size>maxValidationBytes)throw Error("Choose a validation file up to 16 MiB.");
        const raw=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
        if(!current(id))return;
        const data=await readValidation(raw,proof);
        if(!current(id))return;
        if(capture){
          inputs.splice(inputs.indexOf(capture),1);
          await checkCaptureFile(data,capture);
          if(!current(id))return;
          data.captureMatched=true;
        }
        const attachment=inputs.length?await readIPCFiles(inputs,data,proof):null;
        if(!current(id))return;
        show("busy",false);
        validation.open(data,{attachment,...(attachment?{scope:"full",side:1}:{})});
        if(!attachment)$("fx-clear").focus({preventScroll:true});
        return;
      }
      let texts;
      if(flip){
        const [a,b,c,d]=textsFor(mine);
        texts=[b,a,c,d];
      }else{
        if(files.length>4||append&&files.length!==2)throw Error("Select one JSON and CSV pair for each CTest build.");
        const raw=await Promise.all([...files].map(readText));
        if(!current(id))return;
        texts=append?[...textsFor(mine),...raw]:raw;
      }
      const result=await reviewResults(texts);
      if(!current(id))return;
      if(flip||append){
        // Preserve successful local checks when a receipt moves to another
        // column. Correlate by its role, even if the two programs are identical.
        if(mine.inputMatched)result.inputMatched=true;
        for(const [i,s] of mine.sides.entries()){
          const next=result.sides[flip?1-i:result.platform&&s.target?1:0];
          if(programMatches(s)&&next.result.program_sha256===s.programDigest)next.programDigest=s.programDigest;
        }
      }
      mine=review=result;render();
      $("load").focus({preventScroll:true});
    }catch(e){
      if(!current(id))return;
      form();error(e.name==="Error"?e.message:"Choose unedited CSV and JSON output files.");
      $("drop").focus({preventScroll:true});
    }
  }
  $("zero").onclick=async()=>{
    const id=epoch;
    $("sample").disabled=true;
    try{
      const saved=await downloadRollover($("zero"),()=>current(id),download,error);
      if(saved&&current(id))set("sample-note","Unzip the rollover files. Select all four files inside Trial. Next, repeat with Fixed.");
    }finally{$("sample").disabled=false;}
  };
  $("sample").onclick=async()=>{
    const id=epoch;
    const ready="To try the sample, unzip it and select all three JSON files.";
    error();
    $("zero").disabled=$("sample").disabled=true;
    set("sample-note","Verifying two recordings from QNX…");
    try{
      if(!examples)examples=await readReviewExamples(await read(reviewFile));
      if(!current(id))return;
      if(!fixRecords)fixRecords=await readFixExamples(await read(fixFile));
      if(!current(id))return;
      const data=await fixExample(fixRecords,"trial",examples,proof);
      if(!current(id))return;
      const runs=await exampleTraces(await library(),data,proof);
      if(current(id))saveReplayFiles(download,data.example.data,runs);
    }catch{
      if(current(id))error("Could not verify the QNX sample. Try reloading the viewer.");
    }finally{
      $("zero").disabled=$("sample").disabled=false;
      if(current(id))set("sample-note",ready);
    }
  };
  $("drop").onclick=()=>{adding=false;$("files").click();};
  $("add").onclick=()=>{adding=true;$("files").click();};
  $("files").onchange=()=>{
    const inputs=[...$("files").files];$("files").value="";
    if(view==="results")load(inputs,adding);
  };
  $("load").onclick=()=>{begin("results");form();$("drop").focus();};
  $("return").onclick=()=>open("results");
  $("clear").onclick=()=>{
    clear();mine=review=null;tracks=[];$("files").value="";$("input").value="";
    $("cells").replaceChildren();set("hashes","");write("announce","");
    for(const i of [0,1]){
      $("info-"+i).removeAttribute("title");$("exe-"+i).value="";set("match-"+i,"");
    }
    for(const k of ["packet","expected","age","why","value-0","value-1"])set(k,"");
    begin("results");form();$("drop").focus();
  };
  $("flip").onclick=()=>load([],false,true);
  for(const name of ["dragenter","dragover","dragleave","drop"])$("drop").addEventListener(name,e=>{
    e.preventDefault();$("drop").classList.toggle("bk-drag",name==="dragenter"||name==="dragover");
    if(name==="drop")load(e.dataTransfer.files);
  });
  $("capture").onclick=()=>$("input").click();
  $("input").onchange=async()=>{
    const file=$("input").files[0],id=epoch,result=review;
    $("input").value="";
    if(!file||!current(id)||!result||result.kind)return;
    error();
    try{
      await checkReviewInput(result,await readText(file));
      if(current(id)){result.inputMatched=true;verification();write("announce",$("original").textContent);}
    }catch(e){
      if(current(id))set("original",e.name==="Error"?e.message:"Choose the original CSV.");
    }
  };
  return {open,leave,pause};
}
