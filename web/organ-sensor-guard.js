import {probes,reasonLabels} from "./organ-sensor-data.js";
import {strict,leastChecks,policyScore,policyCases,unitSource,unitJUnit,
  currentDifference,fieldNames,witness,testSummary,readUnit,maxUnitBytes} from "./organ-sensor-policy.js";
import {prettyMs} from "./organ-sensor-plot.js";

const $=key=>document.getElementById("sg-"+key);
const count=n=>n.toLocaleString("en-US");
function set(k,s){$(k).textContent=s;}

const template=`<dialog id="sg-modal" aria-labelledby="sg-title">
  <div class="sn-head"><h2 id="sg-title">Test a packet guard</h2>
    <button class="icon" id="sg-close" aria-label="Close packet guard"><svg aria-hidden="true"><use href="#close"/></svg></button>
  </div>
  <div class="sn-drawer">
    <p>What should your renderer check before it accepts a packet? Start with the displayed number. Missing packets and different display values are always rejected.</p>
    <div class="sn-files sg-choices" aria-label="Guard presets">
      <button id="sg-display">Display only</button>
      <button id="sg-min">Fit this replay</button>
      <button id="sg-strict">All fields</button>
    </div>
    <div class="sg-checks">${fieldNames.map((s,i)=>`<label><input id="sg-bit-${i}" type="checkbox">${s}</label>`).join("")}</div>
    <div class="sn-summary">
      <div><strong id="sg-missed"></strong><span>Replay errors missed</span></div>
      <div><strong id="sg-blind"></strong><span>Mutations missed</span></div>
      <div><strong id="sg-pass"></strong><span>Packet tests passed</span></div>
    </div>
    <p id="sg-conclusion" role="status"></p>
    <div class="sn-files"><button id="sg-jump">Find first miss</button><span id="sg-marker"></span></div>
    <h3 id="sg-at"></h3>
    <p id="sg-statement"></p>
    <p id="sg-native"></p>
    <div id="sg-list"></div>
    <div class="sn-files">
      <button class="primary" id="sg-code"><svg aria-hidden="true"><use href="#down"/></svg>Save C test</button>
      <button id="sg-open">Open C test</button>
      <input type="file" id="sg-file" accept=".c,text/plain" hidden>
      <button id="sg-xml">JUnit</button>
      <button id="sg-log">Expected output</button>
      <button id="sg-receipts">QNX receipts</button>
      <button id="sg-workspace" hidden title="Bundled wrist example, Node.js checker and VS Code tasks">VS Code kit</button>
    </div>
    <div role="status" id="sg-import"></div>
    <details><summary>Inspect and run the generated test</summary>
      <p>Save the C file, change any of the five <code>CHECK_</code> switches from 0 to 1 or back, then choose <strong>Open C test</strong>. The browser reads those switches locally and checks the rest of the file against the generated source. No C code runs in this page.</p>
      <p>Compile on the host or with qcc for a QNX 8 x86-64 target. Run <code>./packet --case</code> to check just this packet. Run <code>./packet</code> to include the control and six mutations. <code>./packet --strict</code> enables every field.</p>
      <pre id="sg-source"></pre>
    </details>
    <p class="sn-fine">The host tries all 32 field sets. Fit this replay chooses a smallest set with no missed errors here. The six QNX sweeps each alter one field or remove one packet at every channel and tick. The mutation score covers these 945,000 checks. Other faults remain possible.</p>
  </div>
</dialog>`;

export function guardView({tables,state,download,seek,units}){
  document.body.insertAdjacentHTML("beforeend",template);
  const boxes=fieldNames.map((_,i)=>$("bit-"+i));
  let report,bits=0,first,cases;
  function paint(){
    const score=policyScore(report,bits);
    cases=policyCases(tables,state,bits);
    const passed=cases.filter(c=>c.pass).length;
    const fields=fieldNames.filter((_,i)=>!(bits&(2<<i)));
    first=witness(tables,state,report,bits);
    set("missed",count(score.missed)+" / "+count(report.wrong));
    set("blind",count(score.mutationsMissed));
    set("pass",passed+" / 8");
    for(const [k,on] of [["missed",score.missed],["blind",score.mutationsMissed],["pass",8-passed]]){
      $(k).classList.toggle("sn-warn",Boolean(on));
    }
    set("conclusion",first?count(score.missed)+" incorrect packets would still reach the screen.":
      fields.length?"Every replay error is caught. The guard still misses isolated changes to "+fields.map(s=>s==="Source PID"?"source PID":s.toLowerCase()).join(", ")+".":
      "Every replay error and every single-field mutation in this test is caught.");
    $("jump").parentElement.hidden=!first;
    set("marker",first?probes[first.slot].name+" · "+prettyMs(first.ms):"");
    set("at",probes[state.slot].name+" at "+prettyMs(state.ms));
    set("statement",currentDifference(tables,state,bits));
    const names=["Valid control","This packet","Missing packet",...fieldNames];
    $("list").replaceChildren(...cases.map(({pass,mask},i)=>{
      const el=document.createElement("div"),status=document.createElement("b");
      el.textContent=names[i];status.textContent=pass?"Pass":"Miss";
      el.title=reasonLabels(mask).join(", ")||"Valid";
      if(!pass)el.className="sg-miss";
      el.append(status);return el;
    }));
    const verified=state.mode==="faults"&&units.runs.find(r=>r.ms===state.ms&&r.slot===state.slot&&r.bits===bits);
    set("native",verified?"QNX 8.0 · Verified C output and exit codes for this test · ELF "+verified.executable_sha256.slice(0,12):
      "Host preview · No target run for this selection. Save the C test to run it on QNX.");
    $("native").classList.toggle("sg-verified",Boolean(verified));
    $("receipts").hidden=!verified;
    set("source",unitSource(tables,state,bits));
    for(const [i,b] of boxes.entries())b.checked=Boolean(bits&(2<<i));
    for(const [k,value] of [["display",0],["min",leastChecks(report)],["strict",strict]]){
      $(k).setAttribute("aria-pressed",String(bits===value));
    }
  }
  boxes.forEach((b,i)=>b.onchange=()=>{bits^=2<<i;paint();});
  $("display").onclick=()=>{bits=0;paint();};
  $("strict").onclick=()=>{bits=strict;paint();};
  $("min").onclick=()=>{bits=leastChecks(report);paint();};
  $("close").onclick=()=>$("modal").close();
  $("jump").onclick=()=>{
    if(!first)return;
    $("modal").close();seek(first.ms,first.slot);
  };
  $("code").onclick=()=>download($("source").textContent,"packet.c","text/plain");
  $("open").onclick=()=>$("file").click();
  let loadId=0;
  $("file").onchange=async()=>{
    const file=$("file").files[0];
    $("file").value="";
    if(!file)return;
    const id=++loadId;
    try{
      if(file.size>maxUnitBytes)throw Error("Choose an exported packet.c file up to 8 KiB.");
      const source=await file.text();
      if(id!==loadId||!$("modal").open)return;
      const result=readUnit(tables,state.mode,source);
      bits=result.bits;seek(result.state.ms,result.state.slot);paint();
      set("import","Loaded five switches from the C test. All other source lines match.");
    }catch(error){
      if(id===loadId)set("import",error.message||"Cannot read this test.");
    }
  };
  $("xml").onclick=()=>download(unitJUnit(cases),"packet.xml","application/xml");
  $("receipts").onclick=()=>download(units.text,"qnx-sensor-tests.json","application/json");
  $("log").onclick=()=>download(testSummary(cases),"expected.txt","text/plain");
  return {open(current){
    loadId++;set("import","");report=current;paint();$("modal").showModal();$("modal").scrollTop=0;
  }};
}
