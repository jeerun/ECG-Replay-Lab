import {icon} from "./simulation-ui.js";
import {isolationFile,isolationFiles} from "./delivery-isolation.js";
import {archive} from "./organ-order-kit.js";

const columns=[0,1,2],buildNames=["Windows","QNX 8.0"];
const trials=["Last packet","Last two","Last three","Skip #19998"];
export const isolationPane=`
  <section id="dv-bk-isolation" aria-label="Isolate failure" hidden>
    <div class="bk-intro">
      <div><div class="dv-source">Recorded C tests · Windows and QNX 8.0</div>
        <h3>20,000 packets <span aria-hidden="true">→</span><span class="iso-sr"> reduced to </span> 3</h3></div>
      <div class="bk-buttons">
        <button id="dv-bk-iso-back">Back to 20K</button>
        <button id="dv-bk-iso-validate">Test a fix ${icon("arrow")}</button>
        <button id="dv-bk-iso-version" class="sm-primary">Show corrected build</button>
      </div>
    </div>
    <p id="dv-bk-iso-guide">Remove one arrival to see if the QNX app still stalls.</p>
    <div class="iso-board">
      <table aria-label="Screen output in arrival order" aria-describedby="dv-bk-iso-guide">
        <thead><tr><th scope="col">Keep<span>Arrivals →</span></th>
          ${columns.map(i=>`<th scope="col"><button id="dv-bk-iso-keep-${i}" aria-pressed="true">
            <span>${icon("tick")}<b id="dv-bk-iso-id-${i}"></b></span>
            <small id="dv-bk-iso-age-${i}"></small>
          </button><span id="dv-bk-iso-line-${i}"></span></th>`).join("")}
        </tr></thead>
        <tbody>
          <tr class="iso-rule"><th scope="row">Guard</th>${columns.map(i=>`<td id="dv-bk-iso-decision-${i}"></td>`).join("")}</tr>
          ${buildNames.map((label,j)=>`<tr><th scope="row">${label}<span id="dv-bk-iso-grade-${j}"></span></th>
            ${columns.map(i=>`<td id="dv-bk-iso-cell-${j}-${i}"></td>`).join("")}</tr>`).join("")}
        </tbody>
      </table>
      <div class="iso-controls bk-buttons">
        <button id="dv-bk-iso-play"></button>
        <span id="dv-bk-iso-count"></span><button id="dv-bk-iso-reset">Restore all</button>
      </div>
    </div>
    <div class="iso-response" id="dv-bk-iso-status" role="status" aria-atomic="true">
      <b id="dv-bk-iso-verdict"></b><p id="dv-bk-iso-why"></p>
    </div>
    <div class="bk-buttons iso-actions">
      <button id="dv-bk-iso-kit" class="sm-primary">Get C test <small>ZIP ↓</small></button>
      <button id="dv-bk-iso-logs">All results <small>JSON ↓</small></button>
      <button id="dv-bk-iso-share">${icon("link")}<span id="dv-bk-iso-copy">Copy link</span></button>
      <button id="dv-bk-iso-local" aria-controls="dv-bk-iso-tools" aria-expanded="false">Run locally</button>
    </div>
    <input id="dv-bk-iso-url" aria-label="Selected test link" readonly hidden>
    <section id="dv-bk-iso-tools" aria-label="Run the reducer locally" hidden>
      <b>Run a fresh 20,000-packet test</b>
      <p>Extract the developer tools. Use Python 3.11+, Node.js 22.12+ and a C11 compiler. From the extracted folder, run this command once.</p>
      <div class="iso-command">
        <pre tabindex="0" id="dv-bk-iso-command">python tools/isolate_receiver.py <span>--example</span> <span>--out isolated</span></pre>
        <button id="dv-bk-iso-copy-command">Copy command</button>
      </div>
      <p>Open <code>isolated/isolation.html</code>. This example puts the bug on your host. To test a QNX build, add <code>--qnx-ssh lab</code> with your configured guest and choose a new output folder.</p>
      <div class="bk-buttons">
        <button id="dv-bk-iso-download">Developer tools <small>ZIP ↓</small></button>
        <button id="dv-bk-iso-own">Check my files ${icon("arrow")}</button>
      </div>
    </section>
    <details id="dv-bk-iso-proof">
      <summary><b>28 results verified</b><span>Search and evidence</span></summary>
      <p>Four search trials found three arrivals. Choose a trial to see the original app.</p>
      <div class="iso-trials">${trials.map((name,i)=>`<button id="dv-bk-iso-probe-${i}">${i+1} · ${name}<small id="dv-bk-iso-out-${i}"></small></button>`).join("")}</div>
      <p>All 7 nonempty selections ran in arrival order with both headers on Windows x64 and a QNX 8.0 x86-64 guest. Each process started empty. Removing any one of the three packets loses the failure. The receiver has a deliberate error in its QNX branch.</p>
      <p>Each selection loads recorded output. The viewer checks both CSVs, the original lines, C test and verdicts. Executable hashes identify the runs. No executable runs in this page.</p>
      <pre id="dv-bk-iso-hashes" tabindex="0"></pre>
      <p>From the project checkout, verify these results or reduce your own trusted C receiver.</p>
      <pre tabindex="0">node tools/check_isolation.mjs
python tools/isolate_receiver.py --input packets.csv --receiver receiver.h --compare-guard --out isolated</pre>
      <p>Add <code>--qnx-ssh lab</code> with your configured target alias for a QNX-only failure. Open <code>isolated/reduced/review.html</code> to inspect the new test.</p>
    </details>
  </section>`;

export function mountIsolation({$,set,show,download,back,own}){
  const el=k=>$("iso-"+k),write=(k,v)=>set("iso-"+k,v);
  let data,mask=7,fixed=false,timer=0,trial=-1,change=0;
  function pause(){
    clearTimeout(timer);timer=0;change++;
    el("play").innerHTML=icon("play")+"Replay search";
  }
  function select(bits,version,step=-1){
    pause();
    mask=bits;fixed=version;trial=step;
    const sample=data.byMask.get(mask);
    const review=sample[fixed?"control":"original"],[host]=review.sides;
    const first=review.records[0],failed=!first.qnx.pass;
    write("version",fixed?"Show original build":"Show corrected build");
    write("copy","Copy link");el("url").hidden=true;
    el("reset").disabled=mask===7&&trial<0;
    const n=review.packets;
    write("count",trial<0?n+" of 3 kept":"Trial "+(trial+1)+" of 4");
    const code=fixed?"corrected":"original";
    el("kit").title="Download "+code+" C test for "+n+(n===1?" packet":" packets");
    el("kit").setAttribute("aria-label",el("kit").title+" as ZIP");
    for(const [j,side] of review.sides.entries()){
      write("grade-"+j,side.run.pass?"Pass":"1 mismatch");
      el("grade-"+j).classList.toggle("bk-bad",!side.run.pass);
    }
    let index=0;
    for(const i of columns){
      const row=data.rows[i],on=!!(bits&(1<<i)),button=el("keep-"+i);
      button.setAttribute("aria-pressed",String(on));
      // Use aria-disabled to preserve focus when it becomes the last column.
      button.setAttribute("aria-disabled",String(on&&n===1));
      button.setAttribute("aria-label","Keep packet "+row.seq+" from CSV line "+data.lines[i]+", "+row.age/1000+" ms old");
      button.title=on&&n===1?"Keep at least one arrival":(on?"Remove":"Restore")+" packet "+row.seq;
      write("id-"+i,"#"+row.seq);write("age-"+i,row.age/1000+" ms");
      write("line-"+i,"Line "+data.lines[i]);
      const here=on&&host.run.rows[index];
      write("decision-"+i,!on?"Omitted":here.flags?"Hold":index===0?"Display":host.run.rows[index-1].flags?"Resume":"Update");
      el("decision-"+i).dataset.state=!on?"off":here.flags?"hold":"accept";
      for(const [j,side] of review.sides.entries()){
        const cell=el("cell-"+j+"-"+i),value=on&&side.run.rows[index];
        cell.dataset.state=!on?"off":value.wrong?"error":"pass";
        cell.textContent=on?"#"+value.shown:"—";
        cell.setAttribute("aria-label",on?(value.wrong?"Mismatch, expected "+value.expected+", ":"")+"displayed "+value.shown:"Skipped");
      }
      if(on)index++;
    }
    el("status").classList.toggle("iso-fail",failed);
    write("verdict",failed?"QNX app stuck on #19999":(fixed?"Corrected":"Original")+" app passed on both platforms");
    const explanation=mask===7?(fixed?
      "Both screens hold #19999 when the older packet arrives, then advance to #20000.":
      "The app pauses on the older packet #19998. Only Windows resumes at #20000."):
      mask===3?"Both screens hold #19999. Without the next update, the stuck state stays hidden.":
      mask===5?"Skipping #19998 removes the hold. Both screens advance to #20000.":
      mask===6?"Without #19999 first, #19998 arrives in order. Both screens advance to #20000.":
      "A single arrival starts with a blank screen. Restore the other two to test recovery after a hold.";
    write("why",explanation);
    write("hashes",[
      "Selected "+code+" test · SHA-256","Original lines   "+sample.lines.join(", "),
      "Input            "+review.inputHash,"C test           "+review.fixture,
      "Windows CSV      "+first.host.csv_sha256,"QNX CSV          "+first.qnx.csv_sha256,
      "Windows program  "+first.host.program_sha256,"QNX program      "+first.qnx.program_sha256
    ].join("\n"));
    data.probes.forEach((m,i)=>{
      el("probe-"+i).setAttribute("aria-pressed",String(m===mask&&!fixed));
      write("out-"+i,data.byMask.get(m).original.sides[1].run.pass?"Pass":"Mismatch");
    });
  }
  function replay(step){
    if(step===data.probes.length){select(7,false);return;}
    select(data.probes[step],false,step);
    el("play").innerHTML=icon("pause")+"Pause search";
    timer=setTimeout(()=>replay(step+1),2200);
  }
  columns.forEach(i=>el("keep-"+i).onclick=()=>{
    const next=mask^(1<<i);
    if(next)select(next,fixed);
  });
  trials.forEach((_,i)=>el("probe-"+i).onclick=()=>select(data.probes[i],false,i));
  el("play").onclick=()=>timer?pause():replay(trial>=0&&trial<3?trial+1:0);
  el("version").onclick=()=>select(mask,!fixed);
  el("reset").onclick=()=>select(7,fixed);
  el("back").onclick=()=>back(fixed);
  function local(open){
    el("tools").hidden=!open;
    el("local").setAttribute("aria-expanded",String(open));
    write("local",open?"Hide steps":"Run locally");
    write("copy-command","Copy command");
  }
  el("local").onclick=()=>{
    pause();
    local(el("tools").hidden);
    if(!el("tools").hidden)el("tools").scrollIntoView({block:"nearest"});
  };
  el("copy-command").onclick=async()=>{
    pause();
    const command=el("command"),id=change;
    try{
      await navigator.clipboard.writeText(command.textContent);
      if(change===id)write("copy-command","Copied");
    }catch{
      if(change!==id||el("tools").hidden)return;
      command.focus();
      const range=document.createRange();
      range.selectNodeContents(command);
      const selection=getSelection();
      selection.removeAllRanges();selection.addRange(range);
      write("copy-command","Text selected");
    }
  };
  el("own").onclick=own;
  el("kit").onclick=()=>{
    pause();
    download("receiver-"+mask+"-"+(fixed?"corrected":"original")+".zip",archive(isolationFiles(data,mask,fixed)),"application/zip");
  };
  el("logs").onclick=()=>{pause();download(isolationFile,data.text,"application/json");};
  el("share").onclick=async()=>{
    pause();
    const id=change;
    // Never include search terms, a prior input, a fragment or local paths.
    const url="https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=isolate&keep="+mask+(fixed?"&build=fixed":"");
    try{
      await navigator.clipboard.writeText(url);
      if(change===id)write("copy","Link copied");
    }catch{
      if(change!==id||$("isolation").hidden)return;
      const input=el("url");
      input.hidden=false;input.value=url;input.focus();input.select();write("copy","Copy selected link");
    }
  };
  return {pause,open(verified,bits,version){
    data=verified;el("proof").open=false;local(false);
    show("isolation",true);
    select(bits,version);
  }};
}
