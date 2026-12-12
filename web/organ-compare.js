import {samples} from "./organ-data.js";
import {button,element,pressed} from "./organ-panel.js";
import {explainRow,maxTraceBytes} from "./organ-trace.js";
import {attachComparison,compareBuilds,comparisonXML,exampleBuilds,initialView,oneRequest,outcomes,readComparison,replayRequest} from "./organ-compare-data.js";
import {drawMap,drawSamples} from "./organ-compare-plot.js";

const $=name=>document.getElementById("diff-"+name);
const set=(name,text)=>{$(name).textContent=text;};
const count=n=>n.toLocaleString("en-US");
const titles={before:"Before",after:"After"};
const sides=Object.keys(titles);
const label=r=>r.passed?"Pass":"Fail";

function summary(report,patch){
  const n=report.rows.length,{fixed,regressed,failing}=report.totals;
  const score=side=>count(n-report[side].failures.length)+" / "+count(n);
  set("count-old",score("before"));set("count-new",score("after"));
  $("count-old").dataset.ok=report.before.passed;
  $("count-new").dataset.ok=report.passed;
  const left=count(fixed)+" fixed",right=count(regressed)+" new failure"+(regressed===1?"":"s");
  const verdict=n===1?"One request · "+outcomes[report.rows[0].change]:
    report.passed?"All "+count(n)+" candidate readouts pass.":
    regressed && fixed===regressed?"Same pass count. Different failures.":
    regressed===1?"One new failure in the candidate.":regressed?"New failures in the candidate.":"The candidate still fails.";
  const exampleA=patch==="a" && report.rows[0].change==="fixed" && report.rows[1].change==="regressed";
  set("headline",exampleA?"Heart fixed. New failure in the lungs.":patch==="b" && report.passed?"All three readouts pass.":verdict);
  const unchanged=report.sameText===n?(n===1?"Label unchanged.":"All "+count(n)+" labels unchanged."):count(report.sameText)+" of "+count(n)+" labels unchanged.";
  set("tally",n===1?"Only this request was tested. "+unchanged:left+" · "+right+" · "+count(failing)+" still failing. "+unchanged);
}

function fieldTable(row){
  const target=row.after.expected;
  const table=$("rows");
  table.replaceChildren();
  for(const key of ["target",...sides]){
    const item=row[key],src=item?item.shown:target;
    const tr=document.createElement("tr");
    tr.dataset.source=key;
    const title=element("th",titles[key]||"Target");title.scope="row";
    tr.append(title);
    for(const [k,label] of [["time_ms","Time"],["index","Row"],["value","Full value"],["text","Text"],["pid","PID"]]){
      const value=k==="text"?item?.text??target.value.toFixed(1):src[k];
      const cell=element("td",String(value)+(k==="time_ms"?" ms":""));
      cell.dataset.label=k==="value"?$("raw-label").textContent:label;
      if(item?.mismatches.includes(k)){
        cell.className="diff-changed";
        cell.setAttribute("aria-label",cell.textContent+" differs from target");
      }
      tr.append(cell);
    }
    table.append(tr);
  }
}

function sourceDetails(row,patch){
  set("method",(patch?"This example combines three simulated host requests. ":"These files were compared locally. ")+
    "Each host readout is checked against the requested worker, waveform SHA-256, row, time, full value and text. Times refer to the model.");
  const ref=s=>"PID "+s.pid+" · row "+s.index+" · "+s.time_ms+" ms\n"+s.waveform;
  set("proof",row.after.signal+" · Target · "+ref(row.after.expected)+"\n\n"+
    sides.map(side=>{
      const r=row[side];
      return titles[side]+" · "+(r.passed?"Pass":"Fail in "+r.mismatches.join(", "))+"\n"+ref(r.shown);
    }).join("\n\n"));
}

function reason(item,detail){
  if(!detail.source)return "No QNX row matches all the displayed fields. Only the requested recording is plotted.";
  if(item.passed)return "This readout matches the requested QNX worker, waveform, row, time and value.";
  if(detail.source!==detail.run && detail.key==="lungs" && item.expected.index===item.shown.index &&
    item.text===item.expected.value.toFixed(1) && item.expected.value===item.shown.value){
    const left=r=>samples(r)[item.expected.index].left_ml.toFixed(1);
    return "Right volume matches, but the worker changed. Left volume was "+left(detail.source)+" mL instead of "+left(detail.run)+" mL.";
  }
  return detail.note;
}

export function buildComparison(data,panels,actions){
  const dialog=document.getElementById("build-diff");
  let report,index=0,side="before",patch,preview,local,serial=0,charts;
  const notice=(message="",bad=false)=>{
    set("notice",message);$("notice").hidden=!message;
    $("notice").classList.toggle("alert",bad);
    $("link").hidden=true;
  };
  const params=()=>new URLSearchParams({test:"compare",patch,row:index+1,side});
  const jump=(i,s)=>{
    const row=report.rows[i];
    if(!row)return;
    index=i;side=sides.includes(s)?s:row.change==="fixed"?"before":"after";
    redraw();
  };
  function showCases(){
    const box=$("cases"),n=report.rows.length;
    box.replaceChildren();box.hidden=!patch;
    $("list").hidden=!!patch;
    if(patch){
      report.rows.forEach((r,i)=>{
        const b=button("",()=>jump(i));
        b.dataset.change=r.change;
        b.append(element("strong",explainRow(data,r.after).spec.name),element("span",outcomes[r.change]));
        box.append(b);
      });
    }else{
      $("number").max=$("seek").max=n;
      $("seek").disabled=$("number").disabled=n===1;
      set("total","of "+count(n));
    }
  }
  function move(forward){
    const ids=report.issues;
    const i=forward?ids.find(k=>k>index)??ids[0]:ids.findLast(k=>k<index)??ids.at(-1);
    if(i!==undefined)jump(i);
  }
  function path(row,detail){
    const next=$("advance");
    next.hidden=false;
    if(patch==="a"){
      if(index===0){
        set("step","The heart now uses row 101. Check the other two readouts.");
        set("advance","Inspect lungs →");next.onclick=()=>jump(1);
      }else{
        set("step",index===1?"The right volume stayed the same. Check the worker ID.":"The brain passes in both builds.");
        set("advance","Try Patch B →");next.onclick=()=>example("b",index,"after");
      }
    }else if(patch==="b"){
      set("step","Patch B updates the heart and keeps the correct lung worker.");
      set("advance","Compare Patch A");next.onclick=()=>example("a",0,"before");
    }else{
      set("step","Request "+count(index+1)+" · "+detail.spec.name+" · "+outcomes[row.change]);
      set("advance","Inspect "+(side==="before"?"After":"Before"));
      next.onclick=()=>jump(index,side==="before"?"after":"before");
    }
  }
  function draw(){
    if(!dialog.open || !charts)return;
    if(!patch)drawMap($("map"),report,index);
    set("measure",drawSamples($("wave"),...charts));
  }
  const resize=new ResizeObserver(draw);
  resize.observe($("wave"));resize.observe($("map"));
  function redraw(){
    ++serial;notice();
    const row=report.rows[index],item=row[side];
    const detail=explainRow(data,item),{key,spec,source}=detail;
    $("cache").hidden=item.passed;
    $("cache").onclick=()=>actions.reduce({report:report[side],index},redraw);
    if(!patch)local={report,index,side};
    dialog.dataset.channel=key;
    if(patch){
      Array.from($("cases").children).forEach((b,i)=>pressed(b,i===index));
    }else{
      $("number").value=$("seek").value=index+1;
      $("seek").setAttribute("aria-valuetext","Request "+(index+1)+", "+spec.name+", "+outcomes[row.change]);
      $("prev").disabled=$("next").disabled=!report.issues.length ||
        (report.issues.length===1 && report.issues[0]===index);
    }
    for(const s of sides){
      set(s,titles[s]+" · "+label(row[s]));
      $(s).dataset.ok=row[s].passed;
      pressed($(s),side===s);
    }
    const panel=source?panels[key]:null;
    if(preview && preview!==panel)preview.preview(null);
    if(panel)panel.preview($("stage"),source,samples(source)[item.shown.index]);
    preview=panel;$("na").hidden=!!panel;
    set("signal",spec.name+" · "+spec.metric);
    set("raw-label",key==="lungs"?"Right mL":"Full mmHg");
    set("value",item.text+" "+spec.units);
    set("finding",spec.name+" · "+detail.title);
    $("finding").dataset.ok=item.passed;
    set("reason",reason(item,detail));
    // Keep the same zoom and metric while comparing a fixed or newly broken row.
    const other=side==="before"?"after":"before";
    const reference=item.passed && !row[other].passed?other:side;
    const plotted=row[reference];
    charts=[plotted,reference===side?detail:explainRow(data,plotted),titles[reference],item.passed];
    draw();
    fieldTable(row);$("rows").querySelector('[data-source="'+side+'"]').className="diff-selected";
    sourceDetails(row,patch);path(row,detail);
    actions.stamp(patch?actions.locationFor(params()):null);
  }
  function imports(open){
    ++serial;$("open").setAttribute("aria-expanded",String(open));
    $("import").hidden=!open;$("error").hidden=true;$("body").hidden=open;
    set("open",open?"Cancel":"Open files");
    $("read").disabled=false;
    if(open){dialog.scrollTop=0;$("before-file").focus();}
    else for(const s of sides)$(s+"-file").value="";
  }
  function show(next,id,i,which){
    actions.pause();imports(false);
    report=next;patch=id;dialog.dataset.example=!!patch;
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;
    $("more").open=false;
    $("example").hidden=!patch;
    $("recall").hidden=!!patch && !local;
    set("recall",patch?"My files":"Try example");
    set("origin",patch?"Simulated builds · QNX 8.0.0":"Local files · QNX 8.0.0");
    pressed($("a"),patch==="a");pressed($("b"),patch==="b");
    $("copy").hidden=!patch;
    summary(report,patch);showCases();
    const row=Number.isInteger(i) && report.rows[i]?i:initialView(report).index;
    jump(row,which);
  }
  function example(id,i,s){
    show(compareBuilds(data,...exampleBuilds(data,id)),id,i,s);
  }
  function launch(){
    if(!report)return example("a");
    show(report,patch,index,side);
  }
  $("launch").onclick=launch;
  $("close").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{
    imports(false);
    if(preview)preview.preview(null);
    preview=null;charts=null;actions.stamp();
  });
  for(const s of sides){
    $(s).onclick=()=>jump(index,s);
    $("save-"+s).onclick=()=>actions.download(JSON.stringify(report[s].trace,null,2)+"\n",s+".json","application/json");
  }
  $("a").onclick=()=>example("a",index);
  $("b").onclick=()=>example("b",index,"after");
  $("recall").onclick=()=>{
    if(patch && local)show(local.report,null,local.index,local.side);
    else example("a");
  };
  $("seek").oninput=e=>jump(Number(e.target.value)-1);
  $("number").onchange=e=>{jump(Number(e.target.value)-1);e.target.value=index+1;};
  $("number").onkeydown=e=>{if(e.key==="Enter")e.target.blur();};
  $("prev").onclick=()=>move(false);
  $("next").onclick=()=>move(true);
  $("open").onclick=()=>imports($("import").hidden);
  async function readFiles(request){
    const token=++serial;
    $("read").disabled=true;
    try{
      const raw=await Promise.all((request?["one"]:sides).map(async s=>{
        const file=$(s+"-file").files[0],name=titles[s]||"Request";
        if(!file)throw Error("Choose both Before and After files.");
        if(file.size>maxTraceBytes)throw Error(name+" file exceeds 8 MiB.");
        try{return JSON.parse((await file.text()).replace(/^\uFEFF/,""));}
        catch{throw Error("Could not read "+name+". Choose a JSON file.");}
      }));
      if(serial!==token || !dialog.open)return;
      const next=request?replayRequest(data,raw[0]):compareBuilds(data,...raw);
      show(next,null);
      $("title").focus();
    }catch(e){
      if(serial===token){
        set("error",e.message);
        $("error").hidden=false;
      }
    }finally{
      $("read").disabled=false;
      if(request)$("one-file").value="";
    }
  }
  $("read").onclick=()=>readFiles(false);
  $("open-one").onclick=()=>$("one-file").click();
  $("one-file").onchange=()=>{if($("one-file").files.length)readFiles(true);};
  $("save-one").onclick=()=>{
    const file=oneRequest(report,index);
    actions.download(file,"request.json","application/json");
    notice("Request "+(index+1)+" saved · "+count(file.length)+" bytes. Recheck with node tools/check_organ_replay.mjs --repro request.json");
  };
  $("junit").onclick=()=>actions.download(comparisonXML(report),"comparison.xml","application/xml");
  $("copy").onclick=async()=>{
    const url=actions.locationFor(params()).href,token=serial;
    try{
      await navigator.clipboard.writeText(url);
      if(serial===token)notice("Copied the example with this request selected.");
    }catch{
      if(serial!==token)return;
      const input=$("link").querySelector("input");
      input.value=url;$("link").hidden=false;input.select();
    }
  };
  if(actions.template){
    $("html").hidden=false;
    $("html").onclick=async()=>{
      const token=serial;
      $("html").disabled=true;notice("Preparing the offline comparison…");
      try{
        const template=await actions.template();
        if(serial!==token)return;
        const html=await attachComparison(template,report,{index,side});
        if(serial!==token)return;
        actions.download(html,"Build-comparison.html","text/html;charset=utf-8");
        notice("Both readout files are included. Open the report offline to recheck this request.");
      }catch{
        if(serial===token)notice("Could not verify the offline viewer. Reload the original lab and try again.",true);
      }finally{$("html").disabled=false;}
    };
  }
  return {
    load(input){show(replayRequest(data,input),null);},
    start(query){
      example(query.get("patch")==="b"?"b":"a",Number(query.get("row"))-1,query.get("side"));
    },
    async restore(node,open){
      const saved=await readComparison(data,node.textContent,node.dataset.digest);
      local=saved;report=saved.report;index=saved.index;side=saved.side;patch=null;
      if(open)launch();
    }
  };
}
