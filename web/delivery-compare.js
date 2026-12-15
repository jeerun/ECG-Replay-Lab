// Side-by-side receiver checks. Both sides use the same guard and age limit.
// New issues come first, including when the two mismatch counts are equal.
import {budgetUS,defaultBudget,compareDisplays,platformDifferences,displayChanges,displayInput,displayPairText,
  deliveryParams,embedDelivery,packetCSV,maxFile} from "./delivery-data.js";
import {receiverKit,receiverStarter,receiverFiles,platformKit} from "./delivery-kit.js";

export const comparisonPane=`
  <section class="dv-pane" id="dv-diff" aria-label="Compare display builds" hidden>
    <div class="dv-diff-head">
      <div>
        <div class="dv-source" id="dv-diff-source"></div>
        <h3 id="dv-diff-title">Compare two builds</h3>
      </div>
      <div class="dv-act">
        <button id="dv-diff-try" class="sm-primary">Try corrected build</button>
        <button id="dv-diff-swap">Use my files</button>
      </div>
    </div>
    <p id="dv-diff-note"></p>
    <div class="dv-builds">
      ${["before","after"].map((id,i)=>`
      <button id="dv-${id}">
        <span><span id="dv-${id}-label">${i?"After":"Before"}</span><b id="dv-${id}-count"></b></span>
        <span dir="auto" id="dv-${id}-name"></span>
      </button>
      <input type="file" hidden id="dv-${id}-file" accept=".csv,.txt,.log,text/plain,text/csv">`).join("")}
      <label class="dv-limit-input">Limit in ms<input id="dv-diff-budget" type="text" maxlength="9" inputmode="decimal"></label>
    </div>
    <div class="dv-start" id="dv-diff-start" hidden>
      <div><strong id="dv-start-title"></strong><span id="dv-start-note"></span>
        <button type="button" id="dv-ctest">Add tests to a CMake project <small>ZIP ↓</small></button>
      </div>
      <button id="dv-start-kit"></button>
    </div>
    <div id="dv-diff-result" hidden>
      <div class="dv-diff-stats" role="group" aria-label="Go to the first issue of each type">
        <button id="dv-new"></button><button id="dv-fixed"></button><button id="dv-remaining"></button>
      </div>
      <div class="dv-change">
        <div class="dv-change-head">
          <strong id="dv-diff-line"></strong>
          <div><button id="dv-diff-prev" aria-label="Previous issue">←</button>
            <span id="dv-diff-position"></span>
            <button id="dv-diff-next" aria-label="Next issue">→</button></div>
        </div>
        <div class="dv-strip" role="group" aria-label="Displayed packet numbers by CSV line">
          <div class="dv-strip-labels"><span>CSV line</span><span id="dv-strip-before">Before</span><span id="dv-strip-after">After</span><span>Expected</span></div>
          <div id="dv-diff-cells"></div>
        </div>
        <input type="range" id="dv-diff-range" aria-label="Select an arrival" min="1" step="1" hidden>
        <p id="dv-diff-why"></p>
      </div>
      <div class="dv-act">
        <button class="sm-primary" id="dv-diff-inspect">Inspect packet</button>
        <button class="sm-primary" id="dv-branch-toggle" aria-expanded="false" aria-controls="dv-branch" hidden>Show C change</button>
        <button id="dv-diff-kit">Receiver kit</button>
        <button id="dv-diff-csv">Changes CSV</button>
        <button id="dv-diff-html">Offline comparison</button>
      </div>
      <section id="dv-branch" aria-label="C receiver change" hidden>
        <strong>Why the host missed it</strong>
        <p>On QNX, the application sets <code>paused</code> when it holds #71. It never clears the flag. The host skips that branch.</p>
        <div class="dv-source">Deliberate application fault · stuck-on-target.h</div>
        <pre id="dv-branch-old"></pre>
        <div class="dv-source">Correction · receiver.h</div>
        <pre id="dv-branch-new"></pre>
        <p>Check each arrival. Holding one packet now leaves the receiver ready for #73.</p>
        <details><summary>Build records and SHA-256</summary><pre id="dv-branch-hashes"></pre></details>
      </section>
    </div>
    <div class="dv-diff-foot"><span id="dv-diff-privacy"></span>
      <button id="dv-platform-example" hidden>Host vs QNX</button><button id="dv-diff-back">Back to test</button>
    </div>
  </section>`;

const number=n=>n===null?"Blank":"#"+n;
const groups={new:"new",fixed:"fixed",remaining:"still wrong"};
const label={new:"New mismatch",fixed:"Fixed",remaining:"Still wrong",correct:"Correct"};
const byPlatform={new:"QNX mismatch",fixed:"Host mismatch",remaining:"Both mismatched",correct:"Both correct"};
const issueCount=n=>n+" mismatch"+(n===1?"":"es");

export function mountComparison({$,set,show,error,proof,template,download,inspect,back,visible}){
  let sides={},names={},demo="",pair=null,selection=0,order=[],epoch=0,personal=null;
  const reads={before:0,after:0};
  const targetExample=()=>demo==="target"||demo==="target-fixed";
  let platform=false;
  function branch(visible){
    show("branch",visible);
    $("branch-toggle").setAttribute("aria-expanded",String(visible));
    set("branch-toggle",visible?"Hide C change":"Show C change");
    if(!visible)return;
    const {header,fault,fixed}=proof.platform;
    const update=receiverFiles(proof.records.safe.run)["receiver.h"].split("\n").find(x=>x.includes("delivery_step("));
    set("branch-old",header.slice(header.indexOf("#ifdef"),header.indexOf("#endif")+6));
    set("branch-new",update.trim());
    const record=(name,result)=>[name,
      "Windows     "+result.host.program_sha256,"QNX ELF     "+result.qnx.program_sha256,
      "receiver.h  "+result.sources["receiver.h"],"Test file   "+result.sources["test_receiver.c"]].join("\n");
    set("branch-hashes",record("With the fault",fault)+"\n\n"+record("Corrected",fixed));
    $("branch").scrollIntoView({block:"nearest"});
  }
  $("branch-toggle").onclick=()=>branch($("branch").hidden);
  const bundled=record=>Object.entries(proof.records).find(([,x])=>x.raw===record?.raw)?.[0];
  // One button per arrival keeps the three values together for touch and
  // keyboard users. Render only the visible window, even for 20,000 rows.
  let widest=1;
  function strip(){
    if(!pair||!visible())return;
    const cells=$("diff-cells"),width=cells.clientWidth;
    if(!width)return;
    const limit=Math.max(1,Math.min(7,Math.floor(width/Math.max(51,widest*(width<400?8:10)+13))));
    const total=pair.report.packets,count=Math.min(total,limit);
    const start=Math.max(0,Math.min(total-count,selection-Math.floor(count/2)));
    const range=$("diff-range");
    range.max=String(total);range.value=String(selection+1);
    range.setAttribute("aria-valuetext","CSV line "+(selection+2));
    range.hidden=total===count;
    const hadFocus=cells.contains(document.activeElement);
    cells.replaceChildren();
    let selected;
    for(let i=start;i<start+count;i++){
      const row=pair.detail(i),button=document.createElement("button");
      button.setAttribute("aria-pressed",String(i===selection));
      button.setAttribute("aria-label","CSV line "+row.csv_line+". "+(platform?"Host ":"Before ")+number(row.before)+
        (platform?", QNX ":", after ")+number(row.after)+", expected "+number(row.expected)+". "+(platform?byPlatform:label)[row.status]+".");
      button.onclick=()=>select(i);
      button.dataset.issue=row.status;
      for(const key of ["csv_line","before","after","expected"]){
        const v=document.createElement("span");
        v.textContent=key==="csv_line"?String(row.csv_line):number(row[key]);
        if(i===selection&&key!=="csv_line")v.id="dv-diff-"+key;
        if(key!=="csv_line"&&row[key]!==row.expected)v.className="dv-bad";
        button.append(v);
      }
      cells.append(button);
      if(i===selection)selected=button;
    }
    if(hadFocus)selected.focus({preventScroll:true});
  }
  $("diff-range").oninput=()=>select(Number($("diff-range").value)-1);
  const resize=new ResizeObserver(strip);
  resize.observe($("diff-cells"));
  function select(index){
    selection=index;
    const p=pair.detail(index),position=order.indexOf(index);
    set("diff-line","CSV line "+p.csv_line+" · Packet "+number(p.sequence));
    set("diff-position",!order.length?"All match":position<0?"Correct":(position+1)+" / "+order.length);
    $("diff-prev").disabled=$("diff-next").disabled=!order.length||order.length===1&&position===0;
    for(const k of Object.keys(groups))$(k).setAttribute("aria-pressed",String(k===p.status));
    strip();
    const r=pair.candidate.rows[index];
    const why=r.flags?"The guard held this packet. "+(p.expected===null?"The screen should be blank.":"The screen should keep "+number(p.expected)+"."):
      "The guard accepted "+number(p.sequence)+". The screen should update to that number.";
    set("diff-why",(platform?byPlatform:label)[p.status]+". "+why);
    set("announce",$("diff-title").textContent+". "+$("diff-line").textContent+". "+$("diff-why").textContent);
  }
  function chooseStep(by){
    const target=by>0?order.find(i=>i>selection)??order[0]:order.findLast(i=>i<selection)??order.at(-1);
    if(target!==undefined)select(target);
  }
  $("diff-prev").onclick=()=>chooseStep(-1);
  $("diff-next").onclick=()=>chooseStep(1);
  for(const key of Object.keys(groups))$(key).onclick=()=>select(pair.groups[key][0]);
  function render(prefer){
    pair=null;error();
    show("diff-result",false);
    const original=demo==="regressed",example=targetExample();
    branch(false);
    show("diff-inspect",!example);show("branch-toggle",example);
    show("platform-example",!!demo);
    set("platform-example",example?"Compare builds":"Host vs QNX");
    set("diff-kit",example?"Platform kit":"Receiver kit");
    for(const key of ["before","after"]){
      const name=platform?(key==="before"?"Host":"QNX"):(key==="before"?"Before":"After");
      set(key+"-label",name);set("strip-"+key,name);
    }
    show("diff-try",!!demo);
    set("diff-try",original||demo==="target"?"Try corrected build":"Show regression");
    set("diff-swap",demo?"Use my files":"Try QNX example");
    const before=sides.before,after=sides.after,complete=!!(before&&after);
    $("example").setAttribute("aria-pressed",String(!!demo));
    $("open").setAttribute("aria-pressed",String(!demo));
    set("diff-source",demo?"Display comparison · Recorded QNX 8.0":"Display comparison · Local files");
    set("diff-title","Compare two builds");
    set("diff-note","Choose or drop a file on each side. Use CSVs with displayed_sequence or native logs. Replay the same arrivals in both builds.");
    set("diff-privacy","Files stay in this browser. Use packet numbers and timing data only.");
    for(const k of ["before","after"]){
      const side=sides[k];
      const fileName=side?names[k]||"Saved "+k+" trace":"Choose "+k+" file";
      set(k+"-name",fileName);
      $(k).title=fileName;
      set(k+"-count",side?side.input.rows.length+(side.input.rows.length===1?" packet":" packets"):"");
      $(k).disabled=!!demo;
    }
    $("diff-budget").disabled=!!demo;
    $("diff-budget").removeAttribute("aria-invalid");
    show("diff-start",!complete);
    if(!complete){
      const picked=before||after;
      set("start-title",picked?"Test your code with this log":"No logs yet?");
      set("start-note",picked?"Replay these arrivals in C or Node.js. The kit leaves out the recorded display values.":
        "Start with three sample CSVs from QNX, then test your own C or JavaScript code.");
      set("start-kit",picked?"Receiver kit":"Get starter kit");
      return;
    }
    try{
      const budget=budgetUS($("diff-budget").value);
      pair=compareDisplays(before,after,budget);
    }catch(e){
      if(e.message.startsWith("Use a limit"))$("diff-budget").setAttribute("aria-invalid","true");
      set("diff-title","Comparison paused");
      error(e.message);return;
    }
    const r=pair.report;
    set("before-count",issueCount(r.before_mismatches));
    set("after-count",issueCount(r.after_mismatches));
    set("diff-title",original?"The screen got stuck at #72":
      !r.after_mismatches?(r.fixed?"All display mismatches fixed":"Both builds match the guard"):
      r.new_mismatches?(r.before_mismatches===r.after_mismatches?"Same count, different failures":"The new build introduced a mismatch"):
      r.fixed?"Some mismatches remain":"The display still differs");
    set("diff-note",original?"Both builds fail once. The second fixes line 4 but misses the next packet.":
      r.packets+(r.packets===1?" shared arrival. ":" identical arrivals. ")+
      (r.new_mismatches&&r.fixed?"A fix on one line hid a new mismatch on another.":"Both builds used the same guard."));
    set("diff-privacy",demo?"QNX ran all three receiver modes on synthetic inputs. Get the code in Receiver kit.":
      "Both builds scored locally at this limit. Offline copies include both traces.");
    if(example){
      const failed=demo==="target";
      set("diff-source","Host vs QNX · Recorded C test");
      set("diff-title",failed?"Host passed. Target missed #73.":"Both builds display #73");
      set("diff-note",failed?"Same C source and input. A deliberate fault in a QNX-only application branch freezes the display.":
        "The corrected receiver keeps #72 when #71 arrives late and then accepts #73 on both platforms.");
      set("diff-privacy","Platform kit includes both C versions and the recorded outputs.");
    }else if(platform){
      const {count,first}=platformDifferences(pair);
      set("diff-source","Host vs QNX · Saved files");
      set("diff-title",count?"Host and QNX differ on "+count+(count===1?" arrival":" arrivals"):
        r.after_mismatches?"Identical output. Both builds fail.":"Both builds match the guard");
      set("diff-note",r.packets+(r.packets===1?" shared arrival. ":" shared arrivals. ")+(count?"First difference at CSV line "+(first+2)+".":
        r.after_mismatches?"Both builds display the same incorrect result on the highlighted rows.":
        "Every decision agrees on both platforms."));
      set("diff-privacy","Platform labels come from the saved test. Both logs are scored locally.");
      pair.selected=first??pair.selected;
    }
    for(const k of Object.keys(groups)){
      const n=pair.groups[k].length;
      set(k,n+" "+groups[k]);
      $(k).disabled=!n;
    }
    if(platform){
      pair.layout=demo||"platform";
      set("new",r.new_mismatches+" QNX only");
      set("fixed",r.fixed+" host only");
      set("remaining",r.remaining+" on both");
    }
    order=pair.groups.changed;
    widest=String(r.packets+1).length;
    for(let i=0;i<r.packets;i++){
      const a=pair.baseline.rows[i],b=pair.candidate.rows[i];
      widest=Math.max(widest,number(a.shown).length,number(b.shown).length,number(b.expected).length);
    }
    show("diff-result",true);show("diff-html",!!template);
    select(Number.isInteger(prefer)&&prefer>=0&&prefer<r.packets?prefer:pair.selected);
  }
  function startExample(name){
    epoch++;
    demo=name;platform=targetExample();
    if(platform){
      const {safe,regressed}=proof.records;
      sides={before:displayInput(packetCSV(safe.run)),
        after:displayInput(packetCSV((name==="target"?regressed:safe).run))};
      names={before:proof.platform.host,after:"QNX 8.0.0 x86-64"};
    }else{
      sides={before:displayInput(proof.records.bug.raw),after:displayInput(proof.records[name].raw)};
      names={before:"Late packet replaces #72",after:name==="regressed"?"Screen gets stuck at #72":"Keeps #72, then shows #73"};
    }
    $("diff-budget").value=String(proof.records.bug.run.budget/1000);
    render(platform?3:undefined);
  }
  function files(input,budget=defaultBudget){
    epoch++;demo="";platform=false;personal=null;sides=input?{before:input}:{};names=input?{before:"Current trace"}:{};
    $("diff-budget").value=String(budget/1000);render();
  }
  $("diff-budget").oninput=()=>render(selection);
  $("diff-try").onclick=()=>startExample(targetExample()?(demo==="target"?"target-fixed":"target"):
    (demo==="regressed"?"safe":"regressed"));
  $("platform-example").onclick=()=>{
    startExample(targetExample()?"regressed":"target");
    $("diff-try").focus();
  };
  $("diff-swap").onclick=()=>{
    if(demo){
      if(personal){
        epoch++;demo="";platform=personal.platform;sides=personal.sides;names=personal.names;
        $("diff-budget").value=personal.limit;render(personal.index);
      }else files();
      $("before").focus({preventScroll:true});
    }else{
      personal={sides,names,platform,limit:$("diff-budget").value,index:selection};
      startExample("regressed");$("diff-try").focus({preventScroll:true});
    }
  };
  for(const k of ["before","after"]){
    const field=$(k+"-file");
    $(k).onclick=()=>{field.value="";field.click();};
    for(const name of ["dragenter","dragover","dragleave","drop"])$(k).addEventListener(name,event=>{
      event.preventDefault();
      if(demo)return;
      $(k).classList.toggle("dv-drag",name==="dragenter"||name==="dragover");
      if(name==="drop"){
        const list=event.dataTransfer.files;
        if(list.length!==1){error("Drop one file on each side.");return;}
        readFile(list[0]);
      }
    });
    field.onchange=()=>{const file=field.files[0];field.value="";readFile(file);};
    async function readFile(file){
      if(!file||demo||!visible())return;
      const view=epoch,request=++reads[k];
      delete sides[k];delete names[k];render();
      try{
        if(file.size>maxFile)throw Error("Use a file up to 3 MiB.");
        const data=await file.arrayBuffer();
        if(!visible()||view!==epoch||request!==reads[k])return;
        const raw=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(data);
        sides[k]=displayInput(raw);
        names[k]=file.name;
        render();
      }catch(e){
        if(visible()&&view===epoch&&request===reads[k])
          error(e.name==="Error"?e.message:"Use a plain ASCII file.");
      }
    }
  }
  $("ctest").onclick=()=>{
    const view=epoch;
    downloadCTest($("ctest"),()=>view===epoch&&visible(),download,error);
  };
  $("start-kit").onclick=()=>{
    const picked=sides.before||sides.after;
    if(!picked){download("receiver-starter.zip",receiverStarter(proof),"application/zip");return;}
    let budget;
    try{budget=budgetUS($("diff-budget").value);}
    catch(e){$("diff-budget").setAttribute("aria-invalid","true");error(e.message);$("diff-budget").focus();return;}
    download("receiver-kit.zip",receiverKit(picked.input,budget,proof.source),"application/zip");
  };
  $("diff-kit").onclick=()=>targetExample()?download("platform-kit.zip",platformKit(proof),"application/zip"):
    download("receiver-kit.zip",receiverKit(pair.baseline,pair.budget,proof.source),"application/zip");
  $("diff-csv").onclick=()=>download("display-changes.csv",displayChanges(pair),"text/csv");
  $("diff-html").onclick=async()=>{
    const raw=displayPairText(pair),link=deliveryParams(pair.candidate,selection);
    const el=$("diff-html");el.disabled=true;el.textContent="Preparing…";
    try{download("display-comparison.html",await embedDelivery(await template(link),raw),"text/html");}
    catch{if(visible())error("Could not verify the offline viewer. Try Changes CSV.");}
    finally{el.disabled=false;el.textContent="Offline comparison";}
  };
  $("diff-inspect").onclick=()=>inspect(pair.after,pair.budget,selection,!!demo);
  $("diff-back").onclick=back;
  return {
    example:()=>{personal=null;startExample("regressed");},
    target:()=>{personal=null;startExample("target");},
    files:run=>files(run?.observed?displayInput(packetCSV(run)):null,run?.budget),
    restore(data,index){
      epoch++;personal=null;sides={before:data.before,after:data.after};names={};
      platform=!!data.layout;
      if(platform){
        names={before:"Saved host trace",after:"Saved QNX trace"};
        const {safe,regressed}=proof.records;
        const expected=data.layout==="target"?regressed:safe;
        // A role label alone is never enough to identify a recorded run.
        demo=data.layout!=="platform"&&data.budget===defaultBudget&&data.before.raw===packetCSV(safe.run)&&
          data.after.raw===packetCSV(expected.run)?data.layout:"";
      }else{
        const id=bundled(data.after);
        demo=bundled(data.before)==="bug"&&["safe","regressed"].includes(id)&&data.budget===defaultBudget?id:"";
      }
      if(demo){startExample(demo);if(Number.isInteger(index)&&index>=0&&index<data.report.packets)select(index);return;}
      $("diff-budget").value=String(data.budget/1000);render(index);
    },
    resume:()=>render(selection),
    leave:()=>{epoch++;}
  };
}

// The same pinned archives are available on the site and in the offline viewer.
export function downloadCTest(button,active,download,error){
  return downloadArchive(button,active,download,error,new URL("./downloads/receiver-ctest.zip",import.meta.url),
    "receiver-ctest.zip","fa7835fe95458f06a9d9fbb58757ecbab11497e711f145e80501d333981f7189",
    "Could not verify the CMake example. Try again or get the starter kit.");
}

export function downloadRollover(button,active,download,error){
  return downloadArchive(button,active,download,error,new URL("./downloads/receiver-zero.zip",import.meta.url),
    "receiver-zero.zip","7d6091bbaa2f48288473e88219204e58f348f7789b6192efdb102addfd9ea8f7",
    "Could not verify the rollover files. Try reloading the viewer.");
}

async function downloadArchive(button,active,download,error,url,name,expected,failure){
  const info=button.querySelector("small"),initial=info.textContent;
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),15000);
  error();
  button.disabled=true;info.textContent="Checking…";
  try{
    const response=await fetch(url,
      {redirect:"error",referrerPolicy:"no-referrer",cache:"no-store",signal:controller.signal});
    if(!response.ok)throw Error();
    const bytes=await response.arrayBuffer();
    const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
    const digest=Array.from(hash,b=>b.toString(16).padStart(2,"0")).join("");
    if(digest!==expected)throw Error();
    if(active()){download(name,bytes,"application/zip");return true;}
    return false;
  }catch{
    if(active())error(failure);
  }finally{clearTimeout(timeout);button.disabled=false;info.textContent=initial;}
}
