import {sha256} from "./organ-data.js";
import {watchdogSource,bundledWatchdog,verifyRepeat,explainWatchdog,parseWatchdog,gradeWatchdog,sweep,recordLimit,milliseconds as ms} from "./watchdog-data.js";
import {watchdogTrace,watchdogJUnit,watchdogSummary,watchdogSarif} from "./watchdog-report.js";
import {archive} from "./organ-order-kit.js";
import {scanTimers,nameTimerFields,sourceLimit,timerSarif} from "./timer-check.js";

export async function loadStudy(read){
  const parts=JSON.parse(await read("qnx-watchdog.json"));
  const guests=await bundledWatchdog([parts.a,parts.b],sha256);
  const hashes=await Promise.all([parts.probe,parts.qnx,parts.linux].map(sha256));
  if(hashes[0]!==watchdogSource||hashes[1]!=="b9d5254b8538df77c4a0e802272b1cb0cdcc581209b304b8ccbf3a2eeb08ff50"||
    hashes[2]!=="e722859156f57a8588cae9747d089929acbb98ddf70c905731eae9cc4ebe25e3")throw Error("Source or receipt mismatch.");
  const sources=[parts.timer,nameTimerFields(parts.timer,"linux")];
  const receipts=[JSON.parse(parts.linux),JSON.parse(parts.qnx)];
  for(const doc of receipts)for(const [i,run] of doc.runs.entries()){
    if(await sha256(sources[i])!==run.source_sha256||await sha256(run.stdout)!==run.stdout_sha256)
      throw Error("One-shot timer receipt mismatch.");
  }
  return {guests,repeat:await verifyRepeat(parts.c,sha256),parts,sources,receipts};
}

const $=id=>document.getElementById("wt-"+id);
const titles={proof:"Explain sweep",evidence:"Guest evidence",kit:"Developer kit",timer:"Timer check",rules:"Test rules",report:"Test report"};
const tabs=["evidence","report","proof","rules","timer","kit"];
const html=`<dialog id="wt-tool" aria-labelledby="wt-heading">
  <div class="wt-header"><h2 id="wt-heading" tabindex="-1" autofocus>Guest evidence</h2>
    <button id="wt-close" aria-label="Back to signal flight" title="Back to signal flight" class="icon"><svg><use href="#close"/></svg></button></div>
  <div class="wd-tab-row">${tabs.map(id=>`<button id="wt-${id}">${titles[id]}</button>`).join("")}</div>
  <div id="wt-body"></div>
  <div id="wt-status" role="status" hidden></div>
</dialog>`;
const safeFile=async(input,limit)=>{
  const file=input.files[0];input.value="";
  if(!file)return null;
  if(file.size>limit)throw Error("File too large. Maximum "+limit/1024+" KiB.");
  return new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer());
};
function title(text){
  const h=document.createElement("h3");h.textContent=text;$("body").append(h);
}
function line(text){
  const p=document.createElement("p");p.textContent=text;$("body").append(p);
}
function code(text){
  const pre=document.createElement("pre");pre.textContent=text;$("body").append(pre);
}
function action(label,fn,primary=false){
  const b=document.createElement("button");
  if(primary)b.className="primary";
  b.type="button";b.textContent=label;b.onclick=fn;return b;
}
function bar(...nodes){
  const row=document.createElement("div");row.className="wd-toolbar";row.append(...nodes);$("body").append(row);
}
function notice(text){$("status").hidden=!text;$("status").textContent=text;}

export function watchdogTools({screen,getState,download,stamp,useLocal,jump}){
  screen.insertAdjacentHTML("beforeend",html);
  const dialog=$("tool");
  let selectedTab,version=0;
  const panel=()=>dialog.open?selectedTab:null;
  function open(key){
    const context=getState();
    version++;
    const ticket=version;
    const active=()=>version===ticket&&dialog.open;
    selectedTab=key;
    notice("");$("heading").textContent=titles[key];$("body").replaceChildren();
    for(const k of tabs)$(k).setAttribute("aria-pressed",String(k===key));
    const args={...context,open,download,active,useLocal,jump,close:()=>dialog.close()};
    ({rules,evidence,report,kit,timer,proof})[key](args);
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;stamp();
  }
  $("close").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{version++;$("body").replaceChildren();stamp();});
  for(const k of tabs)$(k).onclick=()=>open(k);
  return {open,panel};
}

function rules(){
  title("When should a stalled display warn?");
  line("The virtual display already has packet 00279. A new MsgSend requests 00280. The server holds that request for a controlled workload before replying.");
  title("16 stalls and 48 controls per guest");
  line("For an 84 ms hold, an alert must leave at least 12 ms before the handler closes its pending flag. Every 4, 24 and 25 ms hold must stay quiet. These are software test requirements for this experiment.");
  title("Same request, two receivers");
  line("The handler checks its own channel after MsgReply. A second thread can receive a pulse on its own channel while the handler is busy. Both channels have eight timers with matching absolute targets on CLOCK_MONOTONIC. The two observers run together.");
  title("Two clocks");
  line("The 3D path illustrates a 48 ms model offset. The QNX chart starts at the handler’s MsgReceive timestamp. It shows actual user-space clock readings. A target deadline is not a measured interrupt.");
  title("Choose on A, then check B");
  line("Use the earliest of eight deadlines that passes all 64 tests on A. Keep that value fixed on B. Passing these recordings establishes no worst-case scheduling guarantee. Synthetic data only. No clinical alarm or real wearable.");
}

function evidence({capture:c,grade,study,selected,run,hold,budget,lane,download,active,useLocal,close}){
  const {trial:t,pair:p}=selected;
  const id=c.id;
  title(`${id==="Local"?"Local file · Unverified":"Guest "+id+" · QNX 8.0.0 x86pc"} · Run ${run} · ${hold} ms hold`);
  line(`Server PID ${c.server}, display PID ${c.display}. Channels ${c.inbox} and ${c.channel}. Reported clock resolution ${ms(c.resolution,6)} ms.`);
  const grid=document.createElement("div");grid.className="wt-columns";
  for(const key of ["shared","separate"]){
    const {wake,checked,alarm}=p[key];
    const cell=document.createElement("div");
    cell.innerHTML=`<span>${key==="shared"?"Shared":"Separate"} · TID ${key==="shared"?c.thread:c.observer}</span>
      <strong>${alarm?"Alert":"No alert"}</strong>
      <span>Receive +${ms(wake,6)} ms</span><span>Check +${ms(checked,6)} ms</span>`;
    if(key===lane)cell.className="wt-active";
    grid.append(cell);
  }
  $("body").append(grid);
  line(`Origin = MsgReceive at ${t.origin} ns. Deadline +${budget} ms. Close +${ms(t.closed,6)} ms. Client returned +${ms(t.returned,6)} ms.`);
  title(`Raw recording · Lines ${t.line} and ${p.line}`);
  code([t.line,p.line].map(i=>i+"   "+c.lines[i-1]).join("\n"));
  line("PULSE lists the deadline in ms, its absolute target in ns, then receive, check and alarm for each thread. The shared receiver comes first.");
  if(c.hash)line("Verified SHA-256 · "+c.hash);
  if(c.binary)line("Recorded ELF · "+c.binary);
  const suffix=id.toLowerCase();
  const file=document.createElement("input");
  file.type="file";file.accept=".txt,text/plain";file.hidden=true;file.id="wt-log";
  const load=action("Open WATCH1 file",()=>file.click());
  file.onchange=async()=>{
    try{
      const text=await safeFile(file,recordLimit);if(!text||!active()){if(text==="")notice("The recording is empty.");return;}
      const parsed=parseWatchdog(text);
      useLocal({...parsed,id:"Local"});close();
    }catch(error){if(active())notice("Rejected. "+error.message);}
  };
  bar(action("Save raw file",()=>download(c.text,"watchdog-"+suffix+".txt","text/plain")),
    action("Save trace",()=>download(JSON.stringify(watchdogTrace(grade,t.id)),"request-"+suffix+"-"+t.id+".json","application/json")),load,file);
  line("Local files stay on this device and are excluded from shared links. Open the trace in a Chrome trace-event viewer. Each event retains its exact offset in nanoseconds.");
  title("Probe source · native/watchdog.c");
  if(!c.hash)line("Reference implementation only. Imported data cannot establish which executable ran.");
  const source=study.parts.probe.split("\n");
  code(source.flatMap((s,i)=>["require(MsgSend(","rcvid_t id = MsgReceive(","e->alarmed =","require(timer_settime(","t->closed =","require(MsgReply(id"].some(term=>s.includes(term))?
    [String(i+1).padStart(3)+"  "+s.trim()]:[]).join("\n"));
  bar(action("Save C probe",()=>download(study.parts.probe,"watchdog.c","text/plain")));
}

function report({capture:c,grade,lane,budget,study,open,download}){
  const all=study.guests.includes(c)?study.guests.map(g=>gradeWatchdog(g,lane,budget)):[grade];
  const n=all.reduce((sum,g)=>sum+g.passed,0);
  title(`${n}/${64*all.length} tests passed · ${lane} · ${budget} ms`);
  line(!c.hash?"Unverified WATCH1 file. These totals use the local recording only.":
    c===study.repeat?"C is a later run on the one-vCPU guest. The deadline selected on A is unchanged.":
    "A and B use the same executable. Each row counts 64 requests. Repeat C is a separate challenge.");
  code(all.map(watchdogSummary).join("\n\n"));
  const data=sweep(c,lane);
  title(`All deadlines · ${c.id}`);
  const table=document.createElement("table");table.className="wt-table";
  table.innerHTML=`<thead><tr><th>ms</th><th>On time</th><th>Miss</th><th>Late</th><th>Extra</th><th>Pass</th></tr></thead><tbody>${data.map(g=>
    `<tr class="${g.budget===budget?"wt-active":""}">${[g.budget,g.counts.warn,g.counts.miss,g.counts.late,g.counts.extra,g.passed+"/64"].map(v=>"<td>"+v+"</td>").join("")}</tr>`).join("")}</tbody>`;
  $("body").append(table);
  const first=sweep(c.hash?study.guests[0]:c,lane).find(g=>g.ok);
  line(first?`Earliest passing deadline on ${first.capture.id} is ${first.budget} ms. The table highlights your selected deadline.`:
    "No recorded deadline passes this test contract for the selected receiver.");
  bar(action("Save JUnit",()=>download(watchdogJUnit(all),"watchdog-"+lane+"-"+budget+".xml","application/xml"),true),
    action("Developer kit",()=>open("kit")));
}

function kit({study,capture:c,grade,lane,budget,download,active}){
  const local=!c.hash;
  const grades=local?[grade]:[...study.guests,study.repeat].map(g=>gradeWatchdog(g,lane,budget));
  const names=grades.map(g=>"watchdog-"+g.capture.id.toLowerCase()+".txt");
  title("Replay in your editor");
  line("Run both guest recordings with Node.js 22 or later. Switch the receiver or deadline, generate test reports and inspect pulse checks at their original source lines. No package installation required.");
  const digest=document.querySelector('meta[name="watchdog-workspace"]')?.content;
  if(digest){
    const workspace=action("Save VS Code workspace",async()=>{
      workspace.disabled=true;notice("Verifying the workspace…");
      try{
        const response=await fetch("/downloads/watchdog.zip",{redirect:"error",cache:"no-store"});
        if(!response.ok)throw Error();
        const bytes=await response.arrayBuffer();
        const hash=await crypto.subtle.digest("SHA-256",bytes);
        if(Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("")!==digest)throw Error();
        if(!active())return;
        download(bytes,"ECG-Watchdog.zip","application/zip");
        notice("Open the extracted folder and choose Run Task → ECG: Check both guests.");
      }catch{if(active())notice("Could not verify the workspace. Use the recording bundle below.");}
      finally{workspace.disabled=false;}
    },true);
    bar(workspace);
  }else{
    line("The full editor project is included in the repository. The recording bundle below works offline.");
  }
  code(`node tools/check_watchdog.mjs --lane ${lane} --deadline ${budget}${local?" --input "+names[0]:c===study.repeat?" --capture C":""}\n`+
       "node tools/check_watchdog.mjs --auto --junit result.xml");
  title(`Selected test · ${lane} at ${budget} ms`);
  line(local?"Only the local guest is included. The C file is the reference probe.":"Includes A, B and repeat C, raw lines, Chrome trace events, the C probe, minimal witnesses, JUnit and SARIF. Each trace uses one clock origin.");
  const snapshot=action("Save recording bundle",()=>{
    const files={"watchdog.c":study.parts.probe,"watchdog.junit.xml":watchdogJUnit(grades),
      "watchdog.sarif":JSON.stringify(watchdogSarif(grades,names),null,2)+"\n",
      "summary.txt":grades.map(watchdogSummary).join("\n")+"\n"};
    for(const [index,g] of grades.entries()){
      files[names[index]]=g.capture.text;
      files[names[index].replace(".txt",".proof.json")]=JSON.stringify(explainWatchdog(g.capture,lane),null,2)+"\n";
      files[names[index].replace(".txt",".trace.json")]=JSON.stringify(watchdogTrace(g));
    }
    download(archive(files),`watchdog-${local?"local-":""}${lane}-${budget}.zip`,"application/zip");
  },!digest);
  bar(snapshot,action("Save current trace",()=>download(JSON.stringify(watchdogTrace(grade)),`watchdog-${c.id}.json`,"application/json")));
  title("Collect your own recording");
  line("Build the supplied source for a QNX 8 x86-64 guest with SDP 8. Run the probe on the guest and open its output under Guest evidence. No wearable is needed.");
  code("qcc -Vgcc_ntox86_64 -std=c11 -Wall -Wextra -Werror -O2 watchdog.c -o watchdog\n./watchdog > run.txt");
}

function timer({study,download,active}){
  const {sources,receipts}=study;
  title("Both calls succeed. Only one timer starts.");
  line("This one-shot timer is set for two seconds. Compare the recorded x86-64 builds, then name each field to preserve the intended Linux layout.");
  const codeView=document.createElement("pre"),tiles=document.createElement("div");
  tiles.className="wt-columns";
  const a=action("Positional",()=>show(0)),b=action("Name the fields",()=>show(1));
  const save=action("Save source",()=>{});
  bar(a,b,save);
  $("body").append(codeView,tiles);
  const result=document.createElement("p");$("body").append(result);
  const raw=document.createElement("details");
  raw.innerHTML="<summary>Raw timer_gettime receipts</summary><pre></pre>";
  $("body").append(raw);
  function show(index){
    for(const [i,node] of [a,b].entries())node.setAttribute("aria-pressed",String(i===index));
    const src=sources[index];
    codeView.textContent=src.split("\n").slice(28,30).map((s,i)=>(i+29)+"   "+s.trim()).join("\n");
    tiles.replaceChildren();
    for(const doc of receipts){
      const row=doc.runs[index].stdout.split("\n")[2].split(" ");
      const [,name,,,offset,,first,repeat,retval,remaining]=row;
      const span=Number(first)>0;
      const cell=document.createElement("div");
      cell.className=span?"wt-active":"wt-alert";
      cell.innerHTML=`<span>${name==="Linux"?name:"QNX 8.0"} · Return ${retval}</span>
        <strong>${span?"Armed":"Disarmed"}</strong>
        <span>${offset==="0"?"00":"16"} · it_value = ${Number(first)/1e9} s</span>
        <span>${offset==="0"?"16":"00"} · it_interval = ${Number(repeat)/1e9} s</span>
        <span>Left ${(Number(remaining)/1e9).toFixed(6)} s</span>`;
      const members=cell.querySelectorAll("span");
      if(offset!=="0")cell.insertBefore(members[2],members[1]);
      tiles.append(cell);
    }
    raw.querySelector("pre").textContent=receipts.map(doc=>doc.runs[index].stdout).join("\n");
    result.textContent=index?"The compiler places the two-second first expiry at the proper offset on both systems.":
      "ECG201 · Line 30, column 35. A positional initializer puts zero in it_value on this QNX build. A first expiry of zero disarms the timer.";
    save.onclick=()=>download(src,index?"timer_named.c":"timer_layout.c","text/plain");
  }
  show(0);
  title("Check your own C source");
  line("This local check scans direct braced struct itimerspec declarations and literals. It skips comments and strings. It cannot resolve macros, aliases or types. Review each change before compiling.");
  const file=document.createElement("input");file.type="file";file.id="wt-source";file.accept=".c,.h,text/plain";file.hidden=true;
  const group=document.createElement("div");
  const origin=document.createElement("select");
  origin.setAttribute("aria-label","Intended layout in original source");
  origin.innerHTML='<option value="linux">Source layout · Linux</option><option value="qnx">Source layout · QNX</option>';
  const fix=action("Save named copy",()=>{}),sarif=action("Save SARIF",()=>{});
  fix.disabled=sarif.disabled=true;
  bar(action("Open C file",()=>file.click()),file,origin,fix,sarif);
  $("body").append(group);
  file.onchange=async()=>{
    group.replaceChildren();fix.disabled=sarif.disabled=true;notice("");
    try{
      const source=await safeFile(file,sourceLimit);
      if(source===null||!active())return;
      const report=scanTimers(source),issues=report.issues;
      if(!report.declarations)throw Error("No direct struct itimerspec initializer found.");
      const pre=document.createElement("pre");
      pre.textContent=report.declarations+" direct initializers · "+issues.length+" to review"+
        issues.slice(0,10).map(i=>"\nECG201 · "+i.line+":"+i.column+" · "+i.message).join("")+(issues.length>10?"\nSee SARIF for all locations.":"");
      group.append(pre);
      sarif.disabled=false;
      sarif.onclick=()=>download(timerSarif(report,"source.c"),"timer.sarif","application/json");
      fix.disabled=issues.length===0||issues.some(i=>!i.fixable);
      fix.onclick=()=>{
        try{download(nameTimerFields(source,origin.value),"timer_named.c","text/plain");}
        catch(error){notice(error.message);}
      };
    }catch(error){if(active())notice(error.message);}
  };
  line("Up to 256 KiB. Files stay in this tab and are never compiled. Choose the original layout before saving a copy.");
}

// A minimum witness is a subset of the original rows, never a new timing run.
function proof({study,capture:c,lane,budget,jump,close,download}){
  const report=explainWatchdog(c,lane);
  const native=action("Requested hold",()=>draw("workload"));
  const elapsed=action("Actual duration",()=>draw("elapsed"));
  title(`${c.id} · ${lane==="shared"?"Shared handler":"Separate thread"} · Can any deadline pass?`);
  line("Select the rule to test. Each column is a measured timer. Click a cell to open the original pulse and request.");
  bar(native,elapsed);
  const section=document.createElement("div");$("body").append(section);
  function draw(rule){
    section.replaceChildren();
    const normal=rule==="workload";
    native.setAttribute("aria-pressed",String(normal));elapsed.setAttribute("aria-pressed",String(!normal));
    const {witness,possible}=report[rule];
    const add=(type,value)=>{
      const el=document.createElement(type);el.textContent=value;section.append(el);return el;
    };
    add("p",normal?"Original test. Only requested 84 ms stalls should warn. Every requested control must stay quiet.":
      "Alternative test. Require an alert for an actual pending interval of 84 ms or more. Shorter intervals must stay quiet. The main score still uses the original rule.");
    add("p","Both tests require at least 12 ms of warning before close.");
    if(possible.length){
      add("h3","Passing deadlines · "+possible.join(", ")+" ms");
      add("p","Each of these choices passes every request in this recording.");
      if(c!==study.repeat){
        const b=action("Challenge the result on C",()=>{close();jump(35,budget,study.repeat);},true);
        b.className+=" wt-trial";section.append(b);
      }
      return;
    }
    add("h3",`${witness.length===1?"One request rules":"These "+witness.length+" requests rule"} out every deadline`);
    add("p","This is the smallest set of requests that reproduces the failure across all eight choices.");
    for(const row of witness){
      const heading=add("div",`#${row.id} · Run ${row.run} · Line ${row.line}`);
      heading.className="wt-tag";
      add("p",`Requested ${row.hold_ms} ms · Closed at +${ms(row.closed_ns,6)} ms`);
      const list=add("div","");list.className="wt-cells";
      for(const check of row.checks){
        const label={warn:"Warn",quiet:"Quiet",extra:"Extra",late:"Late",miss:"Miss"}[check.status];
        const item=action("",()=>{close();jump(row.id,check.deadline_ms);});
        item.innerHTML=`<b>${check.deadline_ms} ms</b><span>${label}</span><small>+${ms(check.checked_ns,2)}</small>`;
        item.className=check.ok?"wt-ok":"wt-fail";
        item.title=`Check at +${ms(check.checked_ns,6)} ms · PULSE line ${check.line}`;
        item.setAttribute("aria-label",`Case ${row.id}, ${check.deadline_ms} milliseconds. ${label}. ${item.title}`);
        list.append(item);
      }
    }
    if(c===study.repeat&&lane==="separate"){
      add("p",normal?
        "The requested 25 ms control remained pending for more than 106 ms. Each pulse saw a pending request. Try Actual duration to ask whether a different definition would help.":
        "Request 35 needs the 12 ms timer to warn early enough. The same timer alerts on request 2, which should stay quiet. The two requests have no common passing deadline.");
    }
    add("p","Bottom numbers are check times in ms after MsgReceive. This recording does not identify why a handler ran late.");
  }
  draw("workload");
  bar(action("Save both proofs",()=>download(JSON.stringify(report,null,2)+"\n",`watchdog-${c.id}-${lane}.proof.json`,"application/json")));
}
