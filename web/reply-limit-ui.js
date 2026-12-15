// One receiver, two complete runs, one inclusive reply limit.
// The file checks and reports use the same code as check_fix.mjs.
import {downloadCTest} from "./delivery-compare.js";
import {archive} from "./organ-order-kit.js";
import {icon} from "./simulation-ui.js";
import {timingPair,nearestReply,drawLane,mark} from "./delivery-timing-ui.js";
import {verifiedReplies,replyLimitNS,replyLimitUS,prettyUS,replyPoint,checkReplies,applyReplyLimit,replyCSV} from "./reply-limit.js";
import {fixReport,fixHTML,fixMarkdown,fixJUnit} from "./delivery-validation.js";
import {replyAssistantPane,mountReplyAssistant} from "./reply-assistant-ui.js";

const qty=n=>n.toLocaleString("en-US");
const label=n=>n===null?"Blank":"#"+n;
const duration=ns=>(ns/1000).toLocaleString("en-US",{minimumFractionDigits:3,maximumFractionDigits:3})+" µs";
const limitName=ns=>ns%1000000===0?qty(ns/1000000)+" ms":replyLimitUS(ns)+" µs";
const controls=[["100","100 µs"],["1000","1 ms"],["2000","2 ms"]];
export const limitPane=`
<section id="dv-bk-rp" aria-label="Reply limit" tabindex="-1" hidden>
  <div class="rp-setup">
    <div class="bk-buttons" aria-label="Preset reply limits" role="group">
      <b>Reply limit</b>
      ${controls.map(([n,title])=>`<button type="button" data-reply="${n}">${title}</button>`).join("")}
    </div>
    <form id="dv-bk-rp-form">
      <label><input id="dv-bk-rp-us" aria-label="Maximum round trip in microseconds" aria-describedby="dv-bk-rp-error" inputmode="decimal" maxlength="12" autocomplete="off" spellcheck="false"> µs</label>
      <button id="dv-bk-rp-apply" type="submit">Apply</button>
    </form>
    <div class="rp-gates"><strong id="dv-bk-rp-display"></strong><strong id="dv-bk-rp-time"></strong></div>
  </div>
  <div role="alert" id="dv-bk-rp-error" hidden></div>
  <div class="rp-board">
    <div class="rp-plots">
      <div class="rp-legend"><b>Round trip · µs</b><span>Log scale</span><i></i><span id="dv-bk-rp-line"></span></div>
      ${[0,1].map(j=>`<div class="rp-row">
        <div><b>Run ${j+1}</b><span id="dv-bk-rp-count-${j}"></span>
          <button id="dv-bk-rp-max-${j}"></button></div>
        <canvas id="dv-bk-rp-plot-${j}" role="img"></canvas>
      </div>`).join("")}
      <div class="rp-index"><span id="dv-bk-rp-pos"></span>
        <input type="range" id="dv-bk-rp-range" aria-label="Select the same arrival in both runs" min="1" step="1"></div>
    </div>
    <div class="rp-focus" id="dv-bk-rp-detail" role="status" aria-atomic="true"></div>
  </div>
  <div class="rp-jumps bk-buttons">
    <button id="dv-bk-rp-prev" aria-label="Previous arrival">${icon("back")}</button>
    <button id="dv-bk-rp-next" aria-label="Next arrival">${icon("next")}</button>
    <button id="dv-bk-rp-late"></button><button id="dv-bk-rp-both"></button>
    <button id="dv-bk-rp-wrong"></button>
    <button id="dv-bk-rp-ask" class="sm-primary" aria-haspopup="dialog">Ask about this</button>
  </div>
  <div class="bk-buttons fx-actions rp-actions">
    <button id="dv-bk-rp-back">${icon("back")} Back to test</button>
    <button id="dv-bk-rp-message">View message</button>
    <button id="dv-bk-rp-kit">CI results <small>ZIP ↓</small></button>
    <button id="dv-bk-rp-report">Save report <small>HTML ↓</small></button>
    <button id="dv-bk-rp-share">${icon("link")}<span id="dv-bk-rp-copy">Copy link</span></button>
  </div>
  <input id="dv-bk-rp-url" aria-label="Link to this recorded reply check" readonly hidden>
  <details class="fx-more" id="dv-bk-rp-how">
    <summary>How to repeat this check in CI</summary>
    <p id="dv-bk-rp-guide"></p>
    <pre id="dv-bk-rp-command" tabindex="0"></pre>
    <p>Run in the developer kit with Node 22 or later. Exit 0 passes both checks. Exit 1 means a wrong display or an over-limit reply. Exit 2 means the inputs could not be verified.</p>
    <button id="dv-bk-rp-tools">Get developer kit <small>ZIP ↓</small></button>
    <p>Both logs cover the same input and receiver program. A reply at the limit passes. The dashed line marks the selected limit. Red squares mark late replies. Amber dots mark a wrong display. Select a point or use the slider.</p>
    <p>The client clocks the interval around MsgSend. The receiver timestamps follow MsgReceive and precede MsgReply. These user-space timings include scheduling. The CSV age limit is separate. Two recordings cannot establish a worst-case bound.</p>
    <p>The ZIP includes a report, JUnit, JSON, CSV and a local command. It omits raw traces and C headers. Keep the packet data private.</p>
  </details>
  ${replyAssistantPane}
</section>`;

export function limitCommand(variant,ns){
  const source=variant?"--example "+variant:
    "--input validation.json --trace trace.json --repeat-trace trace-repeat.json";
  return "node tools/check_fix.mjs "+source+" --require-qnx --max-reply-us "+replyLimitUS(ns)+
    " --junit reply.xml --report reply.json --reply-csv replies.csv";
}
function facts(p){
  if(!p.crossed)return "Within limit";
  return {to_receive:"Before receive",in_receiver:"In receiver",to_return:"On return"}[p.crossed];
}
const phaseKeys=["to_receive_ns","in_receiver_ns","to_return_ns"];
const phaseName=["To receive","In receiver","To return"];
const stageTime=t=>t<1000?qty(t)+" ns":duration(t);
function detail(pair,i,ns){
  const pts=pair.traces.map(t=>replyPoint(t,i,ns));
  const [a,b]=pts,top=Math.max(ns,a.elapsed_ns,b.elapsed_ns);
  const line=100*ns/top;
  const late=pts.filter(p=>p.over_ns);
  const pick=late.length?late.reduce((p,q)=>q.over_ns>p.over_ns?q:p):null;
  const notice=pick?`Run ${pts.indexOf(pick)+1} exceeded ${limitName(ns)} by ${duration(pick.over_ns)}.`:
    "Both replies met the "+limitName(ns)+" limit.";
  return `<div class="rp-packet"><strong>Packet #${a.sequence}</strong><span>CSV line ${qty(a.csv_line)}</span></div>
    <div class="rp-output ${a.display_pass?"":"rp-issue"}">Expected ${label(a.expected)} · Displayed ${label(a.displayed)}</div>
    <div class="rp-bars">
      ${pts.map((p,j)=>`<div class="rp-barline"><span>Run ${j+1}</span><b class="${p.over_ns?"rp-issue":""}">${duration(p.elapsed_ns)}</b>
        <div aria-hidden="true">${phaseKeys.map(k=>`<i style="width:${100*p[k]/top}%"></i>`).join("")}
        <em style="left:${line}%"></em></div></div>`).join("")}
    </div>
    <div class="rp-phases">
      <span>Interval</span><span>Run 1</span><span>Run 2</span>
      ${phaseKeys.map((k,idx)=>`<span>${phaseName[idx]}</span>${pts.map(p=>`<b>${stageTime(p[k])}</b>`).join("")}`).join("")}
      <span>Limit crossed</span>${pts.map(p=>`<span class="${p.over_ns?"rp-issue":""}">${facts(p)}</span>`).join("")}
    </div>
    <div class="rp-reason ${pick?"rp-late":""}">${notice}</div>`;
}

export function mountReplyLimit({$,set,show,download,back,message}){
  const el=k=>$("rp-"+k),write=(k,v)=>set("rp-"+k,v),visible=(k,v)=>show("rp-"+k,v);
  const pane=$("rp");
  let result=null,pair=null,check=null,chart=null,base=null,pos=0,original=null,changed=0,locked=false;
  const layers=[];
  const active=()=>!!pair;
  const variant=()=>result?.example?.variant;
  const limit=()=>check.summary.limit_ns;
  const selectedRun=()=>pair.traces[0].times[pos].elapsed>=pair.traces[1].times[pos].elapsed?0:1;
  const assistant=mountReplyAssistant({$,state:()=>({pair,check,pos,variant:variant(),result}),select,apply,
    command:()=>limitCommand(variant(),limit()),message:j=>message(pos,j)});
  function resetLink(){
    changed++;write("copy","Copy link");visible("url",false);el("url").value="";
  }
  const buttons=[...pane.querySelectorAll("[data-reply]")];
  function draw(j){
    if(!chart)return;
    const canvas=el("plot-"+j);
    layers[j]=drawLane(canvas,chart.lanes[j],chart,limit());
    mark(canvas,layers[j],chart.lanes[j],pos);
  }
  const observer=new ResizeObserver(entries=>{
    for(const {target} of entries)draw(target===el("plot-0")?0:1);
  });
  for(const j of [0,1]){
    const canvas=el("plot-"+j);
    observer.observe(canvas);
    el("max-"+j).onclick=()=>select(chart.lanes[j].peak);
    const pick=e=>{
      if(!chart)return;
      const box=canvas.getBoundingClientRect();
      select(nearestReply(chart,j,box.width,box.height,e.clientX-box.left,e.clientY-box.top));
    };
    canvas.onclick=pick;
    canvas.onpointerdown=e=>{
      if(!chart||!e.isPrimary||e.button!==0)return;
      canvas.setPointerCapture(e.pointerId);
      if(e.pointerType==="mouse")pick(e);
    };
    canvas.onpointermove=e=>{
      if(canvas.hasPointerCapture(e.pointerId)&&e.isPrimary&&e.buttons===1)pick(e);
    };
  }
  function select(index){
    if(!check)return;
    pos=Math.max(0,Math.min(chart.n-1,index));
    resetLink();
    const row=pair.traces[0].run.rows[pos];
    el("range").value=String(pos+1);
    el("range").setAttribute("aria-valuetext","Arrival "+(pos+1)+", packet "+row.seq);
    write("pos",qty(pos+1)+" / "+qty(chart.n));
    el("prev").disabled=pos===0;el("next").disabled=pos===chart.n-1;
    for(const j of [0,1])mark(el("plot-"+j),layers[j],chart.lanes[j],pos);
    el("detail").innerHTML=detail(pair,pos,limit());
    write("message","View run "+(selectedRun()+1)+" trace");
    for(const [k,items] of [["late",check.either],["both",check.both],["wrong",pair.traces[0].run.mismatches]]){
      el(k).disabled=!items.length||items.length===1&&items[0]===pos;
    }
  }
  function setGate(k,yes,text){
    write(k,text+" "+(yes?"PASS":"FAIL"));el(k).classList.toggle("rp-issue",!yes);
  }
  function apply(ns,selected=pos){
    if(!pair)return;
    check=checkReplies(pair,ns);
    chart={...base,lo:Math.min(base.lo,Math.floor(Math.log10(ns))),
      hi:Math.max(base.hi,Math.ceil(Math.log10(ns)))};
    const {summary:s}=check,wrong=pair.traces[0].run.mismatches;
    const first=check.either[0]??wrong[0]??s.runs.reduce((p,r)=>r.slowest.elapsed_ns>p.elapsed_ns?r.slowest:p,s.runs[0].slowest).arrival-1;
    pos=selected??first;
    el("us").value=replyLimitUS(ns);
    el("us").removeAttribute("aria-invalid");visible("error",false);
    for(const b of buttons)b.setAttribute("aria-pressed",String(replyLimitNS(b.dataset.reply)===ns));
    setGate("display",result.pass,"Display");setGate("time",s.pass,"Timing");
    set("fx-title",s.over_limit?
      qty(s.over_limit)+(s.over_limit===1?" late reply":" late replies")+" in "+qty(s.replies):
      "All "+qty(s.replies)+" replies within "+limitName(ns));
    set("fx-intro",!result.pass&&!wrong.length?"Another display test failed. See the full report.":
      wrong.length?qty(wrong.length)+" wrong displays in each run.":
      "Every display matched in both runs. Each time includes the full MsgSend round trip on QNX.");
    write("line",limitName(ns)+" limit");
    write("late","Late · "+qty(check.either.length));
    write("both","Late twice · "+qty(check.both.length));
    write("wrong","Wrong display · "+qty(wrong.length));
    write("guide",variant()?"The example uses these recorded logs. No guest or API key required.":
      "Run with the same validation and traces in this order. Use the paths of your original files.");
    write("command",limitCommand(variant(),ns));
    for(const j of [0,1]){
      const lane=chart.lanes[j],count=s.runs[j].over_limit;
      write("max-"+j,"Max "+duration(lane.stats.max)+" ↗");
      write("count-"+j,qty(count)+" late");el("count-"+j).classList.toggle("rp-issue",!!count);
      el("plot-"+j).setAttribute("aria-label","Run "+(j+1)+". "+count+" late, maximum "+prettyUS(lane.stats.max)+". Use the arrival slider to inspect.");
      draw(j);
    }
    select(pos);lock(locked);
  }
  function lock(blocked){
    locked=blocked;
    const pending=check&&el("us").value!==replyLimitUS(limit());
    for(const key of ["report","kit"])el(key).disabled=!!(blocked||pending);
    for(const key of ["share","ask"])el(key).disabled=!!pending;
    $("fx-ask").disabled=!!pending;
  }
  function reset(){
    assistant.reset();resetLink();
    if(original)for(const [k,v]of original)set(k,v);
    original=null;
    show("rp",false);show("fx-ask",false);
    pair=check=chart=base=result=null;pos=0;layers.length=0;
    el("how").open=false;el("us").value="";el("us").removeAttribute("aria-invalid");
    write("error","");visible("error",false);
    for(const key of ["pos","detail","display","time","command","guide","line","late","both","wrong","message"])
      el(key).replaceChildren();
    el("range").value=el("range").max="1";el("range").removeAttribute("aria-valuetext");
    for(const j of [0,1]){
      write("max-"+j,"");write("count-"+j,"");
      const c=el("plot-"+j);c.width=1;c.removeAttribute("aria-label");
    }
  }
  function open(validation,traces,options={}){
    const ns=replyLimitNS(options.us??"1000");
    const candidate=verifiedReplies(validation,traces);
    const plots=timingPair(...traces,false);
    result=validation;pair=candidate;base=plots;
    original=["fx-source","fx-title","fx-intro"].map(k=>[k,$(k).textContent]);
    set("fx-source",(variant()?"Recorded · "+(variant()==="guard"?"Corrected":"Trial fix"):"Local · Private")+" · QNX 8.0 · Two runs");
    visible("share",!!variant());show("rp",true);show("fx-ask",true);show("ip",false);
    el("range").max=String(base.n);el("range").disabled=base.n===1;
    apply(ns,options.position??null);
    pane.focus({preventScroll:true});
    pane.closest("dialog").scrollTop=0;
    if(options.ask)assistant.open();
  }
  const selection=()=>!active()?{}:{position:pos,trace:selectedRun()+1,scope:"full",side:1,
    deadline:{us:replyLimitUS(limit()),position:pos}};
  el("range").oninput=()=>select(Number(el("range").value)-1);
  el("prev").onclick=()=>select(pos-1);el("next").onclick=()=>select(pos+1);
  const next=items=>select(items.find(n=>n>pos)??items[0]??pos);
  el("late").onclick=()=>next(check.either);
  el("both").onclick=()=>next(check.both);
  el("wrong").onclick=()=>next(pair.traces[0].run.mismatches);
  el("late").title="Next arrival that was late in either run";
  el("both").title="Next arrival that was late in both runs";
  el("wrong").title="Next arrival with a wrong display";
  el("us").oninput=()=>{
    resetLink();el("us").removeAttribute("aria-invalid");
    const pending=el("us").value!==replyLimitUS(limit());
    visible("error",pending);
    write("error","Apply to update the results. Current limit "+limitName(limit())+".");
    lock(locked);
  };
  el("form").onsubmit=e=>{
    e.preventDefault();
    try{apply(replyLimitNS(el("us").value.trim()));}
    catch{
      write("error","Use 0.001 to 60000000 µs with up to three decimal places. Current limit "+limitName(limit())+".");
      visible("error",true);el("us").setAttribute("aria-invalid","true");el("us").focus();
    }
  };
  el("us").onkeydown=e=>{
    if(e.key==="Escape"&&el("us").value!==replyLimitUS(limit())){
      e.preventDefault();e.stopPropagation();apply(limit());
    }
  };
  for(const button of buttons)button.onclick=()=>apply(replyLimitNS(button.dataset.reply));
  el("back").onclick=()=>back(pos,selectedRun()+1);
  el("message").onclick=()=>message(pos,selectedRun());
  el("ask").onclick=$("fx-ask").onclick=()=>assistant.open();
  el("tools").onclick=()=>{
    const current=pair;
    downloadCTest(el("tools"),()=>!!current&&current===pair,download,msg=>{
      write("error",msg);visible("error",true);el("error").scrollIntoView({block:"nearest"});
    });
  };
  const scored=()=>applyReplyLimit(result,pair,check);
  el("report").onclick=()=>download("qnx-reply-check.html",fixHTML(scored()),"text/html;charset=utf-8");
  el("kit").onclick=()=>{
    const r=scored();
    const guide=["QNX reply check","",el("guide").textContent,el("command").textContent,"",
      "Keep this export private. Source code, raw logs and uploaded files are not included.",
      "If you checked the original CSV or C headers, pass --packets, --original and --candidate",
      "with their file paths to repeat those checks. Use new output files on each run.",
      "Each CSV line includes both timings and their common display. Empty display cells mean blank.",
      "The limit is inclusive. A crossing is the first timestamp beyond that limit.",
      "An exit code of 0 means both checks passed. 1 means a failed check. 2 means invalid evidence or setup.",
      "Get the developer kit at https://ecg-replay-lab.pages.dev/downloads/receiver-ctest.zip",""].join("\n");
    download("qnx-reply-check.zip",archive({"Read me.txt":guide,"review.json":JSON.stringify(fixReport(r),null,2)+"\n",
      "review.html":fixHTML(r),"review.md":fixMarkdown(r),"review.xml":fixJUnit(r),"replies.csv":replyCSV(pair,check)}),"application/zip");
  };
  el("share").onclick=async()=>{
    if(!variant())return;
    const token=changed;
    const href="https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=deadline&fix="+variant()+
      "&reply_us="+replyLimitUS(limit())+"&packet="+(pos+1);
    try{
      await navigator.clipboard.writeText(href);
      if(token===changed)write("copy","Link copied");
    }catch{
      if(token!==changed)return;
      visible("url",true);el("url").value=href;el("url").focus();el("url").select();
      write("copy","Link selected");
    }
  };
  return {active,open,reset,lock,selection};
}
