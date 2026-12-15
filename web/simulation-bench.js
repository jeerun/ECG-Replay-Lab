import {pairStudy,pairCode,pairLine,pairReceipt,verifyPairLog} from "./simulation-pairs.js";
import {icon} from "./simulation-ui.js";

const time=ms=>(ms/1000).toFixed(3)+" s";

function saveFile(name,content){
  const a=document.createElement("a");
  a.href=URL.createObjectURL(new Blob([content],{type:name.endsWith(".json")?"application/json":"text/plain"}));
  a.download=name;
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}

export async function mountPairBench(box,proof,read,external,inspect,active){
  const study=pairStudy(proof),{scores}=study;
  const log=external?null:await read(pairReceipt);
  const receipt=external?null:await verifyPairLog(log,study);
  if(!active())return null;
  const $=id=>box.querySelector("#lp-"+id);
  const buttons=scores.map(s=>`<button data-rule="${s.id}" aria-pressed="false">
    <span>${s.label}</span>
    <b>${s.missed} <small>missed</small></b>
    <i><i style="width:${100*s.missed/s.errors}%"></i></i>
  </button>`).join("");
  box.innerHTML=`
    <div class="lp-head">
      <div><h2 id="lp-title">Lung receiver test</h2>
        <p>Two runs · ${study.samples.length} pairs each · 20 ms per pair</p></div>
      <button id="lp-close" type="button" autofocus>Close</button>
    </div>
    <div class="lp-main">
      <div class="lp-heading"><h3>Choose a check</h3>
        <span id="lp-check">${receipt?icon("tick")+" Windows &amp; QNX 8.0 agree":"Local calculation · Imported run"}</span>
      </div>
      <div id="lp-rules" role="group" aria-label="Receiver rule">${buttons}</div>
      <div class="lp-result" role="status" aria-atomic="true">
        <h3 id="lp-verdict"></h3>
        <p id="lp-explain"></p>
      </div>
      <div class="lp-heading"><h3>Inspect a failure</h3><span>Each mark is one bad pair</span></div>
      <div id="lp-cases"></div>
      <div class="lp-foot"><span id="lp-valid"></span>
        <span>${study.samples.length*2} synthetic pairs</span>
      </div>
      <details id="lp-evidence">
        <summary>${receipt?"Native output and build commands":"Build commands"}</summary>
        <p id="lp-guide"></p><pre id="lp-command"></pre>
        <div id="lp-native" ${receipt?"":"hidden"}>
          <p>Recorded output from the same C file on Windows and a QNX 8.0 x86-64 VM</p>
          <pre id="lp-line"></pre>
          <p id="lp-hash"></p>
          <button id="lp-log">Save native log</button>
        </div>
      </details>
    </div>
    <div class="lp-actions">
      <button id="lp-download">Get C test</button>
      <button id="lp-try" class="sm-primary"></button>
    </div>`;
  const rules=Array.from($("rules").children);
  let current=scores[0];
  function select(score){
    current=score;
    const {missed,errors,count,hidden,text,cases,id}=score;
    for(const b of rules)b.setAttribute("aria-pressed",String(b.dataset.rule===id));
    $("verdict").textContent=missed?missed+" of "+errors+" bad pairs slipped through":
      "All "+errors+" bad pairs were blocked";
    $("verdict").dataset.pass=String(!missed&&!hidden);
    $("explain").textContent=text;
    $("valid").textContent=(count-errors-hidden)+" of "+(count-errors)+" valid pairs passed";
    $("cases").innerHTML=cases.map(c=>`
      <button data-event="${c.id}" data-missed="${Boolean(c.missed)}" title="Open the QNX trace at ${time(c.first??c.start)}">
        <span>${c.title}<small>${time(c.first??c.start)}</small></span>
        <i class="lp-marks" aria-hidden="true">${c.marks.map(missed=>
          `<i class="${missed?"lp-miss":""}"></i>`).join("")}</i>
        <b>${c.missed?c.missed+" missed":c.total+" blocked"}</b>${icon("arrow")}
      </button>`).join("");
    Array.from($("cases").children).forEach((b,i)=>{
      b.onclick=()=>{
        box.close();
        inspect(cases[i].first??cases[i].start);
      };
    });
    $("try").innerHTML=(id==="exact"?"Compare total only":"Try all fields")+" "+icon("arrow");
    $("guide").textContent="Compile with cc on the host or qcc for a QNX 8 x86-64 target. On the matching system, run the selected rule. Exit 1 means a bad pair slipped through or a valid pair was blocked.";
    $("command").textContent="# Host\ncc -std=c11 -O2 lung-pairs.c -o lung-pairs\n./lung-pairs "+id+
      "\n\n# QNX x86-64 build\nqcc -Vgcc_ntox86_64 -std=c11 -O2 lung-pairs.c -o lung-pairs-qnx"+
      "\n# On the target\n./lung-pairs-qnx "+id;
    if(receipt){
      $("line").textContent=pairLine(score)+"\nEXIT "+Number(Boolean(missed||hidden));
      $("hash").textContent="C source SHA-256  "+receipt.source_sha256;
    }
  }
  for(const [i,b] of rules.entries())b.onclick=()=>select(scores[i]);
  $("close").onclick=()=>box.close();
  $("try").onclick=()=>select(current.id==="exact"?scores[0]:scores.at(-1));
  $("download").onclick=()=>saveFile("lung-pairs.c",pairCode(study));
  if(receipt)$("log").onclick=()=>saveFile(pairReceipt,log);
  return id=>{
    select(scores.find(s=>s.id===id)||current);
    $("evidence").open=false;
    if(!box.open)box.showModal();
    box.scrollTop=0;
    $("close").focus({preventScroll:true});
  };
}
