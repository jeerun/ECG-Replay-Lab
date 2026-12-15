import {icon} from "./simulation-ui.js";
import {sha256} from "./organ-data.js";
import {deliveryFile,deliveryProof,defaultBudget,maxFile,budgetUS,guardEngine,reasons,
  parsePackets,packetCSV,parseDeliveryLog,runDelivery,deliveryJUnit,deliveryParams,embedDelivery,matchDeliveryLog,minimizeDelivery} from "./delivery-data.js";
import {deliveryKit,deliveryCommand,createPacketRecorder,reducedKit,verifyReceiverSource} from "./delivery-kit.js";
import {mountChart} from "./delivery-chart.js";
import {savedDisplayPair,maxEmbedded} from "./delivery-data.js";
import {comparisonPane,mountComparison} from "./delivery-compare.js";
import {reviewTabs,reviewPane,mountReview} from "./delivery-review-ui.js";

const seq=n=>n==null?"Blank":"#"+n;
const ms=us=>us>=1e9?(us/1e6).toExponential(2)+" s":String(us/1000)+" ms";
const label=(key,text)=>`${icon(key)}<span>${text}</span>`;
const tool=(id,shape,title)=>`<button id="dv-${id}" class="sm-icon" title="${title}" aria-label="${title}">${icon(shape)}</button>`;
const markup=`
  <div class="dv-head">
    <div class="dv-name">${icon("pulse")}<h2 id="dv-title">Packet timing</h2></div>
    ${reviewTabs}
    <div class="dv-tabs" id="dv-standard-tabs" role="group" aria-label="Packet source">
      <button id="dv-browser">${label("play","Browser test")}</button>
      <button id="dv-example">${label("chip","QNX example")}</button>
      <button id="dv-open">${label("trace","Open file")}</button>
    </div>
    ${tool("close","close","Back to simulation")}
  </div>
  <div id="dv-error" role="alert" hidden></div>
  <div id="dv-work">
    <div class="dv-prompt">
      <div>
        <div class="dv-source"><i></i><span id="dv-status"></span></div>
        <h3 id="dv-question"></h3>
        <p id="dv-hint"></p>
      </div>
      <div class="dv-act">
        <button id="dv-inject" class="sm-primary">${label("fault","Inject delay")}</button>
        <button id="dv-pause">${label("pause","Pause")}</button>
        <button id="dv-again">${label("reset","Run again")}</button>
        <button id="dv-repair" class="sm-primary"></button>
        <button id="dv-native">${label("pulse","IPC timing")}</button>
        <button id="dv-bridge" hidden>Browser to QNX</button>
        <button id="dv-fresh" hidden></button>
        <button id="dv-shrink" class="sm-primary" hidden>Reduce case</button>
        <button id="dv-compare" hidden>Compare builds</button>
        <button id="dv-replace">Open another file</button>
      </div>
    </div>
    <div class="dv-bar">
      <div class="dv-settings">
        <label for="dv-budget">Time limit</label>
        <span class="dv-num"><input id="dv-budget" aria-label="Time limit in milliseconds" type="text" inputmode="decimal" maxlength="9" autocomplete="off" value="100"><span>ms</span></span>
        <select id="dv-gate" aria-label="Check to run">
          <option value="transport">Transport</option>
          <option value="display">Display</option>
        </select>
      </div>
      <div id="dv-outcome"><span id="dv-pass"></span><span id="dv-score"></span></div>
    </div>
    <div class="dv-split">
      <div class="dv-graph">
        <div class="dv-legend">
          <b>Packet age <span>· ms</span></b>
          <div><span class="dv-dot">Accepted</span><span class="dv-dot dv-bad">Review</span><span class="dv-limit">Limit</span></div>
        </div>
        <canvas id="dv-plot" role="img" aria-label="Packet age in receive order. Use the slider to inspect each arrival."></canvas>
        <div class="dv-scrub">
          ${tool("prev","back","Previous arrival")}
          <div class="dv-position"><input id="dv-position" type="range" min="1" value="1" max="1" aria-label="Arrival number">
            <div><span id="dv-index"></span><span id="dv-total"></span></div></div>
          ${tool("next","next","Next arrival")}
          <button id="dv-jump">First issue</button>
        </div>
      </div>
      <div class="dv-inspect">
        <div class="dv-selected"><b id="dv-id"></b><span id="dv-flags"></span></div>
        <div class="dv-pair">
          <div><span id="dv-from"></span><strong id="dv-actual"></strong></div>
          ${icon("arrow")}
          <div><span id="dv-to"></span><strong id="dv-expected"></strong></div>
        </div>
        <p id="dv-why"></p>
        <div class="dv-steps" id="dv-steps" aria-label="Nearby arrivals"></div>
      </div>
    </div>
    <div class="dv-bottom">
      <div class="dv-trace">
        <div><b id="dv-platform"></b><span id="dv-process"></span></div>
        <div><b id="dv-elapsed"></b><span id="dv-clock"></span></div>
        <button id="dv-proof" hidden>View IPC ${icon("right")}</button>
      </div>
      <div class="dv-act">
        <button id="dv-run" class="sm-primary" hidden></button>
        <button id="dv-save">${label("down","Export test")}</button>
      </div>
    </div>
  </div>
  ${comparisonPane}
  ${reviewPane}
  <div class="dv-pane" id="dv-detail" hidden>
    <div class="dv-source" id="dv-detail-status"></div>
    <h3 id="dv-detail-title"></h3>
    <div class="dv-timings">
      <div>Age at arrival<strong id="dv-age"></strong><span>Send to receive</span></div>
      <div>QNX round trip<strong id="dv-us"></strong><span>MsgSend call to return</span></div>
    </div>
    <p id="dv-time-why"></p>
    <ol class="dv-flow">
      <li>${icon("arrow")}<div><b>MsgSend</b><span id="dv-send"></span></div></li>
      <li>${icon("chip")}<div><b>MsgReceive</b><span id="dv-receive"></span></div></li>
      <li>${icon("tick")}<div><b>MsgReply</b><span id="dv-reply"></span></div></li>
    </ol>
    <details class="dv-record"><summary>Original event and executable hash</summary>
      <pre id="dv-raw"></pre>
      <p>Each event stores the sequence, send and arrival times in µs, displayed number, reason bits, expected number and round trip in ns. A dash represents no value.</p>
    </details>
    <div class="dv-act">
      <button class="sm-primary" id="dv-done">Back to graph</button>
      <button id="dv-proof-save">Save log</button>
    </div>
  </div>
  <div class="dv-pane" id="dv-mini" hidden>
    <div class="dv-source" id="dv-mini-check"></div>
    <h3 id="dv-mini-title"></h3>
    <p id="dv-mini-note"></p>
    <div class="dv-kept" id="dv-kept"></div>
    <div id="dv-verified">${icon("tick")}<span id="dv-mini-result"></span></div>
    <p id="dv-mini-reply" role="status" hidden></p>
    <div class="dv-act">
      <button class="sm-primary" id="dv-repro">${label("down","Save small test")}</button>
      <button id="dv-mini-run" hidden></button><button id="dv-min-csv">CSV</button>
      <button id="dv-mini-log" hidden>Save log</button>
    </div>
    <div class="dv-file">
      <b>Guard regression test</b>
      <pre>cc -std=c11 -O2 test_guard.c -o test_guard
./test_guard</pre>
      <p>The ZIP includes the selected rows, their original line numbers and a C test. The captured input fails. The supplied guard passes. Edit delivery.c and rerun the test to catch a regression.</p>
    </div>
    <button id="dv-full">Back to graph</button>
  </div>
  <div class="dv-pane" id="dv-import" hidden>
    <div class="dv-source">Local file</div>
    <h3>Test your own application</h3>
    <p>Log one row when a packet arrives. Use the same clock for both timestamps, in microseconds. Keep the rows in receive order.</p>
    <div class="dv-file">
      <b>Example CSV</b>
      <pre id="dv-csv-example"></pre>
      <p>Use the last column for the packet number left on screen after each arrival. Use a dash for a blank screen. Leave the column out if you only measured delivery.</p>
      <div class="dv-act"><button id="dv-sample">Example CSV</button><button id="dv-starter">Get C &amp; JS recorders</button></div>
    </div>
    <p>Choose a CSV or a result.txt from the C test. <span id="dv-privacy">Files stay in this browser.</span> Use only packet numbers and timing data, up to 20,000 rows and 3 MiB.</p>
    <input hidden id="dv-file" type="file" accept=".csv,.txt,.log,text/plain,text/csv">
    <div class="dv-act"><button class="sm-primary" id="dv-choose">Choose file</button><button id="dv-compare-files">Compare builds</button><button id="dv-review-files">Check results</button><button id="dv-back">Back to test</button></div>
  </div>
  <div class="dv-pane" id="dv-export" hidden>
    <div class="dv-source" id="dv-export-summary"></div>
    <h3>Run this test in your build</h3>
    <p>Save the C source, this CSV and the expected results together. Unzip and compile on your computer or a QNX target.</p>
    <div class="dv-act">
      <button class="sm-primary" id="dv-kit">${label("down","Save test kit")}</button>
      <button id="dv-html">Offline replay</button>
      <button id="dv-min-export">Reduce case</button>
    </div>
    <div class="dv-file">
      <b>Run from the unzipped folder</b>
      <pre id="dv-command"></pre>
      <p id="dv-exit"></p>
      <p>Compare result.txt with this run. The packet numbers, times, limits and decisions must all match.</p>
      <button id="dv-verify">Check result.txt</button>
    </div>
    <div class="dv-act">
      <button id="dv-csv">CSV</button><button id="dv-xml">JUnit XML</button>
      <button id="dv-log">Original log</button>
      <button id="dv-return">Back to test</button>
    </div>
    <p>Exports include packet numbers and timestamps. Share only with your team.</p>
  </div>
  <div class="dv-sr" id="dv-announce" role="status"></div>`;

function download(name,content,type="text/plain"){
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([content],{type}));
  a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}

function decode(raw,proof){
  if(!raw.startsWith("DELIVERY ")&&!raw.startsWith("SYSTEM ")){
    const input=parsePackets(raw);
    return {input,type:"csv",gate:input.observed?"display":"transport",budget:defaultBudget};
  }
  const log=parseDeliveryLog(raw);
  const type=["bug","safe","demo","bridge"].find(k=>proof.records[k].raw===log.raw)||"log";
  return {input:log.run,type,log,gate:log.run.gate,budget:log.run.budget};
}

// A fresh local stream, measured at both ends of a browser MessageChannel.
// The requested delay is never used in place of the observed arrival time.
function stream(add){
  const channel=new MessageChannel(),timeouts=new Set();
  const capture=createPacketRecorder();
  let id=0,closed=false;
  function send(inject=false){
    const {seq,sent}=capture.mark(++id);
    const token=setTimeout(()=>{
      timeouts.delete(token);
      if(!closed)channel.port1.postMessage({seq,sent,inject});
    },inject?280:10+(id*7)%14);
    timeouts.add(token);
  }
  channel.port2.onmessage=({data:{seq,sent,inject}})=>{
    if(closed)return;
    capture.add(seq,sent,capture.now());
    add(capture.snapshot(),inject);
  };
  const interval=setInterval(send,84);
  send();
  return {
    delay(){send(true);},
    stop(){
      closed=true;clearInterval(interval);
      for(const token of timeouts)clearTimeout(token);
      channel.port1.close();channel.port2.close();
    }
  };
}

export async function prepareDelivery(read){
  const proof=await deliveryProof(await read(deliveryFile));
  await verifyReceiverSource(proof,sha256);
  const saved=document.getElementById("delivery-import");
  let embedded=null;
  if(saved?.textContent||saved?.dataset.digest){
    const b=saved.textContent;
    if(!b||b.length>4*Math.ceil(maxEmbedded/3))throw Error("Invalid input.");
    const raw=atob(b);
    if(await sha256(raw)!==saved.dataset.digest)throw Error("The saved test changed.");
    const pair=savedDisplayPair(raw);
    if(!pair&&raw.length>maxFile)throw Error("Invalid input.");
    embedded=pair?{pair}:decode(raw,proof);
  }
  return (dialog,options)=>mount(dialog,options,proof,embedded,read);
}

function mount(dialog,{template},proof,embedded,read){
  dialog.innerHTML=markup;
  const $=name=>dialog.querySelector("#dv-"+name);
  const set=(name,s)=>{if($(name).textContent!==s)$(name).textContent=s;};
  const show=(name,visible)=>{$(name).hidden=!visible;};
  const press=(name,active)=>$(name).setAttribute("aria-pressed",String(active));
  const draw=mountChart($("plot"),seek);
  const local=document.querySelector('meta[name="delivery-runner"]');
  const runner=location.protocol==="http:"&&["127.0.0.1","localhost"].includes(location.hostname)&&
    /^[a-f0-9]{48}$/.test(local?.dataset.token)&&["host","qnx"].includes(local?.content)?local.content:null;
  const destination=runner==="qnx"?"QNX":"host C";
  if(runner){
    set("privacy","Only Run on "+destination+" sends this metadata to "+(runner==="qnx"?"your configured guest.":"the local C program."));
    $("run").innerHTML=$("mini-run").innerHTML=label("chip","Run on "+destination);
    $("fresh").innerHTML=label("reset",runner==="qnx"?"New QNX timing":"New host timing");
  }
  const engine=guardEngine()?"C guard · WebAssembly":"JavaScript guard";
  let source,run,small,miniLog,index=0,active=null,injected=false,pane="work",upload=0,requesting=false;
  const isExample=()=>["bug","safe","demo","bridge"].includes(source?.type);
  const fault=()=>run.failures[0]??run.rejected[0]??run.mismatches[0];
  function error(message=""){
    set("error",message);show("error",!!message);
  }
  let fromReview=false;
  const review=mountReview({$,set,show,error,read,proof,download,visible:()=>dialog.open&&pane==="review",
    inspect:({sides,pair,budget},position)=>{
      if(pair)comparison(()=>diff.restore(pair,position),true);
      else openCase({input:sides[0].data.input,type:"csv",gate:"display",budget,fromReview:true},position);
    },
    plain:()=>comparison(()=>diff.files(),true),
    clear:()=>{
      // A log opened through Inspect must not reappear through Back to test
      // once its review has been cleared, even after a local native replay.
      if(source?.fromReview||source?.fromDiff&&fromReview){
        upload++;source=run=small=miniLog=null;index=0;draw(null,0);
        show("back",false);set("raw","");$("kept").replaceChildren();
      }
      if(fromReview){diff.files();$("diff-cells").replaceChildren();fromReview=false;}
    }
  });
  function buildCheck(which,options){
    stop();upload++;
    switchPane("review",false);
    review.open(which,true,options);
  }
  $("review-files").onclick=()=>buildCheck("results");
  const diff=mountComparison({$,set,show,error,proof,template,download,visible:()=>dialog.open&&pane==="diff",
    inspect:({log,input},budget,position,recorded)=>{
      openCase({log,input,type:log?"log":"csv",gate:"display",budget,fromDiff:true,recorded},position);
    },
    back:()=>{if(fromReview)buildCheck();else if(run)switchPane("work");else start();}
  });
  function comparison(fn,reviewing=false){
    stop();upload++;fromReview=reviewing;
    switchPane("diff",false);
    set("diff-back",fromReview?"Back to build check":run?"Back to test":"Run live test");
    fn();
    ($("diff-try").hidden?$("before"):$("diff-try")).focus({preventScroll:true});
  }
  $("compare-files").onclick=()=>comparison(()=>diff.files());
  $("compare").onclick=()=>source.fromReview?buildCheck():
    comparison(source.fromDiff?diff.resume:()=>diff.files(run),source.fromDiff&&fromReview);
  function switchPane(next,focus=true){
    if(pane==="diff")diff.leave();
    if(pane==="review")review.leave();
    pane=next;error();
    for(const k of ["work","import","export","detail","mini","diff","review"])show(k,k===next);
    show("standard-tabs",next!=="review");show("review-tabs",next==="review");
    set("title",next==="review"?"Build check":"Packet timing");
    show("back",!!run);
    show("html",!!template);
    press("browser",pane==="work"&&source?.type==="browser");
    press("example",pane==="work"&&isExample());
    press("open",pane==="import"||pane==="diff"||pane==="work"&&["log","csv"].includes(source?.type));
    dialog.scrollTop=0;
    if(next==="work"&&run)draw(run,index);
    if(focus){
      const k=next==="import"?"choose":next==="export"?"kit":next==="detail"?"done":next==="mini"?"repro":active?"inject":isExample()?"repair":
        source.type==="browser"?"again":source.log?.kind==="demo"?"example":run&&!run.pass?"shrink":run?.observed?"compare":"replace";
      $(k).focus({preventScroll:true});
    }
  }
  function stop(){
    active?.stop();
    active=null;
    dialog.removeAttribute("data-live");
  }
  function evaluate(){
    run=runDelivery(source.input,source.budget,source.gate);
  }
  function seek(i){
    if(!run)return;
    stop();
    index=Math.min(run.rows.length-1,Math.max(0,i));
    render();
  }
  function start(){
    stop();upload++;
    const settings=source?.type==="browser"?source.budget:defaultBudget;
    source={type:"browser",input:{observed:false,rows:[]},budget:settings,gate:"transport"};
    run=null;index=0;injected=false;
    active=stream((rows,delayed)=>{
      source.input.rows=rows;
      evaluate();index=run.rows.length-1;
      if(delayed||index>=719)stop();
      render();
      if(!active){
        set("announce",$("question").textContent+" "+$("why").textContent);
        if([document.body,dialog,$("inject")].includes(document.activeElement))$("again").focus({preventScroll:true});
      }
    });
    dialog.setAttribute("data-live","");
    settingsUI();render();switchPane("work");
  }
  function settingsUI(){
    $("budget").value=String(source.budget/1000);
    sizeLimit();
    $("budget").removeAttribute("aria-invalid");
    $("gate").value=source.gate;
    $("gate").options[1].disabled=!source.input.observed;
    $("gate").disabled=!source.input.observed;
    $("gate").title=source.input.observed?"Check transport or the value displayed after each arrival":"Add displayed_sequence to test a screen";
  }
  function openCase(data,position){
    stop();upload++;source=data;injected=false;
    evaluate();
    index=position>=0&&position<run.rows.length?position:fault()??0;
    settingsUI();render();switchPane("work");
    set("announce",$("question").textContent+" "+$("why").textContent);
  }
  function example(type,swap=false){
    const log=proof.records[type];
    const gate=swap?source.gate:log.run.gate,budget=swap?source.budget:log.run.budget;
    openCase({type,input:log.run,gate,budget,log},swap?index:undefined);
  }
  function prompt(){
    const {type,log}=source,local=type==="browser",pair=type==="bug"||type==="safe";
    const changed=log&&(log.run.gate!==source.gate||log.run.budget!==source.budget);
    const status=source.native?(log.info?"Ran on QNX "+log.info.os:"Ran in host C"):local?(active?"Live in this browser":"Browser capture"):
      isExample()||source.recorded?"Recorded on QNX "+log.info.os:log?(log.info?"Imported QNX log":"Imported host log"):"Your CSV";
    const agreement=!source.matched||!run?"":source.native?" · Guard agrees on "+run.rows.length.toLocaleString("en-US")+(run.rows.length===1?" arrival":" arrivals"):
      run.rows.length===1?" · Decision matched":" · All "+run.rows.length+" decisions matched";
    set("status",status+(changed?" · Recalculated locally":agreement));
    show("inject",!!active);show("pause",!!active);show("again",local&&!active);
    $("inject").disabled=injected&&!!active;
    setInject(active&&injected?"In flight…":"Inject delay");
    const timed=log?.kind==="demo";
    show("run",runner&&!active&&run&&!timed);
    show("fresh",runner&&timed);
    show("bridge",type==="demo"&&!runner);
    const reduce=run&&!run.pass&&!active&&!pair&&!timed;
    show("shrink",reduce);
    if(reduce)set("shrink",reduceLabel());
    const own=!isExample()&&!local&&!timed;
    show("repair",isExample());show("native",pair);show("replace",own&&!reduce&&!run?.observed);
    show("compare",own&&run?.observed);
    set("compare",source.fromReview?"Back to build check":source.fromDiff?"Back to comparison":"Compare builds");
    const repair=type==="bug"?"Compare fix":type==="safe"?"Show bug":"Display example";
    if(isExample()&&$("repair").textContent!==repair)$("repair").innerHTML=label(type==="safe"?"reset":"arrow",repair);
    let title,description;
    if(source.matched&&!changed){
      title="The native run matched this test";
      description=run.pass?"Both checks passed with the same input.":"Both checks found the same failure at CSV line "+(run.failures[0]+2)+".";
      if(source.native&&run.gate==="display"&&!run.pass){
        const first=run.failures[0],r=run.rows[first];
        title="Display mismatch confirmed at CSV line "+(first+2);
        description="The native guard and browser agree. The screen showed "+seq(r.shown)+" instead of "+seq(r.expected)+".";
      }
    }else if(active){
      title=injected?"Waiting for the delayed packet…":"Can an older packet replace a newer one?";
      description="Generated messages use this tab’s clock. Inject a delay to freeze the result.";
    }else if(pair){
      title=type==="bug"?"The screen went back from #72 to #71":"The screen kept #72";
      description=type==="bug"?"#71 arrived after #72. Compare two display logs with identical packet timings.":
        "Same arrivals, one display change. The receiver ignored #71.";
    }else if(type==="bridge"){
      title="QNX kept #20 when #16 arrived";
      description="A browser test replayed on QNX. All 20 decisions matched. View IPC to see the message exchange.";
    }else if(timed){
      title=log.info?"Two QNX processes, one reply per packet":"A fresh timing test in host C";
      description=log.info?"A native sender delayed and repeated packets. Inspect a point to see its measured round trip.":
        "The host measured each arrival on its monotonic clock. Select a point to check the result.";
    }else if(run){
      const row=run.rows[run.failures[0]??run.rejected[0]];
      if(local){
        const r=run.rows[index];
        title=r.flags?(r.expected===null?"The guard left the screen blank":"The guard kept "+seq(r.expected)+" on screen"):
          run.pass?"All packets met the limit":"Check the first held packet";
        description=r.flags?seq(r.seq)+" arrived at age "+ms(r.age)+". Try a different time limit or export this run.":
          "Measured between send and receive in this browser. Select a point to inspect it.";
      }else{
        title=run.pass?(run.gate==="display"?"Every displayed number matches":"All arrivals passed"):
          (run.gate==="display"?"Display mismatch":"Delivery issue")+" at CSV line "+(run.failures[0]+2);
        description=run.pass?(row?"The screen handled held packets correctly.":"Change the limit to replay these arrivals."):
          (run.gate==="display"?"The screen showed "+seq(row.shown)+" instead of "+seq(row.expected)+".":"Review "+seq(row.seq)+" or change the limit.")+" Export a test to reproduce it.";
      }
    }
    set("question",title);set("hint",description);
  }
  function setInject(text){
    const span=$("inject").querySelector("span");
    if(span.textContent!==text)span.textContent=text;
  }
  function inspect(r){
    const {rows,observed,budget}=run;
    set("id","Packet "+seq(r.seq));
    const flags=reasons(r.flags);
    set("flags",flags.join(" · ")||(r.wrong?"Display mismatch":"Accepted"));
    $("flags").classList.toggle("dv-bad",!!r.flags||r.wrong);
    set("from",observed?"Screen showed":"If unchecked");
    set("to",observed?"Expected":"With guard");
    const shown=observed?r.shown:r.seq;
    dialog.toggleAttribute("data-long",String(shown).length>7||String(r.expected).length>7);
    set("actual",seq(shown));set("expected",seq(r.expected));
    $("actual").classList.toggle("dv-bad",r.expected!==shown);
    let why;
    if(!r.flags)why=r.wrong?"The guard accepted "+seq(r.seq)+". The screen should update to that number.":
      "The packet is in order and within the time limit.";
    else{
      const bits=[];
      if(r.flags&1)bits.push(ms(r.age)+" exceeds "+ms(budget)+".");
      if(r.flags&2)bits.push("The last accepted packet has this number.");
      if(r.flags&4)bits.push(seq(r.seq)+" is older than "+seq(r.expected)+".");
      if(r.flags&8)bits.push("Send time went backwards.");
      if(!(r.flags&1))bits.push("A higher time limit won’t fix this.");
      why=bits.join(" ");
    }
    set("why",why);
    // Reuse buttons while streaming so a mouse or keyboard press stays put.
    const start=Math.max(0,Math.min(index-2,rows.length-5)),wrap=$("steps");
    while(wrap.children.length>Math.min(5,rows.length))wrap.lastChild.remove();
    for(let i=0;i<Math.min(5,rows.length);i++){
      const k=i+start,row=rows[k],button=wrap.children[i]||wrap.appendChild(document.createElement("button"));
      const near=seq(row.seq);
      button.onclick=()=>seek(k);button.textContent=near;
      button.title="Arrival "+(k+1)+" · "+near+" · "+ms(row.age);
      button.setAttribute("aria-label",button.title);
      button.setAttribute("aria-pressed",String(k===index));
      button.classList.toggle("dv-bad",!!row.flags||row.wrong);
    }
    wrap.classList.toggle("dv-large",Array.from(wrap.children).some(b=>b.textContent.length>6));
  }
  function render(){
    prompt();
    show("proof",!!source.log?.info);
    for(const k of ["save","prev","next","position","jump"])$(k).disabled=!run;
    if(!run){
      set("pass","Starting");set("score","");set("id","Waiting for first packet");
      set("flags","");set("why","");set("platform",engine);set("elapsed","");
      for(const k of ["actual","expected","from","to","process","clock","index","total"])set(k,"");
      $("steps").replaceChildren();draw(null,0);return;
    }
    const {rows,pass,gate,observed,rejected,mismatches,p95}=run;
    const r=rows[index],display=gate==="display",log=source.log;
    set("pass",(display?"Display":"Transport")+(pass?" pass":" fail"));
    $("pass").classList.toggle("dv-bad",!pass);
    set("score",rejected.length+" held"+(observed?" · "+mismatches.length+" mismatch"+(mismatches.length===1?"":"es"):"")+
      " · p95 "+ms(p95));
    $("position").max=rows.length;$("position").value=index+1;
    $("position").setAttribute("aria-valuetext","Arrival "+(index+1)+" of "+rows.length+", packet "+r.seq+", age "+ms(r.age));
    set("index","Arrival "+(index+1)+" of "+rows.length);
    set("total","CSV line "+(index+2));
    $("prev").disabled=index===0;$("next").disabled=index===rows.length-1;
    $("jump").disabled=fault()===undefined;set("jump",pass&&fault()!==undefined?"First hold":"First issue");
    inspect(r);
    draw(run,index);
    if(log?.info){
      const {monitor,sender}=log.info;
      set("platform","MsgSend → MsgReceive → MsgReply");
      set("process","Sender "+sender+" → monitor "+monitor);
      set("elapsed",String(log.ipc[index]/1000)+" µs");
      set("clock","IPC round trip");
    }else{
      set("platform",engine);
      set("process",log?"Native log checked locally":source.type==="browser"?"Browser messages · Local only":"Local CSV · Receive order");
      set("elapsed",ms(r.age));set("clock","Packet age");
    }
  }
  function sizeLimit(){
    $("budget").style.width=Math.max(5,$("budget").value.length)+"ch";
  }
  function applyBudget(){
    sizeLimit();
    try{
      const n=budgetUS($("budget").value);
      $("budget").removeAttribute("aria-invalid");error();
      source.budget=n;
      if(run){evaluate();render();}
      return true;
    }catch(e){
      $("budget").setAttribute("aria-invalid","true");
      error(e.message+" Results still use "+ms(source.budget)+".");
      return false;
    }
  }
  $("budget").oninput=applyBudget;
  $("budget").onchange=()=>{
    if(!applyBudget()){$("budget").value=String(source.budget/1000);applyBudget();}
  };
  $("budget").onkeydown=e=>{if(e.key==="Enter")$("budget").blur();};
  $("gate").onchange=()=>{source.gate=$("gate").value;if(run){evaluate();render();}};
  $("prev").onclick=()=>seek(index-1);$("next").onclick=()=>seek(index+1);
  $("position").oninput=()=>seek(Number($("position").value)-1);
  $("jump").onclick=()=>seek(fault()??0);
  $("browser").onclick=$("again").onclick=start;
  $("pause").onclick=()=>{
    if(!run)return;
    seek(index);$("again").focus({preventScroll:true});
  };
  $("inject").onclick=()=>{
    if(!active||injected)return;
    injected=true;active.delay();prompt();
  };
  $("example").onclick=()=>example("bug");
  $("repair").onclick=()=>example(source.type==="bug"?"safe":"bug",["bug","safe"].includes(source.type));
  $("native").onclick=()=>example("demo");
  $("bridge").onclick=()=>example("bridge");
  $("replace").onclick=$("open").onclick=()=>{
    stop();upload++;if(run)render();switchPane("import");
  };
  $("return").onclick=$("back").onclick=()=>switchPane("work");
  const sampleCSV=packetCSV(proof.records.bug.run);
  set("csv-example",sampleCSV);
  $("sample").onclick=()=>download("packets.csv",sampleCSV,"text/csv");
  $("starter").onclick=()=>download("delivery-starter.zip",deliveryKit(proof.records.bug.run,proof.source,proof.records.bug),"application/zip");
  $("choose").onclick=()=>{$("file").value="";$("file").click();};
  $("verify").onclick=$("choose").onclick;
  $("file").onchange=async()=>{
    const file=$("file").files[0];
    if(!file)return;
    const request=++upload,area=pane;
    try{
      if(file.size>maxFile)throw Error("Use a file up to 3 MiB.");
      const buffer=await file.arrayBuffer();
      if(request!==upload||!dialog.open||pane!==area)return;
      const raw=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(buffer);
      if(area==="export"){
        const log=matchDeliveryLog(run,parseDeliveryLog(raw));
        openCase({type:"log",log,input:log.run,gate:run.gate,budget:run.budget,matched:true},index);
      }else openCase(decode(raw,proof));
    }catch(e){
      if(request===upload&&dialog.open&&pane===area){
        error(e.name==="Error"?e.message:"Could not read the file. Use plain ASCII text.");
        dialog.scrollTop=0;
      }
    }finally{$("file").value="";}
  };
  $("proof").onclick=()=>{
    const log=source.log,original=log.run,r=original.rows[index],info=log.info;
    const elapsed=log.ipc[index],mask=reasons(r.flags);
    const prefix=source.native?"Live target result":isExample()||source.recorded?"Bundled recording":"Imported log";
    set("detail-status",prefix+" · QNX "+info.os+" · Arrival "+(index+1));
    set("detail-title","How QNX checked packet "+seq(r.seq));
    set("age",ms(r.age));set("us",String(elapsed/1000)+" µs");
    const timing=log.kind==="demo"?"The QNX sender measured age before asking the monitor.":
      "Age comes from the input CSV. QNX replayed the timestamps without waiting for that delay.";
    const changed=original.budget!==run.budget||original.gate!==run.gate;
    set("time-why",timing+" The round trip measures only the native request and reply."+
      (changed?" This log uses the original "+ms(original.budget)+" limit and "+original.gate+" check.":""));
    set("send","Process "+info.sender+" sent the packet number and two timestamps. The monitor never saw the displayed number.");
    set("receive","Process "+info.monitor+" read the request on channel "+info.channel+
      " and checked order and age against "+ms(original.budget)+".");
    set("reply",mask.length?mask.join(" · ")+". "+(r.expected===null?"Keep the screen blank.":"Keep "+seq(r.expected)+"."):
      "Accepted. Show "+seq(r.expected)+".");
    const line=log.raw.split("\n")[index+(info.elf?3:1)];
    set("raw",line+"\n"+(info.elf?"ELF SHA-256 "+info.elf:"No executable digest in this log."));
    dialog.querySelector(".dv-record").open=false;
    switchPane("detail");
  };
  $("proof-save").onclick=()=>download("result.txt",source.log.raw);
  $("done").onclick=()=>{switchPane("work",false);$("proof").focus({preventScroll:true});};
  function reduceLabel(){
    const n=minimizeDelivery(run).lines.length;
    return n<run.rows.length?"Reduce to "+n+(n===1?" packet":" packets"):"Smallest case";
  }
  $("shrink").onclick=$("min-export").onclick=()=>{
    if(!run||run.pass)return;
    small=minimizeDelivery(run);miniLog=null;
    const {lines,originalCount}=small,last=small.run.rows.at(-1),n=lines.length;
    set("mini-check",run.gate+" check · "+ms(run.budget)+" limit");
    set("mini-title",n===originalCount?"This case is already minimal":"From "+originalCount.toLocaleString("en-US")+" packets to "+n);
    set("mini-note","The first failure is at CSV line "+lines.at(-1)+". "+(n===1?
      "This row alone reproduces the same decision from an empty receiver.":
      "The guard remembers only the last accepted packet. Keep that row and the one that failed."));
    const list=$("kept");list.replaceChildren();
    for(const [i,r] of small.run.rows.entries()){
      const entry=document.createElement("div"),label=document.createElement("span");
      const id=document.createElement("strong"),explanation=document.createElement("p");
      label.textContent="CSV line "+lines[i]+" · "+ms(r.age);id.textContent="Packet "+seq(r.seq);
      if(i===n-1){
        entry.className="dv-review";
        explanation.textContent=run.gate==="display"?"Displayed "+seq(r.shown)+". Expected "+seq(r.expected)+".":
          reasons(r.flags).join(" · ")+". "+(r.expected===null?"Keep blank.":"Keep "+seq(r.expected)+".");
      }else explanation.textContent="Accepted. Sets the last good packet.";
      entry.append(label,id,explanation);list.appendChild(entry);
    }
    set("mini-result","Replayed from an empty receiver. Same decision, same first failure.");
    show("mini-run",!!runner);show("mini-reply",false);show("mini-log",false);
    switchPane("mini");
  };
  $("full").onclick=()=>{
    switchPane("work",false);
    ($("shrink").hidden?$("save"):$("shrink")).focus({preventScroll:true});
  };
  $("repro").onclick=()=>download("packet-repro.zip",reducedKit(run,proof.source),"application/zip");
  $("min-csv").onclick=()=>download("reduced.csv",packetCSV(small.run),"text/csv");
  $("mini-log").onclick=()=>download("reduced-result.txt",miniLog.raw);
  $("save").onclick=()=>{
    if(!run||!applyBudget())return;
    stop();render();
    set("export-summary",run.gate+" check · "+run.rows.length+(run.rows.length===1?" packet · ":" packets · ")+ms(run.budget)+" limit");
    set("command","cc -O2 -std=c11 delivery.c -o delivery\n"+deliveryCommand(run)+"\necho $?");
    set("exit","Expected exit "+Number(!run.pass)+(run.pass?" (pass).":" (failed check).")+" Exit 2 means the input or run was invalid.");
    show("log",!!source.log);show("min-export",!run.pass);
    if(!run.pass)set("min-export",reduceLabel());
    switchPane("export");
  };
  $("kit").onclick=()=>download("delivery-test.zip",deliveryKit(run,proof.source,source.log),"application/zip");
  $("xml").onclick=()=>download("delivery.xml",deliveryJUnit(run),"application/xml");
  $("csv").onclick=()=>download("packets.csv",packetCSV(run),"text/csv");
  $("log").onclick=()=>download("result.txt",source.log.raw);
  $("html").onclick=async()=>{
    const raw=source.log?.raw??packetCSV(run),link=deliveryParams(run,index);
    const el=$("html");el.disabled=true;el.textContent="Preparing…";
    try{download("packet-replay.html",await embedDelivery(await template(link),raw),"text/html");}
    catch{error("Could not verify the offline viewer. Try the test kit or CSV.");dialog.scrollTop=0;}
    finally{el.disabled=false;el.textContent="Offline replay";}
  };
  async function nativeTest(timer,mini=false){
    if(!runner||!run||requesting||active||(!mini&&!applyBudget()))return;
    const original=run,token=upload,btn=$(mini?"mini-run":timer?"fresh":"run"),title=btn.innerHTML;
    const input=mini?small.run:run,view=pane;
    const body=(timer?"DEMO ":"RUN ")+input.budget+" "+input.gate+"\n"+(timer?"":packetCSV(input));
    error();
    requesting=true;btn.disabled=true;btn.textContent="Running…";
    const controller=new AbortController();
    const cancel=setTimeout(()=>controller.abort(),70000);
    try{
      const response=await fetch("/api/delivery/run",{
        method:"POST",redirect:"error",cache:"no-store",signal:controller.signal,
        headers:{"Content-Type":"application/octet-stream","X-ECG-Test":local.dataset.token},body
      });
      if(!response.ok)throw Error("Native run failed.");
      const text=await response.text();
      if(!dialog.open||upload!==token||pane!==view||original!==run||mini&&small.run!==input)return;
      const log=parseDeliveryLog(text);
      if(!!log.info!==(runner==="qnx")||timer!==(log.kind==="demo")||
         log.run.budget!==run.budget||log.run.gate!==run.gate)throw Error("Unexpected run.");
      if(!timer)matchDeliveryLog(input,log);
      if(mini){
        miniLog=log;show("mini-log",true);show("mini-reply",true);
        set("mini-reply",log.info?"QNX "+log.info.os+" reproduced the failure. Final round trip "+log.ipc.at(-1)/1000+" µs.":
          "The host C program reproduced the same failure.");
        return;
      }
      openCase({type:"log",log,input:log.run,gate:run.gate,budget:run.budget,native:true,matched:!timer,
        fromDiff:!timer&&source.fromDiff,fromReview:!timer&&source.fromReview},timer?undefined:index);
    }catch{
      if(dialog.open&&token===upload&&pane===view&&original===run){
        error("Could not verify a "+destination+" run. Check the local build and target. The original test is unchanged.");
        dialog.scrollTop=0;
      }
    }finally{
      clearTimeout(cancel);requesting=false;btn.disabled=false;btn.innerHTML=title;
    }
  }
  $("run").onclick=()=>nativeTest(false);
  $("fresh").onclick=()=>nativeTest(true);
  $("mini-run").onclick=()=>nativeTest(false,true);
  dialog.addEventListener("cancel",e=>{
    // File inputs also emit a bubbling cancel. Keep the current verification
    // context intact when the user dismisses or reopens the picker.
    if(e.target!==dialog)return;
    if(pane==="diff"&&fromReview){e.preventDefault();buildCheck();return;}
    if(pane!=="work"&&pane!=="review"&&run){
      e.preventDefault();
      if(pane==="detail")$("done").click();
      else if(pane==="mini")$("full").click();
      else switchPane("work");
    }
  });
  $("close").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{if(!dialog.open){upload++;stop();diff.leave();review.leave();}});
  function pause(){review.pause();if(active){stop();if(run)render();}}
  document.addEventListener("visibilitychange",()=>{if(document.hidden)pause();});
  window.addEventListener("pagehide",pause);
  return args=>{
    if(!dialog.open)dialog.showModal();
    const which=args?.get("case");
    if(embedded?.pair&&args&&!which)comparison(()=>diff.restore(embedded.pair,Number(args.get("packet"))-1));
    else if(embedded&&args&&!which){
      const limit=Number(args.get("limit")),gate=args.get("gate");
      const data={...embedded};
      if(limit>=1&&limit<=60000000&&Number.isInteger(limit))data.budget=limit;
      if(gate==="transport"||gate==="display"&&data.input.observed)data.gate=gate;
      const pos=Number(args.get("packet"));
      openCase(data,Number.isInteger(pos)?pos-1:undefined);
    }else if(["bug","safe","demo","bridge"].includes(which))example(which);
    else if(which==="isolate"){
      const keep=args.get("keep");
      buildCheck(which,{mask:/^[1-7]$/.test(keep)?Number(keep):7,fixed:args.get("build")==="fixed"});
    }else if(which==="deadline"){
      const value=args.get("packet");
      const position=/^[1-9]\d{0,4}$/.test(value)&&Number(value)<=20000?Number(value)-1:undefined;
      buildCheck("validate",{variant:args.get("fix")==="trial"?"trial":"guard",position,
        deadline:{position,us:args.get("reply_us")??"1000",ask:args.get("ask")==="1"}});
    }else if(which==="validate"){
      const n=Number(args.get("packet"));
      buildCheck(which,{variant:args.get("fix")==="guard"?"guard":"trial",
        position:Number.isInteger(n)&&n>=1&&n<=20000?n-1:255,
        timing:args.get("timing")==="1",
        trace:["1","2"].includes(args.get("trace"))?Number(args.get("trace")):0});
    }else if(["check","limit","fixed","results"].includes(which))buildCheck(which);
    else if(which==="compare")comparison(diff.example);
    else if(which==="target")comparison(diff.target);
    else if(which==="files")comparison(()=>diff.files());
    else if(which==="file")$("open").click();
    else{
      start();
      const running=active;
      if(which==="delay")setTimeout(()=>{if(active===running&&dialog.open)$("inject").click();},780);
    }
  };
}
